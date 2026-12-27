#!/usr/bin/env python3
"""GPU Stage 1+2 runner for Akila 3D via Agatha's method (Hunyuan3D-2mv + Paint + MIA v2 + verify_mixamo_glb).

Works automatically on both Colab L4 (24GB VRAM, 52GB RAM) and Colab T4 (15GB VRAM, 12GB RAM):
  - Reuses existing /content/agatha-venv, /content/Hunyuan3D-2, /content/Make-It-Animatable, and
    /content/hf-cache if already installed on a shared GPU host (avoiding redundant downloads).
  - Uses unmodified scripts/gen_agatha_3d.py on >=18GB VRAM hosts; on T4 (<=16GB VRAM / <=16GB RAM)
    splits Hunyuan3D-Paint into sequential delight + paint via paint_child_lowram.py to avoid RAM OOM.
  - Uses unmodified scripts/rig_agatha_mia.py (--no-fingers) and scripts/verify_mixamo_glb.py (--height 1.70).
  - Builds Akila's standalone held props (akila-sword.glb, akila-pipe.glb) + Cycles studio checks.
"""

import argparse
import fcntl
import os
import shutil
import subprocess
import time
from pathlib import Path

HY3D = Path("/content/Hunyuan3D-2")
MIA = Path("/content/Make-It-Animatable")
WORK = Path("/content/akila-3d-work")
OUT = Path("/content/akila-3d-out")
BLOCKOUT = Path("/content/Blockout")
SYNC_TMP = BLOCKOUT / "scripts/cast/akila/_sync_tmp"
VIEWS = SYNC_TMP / "views"


def pick_venv() -> Path:
    agatha_venv = Path("/content/agatha-venv")
    if (agatha_venv / "bin" / "python").exists():
        return agatha_venv
    return Path("/content/akila-venv")


def run(cmd: str, env=None, cwd=None, check=True) -> int:
    print(f"\n>>> [{time.strftime('%H:%M:%S')}] {cmd}", flush=True)
    p = subprocess.run(cmd, shell=True, env=env, cwd=cwd)
    if check and p.returncode != 0:
        raise RuntimeError(f"Command failed ({p.returncode}): {cmd}")
    return p.returncode


def find_cuda_home() -> str | None:
    """Return a CUDA 12.4 toolkit root matching torch==2.5.1+cu124."""
    for p in ("/content/cuda124", "/usr/local/cuda-12.4", "/usr/local/cuda"):
        nv = Path(p, "bin", "nvcc")
        if nv.exists():
            out = subprocess.run([str(nv), "--version"], capture_output=True, text=True).stdout
            if "release 12.4" in out:
                return p
    return None


