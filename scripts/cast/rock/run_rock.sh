#!/usr/bin/env bash
set -euo pipefail

SEAT_CONTENT="${COLAB_SEAT_DIR:-}/content"
REPO="${SEAT_CONTENT}/Blockout"
OUT="${SEAT_CONTENT}/rock-out"
VENV="${SEAT_CONTENT}/rock-venv"
UV_BIN_DIR="${SEAT_CONTENT}/bin"
SAMPLES="${ROCK_SAMPLES:-48}"
EXTRA_ARGS=()
if [ "${ROCK_SKIP_RENDERS:-0}" = "1" ]; then
  EXTRA_ARGS+=(--skip-renders)
fi

mkdir -p "${OUT}" "${UV_BIN_DIR}"
export PATH="${UV_BIN_DIR}:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
export UV_PYTHON_INSTALL_DIR="${SEAT_CONTENT}/uv-python"
export UV_CACHE_DIR="${SEAT_CONTENT}/uv-cache"

verify_fbx_contract() {
  local py="$1"
  echo "[run_rock] verifying Mixamo bone contract via scripts/verify_mixamo_glb.py..."
  "${py}" -c "
import bpy
bpy.ops.wm.open_mainfile(filepath='${OUT}/rock.blend')
arm = bpy.data.objects['RockArmature']
arm.data.pose_position = 'REST'
bpy.context.view_layer.update()
bpy.ops.object.select_all(action='DESELECT')
arm.select_set(True)
for o in bpy.data.objects:
    if o.type == 'MESH' and any(m.type == 'ARMATURE' for m in o.modifiers):
        o.select_set(True)
bpy.context.view_layer.objects.active = arm
bpy.ops.export_scene.fbx(filepath='${OUT}/rock_check.fbx', use_selection=True, add_leaf_bones=False, apply_scale_options='FBX_SCALE_ALL')
"
  "${py}" -u "${REPO}/scripts/verify_mixamo_glb.py" --rigged "${OUT}/rock_check.fbx" --out "${OUT}/rock_check.glb" --height 2.0
  rm -f "${OUT}/rock_check.fbx" "${OUT}/rock_check.glb"
}

run_with_py() {
  local py="$1"
  echo "[run_rock] using python: ${py}"
  "${py}" -u "${REPO}/scripts/cast/rock/build_rock.py" --out-dir "${OUT}" --samples "${SAMPLES}" ${EXTRA_ARGS[@]+"${EXTRA_ARGS[@]}"}
  verify_fbx_contract "${py}"
}

# 1. Reuse existing venv if bpy already installed
if [ -x "${VENV}/bin/python" ] && "${VENV}/bin/python" -c "import bpy" >/dev/null 2>&1; then
  run_with_py "${VENV}/bin/python"
  exit 0
fi

# 2. Check if Blender app is already installed on the host
for BL in "/Applications/Blender.app/Contents/MacOS/Blender" "$(command -v blender || true)"; do
  if [ -n "${BL}" ] && [ -x "${BL}" ]; then
    echo "[run_rock] using Blender binary: ${BL}"
    "${BL}" --background --factory-startup --python-exit-code 1 --python "${REPO}/scripts/cast/rock/build_rock.py" -- --out-dir "${OUT}" --samples "${SAMPLES}" ${EXTRA_ARGS[@]+"${EXTRA_ARGS[@]}"}
    exit 0
  fi
done

# 3. Install uv into seat bin if missing, then create Python 3.11 venv and install bpy
if ! command -v uv >/dev/null 2>&1; then
  echo "[run_rock] installing uv into ${UV_BIN_DIR}..."
  curl -LsSf https://astral.sh/uv/install.sh | env UV_INSTALL_DIR="${UV_BIN_DIR}" INSTALLER_NO_MODIFY_PATH=1 sh
fi

echo "[run_rock] creating Python 3.11 venv + installing bpy..."
rm -rf "${VENV}"
uv venv --seed --python 3.11 "${VENV}"
uv pip install --python "${VENV}/bin/python" "bpy>=4.2,<5.0"

run_with_py "${VENV}/bin/python"
