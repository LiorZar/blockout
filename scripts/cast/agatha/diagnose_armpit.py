#!/usr/bin/env python3
"""Diagnose torn white spikes at Agatha's right (and left) armpit under raised-arm poses (shots 5.09 / 5.39)."""

import io
import json
import math
import struct
from pathlib import Path
import numpy as np
from PIL import Image

GLB = Path("D:/Git/ebook/.maestro/work/cast-mannequins/agatha-3d/agatha_mixamo.glb")
SCRATCH = Path("C:/Users/user/.gemini/antigravity-cli/brain/51ee7346-f5a3-4bdd-9f5e-df105f8cf3ae/scratch")


def load_glb_full(path: Path):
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
            5120: np.int8, 5121: np.uint8, 5122: np.int16,
            5123: np.uint16, 5125: np.uint32, 5126: np.float32,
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

    prim = gltf["meshes"][0]["primitives"][0]
    pos = read_acc(prim["attributes"]["POSITION"]).astype(np.float32)
    uv = read_acc(prim["attributes"]["TEXCOORD_0"]).astype(np.float32)
    jnt = read_acc(prim["attributes"]["JOINTS_0"])
    wgt = read_acc(prim["attributes"]["WEIGHTS_0"]).astype(np.float32)
    tris = read_acc(prim["indices"]).reshape(-1, 3)

    skin = gltf["skins"][0]
    # glTF MAT4 is column-major -> transpose each 4x4 to row-major!
    ibm = read_acc(skin["inverseBindMatrices"]).reshape(-1, 4, 4).transpose(0, 2, 1).astype(np.float64)

    img_info = gltf["images"][0]
    bv = gltf["bufferViews"][img_info["bufferView"]]
    ibytes = buf[bv.get("byteOffset", 0) : bv.get("byteOffset", 0) + bv["byteLength"]]
    tex = np.array(Image.open(io.BytesIO(ibytes)).convert("RGB"))
    return gltf, pos, uv, jnt, wgt, tris, ibm, tex


def quat_to_mat4(q):
    x, y, z, w = q
    m = np.eye(4)
    m[0, 0] = 1 - 2 * (y * y + z * z)
    m[0, 1] = 2 * (x * y - z * w)
    m[0, 2] = 2 * (x * z + y * w)
    m[1, 0] = 2 * (x * y + z * w)
    m[1, 1] = 1 - 2 * (x * x + z * z)
    m[1, 2] = 2 * (y * z - x * w)
    m[2, 0] = 2 * (x * z - y * w)
    m[2, 1] = 2 * (y * z + x * w)
    m[2, 2] = 1 - 2 * (x * x + y * y)
    return m


def rot_axis(axis, ang):
    c, s = math.cos(ang), math.sin(ang)
    m = np.eye(4)
    if axis == "x":
        m[1, 1], m[1, 2], m[2, 1], m[2, 2] = c, -s, s, c
    elif axis == "y":
        m[0, 0], m[0, 2], m[2, 0], m[2, 2] = c, s, -s, c
    elif axis == "z":
        m[0, 0], m[0, 1], m[1, 0], m[1, 1] = c, -s, s, c
    return m


def node_local(n):
    t = n.get("translation", [0, 0, 0])
    r = n.get("rotation", [0, 0, 0, 1])
    sc = n.get("scale", [1, 1, 1])
    m = quat_to_mat4(r)
    m[:3, 0] *= sc[0]
    m[:3, 1] *= sc[1]
    m[:3, 2] *= sc[2]
    m[:3, 3] = t
    return m


