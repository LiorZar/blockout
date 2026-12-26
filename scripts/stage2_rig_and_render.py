#!/usr/bin/env python3
"""Stage 2 on GPU VM: Mixamo-rig Agatha via MIA v2, pack clean GLB, and render Blockout proof frames."""

import os
import subprocess
import time
from pathlib import Path

VENV = Path("/content/agatha-venv")
MIA = Path("/content/Make-It-Animatable")
WORK = Path("/content/agatha-work")
OUT = Path("/content/agatha-out")
BLOCKOUT = Path("/content/Blockout")


def run(cmd: str, env=None, cwd=None, check=True) -> int:
    print(f"\n>>> [{time.strftime('%H:%M:%S')}] {cmd}", flush=True)
    p = subprocess.run(cmd, shell=True, env=env, cwd=cwd)
    if check and p.returncode != 0:
        raise RuntimeError(f"Command failed ({p.returncode}): {cmd}")
    return p.returncode


def main() -> None:
    env = os.environ.copy()
    env["PIP_NO_CACHE_DIR"] = "1"
    env["UV_CACHE_DIR"] = "/tmp/uv-cache"
    env["HF_HOME"] = "/content/hf-cache"
    env["PATH"] = f"{VENV}/bin:" + env.get("PATH", "")

    py = str(VENV / "bin" / "python")
    constraints = WORK / "constraints.txt"
    uv_pinned = f"uv pip install --python {py} --no-cache -c {constraints} --extra-index-url https://download.pytorch.org/whl/cu124"

    # 1. Install remaining lightweight MIA v2 dependencies (strictly keeping torch 2.5.1+cu124 & numpy<2)
    if run(f"{py} -c 'import torch_cluster, potpourri3d, shapely, matplotlib, plyfile'", env=env, check=False) != 0:
        run(
            f"{py} -m pip install --no-cache-dir --no-deps torch-cluster "
            "-f https://data.pyg.org/whl/torch-2.5.1+cu124.html",
            env=env,
        )
        run(f"{uv_pinned} matplotlib plyfile potpourri3d shapely rtree tqdm", env=env)

    # 2. Rig textured Agatha GLB -> Mixamo FBX using MIA v2
    rigged_fbx = WORK / "agatha_mia.fbx"
    textured_glb = WORK / "agatha_textured.glb"
    mixamo_glb = WORK / "agatha_mixamo.glb"
    fallback_tpl = BLOCKOUT / "vm-art/mocap/mixamo/characters/x-bot.fbx"
    if not rigged_fbx.exists():
        run(
            f"{py} {BLOCKOUT / 'scripts/rig_agatha_mia.py'} "
            f"--mia-dir {MIA} --input {textured_glb} --output-fbx {rigged_fbx} --fallback-template {fallback_tpl} --no-fingers",
            env=env,
        )

    # 3. Verify & normalize Mixamo hierarchy, facing +Z, height 1.75m, smooth normals, textures packed -> GLB
    run(
        f"{py} {BLOCKOUT / 'scripts/verify_mixamo_glb.py'} "
        f"--rigged {rigged_fbx} --textured {textured_glb} --out {mixamo_glb} --height 1.75",
        env=env,
    )

    # 4. Run Blockout Playwright E2E Agatha proof on RTX 3090 Vulkan
    OUT.mkdir(parents=True, exist_ok=True)
    run_env = env.copy()
    run_env["BLOCKOUT_AGATHA_MODEL"] = str(mixamo_glb)
    run_env["BLOCKOUT_AGATHA_OUT"] = str(OUT)
    run_env["BLOCKOUT_MOCAP_SRC"] = str(BLOCKOUT / "vm-art/mocap/mixamo")
    run(
        "./node_modules/.bin/playwright test tests/e2e/agatha-proof.spec.ts --reporter=list",
        env=run_env,
        cwd=str(BLOCKOUT),
    )

    run(f"ls -lh {OUT} && cat {OUT / 'report.json'}", env=env)
    print("=== STAGE 2 COMPLETE ===", flush=True)


if __name__ == "__main__":
    main()
