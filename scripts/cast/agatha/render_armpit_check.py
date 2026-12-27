#!/usr/bin/env python3
"""Render BEFORE raised-arm pose (matching shot 5.09 & 5.39) to inspect right/left armpit spikes locally."""

from pathlib import Path
import sys
import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parent))
from diagnose_armpit import load_glb_full, skin_pose, rot_axis
from diagnose_agatha3d_face import rasterize_ortho

SCRATCH = Path("C:/Users/user/.gemini/antigravity-cli/brain/51ee7346-f5a3-4bdd-9f5e-df105f8cf3ae/scratch")


def render_posed(glb_path: Path, out_name: str):
    gltf, pos, uv, jnt, wgt, tris, ibm, tex = load_glb_full(glb_path)
    # Compute smooth normals on rest mesh
    v0, v1, v2 = pos[tris[:, 0]], pos[tris[:, 1]], pos[tris[:, 2]]
    fn = np.cross(v1 - v0, v2 - v0).astype(np.float64)
    q = np.round(pos.astype(np.float64) * 20000.0).astype(np.int64)
    _, inv = np.unique(q, axis=0, return_inverse=True)
    acc = np.zeros((int(inv.max()) + 1, 3), dtype=np.float64)
    for c in range(3):
        np.add.at(acc, inv[tris[:, c]], fn)
    acc /= np.maximum(np.linalg.norm(acc, axis=1, keepdims=True), 1e-12)

    # Exact raised-arm poses matching 5.09 & 5.39 (arms abducted OUTWARD & lifted forward!)
    overrides = {
        "mixamorig:RightArm": rot_axis("z", +1.15) @ rot_axis("x", -0.35),
        "mixamorig:LeftArm": rot_axis("z", -1.15) @ rot_axis("x", -0.35),
    }
    posed = skin_pose(gltf, pos, jnt, wgt, ibm, overrides)

    # Recompute normals on posed mesh for crisp shading
    p0, p1, p2 = posed[tris[:, 0]], posed[tris[:, 1]], posed[tris[:, 2]]
    pfn = np.cross(p1 - p0, p2 - p0).astype(np.float64)
    pacc = np.zeros_like(acc)
    for c in range(3):
        np.add.at(pacc, inv[tris[:, c]], pfn)
    pacc /= np.maximum(np.linalg.norm(pacc, axis=1, keepdims=True), 1e-12)
    pnrm = pacc[inv].astype(np.float32)

    # Measure edge stretch stats
    e_r = [np.linalg.norm(pos[tris[:, (k + 1) % 3]] - pos[tris[:, k]], axis=1) for k in range(3)]
    e_p = [np.linalg.norm(posed[tris[:, (k + 1) % 3]] - posed[tris[:, k]], axis=1) for k in range(3)]
    mr = np.maximum.reduce([ep / (er + 1e-6) for ep, er in zip(e_p, e_r)])
    ml = np.maximum.reduce(e_p)
    bad = ((mr > 2.2) & (ml > 0.020)).sum()
    print(f"[{out_name}] max_stretch={mr.max():.2f}x max_edge={ml.max():.4f}m severe_tris={bad}", flush=True)

    # Render front upper body + tight right-armpit crop + tight left-armpit crop
    front, _ = rasterize_ortho(posed, pnrm, uv, tris, tex, cx=0.0, cy=1.34, half_w=0.38, half_h=0.34, res=512, yaw_deg=0)
    r_pit, _ = rasterize_ortho(posed, pnrm, uv, tris, tex, cx=-0.16, cy=1.28, half_w=0.16, half_h=0.16, res=384, yaw_deg=0)
    l_pit, _ = rasterize_ortho(posed, pnrm, uv, tris, tex, cx=0.16, cy=1.28, half_w=0.16, half_h=0.16, res=384, yaw_deg=0)
    # Match heights
    H = front.shape[0]
    r_im = np.array(Image.fromarray(r_pit).resize((H, H), Image.LANCZOS))
    l_im = np.array(Image.fromarray(l_pit).resize((H, H), Image.LANCZOS))
    out = np.hstack([front, r_im, l_im])
    Image.fromarray(out).save(SCRATCH / out_name)
    print(f"Saved {SCRATCH / out_name}", flush=True)


if __name__ == "__main__":
    glb = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("D:/Git/ebook/.maestro/work/cast-mannequins/agatha-3d/agatha_mixamo.glb")
    out = sys.argv[2] if len(sys.argv) > 2 else "armpit_before.png"
    render_posed(glb, out)
