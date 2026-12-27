#!/usr/bin/env python3
"""Render BEFORE vs AFTER vs head-front.png comparison strips directly from v1 and updated GLBs."""

from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from diagnose_agatha3d_face import load_glb, rasterize_ortho

V1 = Path("D:/Git/ebook/.maestro/work/cast-mannequins/agatha-3d/agatha_mixamo-v1.glb")
V2 = Path("D:/Git/ebook/.maestro/work/cast-mannequins/agatha-3d/agatha_mixamo.glb")
REF = Path("D:/Git/ebook/TLP/characters/agatha/outfits/practice_braid/head-front.png")
SCRATCH = Path("C:/Users/user/.gemini/antigravity-cli/brain/51ee7346-f5a3-4bdd-9f5e-df105f8cf3ae/scratch")


def label_bar(img: np.ndarray, text: str) -> np.ndarray:
    im = Image.fromarray(img.copy())
    dr = ImageDraw.Draw(im)
    dr.rectangle([0, 0, im.width, 28], fill=(18, 22, 28))
    dr.text((10, 6), text, fill=(235, 240, 248))
    return np.array(im)


def main():
    _, p1, n1, uv1, t1, tex1 = load_glb(V1)
    _, p2, n2, uv2, t2, tex2 = load_glb(V2)

    # 1. Close-up head + collarbone: BEFORE | AFTER | head-front.png
    b_head, _ = rasterize_ortho(p1, n1, uv1, t1, tex1, cx=-0.005, cy=1.54, half_w=0.17, half_h=0.22, res=440, yaw_deg=0)
    a_head, _ = rasterize_ortho(p2, n2, uv2, t2, tex2, cx=-0.005, cy=1.54, half_w=0.17, half_h=0.22, res=440, yaw_deg=0)
    ref = Image.open(REF).convert("RGB")
    # Pad/fit ref to match height of b_head
    H, W = b_head.shape[:2]
    ref_sq = ref.resize((W, W), Image.LANCZOS)
    ref_pad = Image.new("RGB", (W, H), (120, 124, 132))
    ref_pad.paste(ref_sq, (0, (H - W) // 3))
    strip_head = np.hstack([
        label_bar(b_head, "BEFORE (v1)"),
        label_bar(a_head, "AFTER (cleaned)"),
        label_bar(np.array(ref_pad), "REF head-front.png"),
    ])
    Image.fromarray(strip_head).save(SCRATCH / "cmp_head_front.png")

    # 2. 3/4 Left & Right BEFORE vs AFTER
    b_3ql, _ = rasterize_ortho(p1, n1, uv1, t1, tex1, cx=-0.005, cy=1.54, half_w=0.16, half_h=0.20, res=360, yaw_deg=35)
    a_3ql, _ = rasterize_ortho(p2, n2, uv2, t2, tex2, cx=-0.005, cy=1.54, half_w=0.16, half_h=0.20, res=360, yaw_deg=35)
    b_3qr, _ = rasterize_ortho(p1, n1, uv1, t1, tex1, cx=-0.005, cy=1.54, half_w=0.16, half_h=0.20, res=360, yaw_deg=-35)
    a_3qr, _ = rasterize_ortho(p2, n2, uv2, t2, tex2, cx=-0.005, cy=1.54, half_w=0.16, half_h=0.20, res=360, yaw_deg=-35)
    strip_3q = np.hstack([
        label_bar(b_3ql, "BEFORE 3/4 L"),
        label_bar(a_3ql, "AFTER 3/4 L"),
        label_bar(b_3qr, "BEFORE 3/4 R"),
        label_bar(a_3qr, "AFTER 3/4 R"),
    ])
    Image.fromarray(strip_3q).save(SCRATCH / "cmp_head_3q.png")

    # 3. Full front & back BEFORE vs AFTER (check guards, braid dot, collarbone)
    b_fr, _ = rasterize_ortho(p1, n1, uv1, t1, tex1, cx=0.0, cy=0.88, half_w=0.34, half_h=0.92, res=360, yaw_deg=0)
    a_fr, _ = rasterize_ortho(p2, n2, uv2, t2, tex2, cx=0.0, cy=0.88, half_w=0.34, half_h=0.92, res=360, yaw_deg=0)
    b_bk, _ = rasterize_ortho(p1, n1, uv1, t1, tex1, cx=0.0, cy=0.88, half_w=0.34, half_h=0.92, res=360, yaw_deg=180)
    a_bk, _ = rasterize_ortho(p2, n2, uv2, t2, tex2, cx=0.0, cy=0.88, half_w=0.34, half_h=0.92, res=360, yaw_deg=180)
    strip_body = np.hstack([
        label_bar(b_fr, "BEFORE Front"),
        label_bar(a_fr, "AFTER Front"),
        label_bar(b_bk, "BEFORE Back"),
        label_bar(a_bk, "AFTER Back"),
    ])
    Image.fromarray(strip_body).save(SCRATCH / "cmp_body.png")
    print("Saved comparisons to", SCRATCH)


if __name__ == "__main__":
    main()
