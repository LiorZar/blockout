#!/usr/bin/env python3
"""Test & verify clean armpit skin-weight fix on agatha_mixamo.glb for BOTH right & left armpits."""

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


def fix_armpit_weights(gltf, pos, uv, jnt, wgt, tris, tex):
    """Fix discontinuous/bleeding MIA v2 skin weights in both armpits (welded mesh graph)."""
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

    # 1. Weld coincident 3D vertices (0.05mm) so UV seams always move identically
    q = np.round(pos.astype(np.float64) * 20000.0).astype(np.int64)
    _, first_idx, inv = np.unique(q, axis=0, return_index=True, return_inverse=True)
    U = len(first_idx)
    upos = pos[first_idx]

    # Sample texture color/luminance per unique vertex (average over coincident UV verts)
    H, W = tex.shape[:2]
    ui = np.clip((uv[:, 0] * (W - 1)).round().astype(int), 0, W - 1)
    vi = np.clip((uv[:, 1] * (H - 1)).round().astype(int), 0, H - 1)
    vrgb = tex[vi, ui].astype(np.float32)
    vL = 0.299 * vrgb[:, 0] + 0.587 * vrgb[:, 1] + 0.114 * vrgb[:, 2]
    uL = np.zeros(U, dtype=np.float32)
    ucnt = np.zeros(U, dtype=np.float32)
    np.add.at(uL, inv, vL)
    np.add.at(ucnt, inv, 1.0)
    uL /= np.maximum(ucnt, 1.0)

    # Dense weight matrix (U, J) averaged across coincident UV seam vertices
    Wmat = np.zeros((U, J), dtype=np.float64)
    for k in range(4):
        np.add.at(Wmat, (inv, jnt[:, k]), wgt[:, k])
    Wmat /= np.maximum(Wmat.sum(axis=1, keepdims=True), 1e-8)

    # 2. Build welded mesh edge adjacency
    utris = inv[tris]
    edges_a = np.concatenate([utris[:, 0], utris[:, 1], utris[:, 2], utris[:, 1], utris[:, 2], utris[:, 0]])
    edges_b = np.concatenate([utris[:, 1], utris[:, 2], utris[:, 0], utris[:, 0], utris[:, 1], utris[:, 2]])
    # Edge inverse-distance weights for smooth geodesic diffusion
    elen = np.linalg.norm(upos[edges_a] - upos[edges_b], axis=1) + 1e-4
    ew = 1.0 / np.maximum(elen, 0.002)

    ux, uy, uz = upos[:, 0], upos[:, 1], upos[:, 2]

    # 3. Clean BOTH armpits:
    # A. LEFT ARMPIT dark braid / dark vest vertices wrongly pulled by LeftArm!
    #    In rest pose, the chestnut braid hangs down her front-left chest/shoulder (x in [0.06, 0.16], z > 0.00, L < 115)
    #    and dark brown vest sits on torso ribs (x < 0.155, L < 115, y < 1.38).
    #    Transfer ANY LeftArm weight on dark braid/vest torso vertices -> Spine2 (65%) + LeftShoulder (35%)!
    left_dark_bleed = (
        (ux > 0.060) & (ux < 0.165)
        & (uy > 1.120) & (uy < 1.390)
        & (uL < 118.0)
        & (Wmat[:, l_arm] > 0.02)
    )
    if left_dark_bleed.any():
        amt = Wmat[left_dark_bleed, l_arm].copy()
        Wmat[left_dark_bleed, l_arm] = 0.0
        # Keep braid/vest cleanly attached to Spine2 + slight LeftShoulder follow near top
        sh_frac = 0.25 * smoothstep(1.24, 1.36, uy[left_dark_bleed])
        Wmat[left_dark_bleed, l_sh] += amt * sh_frac
        Wmat[left_dark_bleed, sp2] += amt * (1.0 - sh_frac)
        print(f"[armpit] Fixed {left_dark_bleed.sum()} dark vest/braid verts pulled by LeftArm", flush=True)

    # Also check RIGHT side dark vest vertices wrongly pulled by RightArm
    right_dark_bleed = (
        (ux < -0.060) & (ux > -0.155)
        & (uy > 1.120) & (uy < 1.380)
        & (uL < 115.0)
        & (Wmat[:, r_arm] > 0.05)
    )
    if right_dark_bleed.any():
        amt = Wmat[right_dark_bleed, r_arm].copy()
        Wmat[right_dark_bleed, r_arm] = 0.0
        sh_frac = 0.30 * smoothstep(1.24, 1.36, uy[right_dark_bleed])
        Wmat[right_dark_bleed, r_sh] += amt * sh_frac
        Wmat[right_dark_bleed, sp2] += amt * (1.0 - sh_frac)
        print(f"[armpit] Fixed {right_dark_bleed.sum()} dark vest verts pulled by RightArm", flush=True)

    # B. RIGHT & LEFT SLEEVE under-armpit crease:
    #    Compute clean smooth anatomical weight target along the shoulder-to-arm transition for cream linen sleeves!
    #    RightArm rest joint is at x=-0.154, y=1.317; LeftArm rest joint is at x=+0.147, y=1.297.
    #    For cream sleeve vertices BELOW the armpit fold (y < 1.245) that got pinned to Spine1/Spine2,
    #    their weight should depend smoothly on outward distance |x| from the vest/ribcage border (|x| ~ 0.112 -> 0.145),
    #    NEVER jumping discontinuously from 0.35 to 0.85 across adjacent 5mm vertices!
    for side_sign, sh_j, arm_j, x_joint in [(-1.0, r_sh, r_arm, -0.154), (+1.0, l_sh, l_arm, 0.147)]:
        sx = side_sign * ux  # positive outward from center along this arm
        # Cream sleeve vertices on the arm side (sx > 0.105, y in [1.14, 1.40], L > 120)
        sleeve_pit = (sx > 0.105) & (sx < 0.215) & (uy > 1.140) & (uy < 1.400) & (uL > 120.0)
        if sleeve_pit.any():
            # Smooth outward progression:
            # At sx = 0.105 (right against vest armhole): arm_w ~ 0.25, sh_w ~ 0.55, sp2_w ~ 0.20
            # At sx = 0.155 (on upper arm sleeve):        arm_w ~ 0.90, sh_w ~ 0.10, sp2_w ~ 0.00
            # Below y = 1.23 (hanging bicep sleeve clear of torso): even closer to 100% arm_w!
            t_out = smoothstep(0.104, 0.158, sx[sleeve_pit])
            # Lower down on bicep sleeve (y < 1.235), boost outward progression gently only past sx > 0.125
            below_pit = smoothstep(1.255, 1.195, uy[sleeve_pit]) * smoothstep(0.112, 0.135, sx[sleeve_pit])
            w_arm_tgt = np.clip(0.18 + 0.82 * np.maximum(t_out, below_pit), 0.15, 1.0)
            # Remainder goes smoothly to Shoulder (high near top) + Spine2 (small near inner edge)
            rem = 1.0 - w_arm_tgt
            sp_frac = 0.35 * (1.0 - smoothstep(0.105, 0.132, sx[sleeve_pit])) * (1.0 - 0.5 * smoothstep(1.26, 1.38, uy[sleeve_pit]))
            w_sp2_tgt = rem * sp_frac
            w_sh_tgt = rem * (1.0 - sp_frac)

            # Blend 85% toward this clean anatomical ramp (only replacing Spine1/Spine2/Shoulder/Arm channels,
            # leaving any ForeArm weights below y=1.18 intact!)
            grp_sum = Wmat[sleeve_pit, sp1] + Wmat[sleeve_pit, sp2] + Wmat[sleeve_pit, sh_j] + Wmat[sleeve_pit, arm_j]
            blend = 0.85 * smoothstep(1.140, 1.175, uy[sleeve_pit]) * (1.0 - smoothstep(0.185, 0.215, sx[sleeve_pit]))
            Wmat[sleeve_pit, sp1] *= (1.0 - blend)
            Wmat[sleeve_pit, sp2] = Wmat[sleeve_pit, sp2] * (1.0 - blend) + (grp_sum * w_sp2_tgt) * blend
            Wmat[sleeve_pit, sh_j] = Wmat[sleeve_pit, sh_j] * (1.0 - blend) + (grp_sum * w_sh_tgt) * blend
            Wmat[sleeve_pit, arm_j] = Wmat[sleeve_pit, arm_j] * (1.0 - blend) + (grp_sum * w_arm_tgt) * blend

    # 4. Geodesic Laplacian smoothing strictly inside the armpit/shoulder transition shell
    #    (20 iterations along welded mesh edges eliminates EVERY remaining weight discontinuity!)
    smooth_zone = (
        (np.abs(ux) > 0.085) & (np.abs(ux) < 0.220)
        & (uy > 1.135) & (uy < 1.425)
    )
    # Protect the dark hanging braid on the front-left from picking up LeftArm weight during smoothing!
    braid_lock = (ux > 0.055) & (ux < 0.155) & (uy > 1.120) & (uy < 1.420) & (uz > 0.012) & (uL < 115.0)
    smooth_zone &= (~braid_lock)

    # Precompute neighbor weight sum per vertex
    w_sum = np.zeros(U, dtype=np.float64)
    np.add.at(w_sum, edges_a, ew)
    w_sum = np.maximum(w_sum, 1e-8)

    # Smooth feather mask so smoothing fades gracefully at the boundary of smooth_zone
    s_alpha = (
        smoothstep(0.085, 0.102, np.abs(ux))
        * (1.0 - smoothstep(0.195, 0.220, np.abs(ux)))
        * smoothstep(1.135, 1.165, uy)
        * (1.0 - smoothstep(1.395, 1.425, uy))
    )
    s_alpha[braid_lock] = 0.0
    s_alpha *= 0.65

    for _ in range(24):
        nbr = np.zeros_like(Wmat)
        # Vectorized neighbor accumulation across all J bones
        np.add.at(nbr, edges_a, Wmat[edges_b] * ew[:, None])
        nbr /= w_sum[:, None]
        Wmat = Wmat * (1.0 - s_alpha[:, None]) + nbr * s_alpha[:, None]
        # Keep braid_lock strictly zero LeftArm
        Wmat[braid_lock, l_arm] = 0.0
        Wmat /= np.maximum(Wmat.sum(axis=1, keepdims=True), 1e-8)

    # 5. Pack top-4 joints & normalized float32 weights back onto all original N vertices
    order = np.argsort(-Wmat, axis=1)[:, :4]
    top_w = np.take_along_axis(Wmat, order, axis=1)
    top_w = np.where(top_w < 1e-4, 0.0, top_w)
    top_w /= np.maximum(top_w.sum(axis=1, keepdims=True), 1e-8)

    new_jnt = order[inv].astype(jnt.dtype)
    new_wgt = top_w[inv].astype(np.float32)
    return new_jnt, new_wgt


