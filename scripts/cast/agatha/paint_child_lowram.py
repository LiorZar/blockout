#!/usr/bin/env python3
"""Ultra-low-RAM sequential runner for Hunyuan3D-2mv + Hunyuan3D-Paint on 12GB-RAM / 15GB-VRAM Tesla T4.

Splits EVERY memory-heavy phase into its own isolated Python subprocess so peak system RAM stays
well under ~5.5 GB (instead of spiking past 12 GB and crashing the Colab T4 VM):
  --step shape    : rembg cutouts + Hunyuan3D-2mv multi-view shape -> agatha_shape.glb
  --step delight  : Light_Shadow_Remover ONLY (with fp16 + attention/vae slicing) -> front_delighted.png
  --step uv       : xatlas UV wrap + normal/position renders -> shape_uv.glb + render_maps/*.png
  --step mv       : Multiview_Diffusion_Net ONLY (no MeshRender/xatlas in RAM!) -> mv_views/*.png
  --step bake     : MeshRender back_project + 2048x2048 fast_bake + uv_inpaint -> agatha_textured.glb
  --step paint    : Orchestrates uv -> mv -> bake in 3 separate subprocesses (drop-in compatible!).
"""

import argparse
import gc
import json
import os
import subprocess
import sys
import time
from pathlib import Path

import huggingface_hub
import numpy as np
import torch
import trimesh
from PIL import Image


def log(msg: str) -> None:
    ram_str = ""
    try:
        info = {}
        for line in Path("/proc/meminfo").read_text().splitlines():
            parts = line.split()
            if parts[0] in ("MemTotal:", "MemAvailable:", "SwapFree:"):
                info[parts[0]] = int(parts[1]) // 1024
        ram_str = f" [RAM avail={info.get('MemAvailable:',0)}/{info.get('MemTotal:',0)}MiB]"
    except Exception:
        pass
    print(f"[paint-lowram {time.strftime('%H:%M:%S')}]{ram_str} {msg}", flush=True)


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


def resolve_delight_model() -> str:
    root = huggingface_hub.snapshot_download(
        repo_id="tencent/Hunyuan3D-2",
        allow_patterns=["hunyuan3d-delight-v2-0/*"],
    )
    return os.path.join(root, "hunyuan3d-delight-v2-0")


def resolve_mv_model(subfolder: str = "hunyuan3d-paint-v2-0-turbo") -> str:
    root = huggingface_hub.snapshot_download(
        repo_id="tencent/Hunyuan3D-2",
        allow_patterns=[f"{subfolder}/*"],
        ignore_patterns=[
            f"{subfolder}/unet/diffusion_pytorch_model.bin",
            f"{subfolder}/image_encoder/*",
        ],
    )
    return os.path.join(root, subfolder)


_LOW_RAM_FROM_PRETRAINED = '''
    @staticmethod
    def from_pretrained(pretrained_model_name_or_path, **kwargs):
        import gc
        torch_dtype = kwargs.pop('torch_dtype', torch.float16)
        config_path = os.path.join(pretrained_model_name_or_path, 'config.json')
        st_path = os.path.join(pretrained_model_name_or_path, 'diffusion_pytorch_model.safetensors')
        bin_path = os.path.join(pretrained_model_name_or_path, 'diffusion_pytorch_model.bin')
        with open(config_path, 'r', encoding='utf-8') as file:
            config = json.load(file)
        device = 'cuda:0' if torch.cuda.is_available() else 'cpu'
        print(f'[low-ram-unet] Building UNet2p5DConditionModel on meta -> {device} ({torch_dtype})...', flush=True)
        with torch.device('meta'):
            unet = UNet2DConditionModel(**config)
            unet = UNet2p5DConditionModel(unet)
        expected_keys = set(unet.state_dict().keys())
        if os.path.exists(st_path):
            from safetensors.torch import load_file
            print(f'[low-ram-unet] Streaming {os.path.basename(st_path)} straight to {device}...', flush=True)
            raw_st = load_file(st_path, device=device)
            unet_ckpt = {}
            dropped = 0
            for k in list(raw_st.keys()):
                v = raw_st.pop(k)
                if k not in expected_keys:
                    dropped += 1
                    continue
                if torch_dtype is not None and v.dtype != torch_dtype:
                    v = v.to(dtype=torch_dtype)
                unet_ckpt[k] = v
            del raw_st
            if dropped:
                print(f'[low-ram-unet] Dropped {dropped} unused extra keys (e.g. IP-adapter)', flush=True)
        else:
            print(f'[low-ram-unet] Loading {os.path.basename(bin_path)} via mmap -> {device}...', flush=True)
            raw = torch.load(bin_path, map_location='cpu', weights_only=True, mmap=True)
            unet_ckpt = {}
            for k in list(raw.keys()):
                v = raw.pop(k)
                if k not in expected_keys:
                    continue
                unet_ckpt[k] = v.to(device=device, dtype=torch_dtype)
            del raw
            gc.collect()
        missing, unexpected = unet.load_state_dict(unet_ckpt, strict=False, assign=True)
        if missing or unexpected:
            raise RuntimeError(f'UNet state_dict mismatch: missing={missing[:10]}, unexpected={unexpected[:10]}')
        del unet_ckpt
        gc.collect()
        for n, b in unet.named_buffers():
            if b.device.type == 'meta':
                raise RuntimeError(f'Unmaterialized meta buffer after load: {n}')
        print(f'[low-ram-unet] Loaded UNet2p5DConditionModel cleanly onto {device}!', flush=True)
        return unet
'''


