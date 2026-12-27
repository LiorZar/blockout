#!/usr/bin/env python3
"""GPU runner for Image-to-3D Rock (bare-handed practice_kite / default armor, 2.00 m)
using Agatha's exact method (gen_agatha_3d.py + rig_agatha_mia.py + verify_mixamo_glb.py).

Works cleanly on both Colab T4 (12 GB RAM / 15 GB VRAM, sequential low-RAM steps)
and Colab L4 (52 GB RAM / 24 GB VRAM). Politely waits for shared GPU VRAM to be
clear (< 1.5 GiB in use) before each GPU step so sibling seats on t4-1 never OOM.
"""

import argparse
import gc
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

BLOCKOUT = Path(__file__).resolve().parents[3]
SEAT_ROOT = BLOCKOUT.parent  # /content (or seat dir's /content)
VIEWS = BLOCKOUT / "scripts/cast/rock/_sync_tmp/rock_views"
WORK = SEAT_ROOT / "rock3d-work"
OUT = SEAT_ROOT / "rock3d-out"


def log(msg: str) -> None:
    print(f"[rock-3d {time.strftime('%H:%M:%S')}] {msg}", flush=True)


def run(cmd: str, env=None, cwd=None, check=True) -> int:
    print(f"\n>>> [{time.strftime('%H:%M:%S')}] {cmd}", flush=True)
    p = subprocess.run(cmd, shell=True, env=env, cwd=cwd)
    if check and p.returncode != 0:
        raise RuntimeError(f"Command failed ({p.returncode}): {cmd}")
    return p.returncode


def total_ram_gb() -> float:
    try:
        for line in Path("/proc/meminfo").read_text().splitlines():
            if line.startswith("MemTotal:"):
                return int(line.split()[1]) / (1024 * 1024)
    except Exception:
        pass
    return 16.0


def wait_for_free_gpu(max_used_mib: int = 1500, timeout_s: int = 900) -> None:
    """Wait politely until shared host GPU has < max_used_mib VRAM used."""
    t0 = time.time()
    logged = False
    while True:
        try:
            out = subprocess.check_output(
                ["nvidia-smi", "--query-gpu=memory.used,memory.total", "--format=csv,noheader,nounits"],
                text=True,
            ).strip()
            used, total = [int(x.strip()) for x in out.splitlines()[0].split(",")]
            if used <= max_used_mib:
                if logged:
                    log(f"GPU clear ({used}/{total} MiB used); proceeding.")
                return
            if not logged:
                log(f"GPU busy ({used}/{total} MiB used by sibling job); waiting politely...")
                logged = True
        except Exception:
            return
        if time.time() - t0 > timeout_s:
            log("Timed out waiting for GPU; proceeding anyway.")
            return
        time.sleep(10)


def find_existing_dir(candidates: list[Path], probe: str, fallback: Path) -> Path:
    for c in candidates:
        if (c / probe).exists():
            return c
    return fallback


