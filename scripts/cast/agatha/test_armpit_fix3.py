#!/usr/bin/env python3
"""Verify ZERO-deletion symmetric welded armpit skin-weight fix on BOTH right and left armpits."""

from pathlib import Path
import sys
import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from diagnose_armpit import load_glb_full, skin_pose, rot_axis
from diagnose_agatha3d_face import rasterize_ortho

SRC = Path("D:/Git/ebook/.maestro/work/cast-mannequins/agatha-3d/agatha_mixamo.glb")
SCRATCH = Path("C:/Users/user/.gemini/antigravity-cli/brain/51ee7346-f5a3-4bdd-9f5e-df105f8cf3ae/scratch")


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def fix_armpit_weights_clean(gltf, pos, jnt, wgt, tris):
    """Symmetric, zero-deletion welded skin-weight fix for BOTH right & left armpits.

    1. Welds coincident 3D UV-seam vertices so seam halves always receive identical bone weights.
    2. Replaces discontinuous MIA v2 armpit crease weights with a smooth outward shoulder->arm ramp.
    3. Runs 32 iterations of inverse-distance geodesic Laplacian smoothing over welded mesh edges
       in BOTH armpit transition bands so no sharp cliff or torn spike can occur at any arm elevation.
    """
    nodes = gltf["nodes"]
    joints = gltf["skins"][0]["joints"]
    J = len(joints)
    jnames = [nodes[ni].get("name", "") for ni in joints]
    ji = {nm: i for i, nm in enumerate(jnames)}

    sp1 = ji["mixamorig:Spine1"]
    sp2 = ji["mixamorig:Spine2"]
    r_sh = ji["mixamorig:RightShoulder"]
    r_arm = ji["mixamorig:RightArm"]
    l_sh = ji["mixamorig:LeftShoulder"]
    l_arm = ji["mixamorig:LeftArm"]

    # 1. Weld coincident 3D vertices (0.05mm)
    q = np.round(pos.astype(np.float64) * 20000.0).astype(np.int64)
    _, first_idx, inv = np.unique(q, axis=0, return_index=True, return_inverse=True)
    U = len(first_idx)
    upos = pos[first_idx]

    # Dense weight matrix (U, J) averaged across coincident UV seam vertices
    Wmat = np.zeros((U, J), dtype=np.float64)
    for k in range(4):
        np.add.at(Wmat, (inv, jnt[:, k]), wgt[:, k])
    Wmat /= np.maximum(Wmat.sum(axis=1, keepdims=True), 1e-8)

    # 2. Build welded mesh edge adjacency
    utris = inv[tris]
    edges_a = np.concatenate([utris[:, 0], utris[:, 1], utris[:, 2], utris[:, 1], utris[:, 2], utris[:, 0]])
    edges_b = np.concatenate([utris[:, 1], utris[:, 2], utris[:, 0], utris[:, 0], utris[:, 1], utris[:, 2]])
    elen = np.linalg.norm(upos[edges_a] - upos[edges_b], axis=1) + 1e-4
    ew = 1.0 / np.maximum(elen, 0.002)

    ux, uy, uz = upos[:, 0], upos[:, 1], upos[:, 2]

    # 3. Clean symmetric outward shoulder -> arm weight ramp across BOTH armpits!
    #    Keep the hanging front chest braid (ux > 0.05, ux < 0.135, uz > 0.025) gently anchored to torso,
    #    never setting a hard discontinuity against adjacent sleeve verts!
    for side_sign, sh_j, arm_j in [(-1.0, r_sh, r_arm), (+1.0, l_sh, l_arm)]:
        sx = side_sign * ux  # positive outward along this arm
        zone = (sx > 0.095) & (sx < 0.215) & (uy > 1.135) & (uy < 1.405)
        if not zone.any():
            continue
        # On the left front (side_sign > 0, uz > 0.020), the hanging braid sits around sx in [0.08, 0.135],
        # so shift the arm ramp outward by ~18mm only on the front chest face (uz > 0.020) so the braid stays
        # naturally on her chest while transitioning smoothly into the left sleeve!
        front_braid_shift = (0.018 * smoothstep(0.012, 0.040, uz[zone])) if side_sign > 0 else 0.0
        sx_eff = sx[zone] - front_braid_shift

        t_out = smoothstep(0.105, 0.162, sx_eff)
        below_pit = smoothstep(1.250, 1.185, uy[zone]) * smoothstep(0.115, 0.145, sx_eff)
        w_arm_tgt = np.clip(0.08 + 0.92 * np.maximum(t_out, below_pit), 0.0, 1.0)

        rem = 1.0 - w_arm_tgt
        sp_frac = 0.48 * (1.0 - smoothstep(0.095, 0.138, sx_eff)) * (1.0 - 0.55 * smoothstep(1.25, 1.38, uy[zone]))
        w_sp2_tgt = rem * sp_frac
        w_sh_tgt = rem * (1.0 - sp_frac)

        grp_sum = Wmat[zone, sp1] + Wmat[zone, sp2] + Wmat[zone, sh_j] + Wmat[zone, arm_j]
        blend = (
            0.85
            * smoothstep(0.095, 0.115, sx[zone])
            * (1.0 - smoothstep(0.185, 0.215, sx[zone]))
            * smoothstep(1.135, 1.170, uy[zone])
            * (1.0 - smoothstep(1.375, 1.405, uy[zone]))
        )
        Wmat[zone, sp1] *= (1.0 - blend)
        Wmat[zone, sp2] = Wmat[zone, sp2] * (1.0 - blend) + (grp_sum * w_sp2_tgt) * blend
        Wmat[zone, sh_j] = Wmat[zone, sh_j] * (1.0 - blend) + (grp_sum * w_sh_tgt) * blend
        Wmat[zone, arm_j] = Wmat[zone, arm_j] * (1.0 - blend) + (grp_sum * w_arm_tgt) * blend

    # 4. 32 iterations of smooth geodesic Laplacian diffusion across BOTH armpits (ZERO hard cliffs!)
    w_sum = np.zeros(U, dtype=np.float64)
    np.add.at(w_sum, edges_a, ew)
    w_sum = np.maximum(w_sum, 1e-8)

    s_alpha = (
        smoothstep(0.082, 0.105, np.abs(ux))
        * (1.0 - smoothstep(0.190, 0.220, np.abs(ux)))
        * smoothstep(1.130, 1.165, uy)
        * (1.0 - smoothstep(1.390, 1.425, uy))
    ) * 0.65

    for _ in range(32):
        nbr = np.zeros_like(Wmat)
        np.add.at(nbr, edges_a, Wmat[edges_b] * ew[:, None])
        nbr /= w_sum[:, None]
        Wmat = Wmat * (1.0 - s_alpha[:, None]) + nbr * s_alpha[:, None]
        Wmat /= np.maximum(Wmat.sum(axis=1, keepdims=True), 1e-8)

    # 5. Pack top-4 joints & normalized float32 weights back onto all original N vertices
    order = np.argsort(-Wmat, axis=1)[:, :4]
    top_w = np.take_along_axis(Wmat, order, axis=1)
    top_w = np.where(top_w < 1e-4, 0.0, top_w)
    top_w /= np.maximum(top_w.sum(axis=1, keepdims=True), 1e-8)

    return order[inv].astype(jnt.dtype), top_w[inv].astype(np.float32)


