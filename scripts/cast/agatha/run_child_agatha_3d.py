#!/usr/bin/env python3
"""GPU runner for Job 2: Child Agatha (age 8, first_bout_staff, bare-handed) via crd's image-to-3D + MIA v2 pipeline.

Steps:
  1. Set up Python 3.11 + CUDA 12.4 nvcc + PyTorch 2.5.1+cu124 + pytorch3d + bpy + Hunyuan3D-2 + MIA v2
     (matches scripts/stage1_agatha_3d.py and scripts/stage2_rig_and_render.py).
  2. Run gen_agatha_3d.py (Hunyuan3D-2mv shape + Hunyuan3D-Paint texture) on child Agatha's 4 bare-handed views.
  3. Render 4-view turntable preview of raw textured mesh.
  4. Run rig_agatha_mia.py (--no-fingers) -> agatha_child_mia.fbx.
  5. Run verify_mixamo_glb.py (--height 1.22) -> agatha_child_mixamo.glb.
  6. Run render_studio_checks.py on agatha_child_mixamo.glb (bare-handed + with moonstone-staff.glb).
"""

import argparse
import os
import shutil
import subprocess
import time
from pathlib import Path

VENV = Path("/content/agatha-venv")
HY3D = Path("/content/Hunyuan3D-2")
MIA = Path("/content/Make-It-Animatable")
WORK = Path("/content/agatha-child-work")
OUT = Path("/content/agatha-child-out")
BLOCKOUT = Path("/content/Blockout")
VIEWS = BLOCKOUT / "scripts/cast/agatha/_sync_tmp/child_views"
STAFF = BLOCKOUT / "scripts/cast/agatha/_sync_tmp/moonstone-staff.glb"


def run(cmd: str, env=None, cwd=None, check=True) -> int:
    print(f"\n>>> [{time.strftime('%H:%M:%S')}] {cmd}", flush=True)
    p = subprocess.run(cmd, shell=True, env=env, cwd=cwd)
    if check and p.returncode != 0:
        raise RuntimeError(f"Command failed ({p.returncode}): {cmd}")
    return p.returncode


