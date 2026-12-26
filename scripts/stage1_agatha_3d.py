#!/usr/bin/env python3
"""Stage 1 on GPU VM: set up Python 3.11 + Hunyuan3D-2mv/Paint + bpy, generate textured Agatha GLB, and clone MIA v2."""

import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

VENV = Path("/content/agatha-venv")
HY3D = Path("/content/Hunyuan3D-2")
MIA = Path("/content/Make-It-Animatable")
WORK = Path("/content/agatha-work")
VIEWS = Path("/content/Blockout/scripts/.agatha-views")


def run(cmd: str, env=None, cwd=None, check=True) -> int:
    print(f"\n>>> [{time.strftime('%H:%M:%S')}] {cmd}", flush=True)
    p = subprocess.run(cmd, shell=True, env=env, cwd=cwd)
    if check and p.returncode != 0:
        raise RuntimeError(f"Command failed ({p.returncode}): {cmd}")
    return p.returncode


def find_cuda_home() -> str | None:
    for p in ("/usr/local/cuda", "/usr/local/cuda-12.4", "/usr/local/cuda-12.6", "/usr/local/cuda-12.1", "/usr/local/cuda-12"):
        if Path(p, "bin", "nvcc").exists():
            return p
    nvcc = shutil.which("nvcc")
    if nvcc:
        return str(Path(nvcc).resolve().parent.parent)
    return None


def main() -> None:
    WORK.mkdir(parents=True, exist_ok=True)
    env = os.environ.copy()
    env["PIP_NO_CACHE_DIR"] = "1"
    env["UV_CACHE_DIR"] = "/tmp/uv-cache"
    env["HF_HOME"] = "/content/hf-cache"
    env["TORCH_CUDA_ARCH_LIST"] = "8.6;8.9"

    # 1. System deps for headless Blender/OpenGL/pymeshlab/compiling extensions
    run(
        "apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends "
        "git-lfs build-essential ninja-build libgl1 libopengl0 libegl1 libxi6 libxkbcommon0 libxrender1 libsm6 libxext6 libgomp1",
        env=env,
    )

    # Check or install CUDA nvcc (needed for custom_rasterizer in Hunyuan3D-Paint)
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
    run("nvcc --version", env=env)

    # 2. Python 3.11 venv via uv (--seed ensures pip/setuptools/wheel exist for C++ ext builds)
    if not (VENV / "bin" / "python").exists():
        run(f"uv venv --seed --python 3.11 {VENV}", env=env)

    py = str(VENV / "bin" / "python")
    uv_pip = f"uv pip install --python {py} --no-cache"

    # Keep PyTorch strictly pinned to 2.5.1+cu124 so it matches cuda124 nvcc and prebuilt pytorch3d.
    if run(f"{py} -c 'import torch; assert torch.__version__.startswith(\"2.5.1\") and torch.version.cuda == \"12.4\"'", env=env, check=False) != 0:
        run(
            f"{uv_pip} --reinstall torch==2.5.1 torchvision==0.20.1 torchaudio==2.5.1 "
            "--index-url https://download.pytorch.org/whl/cu124",
            env=env,
        )

    constraints = WORK / "constraints.txt"
    constraints.write_text("torch==2.5.1+cu124\ntorchvision==0.20.1+cu124\ntorchaudio==2.5.1+cu124\nnumpy<2\n")
    uv_pinned = f"{uv_pip} -c {constraints} --extra-index-url https://download.pytorch.org/whl/cu124"

    # Keep numpy<2 for bpy/pymeshlab/pytorch3d ABI compatibility
    if run(f"{py} -c 'import numpy; assert int(numpy.__version__.split(\".\")[0]) < 2'", env=env, check=False) != 0:
        run(f"{uv_pinned} 'numpy<2'", env=env)

    # Install prebuilt pytorch3d + core ML & 3D stack
    if run(f"{py} -c 'import pytorch3d, bpy, diffusers, rembg, trimesh, timm, kornia, mcubes'", env=env, check=False) != 0:
        if run(f"{py} -c 'import pytorch3d'", env=env, check=False) != 0:
            run(
                f"{py} -m pip install --no-cache-dir --no-deps pytorch3d==0.7.8+pt2.5.1cu124 "
                "--extra-index-url https://miropsota.github.io/torch_packages_builder",
                env=env,
            )
            run(f"{uv_pinned} fvcore iopath", env=env)
        run(
            f"{uv_pinned} 'bpy>=4.2,<4.4' trimesh rembg onnxruntime-gpu==1.20.1 diffusers==0.31.0 transformers==4.46.3 "
            "accelerate safetensors einops omegaconf opencv-python-headless imageio scikit-image "
            "pymeshlab xatlas scipy pygltflib huggingface_hub ninja pybind11 setuptools wheel timm kornia pymcubes",
            env=env,
        )

    # 3. Clone Hunyuan3D-2 & build custom_rasterizer + mesh_inpaint_processor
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

    # 4. Clone Make-It-Animatable (v2 branch) & inspect layout for stage 2
    if not MIA.exists():
        rc = run(f"git clone --depth 1 --branch v2 --recursive https://github.com/jasongzy/Make-It-Animatable.git {MIA}", env=env, check=False)
        if rc != 0:
            run(f"git clone --depth 1 --recursive https://github.com/jasongzy/Make-It-Animatable.git {MIA}", env=env)
    run(f"ls -la {MIA}", env=env)
    run(f"grep -n 'def ' {MIA}/app_v2.py | head -n 40", env=env, check=False)

    # 5. Generate textured Agatha 3D GLB from 4 views
    run(
        f"{py} /content/Blockout/scripts/gen_agatha_3d.py "
        f"--views-dir {VIEWS} --out-dir {WORK} --hy3d-dir {HY3D} --steps 50 --octree 384 --max-faces 35000",
        env=env,
    )

    # 6. Render 4-view turntable preview of the textured GLB
    run(
        f"{py} /content/Blockout/scripts/render_turntable.py "
        f"--glb {WORK / 'agatha_textured.glb'} --out-dir {WORK / 'preview'}",
        env=env,
    )

    # Clean uv cache to keep disk lean
    shutil.rmtree("/tmp/uv-cache", ignore_errors=True)
    run("df -h / && ls -lh /content/agatha-work /content/agatha-work/preview", env=env)
    print("=== STAGE 1 COMPLETE ===", flush=True)


if __name__ == "__main__":
    main()
