#!/usr/bin/env python3
"""Generate textured 3D Agatha GLB from approved multi-view images on a 24GB GPU.

Uses Hunyuan3D-2mv (multi-view shape: front, back, left, right) followed by
Hunyuan3D-Paint (texture synthesis). Designed to run inside the Hunyuan3D-2
conda/venv environment on Colab L4 or RunPod RTX 3090.
"""

import argparse
import gc
import os
import sys
import time
from pathlib import Path

import torch
from PIL import Image


def log(msg: str) -> None:
    print(f"[agatha-3d {time.strftime('%H:%M:%S')}] {msg}", flush=True)


def prep_view(rembg, src_path: Path, out_path: Path) -> Image.Image:
    img = Image.open(src_path).convert("RGB")
    if img.mode == "RGB":
        rgba = rembg(img)
    else:
        rgba = img.convert("RGBA")
    # Crop tightly around alpha bbox with modest padding, centered on square canvas
    bbox = rgba.getbbox()
    if bbox:
        crop = rgba.crop(bbox)
        w, h = crop.size
        side = int(max(w, h) * 1.12)
        canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
        canvas.paste(crop, ((side - w) // 2, (side - h) // 2), crop)
        rgba = canvas
    rgba.thumbnail((1024, 1024), Image.LANCZOS)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    rgba.save(out_path)
    return rgba


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--views-dir", required=True, help="Dir with front.png, back.png, left.png, right.png")
    ap.add_argument("--out-dir", required=True, help="Working output directory")
    ap.add_argument("--hy3d-dir", required=True, help="Path to cloned Tencent-Hunyuan/Hunyuan3D-2 repo")
    ap.add_argument("--steps", type=int, default=50)
    ap.add_argument("--octree", type=int, default=384)
    ap.add_argument("--max-faces", type=int, default=35000)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--skip-shape", action="store_true")
    args = ap.parse_args()

    sys.path.insert(0, args.hy3d_dir)
    from hy3dgen.rembg import BackgroundRemover
    from hy3dgen.shapegen import (
        DegenerateFaceRemover,
        FaceReducer,
        FloaterRemover,
        Hunyuan3DDiTFlowMatchingPipeline,
    )
    from hy3dgen.texgen import Hunyuan3DPaintPipeline
    import trimesh

    views_dir = Path(args.views_dir)
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    cutout_dir = out_dir / "views_cutout"

    log(f"CUDA available: {torch.cuda.is_available()} ({torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'cpu'})")
    views = {}
    need_rembg = [k for k in ("front", "left", "right", "back") if not (cutout_dir / f"{k}.png").exists()]
    if need_rembg:
        rembg = BackgroundRemover()
        for key in need_rembg:
            src = views_dir / f"{key}.png"
            if not src.exists():
                raise FileNotFoundError(f"Missing view: {src}")
            log(f"Removing background: {key} ({src.name})")
            prep_view(rembg, src, cutout_dir / f"{key}.png")
        del rembg
        gc.collect()
        torch.cuda.empty_cache()
    for key in ("front", "left", "right", "back"):
        views[key] = Image.open(cutout_dir / f"{key}.png").convert("RGBA")
        log(f"Loaded cutout view: {key} {views[key].size}")

    shape_path = out_dir / "agatha_shape.glb"
    if args.skip_shape and shape_path.exists():
        log(f"Reusing existing shape mesh: {shape_path}")
        mesh = trimesh.load(shape_path, force="mesh")
    else:
        t0 = time.time()
        log("Loading Hunyuan3D-2mv shape pipeline...")
        pipe_shape = Hunyuan3DDiTFlowMatchingPipeline.from_pretrained(
            "tencent/Hunyuan3D-2mv",
            subfolder="hunyuan3d-dit-v2-mv",
            variant="fp16",
            use_safetensors=True,
        )
        log(f"Generating multi-view mesh (steps={args.steps}, octree={args.octree})...")
        mesh = pipe_shape(
            image=views,
            num_inference_steps=args.steps,
            octree_resolution=args.octree,
            num_chunks=20000,
            generator=torch.manual_seed(args.seed),
            output_type="trimesh",
        )[0]
        log(f"Raw mesh: {len(mesh.vertices)} verts, {len(mesh.faces)} faces ({time.time() - t0:.1f}s)")
        mesh.export(str(out_dir / "agatha_raw.glb"))
        mesh = FloaterRemover()(mesh)
        mesh = DegenerateFaceRemover()(mesh)
        mesh = FaceReducer()(mesh, max_facenum=args.max_faces)
        log(f"Cleaned mesh: {len(mesh.vertices)} verts, {len(mesh.faces)} faces")
        mesh.export(str(shape_path))
        del pipe_shape
        gc.collect()
        torch.cuda.empty_cache()

    t1 = time.time()
    log("Loading Hunyuan3D-2 Paint texture pipeline...")
    pipe_tex = Hunyuan3DPaintPipeline.from_pretrained("tencent/Hunyuan3D-2")
    log("Synthesizing texture onto multi-view mesh...")
    tex_mesh = pipe_tex(mesh, image=views["front"])
    tex_path = out_dir / "agatha_textured.glb"
    tex_mesh.export(str(tex_path))
    log(f"Saved textured mesh: {tex_path} ({tex_path.stat().st_size / 1e6:.2f} MB, {time.time() - t1:.1f}s)")


if __name__ == "__main__":
    main()
