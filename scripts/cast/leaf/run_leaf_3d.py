#!/usr/bin/env python3
"""GPU orchestrator for Leaf image-to-3D + MIA v2 auto-rig + Blockout side-by-side comparison.

Runs on Colab T4 (fleet-t4-1, 15 GB VRAM, 12 GB RAM, isolation: none):
  - Reuses /content/agatha-venv, /content/Hunyuan3D-2, /content/Make-It-Animatable, and
    /content/hf-cache READ-ONLY if already present and healthy (never modifies them),
    otherwise installs isolated copies under /content/leaf3d-*.
  - Waits politely if another seat on the shared T4 is actively using >2500 MiB VRAM.
  - Runs shape, delight, paint, turntable, MIA v2 rig, verify_mixamo_glb, studio renders,
    and real Blockout side-by-side comparison (current procedural Leaf vs new leaf-3d)
    in separate subprocesses.
"""

import argparse
import os
import shutil
import subprocess
import time
from pathlib import Path

BLOCKOUT = Path("/content/Blockout")
SYNC_DIR = BLOCKOUT / "scripts/cast/leaf/_leaf3d_sync"
VIEWS_DIR = SYNC_DIR / "views"
CURRENT_LEAF = SYNC_DIR / "leaf-current.glb"
BUCKLER_GLB = SYNC_DIR / "leaf-buckler.glb"

WORK = Path("/content/leaf3d-work")
OUT = Path("/content/leaf3d-out")


def log(msg: str) -> None:
    print(f"[run-leaf3d {time.strftime('%H:%M:%S')}] {msg}", flush=True)


def run(cmd: str, env=None, cwd=None, check: bool = True) -> int:
    print(f"\n>>> [{time.strftime('%H:%M:%S')}] {cmd}", flush=True)
    p = subprocess.run(cmd, shell=True, env=env, cwd=cwd)
    if check and p.returncode != 0:
        raise RuntimeError(f"Command failed ({p.returncode}): {cmd}")
    return p.returncode


def wait_for_gpu_headroom(max_used_mib: int = 2500, timeout_s: int = 600) -> None:
    """Wait politely if another seat on the shared T4 is actively occupying VRAM."""
    deadline = time.time() + timeout_s
    while True:
        p = subprocess.run(
            "nvidia-smi --query-gpu=memory.used,memory.total --format=csv,noheader,nounits",
            shell=True,
            capture_output=True,
            text=True,
        )
        if p.returncode != 0:
            return
        line = p.stdout.strip().splitlines()[0]
        used, total = [int(x.strip()) for x in line.split(",")[:2]]
        if used <= max_used_mib:
            log(f"GPU ready: {used}/{total} MiB used")
            return
        if time.time() >= deadline:
            log(f"WARNING: GPU still at {used}/{total} MiB after {timeout_s}s; proceeding anyway.")
            return
        log(f"Shared GPU busy ({used}/{total} MiB used); waiting 15s...")
        time.sleep(15)


def find_cuda_home() -> str | None:
    for p in ("/content/cuda124", "/usr/local/cuda-12.4", "/usr/local/cuda"):
        nv = Path(p, "bin", "nvcc")
        if nv.exists():
            out = subprocess.run([str(nv), "--version"], capture_output=True, text=True).stdout
            if "release 12.4" in out:
                return p
    return None


def check_shared_env(env: dict[str, str]) -> tuple[Path, Path, Path] | None:
    """Check if shared /content/agatha-venv + Hunyuan3D-2 + Make-It-Animatable are ready (read-only)."""
    venv = Path("/content/agatha-venv")
    hy3d = Path("/content/Hunyuan3D-2")
    mia = Path("/content/Make-It-Animatable")
    py = venv / "bin/python"
    if not (py.exists() and hy3d.exists() and mia.exists()):
        return None
    diff_dir = hy3d / "hy3dgen/texgen/differentiable_renderer"
    if not list(diff_dir.glob("mesh_processor*.so")):
        return None
    check_imports = (
        "import torch, pytorch3d, bpy, diffusers, rembg, trimesh, timm, kornia, mcubes, "
        "custom_rasterizer, torch_cluster, potpourri3d, shapely, matplotlib, plyfile; "
        "assert torch.__version__.startswith('2.5.1') and torch.version.cuda == '12.4'"
    )
    if run(f"{py} -c \"{check_imports}\"", env=env, check=False) == 0:
        log("Reusing warm shared /content/agatha-venv, /content/Hunyuan3D-2, /content/Make-It-Animatable (read-only)!")
        return venv, hy3d, mia
    return None


