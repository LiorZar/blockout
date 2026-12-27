#!/usr/bin/env python3
"""Low-RAM/low-VRAM split runner for Leaf image-to-3D (Hunyuan3D-2mv + Hunyuan3D-Paint) on Tesla T4.

Splits the pipeline into three separate Python subprocess steps so peak system RAM stays
~5-6 GB (safe on 12 GB T4 VMs) and CUDA VRAM stays well within 15 GB:
  --step shape    : rembg cutouts + Hunyuan3D-2mv multi-view shape -> leaf_shape.glb
  --step delight  : Light_Shadow_Remover on front cutout -> front_delighted.png
  --step paint    : xatlas UV + Multiview_Diffusion_Net + 2048x2048 bake -> leaf_textured.glb
"""

import argparse
import gc
import os
import sys
import time
from pathlib import Path

import huggingface_hub
import numpy as np
import torch
import trimesh
from PIL import Image


def log(msg: str) -> None:
    print(f"[leaf-3d {time.strftime('%H:%M:%S')}] {msg}", flush=True)


def prep_view(rembg, src_path: Path, out_path: Path) -> Image.Image:
    img = Image.open(src_path).convert("RGB")
    rgba = rembg(img)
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


def recenter_image(image: Image.Image, border_ratio: float = 0.2) -> Image.Image:
    if image.mode == "RGB":
        return image
    if image.mode == "L":
        return image.convert("RGB")
    alpha = np.array(image)[:, :, 3]
    nz = np.argwhere(alpha > 0)
    if nz.size == 0:
        raise ValueError("Image is fully transparent")
    min_r, min_c = nz.min(axis=0)
    max_r, max_c = nz.max(axis=0)
    cropped = image.crop((min_c, min_r, max_c + 1, max_r + 1))
    w, h = cropped.size
    bw, bh = int(w * border_ratio), int(h * border_ratio)
    nw, nh = w + 2 * bw, h + 2 * bh
    sq = max(nw, nh)
    canvas = Image.new("RGBA", (sq, sq), (255, 255, 255, 0))
    canvas.paste(cropped, ((sq - nw) // 2 + bw, (sq - nh) // 2 + bh))
    return canvas


def resolve_paint_models(subfolder: str = "hunyuan3d-paint-v2-0-turbo") -> tuple[str, str]:
    delight_root = huggingface_hub.snapshot_download(
        repo_id="tencent/Hunyuan3D-2",
        allow_patterns=["hunyuan3d-delight-v2-0/*"],
    )
    mv_root = huggingface_hub.snapshot_download(
        repo_id="tencent/Hunyuan3D-2",
        allow_patterns=[f"{subfolder}/*"],
    )
    return os.path.join(delight_root, "hunyuan3d-delight-v2-0"), os.path.join(mv_root, subfolder)


def step_shape(args) -> None:
    sys.path.insert(0, args.hy3d_dir)
    from hy3dgen.rembg import BackgroundRemover
    from hy3dgen.shapegen import (
        DegenerateFaceRemover,
        FaceReducer,
        FloaterRemover,
        Hunyuan3DDiTFlowMatchingPipeline,
    )

    views_dir = Path(args.views_dir)
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    cutout_dir = out_dir / "views_cutout"

    log(f"CUDA available: {torch.cuda.is_available()} ({torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'cpu'})")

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

    views = {}
    for key in ("front", "left", "right", "back"):
        views[key] = Image.open(cutout_dir / f"{key}.png").convert("RGBA")
        log(f"Loaded cutout view: {key} {views[key].size}")

    t0 = time.time()
    log("Loading Hunyuan3D-2mv shape pipeline...")
    pipe_shape = Hunyuan3DDiTFlowMatchingPipeline.from_pretrained(
        "tencent/Hunyuan3D-2mv",
        subfolder="hunyuan3d-dit-v2-mv",
        variant="fp16",
        use_safetensors=True,
    )
    log(f"Generating multi-view mesh (steps={args.steps}, octree={args.octree}, seed={args.seed})...")
    mesh = pipe_shape(
        image=views,
        num_inference_steps=args.steps,
        octree_resolution=args.octree,
        num_chunks=args.num_chunks,
        generator=torch.manual_seed(args.seed),
        output_type="trimesh",
    )[0]
    log(f"Raw mesh: {len(mesh.vertices)} verts, {len(mesh.faces)} faces ({time.time() - t0:.1f}s)")
    mesh.export(str(out_dir / "leaf_raw.glb"))
    mesh = FloaterRemover()(mesh)
    mesh = DegenerateFaceRemover()(mesh)
    mesh = FaceReducer()(mesh, max_facenum=args.max_faces)
    log(f"Cleaned mesh: {len(mesh.vertices)} verts, {len(mesh.faces)} faces")
    shape_path = out_dir / "leaf_shape.glb"
    mesh.export(str(shape_path))
    log(f"Saved shape mesh: {shape_path} ({shape_path.stat().st_size / 1e6:.2f} MB)")


def step_delight(args) -> None:
    sys.path.insert(0, args.hy3d_dir)
    from hy3dgen.texgen.pipelines import Hunyuan3DTexGenConfig
    from hy3dgen.texgen.utils.dehighlight_utils import Light_Shadow_Remover

    out_dir = Path(args.out_dir)
    front_cutout = out_dir / "views_cutout/front.png"
    delighted_out = out_dir / "front_delighted.png"

    delight_path, mv_path = resolve_paint_models(args.subfolder)
    cfg = Hunyuan3DTexGenConfig(delight_path, mv_path, args.subfolder)
    img = Image.open(front_cutout).convert("RGBA")
    img = recenter_image(img)
    log(f"Loading Light_Shadow_Remover from {delight_path}...")
    delight = Light_Shadow_Remover(cfg)
    with torch.no_grad():
        out_img = delight(img)
    delighted_out.parent.mkdir(parents=True, exist_ok=True)
    out_img.save(delighted_out)
    log(f"Saved delighted front image: {delighted_out} ({out_img.size})")


def step_paint(args) -> None:
    sys.path.insert(0, args.hy3d_dir)
    from hy3dgen.texgen.differentiable_renderer.mesh_render import MeshRender
    from hy3dgen.texgen.pipelines import Hunyuan3DTexGenConfig
    from hy3dgen.texgen.utils.multiview_utils import Multiview_Diffusion_Net
    from hy3dgen.texgen.utils.uv_warp_utils import mesh_uv_wrap

    t0 = time.time()
    out_dir = Path(args.out_dir)
    shape_glb = out_dir / "leaf_shape.glb"
    delighted_png = out_dir / "front_delighted.png"
    out_glb = out_dir / "leaf_textured.glb"

    delight_path, mv_path = resolve_paint_models(args.subfolder)
    cfg = Hunyuan3DTexGenConfig(delight_path, mv_path, args.subfolder)

    log(f"Loading shape mesh: {shape_glb}")
    mesh = trimesh.load(shape_glb, force="mesh")
    log("Wrapping UVs (xatlas)...")
    mesh = mesh_uv_wrap(mesh)

    render = MeshRender(default_resolution=cfg.render_size, texture_size=cfg.texture_size)
    render.load_mesh(mesh)

    elevs = cfg.candidate_camera_elevs
    azims = cfg.candidate_camera_azims
    weights = cfg.candidate_view_weights

    log("Rendering normal & position multiview maps...")
    normal_maps = [render.render_normal(e, a, use_abs_coor=True, return_type="pl") for e, a in zip(elevs, azims)]
    pos_maps = [render.render_position(e, a, return_type="pl") for e, a in zip(elevs, azims)]

    camera_info = [
        (((a // 30) + 9) % 12) // {-20: 1, 0: 1, 20: 1, -90: 3, 90: 3}[e]
        + {-20: 0, 0: 12, 20: 24, -90: 36, 90: 40}[e]
        for a, e in zip(azims, elevs)
    ]

    delighted = Image.open(delighted_png).convert("RGB")
    log(f"Loading Multiview_Diffusion_Net from {mv_path}...")
    torch.cuda.empty_cache()
    mv_net = Multiview_Diffusion_Net(cfg)
    with torch.no_grad():
        multiviews = mv_net([delighted], normal_maps + pos_maps, camera_info)

    del mv_net
    gc.collect()
    torch.cuda.empty_cache()

    log("Baking multiviews into 2048x2048 texture...")
    proj_tex, proj_cos = [], []
    for view, e, a, w in zip(multiviews, elevs, azims, weights):
        v_hi = view.resize((cfg.render_size, cfg.render_size))
        t_img, cos_map, _ = render.back_project(v_hi, e, a)
        proj_tex.append(t_img)
        proj_cos.append(w * (cos_map ** cfg.bake_exp))

    texture, trust = render.fast_bake_texture(proj_tex, proj_cos)
    mask_np = ((trust > 1e-8).squeeze(-1).cpu().numpy() * 255).astype(np.uint8)
    tex_np = render.uv_inpaint(texture, mask_np)
    texture = torch.tensor(tex_np / 255.0).float().to(texture.device)
    render.set_texture(texture)
    tex_mesh = render.save_mesh()

    out_glb.parent.mkdir(parents=True, exist_ok=True)
    tex_mesh.export(str(out_glb))
    log(f"Saved textured mesh: {out_glb} ({out_glb.stat().st_size / 1e6:.2f} MB, {time.time() - t0:.1f}s)")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--step", required=True, choices=["shape", "delight", "paint"])
    ap.add_argument("--hy3d-dir", required=True)
    ap.add_argument("--views-dir", default="")
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--steps", type=int, default=50)
    ap.add_argument("--octree", type=int, default=384)
    ap.add_argument("--num-chunks", type=int, default=15000)
    ap.add_argument("--max-faces", type=int, default=35000)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--subfolder", default="hunyuan3d-paint-v2-0-turbo")
    args = ap.parse_args()

    if args.step == "shape":
        step_shape(args)
    elif args.step == "delight":
        step_delight(args)
    else:
        step_paint(args)


if __name__ == "__main__":
    main()
