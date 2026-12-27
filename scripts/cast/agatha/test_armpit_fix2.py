#!/usr/bin/env python3
"""Inspect & cleanly separate the few Hunyuan3D-fused braid<->left-sleeve bridge triangles and verify BOTH armpits."""

from pathlib import Path
import sys
import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from diagnose_armpit import load_glb_full, skin_pose, rot_axis
from diagnose_agatha3d_face import rasterize_ortho
from test_armpit_fix import fix_armpit_weights

SRC = Path("D:/Git/ebook/.maestro/work/cast-mannequins/agatha-3d/agatha_mixamo.glb")
SCRATCH = Path("C:/Users/user/.gemini/antigravity-cli/brain/51ee7346-f5a3-4bdd-9f5e-df105f8cf3ae/scratch")


def main():
    gltf, pos, uv, jnt, wgt, tris, ibm, tex = load_glb_full(SRC)
    new_jnt, new_wgt = fix_armpit_weights(gltf, pos, uv, jnt, wgt, tris, tex)

    overrides = {
        "mixamorig:RightArm": rot_axis("z", +1.15) @ rot_axis("x", -0.35),
        "mixamorig:LeftArm": rot_axis("z", -1.15) @ rot_axis("x", -0.35),
    }
    posed = skin_pose(gltf, pos, new_jnt, new_wgt, ibm, overrides)

    e_r = [np.linalg.norm(pos[tris[:, (k + 1) % 3]] - pos[tris[:, k]], axis=1) for k in range(3)]
    e_p = [np.linalg.norm(posed[tris[:, (k + 1) % 3]] - posed[tris[:, k]], axis=1) for k in range(3)]
    mr = np.maximum.reduce([ep / (er + 1e-6) for ep, er in zip(e_p, e_r)])
    ml = np.maximum.reduce(e_p)

    # Check right vs left severe tris AFTER fix_armpit_weights!
    r_bad = (pos[tris[:, 0], 0] < 0) & (mr > 2.2) & (ml > 0.020)
    l_bad = (pos[tris[:, 0], 0] > 0) & (mr > 2.2) & (ml > 0.020)
    print(f"After fix_armpit_weights: RIGHT bad tris = {r_bad.sum()}, LEFT bad tris = {l_bad.sum()}")
    print(f"  RIGHT max_stretch={mr[pos[tris[:,0],0]<0].max():.2f}x max_edge={ml[pos[tris[:,0],0]<0].max():.4f}m")
    print(f"  LEFT  max_stretch={mr[pos[tris[:,0],0]>0].max():.2f}x max_edge={ml[pos[tris[:,0],0]>0].max():.4f}m")

    # Inspect LEFT bad tris: where do their vertices sit?
    lb_idx = np.where(l_bad)[0]
    if len(lb_idx):
        lvs = np.unique(tris[lb_idx].reshape(-1))
        print(f"  LEFT bad verts rest pos: x=[{pos[lvs,0].min():.3f},{pos[lvs,0].max():.3f}] y=[{pos[lvs,1].min():.3f},{pos[lvs,1].max():.3f}] z=[{pos[lvs,2].min():.3f},{pos[lvs,2].max():.3f}]")

    # Test removing ONLY the severely stretched fused bridge triangles on the left braid-to-sleeve seam
    # (tris where ml > 0.030m and mr > 2.8x on x > 0.08, y in [1.12, 1.32])
    bridge = (pos[tris[:, 0], 0] > 0.08) & (pos[tris[:, 0], 1] < 1.32) & (mr > 2.5) & (ml > 0.024)
    print(f"  Fused braid<->left-sleeve bridge tris to prune: {bridge.sum()}")
    tris_clean = tris[~bridge]

    # Recompute stats on remaining tris
    e_r2 = [np.linalg.norm(pos[tris_clean[:, (k + 1) % 3]] - pos[tris_clean[:, k]], axis=1) for k in range(3)]
    e_p2 = [np.linalg.norm(posed[tris_clean[:, (k + 1) % 3]] - posed[tris_clean[:, k]], axis=1) for k in range(3)]
    mr2 = np.maximum.reduce([ep / (er + 1e-6) for ep, er in zip(e_p2, e_r2)])
    ml2 = np.maximum.reduce(e_p2)
    print(f"After bridge prune: max_stretch={mr2.max():.2f}x max_edge={ml2.max():.4f}m severe_tris={((mr2 > 2.5) & (ml2 > 0.025)).sum()}")

    # Smooth normals on posed mesh
    q = np.round(pos.astype(np.float64) * 20000.0).astype(np.int64)
    _, inv = np.unique(q, axis=0, return_inverse=True)
    p0, p1, p2 = posed[tris_clean[:, 0]], posed[tris_clean[:, 1]], posed[tris_clean[:, 2]]
    pfn = np.cross(p1 - p0, p2 - p0).astype(np.float64)
    pacc = np.zeros((int(inv.max()) + 1, 3), dtype=np.float64)
    for c in range(3):
        np.add.at(pacc, inv[tris_clean[:, c]], pfn)
    pacc /= np.maximum(np.linalg.norm(pacc, axis=1, keepdims=True), 1e-12)
    pnrm = pacc[inv].astype(np.float32)

    front, _ = rasterize_ortho(posed, pnrm, uv, tris_clean, tex, cx=0.0, cy=1.34, half_w=0.38, half_h=0.34, res=512, yaw_deg=0)
    r_pit, _ = rasterize_ortho(posed, pnrm, uv, tris_clean, tex, cx=-0.16, cy=1.28, half_w=0.16, half_h=0.16, res=384, yaw_deg=0)
    l_pit, _ = rasterize_ortho(posed, pnrm, uv, tris_clean, tex, cx=0.16, cy=1.28, half_w=0.16, half_h=0.16, res=384, yaw_deg=0)
    # Also check rest pose front & back to confirm ZERO visible gap where the bridge tris were pruned!
    r0, r1, r2 = pos[tris_clean[:, 0]], pos[tris_clean[:, 1]], pos[tris_clean[:, 2]]
    rfn = np.cross(r1 - r0, r2 - r0).astype(np.float64)
    racc = np.zeros_like(pacc)
    for c in range(3):
        np.add.at(racc, inv[tris_clean[:, c]], rfn)
    racc /= np.maximum(np.linalg.norm(racc, axis=1, keepdims=True), 1e-12)
    rnrm = racc[inv].astype(np.float32)
    rest_l, _ = rasterize_ortho(pos, rnrm, uv, tris_clean, tex, cx=0.12, cy=1.25, half_w=0.16, half_h=0.16, res=384, yaw_deg=0)

    H = front.shape[0]
    r_im = np.array(Image.fromarray(r_pit).resize((H, H), Image.LANCZOS))
    l_im = np.array(Image.fromarray(l_pit).resize((H, H), Image.LANCZOS))
    rl_im = np.array(Image.fromarray(rest_l).resize((H, H), Image.LANCZOS))
    Image.fromarray(np.hstack([front, r_im, l_im, rl_im])).save(SCRATCH / "armpit_after2.png")
    print(f"Saved {SCRATCH / 'armpit_after2.png'}")


if __name__ == "__main__":
    main()