def skin_pose(gltf, pos, jnt, wgt, ibm, rot_overrides):
    nodes = gltf["nodes"]
    parent = {}
    for i, n in enumerate(nodes):
        for ch in n.get("children", []):
            parent[ch] = i
    world = [None] * len(nodes)

    def get_w(i):
        if world[i] is not None:
            return world[i]
        m = node_local(nodes[i])
        name = nodes[i].get("name", "")
        if name in rot_overrides:
            m = m @ rot_overrides[name]
        world[i] = get_w(parent[i]) @ m if i in parent else m
        return world[i]

    joints = gltf["skins"][0]["joints"]
    J = len(joints)
    skin_mats = np.zeros((J, 4, 4), dtype=np.float64)
    for si, ni in enumerate(joints):
        skin_mats[si] = get_w(ni) @ ibm[si]

    p_h = np.concatenate([pos.astype(np.float64), np.ones((len(pos), 1))], axis=1)
    out = np.zeros((len(pos), 3), dtype=np.float64)
    for k in range(4):
        wk = wgt[:, k]
        jk = jnt[:, k]
        # (N, 4, 4) @ (N, 4, 1)
        m = skin_mats[jk]
        tp = np.einsum("nij,nj->ni", m[:, :3, :], p_h)
        out += tp * wk[:, None]
    return out.astype(np.float32)