def _patch_modules_file(src_path: Path, dst_path: Path) -> None:
    """Rewrite UNet2p5DConditionModel.from_pretrained to use meta-device + fp16 safetensors straight to CUDA."""
    txt = src_path.read_text(encoding="utf-8")
    if "[low-ram-unet] Dropped" in txt:
        if src_path != dst_path:
            dst_path.write_text(txt, encoding="utf-8")
        return
    marker = "    @staticmethod\n    def from_pretrained(pretrained_model_name_or_path, **kwargs):"
    end_marker = "\n    def init_condition(self):"
    i0 = txt.find(marker)
    i1 = txt.find(end_marker, i0)
    if i0 < 0 or i1 < 0:
        raise RuntimeError(f"Could not find UNet2p5DConditionModel.from_pretrained in {src_path}")
    patched = txt[:i0] + _LOW_RAM_FROM_PRETRAINED.lstrip("\n") + "\n" + txt[i1:]
    dst_path.parent.mkdir(parents=True, exist_ok=True)
    dst_path.write_text(patched, encoding="utf-8")


def prepare_lowram_mv_dir(hy3d_dir: str, mv_path: str) -> str:
    """Patch HunyuanPaint's UNet loader (0 GB CPU RAM via meta + fp16 safetensors straight to GPU)."""
    import shutil
    # Clear diffusers dynamic module cache so updated modules.py is always reloaded
    hf_home = Path(os.environ.get("HF_HOME", str(Path.home() / ".cache/huggingface")))
    shutil.rmtree(hf_home / "modules/diffusers_modules/local", ignore_errors=True)

    hy3d_mod = Path(hy3d_dir) / "hy3dgen/texgen/hunyuanpaint/unet/modules.py"
    if hy3d_mod.exists():
        _patch_modules_file(hy3d_mod, hy3d_mod)
        log(f"Patched {hy3d_mod} for meta + fp16 safetensors -> CUDA loading")

    # Also build lightweight symlink wrapper dir so HF cache blobs stay untouched and image_encoder is omitted
    wrapper = Path("/tmp/mv_model_patched")
    if wrapper.exists():
        import shutil
        shutil.rmtree(wrapper)
    wrapper.mkdir(parents=True, exist_ok=True)
    src_root = Path(mv_path)
    for item in src_root.iterdir():
        if item.name in ("image_encoder", "unet", "model_index.json"):
            continue
        os.symlink(item.resolve(), wrapper / item.name)

    mi = json.loads((src_root / "model_index.json").read_text(encoding="utf-8"))
    mi.pop("image_encoder", None)
    (wrapper / "model_index.json").write_text(json.dumps(mi, indent=2), encoding="utf-8")

    unet_dst = wrapper / "unet"
    unet_dst.mkdir(parents=True, exist_ok=True)
    for item in (src_root / "unet").iterdir():
        if item.name in ("modules.py", "diffusion_pytorch_model.bin"):
            continue
        os.symlink(item.resolve(), unet_dst / item.name)
    src_mod = src_root / "unet/modules.py"
    if src_mod.exists():
        _patch_modules_file(src_mod, unet_dst / "modules.py")
    return str(wrapper)