def detect_low_ram() -> tuple[bool, float, float]:
    """Detect whether host is constrained like T4 (<=16GB RAM or <=18GB VRAM)."""
    ram_gb = 64.0
    try:
        for line in Path("/proc/meminfo").read_text().splitlines():
            if line.startswith("MemTotal:"):
                ram_gb = int(line.split()[1]) / (1024 * 1024)
                break
    except Exception:
        pass
    vram_gb = 24.0
    try:
        out = subprocess.run(
            ["nvidia-smi", "--query-gpu=memory.total", "--format=csv,noheader,nounits"],
            capture_output=True,
            text=True,
            check=True,
        ).stdout.strip().splitlines()[0]
        vram_gb = float(out) / 1024.0
    except Exception:
        pass
    return (ram_gb < 20.0 or vram_gb < 18.0), ram_gb, vram_gb


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--height", type=float, default=1.70)
    ap.add_argument("--steps", type=int, default=50)
    ap.add_argument("--octree", type=int, default=384)
    ap.add_argument("--max-faces", type=int, default=35000)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--skip-shape", action="store_true")
    ap.add_argument("--skip-gen", action="store_true")
    args = ap.parse_args()

    WORK.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)

    low_ram, ram_gb, vram_gb = detect_low_ram()
    venv = pick_venv()
    print(
        f"[akila-3d] Host RAM={ram_gb:.1f}GB VRAM={vram_gb:.1f}GB low_ram={low_ram} venv={venv}",
        flush=True,
    )

    env = os.environ.copy()
    env["PIP_NO_CACHE_DIR"] = "1"
    env["UV_CACHE_DIR"] = "/tmp/uv-cache"
    env["HF_HOME"] = "/content/hf-cache"
    env["TORCH_CUDA_ARCH_LIST"] = "7.5;8.6;8.9"
    env["MAX_JOBS"] = "2" if low_ram else "4"
    env["PYTORCH_CUDA_ALLOC_CONF"] = "expandable_segments:True"

    if not shutil.which("uv"):
        run("curl -LsSf https://astral.sh/uv/install.sh | env UV_INSTALL_DIR=/usr/local/bin sh", env=env)
        env["PATH"] = "/usr/local/bin:" + env.get("PATH", "")

    # 1. System deps (fast no-op if already installed on host)
    run(
        "apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends "
        "git-lfs build-essential ninja-build libgl1 libopengl0 libegl1 libxi6 libxkbcommon0 libxrender1 libsm6 libxext6 libgomp1",
        env=env,
    )

    # 2. CUDA 12.4 nvcc matching torch==2.5.1+cu124
    cuda_home = find_cuda_home()
    if not cuda_home:
        print("[setup] CUDA 12.4 nvcc not found; installing micromamba + cuda-nvcc 12.4...", flush=True)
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
    env["PATH"] = f"{cuda_home}/bin:{venv}/bin:" + env.get("PATH", "")
    env["LD_LIBRARY_PATH"] = f"{cuda_home}/lib:{cuda_home}/lib64:" + env.get("LD_LIBRARY_PATH", "")
    run("nvcc --version && nvidia-smi", env=env)

    # 3. Python 3.11 venv via uv (reusing existing shared venv if ready)
    if not (venv / "bin" / "python").exists():
        run(f"uv venv --seed --python 3.11 {venv}", env=env)

    py = str(venv / "bin" / "python")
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
        ort = "onnxruntime" if low_ram else "onnxruntime-gpu==1.20.1"
        run(
            f"{uv_pinned} 'bpy>=4.2,<4.4' trimesh rembg {ort} diffusers==0.31.0 transformers==4.46.3 "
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

    if run(f"{py} -c 'import custom_rasterizer'", env=env, check=False) != 0:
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

    # 6. Build standalone held props first (CPU-only, fast)
    run(
        f"{py} {BLOCKOUT / 'scripts/cast/akila/build_akila_props.py'} --out-dir {OUT}",
        env=env,
    )

    # 7. GPU inference (serialized on shared GPU hosts via flock to avoid VRAM OOM)
    shape_glb = WORK / "agatha_shape.glb"
    textured_glb = WORK / "agatha_textured.glb"
    rigged_fbx = WORK / "akila_mia.fbx"
    mixamo_glb = OUT / "akila_mixamo-v1.glb"

    lock_fd = open("/tmp/akila_gpu_pipeline.lock", "w")
    print("[akila-3d] Acquiring GPU lock /tmp/akila_gpu_pipeline.lock...", flush=True)
    fcntl.flock(lock_fd, fcntl.LOCK_EX)
    try:
        # Wait until at least 10GB VRAM is free on shared GPU hosts before loading Hunyuan3D
        for wait_i in range(60):
            try:
                free_mb = float(
                    subprocess.run(
                        ["nvidia-smi", "--query-gpu=memory.free", "--format=csv,noheader,nounits"],
                        capture_output=True,
                        text=True,
                        check=True,
                    ).stdout.strip().splitlines()[0]
                )
                if free_mb >= 10000:
                    print(f"[akila-3d] GPU VRAM free: {free_mb:.0f} MB — proceeding.", flush=True)
                    break
                print(f"[akila-3d] Waiting for GPU VRAM (currently {free_mb:.0f} MB free, try {wait_i+1}/60)...", flush=True)
                time.sleep(15)
            except Exception:
                break

        # 7a. Generate textured Akila 3D mesh via unmodified gen_agatha_3d.py
        if not (args.skip_gen and textured_glb.exists()):
            if not low_ram:
                skip_flag = "--skip-shape" if args.skip_shape else ""
                run(
                    f"{py} {BLOCKOUT / 'scripts/gen_agatha_3d.py'} "
                    f"--views-dir {VIEWS} --out-dir {WORK} --hy3d-dir {HY3D} "
                    f"--steps {args.steps} --octree {args.octree} --max-faces {args.max_faces} --seed {args.seed} {skip_flag}",
                    env=env,
                )
            else:
                # On 12GB-RAM T4: run gen_agatha_3d.py for shape if shape missing (it may exit during Paint on 12GB RAM,
                # leaving agatha_shape.glb & views_cutout/ intact), then finish Paint sequentially with paint_child_lowram.py!
                if not shape_glb.exists():
                    rc = run(
                        f"{py} {BLOCKOUT / 'scripts/gen_agatha_3d.py'} "
                        f"--views-dir {VIEWS} --out-dir {WORK} --hy3d-dir {HY3D} "
                        f"--steps {args.steps} --octree {args.octree} --max-faces {args.max_faces} --seed {args.seed}",
                        env=env,
                        check=False,
                    )
                    if rc != 0 and not shape_glb.exists():
                        raise RuntimeError(f"gen_agatha_3d.py failed before saving {shape_glb} (rc={rc})")
                if not textured_glb.exists():
                    delighted_png = WORK / "front_delighted.png"
                    front_cutout = WORK / "views_cutout/front.png"
                    if not delighted_png.exists():
                        run(
                            f"{py} {BLOCKOUT / 'scripts/cast/agatha/paint_child_lowram.py'} "
                            f"--step delight --hy3d-dir {HY3D} --front-cutout {front_cutout} --delighted-out {delighted_png}",
                            env=env,
                        )
                    run(
                        f"{py} {BLOCKOUT / 'scripts/cast/agatha/paint_child_lowram.py'} "
                        f"--step paint --hy3d-dir {HY3D} --front-cutout {front_cutout} --delighted-out {delighted_png} "
                        f"--shape-glb {shape_glb} --out-glb {textured_glb}",
                        env=env,
                    )

        # 7b. Rig with unmodified rig_agatha_mia.py (--no-fingers) -> Mixamo FBX (male y-bot fallback)
        fallback_tpl = BLOCKOUT / "vm-art/mocap/mixamo/characters/y-bot.fbx"
        if not fallback_tpl.exists():
            fallback_tpl = BLOCKOUT / "vm-art/mocap/mixamo/characters/x-bot.fbx"
        run(
            f"{py} {BLOCKOUT / 'scripts/rig_agatha_mia.py'} "
            f"--mia-dir {MIA} --input {textured_glb} --output-fbx {rigged_fbx} "
            f"--fallback-template {fallback_tpl} --no-fingers",
            env=env,
        )
    finally:
        fcntl.flock(lock_fd, fcntl.LOCK_UN)
        lock_fd.close()

    # 8. Render 4-view turntable preview of raw textured mesh
    run(
        f"{py} {BLOCKOUT / 'scripts/render_turntable.py'} "
        f"--glb {textured_glb} --out-dir {OUT / 'preview'}",
        env=env,
    )

    # 9. Verify & normalize Mixamo hierarchy, facing +Z, height 1.70m -> akila_mixamo-v1.glb
    run(
        f"{py} {BLOCKOUT / 'scripts/verify_mixamo_glb.py'} "
        f"--rigged {rigged_fbx} --textured {textured_glb} --out {mixamo_glb} --height {args.height}",
        env=env,
    )
    shutil.copy2(mixamo_glb, OUT / "akila_mixamo.glb")
    shutil.copy2(textured_glb, OUT / "akila_textured.glb")

    # 10. Render studio close-up & full-body checks via render_studio_checks.py
    run(
        f"{py} {BLOCKOUT / 'scripts/cast/agatha/render_studio_checks.py'} "
        f"--glb {mixamo_glb} --out-dir {OUT / 'studio_v1'} --samples 24",
        env=env,
    )

    shutil.rmtree("/tmp/uv-cache", ignore_errors=True)
    run(f"df -h / && ls -lh {OUT} {OUT / 'preview'} {OUT / 'studio_v1'}", env=env)
    print("=== AKILA 3D STAGE 1+2 COMPLETE ===", flush=True)


if __name__ == "__main__":
    main()