def ensure_isolated_env(env: dict[str, str]) -> tuple[Path, Path, Path]:
    """Fallback: install isolated env under /content/leaf3d-* so we never touch another seat's dirs."""
    venv = Path("/content/leaf3d-venv")
    hy3d = Path("/content/leaf3d-hy3d")
    mia = Path("/content/leaf3d-mia")

    if not shutil.which("uv"):
        uv_dir = Path("/content/leaf3d-bin")
        uv_dir.mkdir(parents=True, exist_ok=True)
        if not (uv_dir / "uv").exists():
            run(f"curl -LsSf https://astral.sh/uv/install.sh | env UV_INSTALL_DIR={uv_dir} sh", env=env)
        env["PATH"] = f"{uv_dir}:" + env.get("PATH", "")

    run(
        "apt-get -o DPkg::Lock::Timeout=300 update -qq && "
        "DEBIAN_FRONTEND=noninteractive apt-get -o DPkg::Lock::Timeout=300 install -y -qq --no-install-recommends "
        "git-lfs build-essential ninja-build libgl1 libopengl0 libegl1 libxi6 libxkbcommon0 libxrender1 libsm6 libxext6 libgomp1",
        env=env,
    )

    cuda_home = find_cuda_home()
    if not cuda_home:
        mm_bin = Path("/content/leaf3d-micromamba/bin/micromamba")
        if not mm_bin.exists():
            run(
                "mkdir -p /content/leaf3d-micromamba/bin && "
                "curl -fsSL https://micro.mamba.pm/api/micromamba/linux-64/latest | "
                "tar -xvj -C /content/leaf3d-micromamba/bin --strip-components=1 bin/micromamba",
                env=env,
            )
        cuda_prefix = Path("/content/leaf3d-cuda124")
        if not (cuda_prefix / "bin/nvcc").exists():
            run(
                f"{mm_bin} create -y -p {cuda_prefix} -c nvidia/label/cuda-12.4.1 -c conda-forge "
                "cuda-nvcc=12.4.131 cuda-cudart-dev=12.4.127 cuda-libraries-dev=12.4.1 libcusparse-dev=12.3.1.170",
                env=env,
            )
        cuda_home = str(cuda_prefix)

    env["CUDA_HOME"] = cuda_home
    env["PATH"] = f"{cuda_home}/bin:{venv}/bin:" + env.get("PATH", "")
    env["LD_LIBRARY_PATH"] = f"{cuda_home}/lib:{cuda_home}/lib64:" + env.get("LD_LIBRARY_PATH", "")

    if not (venv / "bin/python").exists():
        run(f"uv venv --seed --python 3.11 {venv}", env=env)

    py = str(venv / "bin/python")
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

    if not hy3d.exists():
        run(f"git clone --depth 1 https://github.com/Tencent-Hunyuan/Hunyuan3D-2.git {hy3d}", env=env)
    if run(f"{py} -c 'import custom_rasterizer'", env=env, check=False) != 0:
        run(
            f"{py} -m pip install --no-cache-dir --no-build-isolation .",
            env=env,
            cwd=str(hy3d / "hy3dgen/texgen/custom_rasterizer"),
        )
    diff_dir = hy3d / "hy3dgen/texgen/differentiable_renderer"
    if not list(diff_dir.glob("mesh_processor*.so")):
        run(f"{py} setup.py build_ext --inplace", env=env, cwd=str(diff_dir))

    if not mia.exists():
        rc = run(f"git clone --depth 1 --branch v2 --recursive https://github.com/jasongzy/Make-It-Animatable.git {mia}", env=env, check=False)
        if rc != 0:
            run(f"git clone --depth 1 --recursive https://github.com/jasongzy/Make-It-Animatable.git {mia}", env=env)
    return venv, hy3d, mia


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--stage", choices=["1", "2", "all"], default="all")
    ap.add_argument("--height", type=float, default=1.65)
    ap.add_argument("--steps", type=int, default=50)
    ap.add_argument("--octree", type=int, default=384)
    ap.add_argument("--max-faces", type=int, default=35000)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--cuda-only", action="store_true", help="Skip CPU turntable and Playwright on T4 (do them on M6)")
    ap.add_argument("--views-dir", default=str(VIEWS_DIR))
    args = ap.parse_args()
    views_dir = Path(args.views_dir)

    WORK.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)

    env = os.environ.copy()
    env["PIP_NO_CACHE_DIR"] = "1"
    env["UV_CACHE_DIR"] = "/tmp/leaf3d-uv-cache"
    env["HF_HOME"] = "/content/hf-cache" if Path("/content/hf-cache").exists() else "/content/leaf3d-hf-cache"
    env["TORCH_CUDA_ARCH_LIST"] = "7.5;8.6;8.9"
    env["MAX_JOBS"] = str(min(max(os.cpu_count() or 2, 2), 6))
    env["PYTORCH_CUDA_ALLOC_CONF"] = "expandable_segments:True"

    run("nvidia-smi && free -h && df -h /", env=env)

    shared = check_shared_env(env)
    if shared is not None:
        venv, hy3d, mia = shared
    else:
        venv, hy3d, mia = ensure_isolated_env(env)

    py = str(venv / "bin/python")
    env["PATH"] = f"{venv}/bin:" + env.get("PATH", "")

    paint_script = BLOCKOUT / "scripts/cast/agatha/paint_child_lowram.py"
    shape_glb = WORK / "agatha_shape.glb"
    front_cutout = WORK / "views_cutout/front.png"
    delighted_png = WORK / "front_delighted.png"
    textured_glb = WORK / "leaf_textured.glb"
    rigged_fbx = WORK / "leaf_mia.fbx"
    mixamo_glb = OUT / "leaf.glb"

    if args.stage in ("1", "all"):
        # Log Hunyuan3D-2mv's exact view key order for sanity
        run(f"grep -n 'view_to_idx\\|front.*left\\|cond_view' {hy3d}/hy3dgen/shapegen/pipelines.py | head -n 25", env=env, check=False)

        if args.force or not shape_glb.exists():
            wait_for_gpu_headroom()
            run(
                f"{py} {paint_script} --step shape --hy3d-dir {hy3d} "
                f"--views-dir {views_dir} --out-dir {WORK} "
                f"--steps {args.steps} --octree {args.octree} --max-faces {args.max_faces} --seed {args.seed}",
                env=env,
            )

        if args.force or not delighted_png.exists():
            wait_for_gpu_headroom()
            run(
                f"{py} {paint_script} --step delight --hy3d-dir {hy3d} "
                f"--front-cutout {front_cutout} --delighted-out {delighted_png}",
                env=env,
            )

        if args.force or not textured_glb.exists():
            wait_for_gpu_headroom()
            run(
                f"{py} {paint_script} --step paint --hy3d-dir {hy3d} "
                f"--front-cutout {front_cutout} --delighted-out {delighted_png} "
                f"--shape-glb {shape_glb} --out-glb {textured_glb}",
                env=env,
            )

        # Render 4-view turntable preview of raw textured mesh (skipped in --cuda-only)
        if not args.cuda_only:
            run(
                f"{py} {BLOCKOUT / 'scripts/render_turntable.py'} "
                f"--glb {textured_glb} --out-dir {OUT / 'preview'}",
                env=env,
            )
        shutil.copy2(textured_glb, OUT / "leaf_textured.glb")
        shutil.copy2(delighted_png, OUT / "front_delighted.png")
        log("=== STAGE 1 COMPLETE ===")

    if args.stage in ("2", "all"):
        # Rig via MIA v2 (--no-fingers) -> Mixamo FBX
        fallback_tpl = BLOCKOUT / "vm-art/mocap/mixamo/characters/y-bot.fbx"
        if args.force or not rigged_fbx.exists():
            wait_for_gpu_headroom()
            run(
                f"{py} {BLOCKOUT / 'scripts/rig_agatha_mia.py'} "
                f"--mia-dir {mia} --input {textured_glb} --output-fbx {rigged_fbx} "
                f"--fallback-template {fallback_tpl} --no-fingers",
                env=env,
            )

        # Verify & normalize Mixamo hierarchy, facing +Z, height 1.65m, smooth normals, textures packed -> leaf.glb
        run(
            f"{py} {BLOCKOUT / 'scripts/verify_mixamo_glb.py'} "
            f"--rigged {rigged_fbx} --textured {textured_glb} --out {mixamo_glb} --height {args.height}",
            env=env,
        )

        if args.cuda_only:
            shutil.rmtree("/tmp/leaf3d-uv-cache", ignore_errors=True)
            run(f"ls -lh {OUT}", env=env)
            log("=== STAGE 2 (CUDA-ONLY) COMPLETE ===")
            return

        # Build Blockout if out/main/index.js is missing
        if not (BLOCKOUT / "out/main/index.js").exists():
            run("npm run build", env=env, cwd=str(BLOCKOUT))

        # Run real Blockout side-by-side comparison (current procedural Leaf vs new leaf-3d)
        cmp_out = OUT / "blockout"
        cmp_out.mkdir(parents=True, exist_ok=True)
        run_env = env.copy()
        run_env["BLOCKOUT_LEAF_CURRENT"] = str(CURRENT_LEAF)
        run_env["BLOCKOUT_LEAF_3D"] = str(mixamo_glb)
        run_env["BLOCKOUT_LEAF_BUCKLER"] = str(BUCKLER_GLB)
        run_env["BLOCKOUT_COMPARE_OUT"] = str(cmp_out)
        run_env["BLOCKOUT_MOCAP_SRC"] = str(BLOCKOUT / "vm-art/mocap/mixamo")
        run(
            "./node_modules/.bin/playwright test -c scripts/cast/leaf/playwright.compare.config.mjs",
            env=run_env,
            cwd=str(BLOCKOUT),
        )

        # Copy key comparison frames to OUT root for convenience
        for fname in (
            "compare-closeup.png",
            "compare-fullbody.png",
            "compare-back.png",
            "compare-walk.png",
            "compare-walk-front.png",
            "leaf3d-block-side.png",
            "leaf3d-block-front.png",
            "leaf3d-far.png",
            "compare-report.json",
        ):
            src_f = cmp_out / fname
            if src_f.exists():
                shutil.copy2(src_f, OUT / fname)

        shutil.rmtree("/tmp/leaf3d-uv-cache", ignore_errors=True)
        run(f"ls -lh {OUT} {OUT / 'preview'} && cat {OUT / 'compare-report.json'}", env=env)
        log("=== STAGE 2 COMPLETE ===")


if __name__ == "__main__":
    main()