def patch_diffusers_low_mem() -> None:
    """Force low_cpu_mem_usage=True and fp16 on diffusers from_pretrained so 12GB RAM T4 never OOMs."""
    import diffusers

    orig_pipe = diffusers.DiffusionPipeline.from_pretrained.__func__

    @classmethod
    def safe_from_pretrained(cls, pretrained_model_name_or_path, *args, **kwargs):
        kwargs.setdefault("low_cpu_mem_usage", True)
        if "torch_dtype" not in kwargs or kwargs["torch_dtype"] is None:
            kwargs["torch_dtype"] = torch.float16
        log(f"diffusers {cls.__name__}.from_pretrained(low_cpu_mem_usage={kwargs['low_cpu_mem_usage']}, dtype={kwargs['torch_dtype']})")
        pipe = orig_pipe(cls, pretrained_model_name_or_path, *args, **kwargs)
        for fn_name in ("enable_attention_slicing", "enable_vae_slicing"):
            fn = getattr(pipe, fn_name, None)
            if callable(fn):
                try:
                    fn()
                except Exception:
                    pass
        return pipe

    diffusers.DiffusionPipeline.from_pretrained = safe_from_pretrained


def prep_view(rembg, src_path: Path, out_path: Path) -> Image.Image:
    img = Image.open(src_path).convert("RGB")
    rgba = rembg(img) if img.mode == "RGB" else img.convert("RGBA")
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


def step_shape(args) -> None:
    """Subprocess 1: Background removal + Hunyuan3D-2mv multi-view shape generation."""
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
    del pipe_shape
    gc.collect()
    torch.cuda.empty_cache()

    mesh = FloaterRemover()(mesh)
    mesh = DegenerateFaceRemover()(mesh)
    mesh = FaceReducer()(mesh, max_facenum=args.max_faces)
    log(f"Cleaned mesh: {len(mesh.vertices)} verts, {len(mesh.faces)} faces")
    shape_path = out_dir / "agatha_shape.glb"
    mesh.export(str(shape_path))
    log(f"Saved shape mesh: {shape_path} ({shape_path.stat().st_size / 1e6:.2f} MB)")


def step_delight(args) -> None:
    """Subprocess 2: Light_Shadow_Remover ONLY (with fp16 + low_cpu_mem_usage)."""
    sys.path.insert(0, args.hy3d_dir)
    patch_diffusers_low_mem()
    from hy3dgen.texgen.pipelines import Hunyuan3DTexGenConfig
    from hy3dgen.texgen.utils.dehighlight_utils import Light_Shadow_Remover

    delight_path = resolve_delight_model()
    cfg = Hunyuan3DTexGenConfig(delight_path, delight_path, args.subfolder)
    img = Image.open(args.front_cutout).convert("RGBA")
    img = recenter_image(img)
    log(f"Loading Light_Shadow_Remover from {delight_path}...")
    delight = Light_Shadow_Remover(cfg)
    log("Running Light_Shadow_Remover inference...")
    with torch.no_grad():
        out_img = delight(img)
    Path(args.delighted_out).parent.mkdir(parents=True, exist_ok=True)
    out_img.save(args.delighted_out)
    log(f"Saved delighted front image: {args.delighted_out} ({out_img.size})")