def find_cuda_home() -> str | None:
    """Return a CUDA 12.4 toolkit root matching torch==2.5.1+cu124 (ignore CUDA 13.x)."""
    candidates = [
        "/content/cuda124",
        "/usr/local/cuda-12.4",
        "/usr/local/cuda",
    ]
    for p in candidates:
        nv = Path(p, "bin", "nvcc")
        if nv.exists():
            out = subprocess.run([str(nv), "--version"], capture_output=True, text=True).stdout
            if "release 12.4" in out:
                return p
    return None


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--height", type=float, default=1.22)
    ap.add_argument("--steps", type=int, default=50)
    ap.add_argument("--octree", type=int, default=384)
    ap.add_argument("--max-faces", type=int, default=35000)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--skip-shape", action="store_true")
    ap.add_argument("--cuda-only", action="store_true", help="Skip CPU Cycles turntable/studio renders on T4 (do them on M6)")
    ap.add_argument("--views-dir", default=str(VIEWS))
    args = ap.parse_args()
    views_dir = Path(args.views_dir)

    WORK.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)

    env = os.environ.copy()
    env["PIP_NO_CACHE_DIR"] = "1"
    env["UV_CACHE_DIR"] = "/tmp/uv-cache"
    env["HF_HOME"] = "/content/hf-cache"
    # Support T4 (7.5), RTX 3090 (8.6), and L4 (8.9); cap parallel compile jobs for 12GB RAM T4
    env["TORCH_CUDA_ARCH_LIST"] = "7.5;8.6;8.9"
    env["MAX_JOBS"] = "2"
    env["PYTORCH_CUDA_ALLOC_CONF"] = "expandable_segments:True"

    # Ensure uv is installed
    if not shutil.which("uv"):
        run("curl -LsSf https://astral.sh/uv/install.sh | env UV_INSTALL_DIR=/usr/local/bin sh", env=env)
        env["PATH"] = "/usr/local/bin:" + env.get("PATH", "")

    # 1. System deps
    run(
        "apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends "
        "git-lfs build-essential ninja-build libgl1 libopengl0 libegl1 libxi6 libxkbcommon0 libxrender1 libsm6 libxext6 libgomp1",
        env=env,
    )

    # 2. CUDA nvcc
    cuda_home = find_cuda_home()
    if not cuda_home:
        print("[setup] nvcc not found; installing micromamba + cuda-nvcc 12.4...", flush=True)
        mm_bin = Path("/content/micromamba/bin/micromamba")
        if not mm_bin.exists():
            run(
                "mkdir -p /content/micromamba/bin && "
                "curl -fsSL https://micro.mamba.pm/api/micromamba/linux-64/latest | tar -xvj -C /content/micromamba/bin --strip-components=1 bin/micromamba",
                env=env,
            )
        cuda_prefix = Path("/content/cuda124")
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

    # 3. Python 3.11 venv via uv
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

    # 4. Clone Hunyuan3D-2 & build custom_rasterizer + mesh_processor
    if not HY3D.exists():
        run(f"git clone --depth 1 https://github.com/Tencent-Hunyuan/Hunyuan3D-2.git {HY3D}", env=env)

    if run(f"{py} -c 'import torch, custom_rasterizer'", env=env, check=False) != 0:
        run(
            f"{py} -m pip install --no-cache-dir --no-build-isolation .",
            env=env,
            cwd=str(HY3D / "hy3dgen" / "texgen" / "custom_rasterizer"),
        )
    diff_dir = HY3D / "hy3dgen" / "texgen" / "differentiable_renderer"
    if not list(diff_dir.glob("mesh_processor*.so")):
        run(f"{py} setup.py build_ext --inplace", env=env, cwd=str(diff_dir))

    # 5. Clone Make-It-Animatable (v2)
    if not MIA.exists():
        rc = run(f"git clone --depth 1 --branch v2 --recursive https://github.com/jasongzy/Make-It-Animatable.git {MIA}", env=env, check=False)
        if rc != 0:
            run(f"git clone --depth 1 --recursive https://github.com/jasongzy/Make-It-Animatable.git {MIA}", env=env)

    # 6. Generate textured child Agatha 3D mesh in 3 OOM-safe sequential subprocesses
    #    (shape -> delight -> paint; exact same Hunyuan3D-2mv + Hunyuan3D-Paint pipeline as gen_agatha_3d.py,
    #     safe on both 12GB-RAM T4 and 52GB-RAM L4!)
    shape_glb = WORK / "agatha_shape.glb"
    delighted_png = WORK / "front_delighted.png"
    front_cutout = WORK / "views_cutout/front.png"
    textured_glb = WORK / "agatha_textured.glb"
    if not shape_glb.exists():
        run(
            f"{py} {BLOCKOUT / 'scripts/cast/agatha/paint_child_lowram.py'} "
            f"--step shape --hy3d-dir {HY3D} --views-dir {views_dir} --out-dir {WORK} "
            f"--steps {args.steps} --octree {args.octree} --max-faces {args.max_faces} --seed {args.seed}",
            env=env,
        )
    if not delighted_png.exists():
        run(
            f"{py} {BLOCKOUT / 'scripts/cast/agatha/paint_child_lowram.py'} "
            f"--step delight --hy3d-dir {HY3D} --front-cutout {front_cutout} --delighted-out {delighted_png}",
            env=env,
        )
    if not textured_glb.exists():
        run(
            f"{py} {BLOCKOUT / 'scripts/cast/agatha/paint_child_lowram.py'} "
            f"--step paint --hy3d-dir {HY3D} --front-cutout {front_cutout} --delighted-out {delighted_png} "
            f"--shape-glb {shape_glb} --out-glb {textured_glb}",
            env=env,
        )

    # 7. Render 4-view preview turntable of raw textured mesh (skipped in --cuda-only)
    if not args.cuda_only:
        run(
            f"{py} {BLOCKOUT / 'scripts/render_turntable.py'} "
            f"--glb {textured_glb} --out-dir {OUT / 'preview'}",
            env=env,
        )

    # 8. Rig with MIA v2 (--no-fingers) -> Mixamo FBX
    rigged_fbx = WORK / "agatha_child_mia.fbx"
    mixamo_glb = OUT / "agatha_child_mixamo.glb"
    fallback_tpl = BLOCKOUT / "vm-art/mocap/mixamo/characters/x-bot.fbx"
    run(
        f"{py} {BLOCKOUT / 'scripts/rig_agatha_mia.py'} "
        f"--mia-dir {MIA} --input {textured_glb} --output-fbx {rigged_fbx} "
        f"--fallback-template {fallback_tpl} --no-fingers",
        env=env,
    )

    # 9. Verify & normalize Mixamo hierarchy, facing +Z, height 1.22m -> agatha_child_mixamo.glb
    run(
        f"{py} {BLOCKOUT / 'scripts/verify_mixamo_glb.py'} "
        f"--rigged {rigged_fbx} --textured {textured_glb} --out {mixamo_glb} --height {args.height}",
        env=env,
    )

    # 10. Render Blender Cycles close-up & studio views (skipped in --cuda-only)
    if not args.cuda_only:
        staff_arg = f"--staff-glb {STAFF}" if STAFF.exists() else ""
        run(
            f"{py} {BLOCKOUT / 'scripts/cast/agatha/render_studio_checks.py'} "
            f"--glb {mixamo_glb} --out-dir {OUT / 'studio'} --samples 24 {staff_arg}",
            env=env,
        )

    shutil.copy2(textured_glb, OUT / "agatha_child_textured.glb")
    shutil.rmtree("/tmp/uv-cache", ignore_errors=True)
    run(f"ls -lh {OUT}", env=env)
    print("=== CHILD AGATHA GPU PIPELINE COMPLETE ===", flush=True)


if __name__ == "__main__":
    main()