def find_cuda_home() -> str | None:
    for p in ("/content/cuda124", str(SEAT_ROOT / "cuda124"), "/usr/local/cuda-12.4", "/usr/local/cuda"):
        nv = Path(p, "bin", "nvcc")
        if nv.exists():
            out = subprocess.run([str(nv), "--version"], capture_output=True, text=True).stdout
            if "release 12.4" in out:
                return p
    return None


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--height", type=float, default=2.00)
    ap.add_argument("--steps", type=int, default=50)
    ap.add_argument("--octree", type=int, default=384)
    ap.add_argument("--max-faces", type=int, default=35000)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--skip-shape", action="store_true")
    args = ap.parse_args()

    WORK.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)

    # Reuse existing host venv / repos / HF cache if sibling Agatha/Leaf run already installed them
    VENV = find_existing_dir(
        [Path("/content/agatha-venv"), Path("/content/rock3d-venv"), SEAT_ROOT / "agatha-venv"],
        "bin/python",
        SEAT_ROOT / "rock3d-venv",
    )
    HY3D = find_existing_dir(
        [Path("/content/Hunyuan3D-2"), SEAT_ROOT / "Hunyuan3D-2"],
        "hy3dgen/__init__.py",
        SEAT_ROOT / "Hunyuan3D-2",
    )
    MIA = find_existing_dir(
        [Path("/content/Make-It-Animatable"), SEAT_ROOT / "Make-It-Animatable"],
        "app_blender.py",
        SEAT_ROOT / "Make-It-Animatable",
    )
    HF_HOME = Path("/content/hf-cache") if Path("/content/hf-cache").exists() else (SEAT_ROOT / "hf-cache")

    ram_gb = total_ram_gb()
    low_ram = ram_gb < 24.0
    log(f"SEAT_ROOT={SEAT_ROOT} RAM={ram_gb:.1f}GB low_ram={low_ram} VENV={VENV} HY3D={HY3D} MIA={MIA} HF_HOME={HF_HOME}")

    env = os.environ.copy()
    env["PIP_NO_CACHE_DIR"] = "1"
    env["UV_CACHE_DIR"] = "/tmp/uv-cache"
    env["HF_HOME"] = str(HF_HOME)
    env["TORCH_CUDA_ARCH_LIST"] = "7.5;8.6;8.9"
    env["MAX_JOBS"] = "2" if low_ram else "4"
    env["PYTORCH_CUDA_ALLOC_CONF"] = "expandable_segments:True"

    if not shutil.which("uv"):
        run("curl -LsSf https://astral.sh/uv/install.sh | env UV_INSTALL_DIR=/usr/local/bin sh", env=env)
        env["PATH"] = "/usr/local/bin:" + env.get("PATH", "")

    # 1. System deps (fast no-op if already installed)
    if not Path("/usr/bin/ninja").exists() or not Path("/usr/lib/x86_64-linux-gnu/libGL.so.1").exists():
        run(
            "apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends "
            "git-lfs build-essential ninja-build libgl1 libopengl0 libegl1 libxi6 libxkbcommon0 libxrender1 libsm6 libxext6 libgomp1",
            env=env,
        )

    # 2. CUDA 12.4 nvcc
    cuda_home = find_cuda_home()
    if not cuda_home:
        log("CUDA 12.4 nvcc not found; installing micromamba + cuda-nvcc 12.4...")
        mm_bin = SEAT_ROOT / "micromamba/bin/micromamba"
        if not mm_bin.exists():
            run(
                f"mkdir -p {mm_bin.parent} && "
                f"curl -fsSL https://micro.mamba.pm/api/micromamba/linux-64/latest | tar -xvj -C {mm_bin.parent} --strip-components=1 bin/micromamba",
                env=env,
            )
        cuda_prefix = SEAT_ROOT / "cuda124"
        if not (cuda_prefix / "bin" / "nvcc").exists():
            run(
                f"{mm_bin} create -y -p {cuda_prefix} -c nvidia/label/cuda-12.4.1 -c conda-forge "
                "cuda-nvcc=12.4.131 cuda-cudart-dev=12.4.127 cuda-libraries-dev=12.4.1 libcusparse-dev=12.3.1.170",
                env=env,
            )
        cuda_home = str(cuda_prefix)

    env["CUDA_HOME"] = cuda_home
    env["PATH"] = f"{cuda_home}/bin:{VENV}/bin:" + env.get("PATH", "")
    env["LD_LIBRARY_PATH"] = f"{cuda_home}/lib:{cuda_home}/lib64:" + env.get("LD_LIBRARY_PATH", "")
    run("nvcc --version && nvidia-smi", env=env)

    # 3. Python 3.11 venv + packages
    if not (VENV / "bin" / "python").exists():
        run(f"uv venv --seed --python 3.11 {VENV}", env=env)

    py = str(VENV / "bin" / "python")
    uv_pip = f"uv pip install --python {py} --no-cache"

    if run(f"{py} -c 'import torch; assert torch.__version__.startswith(\"2.5.1\") and torch.version.cuda == \"12.4\"'", env=env, check=False) != 0:
        run(
            f"{uv_pip} --reinstall torch==2.5.1 torchvision==0.20.1 torchaudio==2.5.1 "
            "--index-url https://download.pytorch.org/whl/cu124",
            env=env,
        )

    constraints = WORK / "constraints.txt"
    constraints.write_text("torch==2.5.1+cu124\ntorchvision==0.20.1+cu124\ntorchaudio==2.5.1+cu124\nnumpy<2\n")
    uv_pinned = f"{uv_pip} -c {constraints} --extra-index-url https://download.pytorch.org/whl/cu124"

    if run(f"{py} -c 'import numpy; assert int(numpy.__version__.split(\".\")[0]) < 2'", env=env, check=False) != 0:
        run(f"{uv_pinned} 'numpy<2'", env=env)

    if run(f"{py} -c 'import pytorch3d, bpy, diffusers, rembg, trimesh, timm, kornia, mcubes'", env=env, check=False) != 0:
        if run(f"{py} -c 'import pytorch3d'", env=env, check=False) != 0:
            run(
                f"{py} -m pip install --no-cache-dir --no-deps pytorch3d==0.7.8+pt2.5.1cu124 "
                "--extra-index-url https://miropsota.github.io/torch_packages_builder",
                env=env,
            )
            run(f"{uv_pinned} fvcore iopath", env=env)
        run(
            f"{uv_pinned} 'bpy>=4.2,<4.4' trimesh rembg onnxruntime diffusers==0.31.0 transformers==4.46.3 "
            "accelerate safetensors einops omegaconf opencv-python-headless imageio scikit-image "
            "pymeshlab xatlas scipy pygltflib huggingface_hub ninja pybind11 setuptools wheel timm kornia pymcubes",
            env=env,
        )

    if run(f"{py} -c 'import torch_cluster, potpourri3d, shapely, matplotlib, plyfile'", env=env, check=False) != 0:
        run(
            f"{py} -m pip install --no-cache-dir --no-deps torch-cluster "
            "-f https://data.pyg.org/whl/torch-2.5.1+cu124.html",
            env=env,
        )
        run(f"{uv_pinned} matplotlib plyfile potpourri3d shapely rtree tqdm", env=env)

    # 4. Hunyuan3D-2 & custom extensions
    if not HY3D.exists():
        run(f"git clone --depth 1 https://github.com/Tencent-Hunyuan/Hunyuan3D-2.git {HY3D}", env=env)
    if run(f"{py} -c 'import custom_rasterizer'", env=env, check=False) != 0:
        run(
            f"{py} -m pip install --no-cache-dir --no-build-isolation .",
            env=env,
            cwd=str(HY3D / "hy3dgen" / "texgen" / "custom_rasterizer"),
        )
    diff_dir = HY3D / "hy3dgen" / "texgen" / "differentiable_renderer"
    if not list(diff_dir.glob("mesh_processor*.so")):
        run(f"{py} setup.py build_ext --inplace", env=env, cwd=str(diff_dir))

    # 5. Make-It-Animatable (v2)
    if not MIA.exists():
        rc = run(f"git clone --depth 1 --branch v2 --recursive https://github.com/jasongzy/Make-It-Animatable.git {MIA}", env=env, check=False)
        if rc != 0:
            run(f"git clone --depth 1 --recursive https://github.com/jasongzy/Make-It-Animatable.git {MIA}", env=env)

    # 6. Generate multi-view shape + texture!
    shape_glb = WORK / "agatha_shape.glb"
    textured_glb = WORK / "agatha_textured.glb"
    if not textured_glb.exists():
        if not low_ram:
            wait_for_free_gpu()
            skip_flag = "--skip-shape" if args.skip_shape else ""
            run(
                f"{py} {BLOCKOUT / 'scripts/gen_agatha_3d.py'} "
                f"--views-dir {VIEWS} --out-dir {WORK} --hy3d-dir {HY3D} "
                f"--steps {args.steps} --octree {args.octree} --max-faces {args.max_faces} --seed {args.seed} {skip_flag}",
                env=env,
            )
        else:
            # Low-RAM T4 path: run shape-only first (exits & releases all RAM), then delight, then paint!
            if not shape_glb.exists():
                wait_for_free_gpu()
                shape_code = f"""
import gc, sys, time
from pathlib import Path
import torch
from PIL import Image
sys.path.insert(0, r'{HY3D}')
sys.path.insert(0, r'{BLOCKOUT / "scripts"}')
from gen_agatha_3d import prep_view
from hy3dgen.rembg import BackgroundRemover
from hy3dgen.shapegen import DegenerateFaceRemover, FaceReducer, FloaterRemover, Hunyuan3DDiTFlowMatchingPipeline

views_dir = Path(r'{VIEWS}')
out_dir = Path(r'{WORK}')
cutout_dir = out_dir / 'views_cutout'
need = [k for k in ('front', 'left', 'right', 'back') if not (cutout_dir / f'{{k}}.png').exists()]
if need:
    rembg = BackgroundRemover()
    for k in need:
        print('[shape] rembg', k, flush=True)
        prep_view(rembg, views_dir / f'{{k}}.png', cutout_dir / f'{{k}}.png')
    del rembg; gc.collect(); torch.cuda.empty_cache()

views = {{k: Image.open(cutout_dir / f'{{k}}.png').convert('RGBA') for k in ('front', 'left', 'right', 'back')}}
t0 = time.time()
pipe = Hunyuan3DDiTFlowMatchingPipeline.from_pretrained(
    'tencent/Hunyuan3D-2mv', subfolder='hunyuan3d-dit-v2-mv', variant='fp16', use_safetensors=True
)
mesh = pipe(
    image=views, num_inference_steps={args.steps}, octree_resolution={args.octree},
    num_chunks=20000, generator=torch.manual_seed({args.seed}), output_type='trimesh'
)[0]
print(f'[shape] raw: {{len(mesh.vertices)}}v {{len(mesh.faces)}}f ({{time.time()-t0:.1f}}s)', flush=True)
mesh.export(str(out_dir / 'agatha_raw.glb'))
mesh = FloaterRemover()(mesh)
mesh = DegenerateFaceRemover()(mesh)
mesh = FaceReducer()(mesh, max_facenum={args.max_faces})
print(f'[shape] cleaned: {{len(mesh.vertices)}}v {{len(mesh.faces)}}f', flush=True)
mesh.export(str(out_dir / 'agatha_shape.glb'))
"""
                shape_script = WORK / "_run_shape_only.py"
                shape_script.write_text(shape_code, encoding="utf-8")
                run(f"{py} {shape_script}", env=env)

            delighted_png = WORK / "front_delighted.png"
            front_cutout = WORK / "views_cutout/front.png"
            if not delighted_png.exists():
                wait_for_free_gpu()
                run(
                    f"{py} {BLOCKOUT / 'scripts/cast/agatha/paint_child_lowram.py'} "
                    f"--step delight --hy3d-dir {HY3D} --front-cutout {front_cutout} --delighted-out {delighted_png}",
                    env=env,
                )
            wait_for_free_gpu()
            run(
                f"{py} {BLOCKOUT / 'scripts/cast/agatha/paint_child_lowram.py'} "
                f"--step paint --hy3d-dir {HY3D} --front-cutout {front_cutout} --delighted-out {delighted_png} "
                f"--shape-glb {shape_glb} --out-glb {textured_glb}",
                env=env,
            )

    # 7. Render 4-view turntable preview of raw textured mesh
    run(
        f"{py} {BLOCKOUT / 'scripts/render_turntable.py'} "
        f"--glb {textured_glb} --out-dir {OUT / 'preview'}",
        env=env,
    )

    # 8. Auto-rig via MIA v2 (--no-fingers, male y-bot.fbx fallback) -> rock_mia.fbx
    rigged_fbx = WORK / "rock_mia.fbx"
    mixamo_v1 = OUT / "rock_mixamo-v1.glb"
    fallback_tpl = BLOCKOUT / "vm-art/mocap/mixamo/characters/y-bot.fbx"
    if not rigged_fbx.exists():
        wait_for_free_gpu()
        run(
            f"{py} {BLOCKOUT / 'scripts/rig_agatha_mia.py'} "
            f"--mia-dir {MIA} --input {textured_glb} --output-fbx {rigged_fbx} "
            f"--fallback-template {fallback_tpl} --no-fingers",
            env=env,
        )

    # 9. Verify & normalize Mixamo hierarchy, facing +Z, height 2.00m -> rock_mixamo-v1.glb
    run(
        f"{py} {BLOCKOUT / 'scripts/verify_mixamo_glb.py'} "
        f"--rigged {rigged_fbx} --textured {textured_glb} --out {mixamo_v1} --height {args.height}",
        env=env,
    )

    shutil.copy2(textured_glb, OUT / "rock_textured.glb")

    # 10. Render Blender Cycles studio close-up & full-body checks of raw v1
    run(
        f"{py} {BLOCKOUT / 'scripts/cast/agatha/render_studio_checks.py'} "
        f"--glb {mixamo_v1} --out-dir {OUT / 'studio_v1'} --prefix v1_ --samples 24",
        env=env,
    )

    shutil.rmtree("/tmp/uv-cache", ignore_errors=True)
    run(f"df -h / && ls -lh {OUT} {OUT / 'preview'} {OUT / 'studio_v1'}", env=env)
    print("=== ROCK 3D STAGE 1+2 COMPLETE ===", flush=True)


if __name__ == "__main__":
    main()