def main():
    gltf, pos, uv, jnt, wgt, tris, ibm, tex = load_glb_full(SRC)
    new_jnt, new_wgt = fix_armpit_weights_clean(gltf, pos, jnt, wgt, tris)

    overrides = {
        "mixamorig:RightArm": rot_axis("z", +1.15) @ rot_axis("x", -0.35),
        "mixamorig:LeftArm": rot_axis("z", -1.15) @ rot_axis("x", -0.35),
    }
    posed = skin_pose(gltf, pos, new_jnt, new_wgt, ibm, overrides)

    e_r = [np.linalg.norm(pos[tris[:, (k + 1) % 3]] - pos[tris[:, k]], axis=1) for k in range(3)]
    e_p = [np.linalg.norm(posed[tris[:, (k + 1) % 3]] - posed[tris[:, k]], axis=1) for k in range(3)]
    mr = np.maximum.reduce([ep / (er + 1e-6) for ep, er in zip(e_p, e_r)])
    ml = np.maximum.reduce(e_p)
    r_mask = pos[tris[:, 0], 0] < 0
    l_mask = pos[tris[:, 0], 0] > 0
    print(f"[armpit_after3] RIGHT max_stretch={mr[r_mask].max():.2f}x max_edge={ml[r_mask].max():.4f}m severe={((mr > 2.5) & (ml > 0.025) & r_mask).sum()}")
    print(f"[armpit_after3] LEFT  max_stretch={mr[l_mask].max():.2f}x max_edge={ml[l_mask].max():.4f}m severe={((mr > 2.5) & (ml > 0.025) & l_mask).sum()}")

    q = np.round(pos.astype(np.float64) * 20000.0).astype(np.int64)
    _, inv = np.unique(q, axis=0, return_inverse=True)
    p0, p1, p2 = posed[tris[:, 0]], posed[tris[:, 1]], posed[tris[:, 2]]
    pfn = np.cross(p1 - p0, p2 - p0).astype(np.float64)
    pacc = np.zeros((int(inv.max()) + 1, 3), dtype=np.float64)
    for c in range(3):
        np.add.at(pacc, inv[tris[:, c]], pfn)
    pacc /= np.maximum(np.linalg.norm(pacc, axis=1, keepdims=True), 1e-12)
    pnrm = pacc[inv].astype(np.float32)

    front, _ = rasterize_ortho(posed, pnrm, uv, tris, tex, cx=0.0, cy=1.34, half_w=0.38, half_h=0.34, res=512, yaw_deg=0)
    r_pit, _ = rasterize_ortho(posed, pnrm, uv, tris, tex, cx=-0.16, cy=1.28, half_w=0.16, half_h=0.16, res=384, yaw_deg=0)
    l_pit, _ = rasterize_ortho(posed, pnrm, uv, tris, tex, cx=0.16, cy=1.28, half_w=0.16, half_h=0.16, res=384, yaw_deg=0)
    H = front.shape[0]
    r_im = np.array(Image.fromarray(r_pit).resize((H, H), Image.LANCZOS))
    l_im = np.array(Image.fromarray(l_pit).resize((H, H), Image.LANCZOS))
    Image.fromarray(np.hstack([front, r_im, l_im])).save(SCRATCH / "armpit_after3.png")
    print("Saved armpit_after3.png")


if __name__ == "__main__":
    main()