def step_uv(args) -> None:
    """Subprocess 3a: xatlas UV wrap + render normal & position multiview maps to disk (no diffusion in RAM)."""
    sys.path.insert(0, args.hy3d_dir)
    from hy3dgen.texgen.differentiable_renderer.mesh_render import MeshRender
    from hy3dgen.texgen.pipelines import Hunyuan3DTexGenConfig
    from hy3dgen.texgen.utils.uv_warp_utils import mesh_uv_wrap

    work_dir = Path(args.shape_glb).parent
    maps_dir = work_dir / "paint_maps"
    maps_dir.mkdir(parents=True, exist_ok=True)
    uv_npz = work_dir / "shape_uv.npz"

    cfg = Hunyuan3DTexGenConfig("/tmp", "/tmp", args.subfolder)
    log(f"Loading shape mesh for UV + normal/pos maps: {args.shape_glb}")
    mesh = trimesh.load(args.shape_glb, force="mesh")
    log("Wrapping UVs (xatlas)...")
    mesh = mesh_uv_wrap(mesh)
    uv = np.asarray(mesh.visual.uv, dtype=np.float32)
    np.savez(
        uv_npz,
        vertices=np.asarray(mesh.vertices, dtype=np.float32),
        faces=np.asarray(mesh.faces, dtype=np.int32),
        uv=uv,
    )
    log(f"Saved lossless UV mesh: {uv_npz} ({uv_npz.stat().st_size / 1e6:.2f} MB, uv={uv.shape})")

    render = MeshRender(default_resolution=cfg.render_size, texture_size=cfg.texture_size)
    render.load_mesh(mesh)

    elevs = list(cfg.candidate_camera_elevs)
    azims = list(cfg.candidate_camera_azims)
    weights = list(cfg.candidate_view_weights)

    log(f"Rendering {len(elevs)} normal & position multiview maps...")
    for i, (e, a) in enumerate(zip(elevs, azims)):
        nmap = render.render_normal(e, a, use_abs_coor=True, return_type="pl")
        pmap = render.render_position(e, a, return_type="pl")
        nmap.save(maps_dir / f"normal_{i:02d}.png")
        pmap.save(maps_dir / f"pos_{i:02d}.png")

    meta = {"elevs": elevs, "azims": azims, "weights": weights, "render_size": cfg.render_size, "texture_size": cfg.texture_size, "bake_exp": cfg.bake_exp}
    (maps_dir / "meta.json").write_text(json.dumps(meta, indent=2))
    log(f"Saved normal/pos maps + meta.json into {maps_dir}")