def main():
    gltf, pos, uv, jnt, wgt, tris, ibm, tex = load_glb_full(GLB)
    nodes = gltf["nodes"]
    joints = gltf["skins"][0]["joints"]
    jnames = [nodes[ni].get("name", "?") for ni in joints]

    # Sample texture luminance per vertex so we see cream linen sleeve (L > 140) vs dark vest (L < 100)
    H, W = tex.shape[:2]
    ui = np.clip((uv[:, 0] * (W - 1)).round().astype(int), 0, W - 1)
    vi = np.clip((uv[:, 1] * (H - 1)).round().astype(int), 0, H - 1)
    vrgb = tex[vi, ui]
    vL = 0.299 * vrgb[:, 0] + 0.587 * vrgb[:, 1] + 0.114 * vrgb[:, 2]

    # Test raising BOTH arms out/up ~70 deg (like shot 5.09 & 5.39!)
    # Check joint world coords first
    for si, ni in enumerate(joints):
        if any(k in jnames[si] for k in ("Spine2", "Shoulder", "Arm")):
            p_j = np.linalg.inv(ibm[si])[:3, 3]
            print(f"Joint {si:2d} {jnames[si]:24s} rest_pos={p_j.round(4)}")

    # Raise RightArm and LeftArm sharply outward & forward (like 5.09 / 5.39)
    # In Mixamo bone local space, rotate around Z/X by ~1.1 rad
    overrides = {
        "mixamorig:RightArm": rot_axis("z", -1.15) @ rot_axis("x", -0.55),
        "mixamorig:LeftArm": rot_axis("z", 1.15) @ rot_axis("x", -0.55),
    }
    posed = skin_pose(gltf, pos, jnt, wgt, ibm, overrides)

    # Find triangles with severe edge stretching (ratio > 2.2x rest length, or posed edge > 0.04m)
    e01_r = np.linalg.norm(pos[tris[:, 1]] - pos[tris[:, 0]], axis=1)
    e12_r = np.linalg.norm(pos[tris[:, 2]] - pos[tris[:, 1]], axis=1)
    e20_r = np.linalg.norm(pos[tris[:, 0]] - pos[tris[:, 2]], axis=1)
    e01_p = np.linalg.norm(posed[tris[:, 1]] - posed[tris[:, 0]], axis=1)
    e12_p = np.linalg.norm(posed[tris[:, 2]] - posed[tris[:, 1]], axis=1)
    e20_p = np.linalg.norm(posed[tris[:, 0]] - posed[tris[:, 2]], axis=1)

    max_ratio = np.maximum.reduce([e01_p / (e01_r + 1e-6), e12_p / (e12_r + 1e-6), e20_p / (e20_r + 1e-6)])
    max_len_p = np.maximum.reduce([e01_p, e12_p, e20_p])

    bad = np.where((max_ratio > 2.2) & (max_len_p > 0.020))[0]
    print(f"\nSeverely stretched triangles under raised-arm pose: {len(bad)}")
    # Summarize by side (x < 0 Right armpit vs x > 0 Left armpit)
    for side_lbl, cond in [("RIGHT armpit (x<0)", lambda x: x < 0), ("LEFT armpit (x>0)", lambda x: x > 0)]:
        side_bad = [ti for ti in bad if cond(pos[tris[ti, 0], 0])]
        print(f"  {side_lbl}: {len(side_bad)} tris")
        if side_bad:
            vs = np.unique(tris[side_bad].reshape(-1))
            print(f"    rest pos x=[{pos[vs,0].min():.3f},{pos[vs,0].max():.3f}] y=[{pos[vs,1].min():.3f},{pos[vs,1].max():.3f}] z=[{pos[vs,2].min():.3f},{pos[vs,2].max():.3f}]")
            # Print top 10 worst triangles and their vertex bone weights + color luminance
            order = sorted(side_bad, key=lambda ti: -max_len_p[ti])[:10]
            for ti in order:
                t = tris[ti]
                parts = []
                for vi_ in t:
                    top_j = [(jnames[jnt[vi_, k]].replace("mixamorig:", ""), round(float(wgt[vi_, k]), 2))
                             for k in range(4) if wgt[vi_, k] > 0.05]
                    parts.append(f"p={pos[vi_].round(3).tolist()} L={vL[vi_]:.0f} w={top_j}")
                print(f"    tri {ti:5d} stretch={max_ratio[ti]:.1f}x len={max_len_p[ti]:.3f}m | " + " ; ".join(parts))

    # Also inspect ALL vertices in the right armpit box x in [-0.17, -0.09], y in [1.18, 1.36]
    # Check if sleeve vertices (L > 135) have Spine2/Spine1 weight or vice versa!
    for side_lbl, xlo, xhi, arm_j in [("RIGHT", -0.18, -0.09, "mixamorig:RightArm"), ("LEFT", 0.09, 0.18, "mixamorig:LeftArm")]:
        arm_si = jnames.index(arm_j)
        sp2_si = jnames.index("mixamorig:Spine2")
        sp1_si = jnames.index("mixamorig:Spine1")
        sh_si = jnames.index(arm_j.replace("Arm", "Shoulder"))
        box = (pos[:, 0] >= xlo) & (pos[:, 0] <= xhi) & (pos[:, 1] >= 1.18) & (pos[:, 1] <= 1.38)
        w_arm = np.where(jnt == arm_si, wgt, 0.0).sum(1)
        w_sh = np.where(jnt == sh_si, wgt, 0.0).sum(1)
        w_sp = np.where((jnt == sp2_si) | (jnt == sp1_si), wgt, 0.0).sum(1)
        # Cream sleeve verts pinned heavily to Spine!
        sleeve_pinned = box & (vL > 130) & (w_sp > 0.45)
        # Dark vest verts pulled heavily by Arm!
        vest_pulled = box & (vL < 100) & (w_arm > 0.45)
        print(f"\n{side_lbl} armpit cross-bleed check:")
        print(f"  Cream sleeve verts (L>130) with Spine weight > 0.45: {sleeve_pinned.sum()}")
        if sleeve_pinned.any():
            print(f"    pos x=[{pos[sleeve_pinned,0].min():.3f},{pos[sleeve_pinned,0].max():.3f}] y=[{pos[sleeve_pinned,1].min():.3f},{pos[sleeve_pinned,1].max():.3f}] z=[{pos[sleeve_pinned,2].min():.3f},{pos[sleeve_pinned,2].max():.3f}]")
        print(f"  Dark vest verts (L<100) with Arm weight > 0.45: {vest_pulled.sum()}")
        if vest_pulled.any():
            print(f"    pos x=[{pos[vest_pulled,0].min():.3f},{pos[vest_pulled,0].max():.3f}] y=[{pos[vest_pulled,1].min():.3f},{pos[vest_pulled,1].max():.3f}] z=[{pos[vest_pulled,2].min():.3f},{pos[vest_pulled,2].max():.3f}]")


if __name__ == "__main__":
    main()
