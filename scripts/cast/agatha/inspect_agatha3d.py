#!/usr/bin/env python3
"""Inspect agatha_mixamo-v1.glb geometry, skeleton, and UV regions for Job 1 texture cleanup."""

import json
import struct
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw

GLB = Path("D:/Git/ebook/.maestro/work/cast-mannequins/agatha-3d/agatha_mixamo-v1.glb")
SCRATCH = Path("C:/Users/user/.gemini/antigravity-cli/brain/51ee7346-f5a3-4bdd-9f5e-df105f8cf3ae/scratch")
SCRATCH.mkdir(parents=True, exist_ok=True)


def load_glb(path: Path):
    data = path.read_bytes()
    json_len = struct.unpack_from("<I", data, 12)[0]
    gltf = json.loads(data[20 : 20 + json_len].decode("utf-8"))
    bin_off = 20 + json_len + 8
    buf = data[bin_off:]

    def read_acc(idx):
        acc = gltf["accessors"][idx]
        bv = gltf["bufferViews"][acc["bufferView"]]
        off = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
        ctype = {
            5120: np.int8,
            5121: np.uint8,
            5122: np.int16,
            5123: np.uint16,
            5125: np.uint32,
            5126: np.float32,
        }[acc["componentType"]]
        ncomp = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}[acc["type"]]
        stride = bv.get("byteStride", 0)
        count = acc["count"]
        if stride and stride != np.dtype(ctype).itemsize * ncomp:
            arr = np.zeros((count, ncomp), dtype=ctype)
            for i in range(count):
                arr[i] = np.frombuffer(buf, dtype=ctype, count=ncomp, offset=off + i * stride)
        else:
            arr = np.frombuffer(buf, dtype=ctype, count=count * ncomp, offset=off).reshape(count, ncomp)
        return arr

    return gltf, buf, read_acc


def main():
    gltf, buf, read_acc = load_glb(GLB)
    prim = gltf["meshes"][0]["primitives"][0]
    pos = read_acc(prim["attributes"]["POSITION"])
    nrm = read_acc(prim["attributes"]["NORMAL"])
    uv = read_acc(prim["attributes"]["TEXCOORD_0"])
    jnt = read_acc(prim["attributes"]["JOINTS_0"])
    wgt = read_acc(prim["attributes"]["WEIGHTS_0"])
    idx = read_acc(prim["indices"]).reshape(-1)

    print("Verts:", len(pos), "Tris:", len(idx) // 3)
    print("POS min:", pos.min(0).round(4), "max:", pos.max(0).round(4))
    print("UV  min:", uv.min(0).round(4), "max:", uv.max(0).round(4))
    print("Material:", gltf["materials"])

    # Compute node world matrices (to verify mesh transform)
    nodes = gltf["nodes"]
    for i, n in enumerate(nodes):
        if "mesh" in n:
            print("Mesh node:", i, n)

    skin = gltf["skins"][0]
    joints = skin["joints"]
    print("\nSkin joints and vertex ranges (primary weight > 0.4):")
    name_to_si = {}
    for si, ni in enumerate(joints):
        name = nodes[ni].get("name", "?")
        name_to_si[name] = si
        mask = (jnt[:, 0] == si) & (wgt[:, 0] > 0.4)
        if mask.any():
            lo = pos[mask].min(0).round(3)
            hi = pos[mask].max(0).round(3)
            print(f"  {si:2d} {name:24s} n={mask.sum():5d} x=[{lo[0]:+.3f},{hi[0]:+.3f}] y=[{lo[1]:+.3f},{hi[1]:+.3f}] z=[{lo[2]:+.3f},{hi[2]:+.3f}]")

    # Render orthographic front/back/side point-cloud/triangle preview of texture colors + bone IDs
    tex = Image.open(SCRATCH / "agatha3d_tex_0.png").convert("RGB")
    tex_np = np.array(tex)
    H_t, W_t = tex_np.shape[:2]

    # Sample texture color at each vertex
    u_px = np.clip((uv[:, 0] * (W_t - 1)).round().astype(int), 0, W_t - 1)
    v_px = np.clip((uv[:, 1] * (H_t - 1)).round().astype(int), 0, H_t - 1)
    vcol = tex_np[v_px, u_px]

    # Save a UV zone diagnostic overlay showing which UV islands belong to Head/Neck/ForeArms/Legs
    uv_vis = (tex_np * 0.45).astype(np.uint8)
    zone_colors = {
        "mixamorig:Head": (255, 80, 80),
        "mixamorig:Neck": (255, 200, 50),
        "mixamorig:LeftForeArm": (60, 220, 255),
        "mixamorig:RightForeArm": (60, 160, 255),
        "mixamorig:LeftLeg": (80, 255, 120),
        "mixamorig:RightLeg": (180, 255, 80),
        "mixamorig:Spine2": (220, 100, 255),
    }
    for bname, col in zone_colors.items():
        if bname not in name_to_si:
            continue
        si = name_to_si[bname]
        # sum weight for this joint across all 4 slots
        bw = np.where(jnt == si, wgt, 0.0).sum(axis=1)
        m = bw > 0.35
        uu = u_px[m]
        vv = v_px[m]
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                uv_vis[np.clip(vv + dy, 0, H_t - 1), np.clip(uu + dx, 0, W_t - 1)] = col

    Image.fromarray(uv_vis).resize((1024, 1024), Image.LANCZOS).save(SCRATCH / "uv_bones_diag.png")

    # Also render a quick orthographic front face close-up directly from the GLB mesh (no Blender needed!)
    # Check face region: y in [1.44, 1.74], x in [-0.14, 0.14], z > 0 (front)
    head_mask = (pos[:, 1] > 1.44) & (pos[:, 1] < 1.76) & (np.abs(pos[:, 0]) < 0.16)
    print("\nHead region verts:", head_mask.sum(), "z range:", pos[head_mask, 2].min().round(4), pos[head_mask, 2].max().round(4))
    # Print front-most nose tip
    front_head = head_mask & (np.abs(pos[:, 0]) < 0.03) & (pos[:, 1] > 1.50) & (pos[:, 1] < 1.65)
    if front_head.any():
        nose_i = np.where(front_head)[0][np.argmax(pos[front_head, 2])]
        print("Nose tip approx (x,y,z):", pos[nose_i].round(4))

    # Print collarbone region (y in [1.34, 1.48], z > 0.02)
    collar = (pos[:, 1] > 1.32) & (pos[:, 1] < 1.50) & (pos[:, 2] > 0.02) & (np.abs(pos[:, 0]) < 0.16)
    print("Collarbone front verts:", collar.sum(), "x range:", pos[collar, 0].min().round(3), pos[collar, 0].max().round(3))

    # Print forearm and shin bounds
    for label, bname in [("LeftForeArm", "mixamorig:LeftForeArm"), ("RightForeArm", "mixamorig:RightForeArm"),
                         ("LeftLeg", "mixamorig:LeftLeg"), ("RightLeg", "mixamorig:RightLeg")]:
        si = name_to_si.get(bname, -1)
        if si < 0:
            continue
        bw = np.where(jnt == si, wgt, 0.0).sum(axis=1)
        m = bw > 0.4
        print(f"Zone {label}: n={m.sum()}, y=[{pos[m,1].min():.3f}, {pos[m,1].max():.3f}], x=[{pos[m,0].min():.3f}, {pos[m,0].max():.3f}], z=[{pos[m,2].min():.3f}, {pos[m,2].max():.3f}]")


if __name__ == "__main__":
    main()