def main():
    gltf, pos, uv, jnt, wgt, tris, ibm, tex = load_glb_full(SRC)
    new_jnt, new_wgt = fix_armpit_weights(gltf, pos, uv, jnt, wgt, tris, tex)

    # Render AFTER abducted-arm pose (exact same pose as armpit_before.png!)
    overrides = {
        "mixamorig:RightArm": rot_axis("z", +1.15) @ rot_axis("x", -0.35),
        "mixamorig:LeftArm": rot_axis("z", -1.15) @ rot_axis("x", -0.35),
    }
    posed = skin_pose(gltf, pos, new_jnt, new_wgt, ibm, overrides)

    # Smooth normals on posed mesh
    q = np.round(pos.astype(np.float64) * 20000.0).astype(np.int64)
    _, inv = np.unique(q, axis=0, return_inverse=True)
    p0, p1, p2 = posed[tris[:, 0]], posed[tris[:, 1]], posed[tris[:, 2]]
    pfn = np.cross(p1 - p0, p2 - p0).astype(np.float64)
    pacc = np.zeros((int(inv.max()) + 1, 3), dtype=np.float64)
    for c in range(3):
        np.add.at(pacc, inv[tris[:, c]], pfn)
    pacc /= np.maximum(np.linalg.norm(pacc, axis=1, keepdims=True), 1e-12)
    pnrm = pacc[inv].astype(np.float32)

    e_r = [np.linalg.norm(pos[tris[:, (k + 1) % 3]] - pos[tris[:, k]], axis=1) for k in range(3)]
    e_p = [np.linalg.norm(posed[tris[:, (k + 1) % 3]] - posed[tris[:, k]], axis=1) for k in range(3)]
    mr = np.maximum.reduce([ep / (er + 1e-6) for ep, er in zip(e_p, e_r)])
    ml = np.maximum.reduce(e_p)
    bad = ((mr > 2.2) & (ml > 0.020)).sum()
    print(f"[armpit_after.png] max_stretch={mr.max():.2f}x max_edge={ml.max():.4f}m severe_tris={bad}", flush=True)

    front, _ = rasterize_ortho(posed, pnrm, uv, tris, tex, cx=0.0, cy=1.34, half_w=0.38, half_h=0.34, res=512, yaw_deg=0)
    r_pit, _ = rasterize_ortho(posed, pnrm, uv, tris, tex, cx=-0.16, cy=1.28, half_w=0.16, half_h=0.16, res=384, yaw_deg=0)
    l_pit, _ = rasterize_ortho(posed, pnrm, uv, tris, tex, cx=0.16, cy=1.28, half_w=0.16, half_h=0.16, res=384, yaw_deg=0)
    H = front.shape[0]
    r_im = np.array(Image.fromarray(r_pit).resize((H, H), Image.LANCZOS))
    l_im = np.array(Image.fromarray(l_pit).resize((H, H), Image.LANCZOS))
    Image.fromarray(np.hstack([front, r_im, l_im])).save(SCRATCH / "armpit_after.png")
    print(f"Saved {SCRATCH / 'armpit_after.png'}", flush=True)


if __name__ == "__main__":
    main()