def step_mv(args) -> None:
    """Subprocess 3b: Multiview_Diffusion_Net ONLY (zero MeshRender / xatlas / trimesh in RAM!)."""
    sys.path.insert(0, args.hy3d_dir)
    patch_diffusers_low_mem()
    from hy3dgen.texgen.pipelines import Hunyuan3DTexGenConfig
    from hy3dgen.texgen.utils.multiview_utils import Multiview_Diffusion_Net

    work_dir = Path(args.shape_glb).parent
    maps_dir = work_dir / "paint_maps"
    mv_dir = work_dir / "paint_mv"
    mv_dir.mkdir(parents=True, exist_ok=True)
    meta = json.loads((maps_dir / "meta.json").read_text())
    elevs, azims = meta["elevs"], meta["azims"]

    normal_maps = [Image.open(maps_dir / f"normal_{i:02d}.png").convert("RGB") for i in range(len(elevs))]
    pos_maps = [Image.open(maps_dir / f"pos_{i:02d}.png").convert("RGB") for i in range(len(elevs))]
    delighted = Image.open(args.delighted_out).convert("RGB")

    camera_info = [
        (((a // 30) + 9) % 12) // {-20: 1, 0: 1, 20: 1, -90: 3, 90: 3}[e]
        + {-20: 0, 0: 12, 20: 24, -90: 36, 90: 40}[e]
        for a, e in zip(azims, elevs)
    ]

    mv_path = resolve_mv_model(args.subfolder)
    mv_patched = prepare_lowram_mv_dir(args.hy3d_dir, mv_path)
    cfg = Hunyuan3DTexGenConfig("/tmp", mv_patched, args.subfolder)
    log(f"Loading Multiview_Diffusion_Net from {mv_patched} (meta + fp16 safetensors -> CUDA)...")
    torch.cuda.empty_cache()
    mv_net = Multiview_Diffusion_Net(cfg)
    log("Running Multiview_Diffusion_Net inference...")
    with torch.no_grad():
        multiviews = mv_net([delighted], normal_maps + pos_maps, camera_info)

    for i, view in enumerate(multiviews):
        view.save(mv_dir / f"mv_{i:02d}.png")
    log(f"Saved {len(multiviews)} multiview PNGs into {mv_dir}")


def step_bake(args) -> None:
    """Subprocess 3c: Back-project saved multiview PNGs onto UV mesh + 2048x2048 bake + inpaint."""
    sys.path.insert(0, args.hy3d_dir)
    from hy3dgen.texgen.differentiable_renderer.mesh_render import MeshRender

    t0 = time.time()
    work_dir = Path(args.shape_glb).parent
    maps_dir = work_dir / "paint_maps"
    mv_dir = work_dir / "paint_mv"
    uv_npz = work_dir / "shape_uv.npz"
    meta = json.loads((maps_dir / "meta.json").read_text())
    elevs, azims, weights = meta["elevs"], meta["azims"], meta["weights"]
    render_size = int(meta["render_size"])
    texture_size = int(meta["texture_size"])
    bake_exp = float(meta["bake_exp"])

    log(f"Loading lossless UV mesh for baking: {uv_npz}")
    data = np.load(uv_npz)
    mesh = trimesh.Trimesh(
        vertices=data["vertices"],
        faces=data["faces"],
        visual=trimesh.visual.TextureVisuals(uv=data["uv"]),
        process=False,
    )
    render = MeshRender(default_resolution=render_size, texture_size=texture_size)
    render.load_mesh(mesh)

    multiviews = [Image.open(mv_dir / f"mv_{i:02d}.png").convert("RGB") for i in range(len(elevs))]
    log("Back-projecting multiviews into 2048x2048 texture...")
    proj_tex, proj_cos = [], []
    for view, e, a, w in zip(multiviews, elevs, azims, weights):
        v_hi = view.resize((render_size, render_size))
        t_img, cos_map, _ = render.back_project(v_hi, e, a)
        proj_tex.append(t_img)
        proj_cos.append(w * (cos_map ** bake_exp))

    texture, trust = render.fast_bake_texture(proj_tex, proj_cos)
    mask_np = ((trust > 1e-8).squeeze(-1).cpu().numpy() * 255).astype(np.uint8)
    tex_np = render.uv_inpaint(texture, mask_np)
    texture = torch.tensor(tex_np / 255.0).float().to(texture.device)
    render.set_texture(texture)
    tex_mesh = render.save_mesh()

    out_path = Path(args.out_glb)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tex_mesh.export(str(out_path))
    log(f"Saved textured mesh: {out_path} ({out_path.stat().st_size / 1e6:.2f} MB, {time.time() - t0:.1f}s)")


def step_paint_orchestrator(args) -> None:
    """Drop-in --step paint orchestrator: runs uv -> mv -> bake in 3 separate subprocesses!"""
    script = str(Path(__file__).resolve())
    py = sys.executable
    common = [
        "--hy3d-dir", args.hy3d_dir,
        "--front-cutout", args.front_cutout,
        "--delighted-out", args.delighted_out,
        "--shape-glb", args.shape_glb,
        "--out-glb", args.out_glb,
        "--subfolder", args.subfolder,
    ]
    for sub in ("uv", "mv", "bake"):
        log(f"=== paint sub-step: {sub} ===")
        subprocess.run([py, script, "--step", sub, *common], check=True)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--step", required=True, choices=["shape", "delight", "uv", "mv", "bake", "paint"])
    ap.add_argument("--hy3d-dir", required=True)
    ap.add_argument("--views-dir", default="")
    ap.add_argument("--out-dir", default="")
    ap.add_argument("--steps", type=int, default=50)
    ap.add_argument("--octree", type=int, default=384)
    ap.add_argument("--max-faces", type=int, default=35000)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--front-cutout", default="")
    ap.add_argument("--delighted-out", default="")
    ap.add_argument("--shape-glb", default="")
    ap.add_argument("--out-glb", default="")
    ap.add_argument("--subfolder", default="hunyuan3d-paint-v2-0-turbo")
    args = ap.parse_args()
    dispatch = {
        "shape": step_shape,
        "delight": step_delight,
        "uv": step_uv,
        "mv": step_mv,
        "bake": step_bake,
        "paint": step_paint_orchestrator,
    }
    dispatch[args.step](args)


if __name__ == "__main__":
    main()
