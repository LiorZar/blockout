#!/usr/bin/env python3
"""General GLB geometry/rig polish for MIA v2 image-to-3D Mixamo characters.

Zero topology/UV/skeleton deletions:
  1. Welds coincident UV-seam vertices (0.05 mm) to compute area-weighted smooth vertex normals
     (fixes flat-shaded faceted cheek/body triangles in Three.js / Blockout WebGL).
  2. Smooths discontinuous MIA v2 armpit skin weights (32 iterations of inverse-distance
     geodesic Laplacian smoothing across welded armpit vertices on BOTH left & right sides,
     preserving top-4 normalized JOINTS_0/WEIGHTS_0) to eliminate torn spikes when arms raise.
"""

import argparse
import json
import struct
from collections import defaultdict
from pathlib import Path

import numpy as np


def read_glb(path: Path):
    data = path.read_bytes()
    magic, ver, length = struct.unpack_from("<4sII", data, 0)
    assert magic == b"glTF", f"Not a GLB: {path}"
    jlen, jtype = struct.unpack_from("<II", data, 12)
    gltf = json.loads(data[20 : 20 + jlen].decode("utf-8"))
    off = 20 + jlen
    blen, btype = struct.unpack_from("<II", data, off)
    bin_buf = bytearray(data[off + 8 : off + 8 + blen])
    return gltf, bin_buf


def write_glb(path: Path, gltf: dict, bin_buf: bytearray):
    jbytes = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    while len(jbytes) % 4:
        jbytes += b" "
    while len(bin_buf) % 4:
        bin_buf.append(0)
    total = 12 + 8 + len(jbytes) + 8 + len(bin_buf)
    out = bytearray()
    out += struct.pack("<4sII", b"glTF", 2, total)
    out += struct.pack("<II", len(jbytes), 0x4E4F534A)
    out += jbytes
    out += struct.pack("<II", len(bin_buf), 0x004E4942)
    out += bin_buf
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(out)


def read_accessor(gltf: dict, bin_buf: bytearray, idx: int):
    acc = gltf["accessors"][idx]
    bv = gltf["bufferViews"][acc["bufferView"]]
    comp_map = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
    ncomp_map = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}
    dt = comp_map[acc["componentType"]]
    nc = ncomp_map[acc["type"]]
    off = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
    cnt = acc["count"]
    stride = bv.get("byteStride")
    item_bytes = np.dtype(dt).itemsize * nc
    if stride and stride != item_bytes:
        arr = np.empty((cnt, nc), dtype=dt)
        for i in range(cnt):
            arr[i] = np.frombuffer(bin_buf, dtype=dt, count=nc, offset=off + i * stride)
    else:
        arr = np.frombuffer(bin_buf, dtype=dt, count=cnt * nc, offset=off).copy()
        if nc > 1:
            arr = arr.reshape((cnt, nc))
    return arr, acc, bv, off, stride, dt, nc


def write_accessor(bin_buf: bytearray, arr: np.ndarray, off: int, stride, dt, nc: int):
    arr = np.ascontiguousarray(arr, dtype=dt)
    item_bytes = np.dtype(dt).itemsize * nc
    if stride and stride != item_bytes:
        for i in range(arr.shape[0]):
            raw = arr[i].tobytes()
            bin_buf[off + i * stride : off + i * stride + item_bytes] = raw
    else:
        raw = arr.tobytes()
        bin_buf[off : off + len(raw)] = raw


def weld_positions(pos: np.ndarray, tol: float = 5e-5):
    q = np.round(pos / tol).astype(np.int64)
    uniq, inv = np.unique(q, axis=0, return_inverse=True)
    return len(uniq), inv


def smooth_normals_and_armpits(in_glb: Path, out_glb: Path, smooth_armpits: bool = True, iters: int = 32):
    gltf, bin_buf = read_glb(in_glb)
    nodes = gltf.get("nodes", [])
    skins = gltf.get("skins", [])
    joint_names = []
    if skins:
        joint_names = [nodes[j].get("name", "") for j in skins[0]["joints"]]
    j_idx = {name: i for i, name in enumerate(joint_names)}

    for mi, mesh in enumerate(gltf.get("meshes", [])):
        for pi, prim in enumerate(mesh.get("primitives", [])):
            attrs = prim["attributes"]
            if "POSITION" not in attrs or "indices" not in prim:
                continue
            pos, _, _, _, _, _, _ = read_accessor(gltf, bin_buf, attrs["POSITION"])
            tris, _, _, _, _, _, _ = read_accessor(gltf, bin_buf, prim["indices"])
            tris = tris.reshape(-1, 3)

            n_weld, inv = weld_positions(pos, tol=5e-5)

            # 1. Area-weighted welded smooth normals
            if "NORMAL" in attrs:
                _, _, _, n_off, n_stride, n_dt, n_nc = read_accessor(gltf, bin_buf, attrs["NORMAL"])
                v0 = pos[tris[:, 0]]
                v1 = pos[tris[:, 1]]
                v2 = pos[tris[:, 2]]
                fn = np.cross(v1 - v0, v2 - v0)  # area-weighted!
                acc_n = np.zeros((n_weld, 3), dtype=np.float64)
                for k in range(3):
                    np.add.at(acc_n, inv[tris[:, k]], fn)
                lens = np.linalg.norm(acc_n, axis=1, keepdims=True)
                acc_n = np.where(lens > 1e-12, acc_n / np.maximum(lens, 1e-12), np.array([0.0, 1.0, 0.0]))
                new_n = acc_n[inv].astype(np.float32)
                write_accessor(bin_buf, new_n, n_off, n_stride, n_dt, n_nc)
                print(f"[polish] mesh[{mi}].prim[{pi}]: welded smooth normals ({len(pos)} verts -> {n_weld} unique)", flush=True)

            # 2. Welded geodesic Laplacian armpit weight smoothing
            if smooth_armpits and "JOINTS_0" in attrs and "WEIGHTS_0" in attrs and skins:
                joints, _, _, j_off, j_stride, j_dt, j_nc = read_accessor(gltf, bin_buf, attrs["JOINTS_0"])
                weights, _, _, w_off, w_stride, w_dt, w_nc = read_accessor(gltf, bin_buf, attrs["WEIGHTS_0"])
                n_joints = len(joint_names)

                # Build welded full weight matrix (n_weld x n_joints)
                W = np.zeros((n_weld, n_joints), dtype=np.float64)
                cnt = np.zeros(n_weld, dtype=np.float64)
                for k in range(4):
                    np.add.at(W, (inv, joints[:, k]), weights[:, k])
                np.add.at(cnt, inv, 1.0)
                W /= np.maximum(cnt[:, None], 1.0)

                # Welded positions & character height
                wpos = np.zeros((n_weld, 3), dtype=np.float64)
                np.add.at(wpos, inv, pos)
                wpos /= np.maximum(cnt[:, None], 1.0)
                y_min, y_max = float(wpos[:, 1].min()), float(wpos[:, 1].max())
                h = max(y_max - y_min, 0.5)

                # Identify shoulder/arm/torso joints
                arm_l = [j_idx[k] for k in ("mixamorig:LeftArm", "mixamorig:LeftForeArm") if k in j_idx]
                arm_r = [j_idx[k] for k in ("mixamorig:RightArm", "mixamorig:RightForeArm") if k in j_idx]
                sh_l = [j_idx[k] for k in ("mixamorig:LeftShoulder",) if k in j_idx]
                sh_r = [j_idx[k] for k in ("mixamorig:RightShoulder",) if k in j_idx]
                torso = [j_idx[k] for k in ("mixamorig:Spine", "mixamorig:Spine1", "mixamorig:Spine2", "mixamorig:Hips") if k in j_idx]

                # Build welded adjacency list
                adj = defaultdict(set)
                w_tris = inv[tris]
                for a, b, c in w_tris:
                    if a != b:
                        adj[a].add(b)
                        adj[b].add(a)
                    if b != c:
                        adj[b].add(c)
                        adj[c].add(b)
                    if c != a:
                        adj[c].add(a)
                        adj[a].add(c)

                # Select armpit & upper-shoulder transition vertices on BOTH sides:
                # Vertices in upper-torso/shoulder height band (0.64h .. 0.87h) that sit near
                # the torso-arm seam (mixed arm+torso/shoulder weights, or 2-ring neighbors of mixed vertices)
                arm_all = arm_l + arm_r
                core_all = torso + sh_l + sh_r
                w_arm = W[:, arm_all].sum(axis=1) if arm_all else np.zeros(n_weld)
                w_core = W[:, core_all].sum(axis=1) if core_all else np.zeros(n_weld)
                y_norm = (wpos[:, 1] - y_min) / h
                in_band = (y_norm >= 0.62) & (y_norm <= 0.88) & (np.abs(wpos[:, 0]) >= 0.04 * h) & (np.abs(wpos[:, 0]) <= 0.24 * h)
                seed_mask = in_band & (w_arm > 0.02) & (w_core > 0.02)

                # Expand 3 rings along mesh topology so transition zone is wide and smooth
                smooth_set = set(np.flatnonzero(seed_mask).tolist())
                frontier = set(smooth_set)
                for _ in range(3):
                    nxt = set()
                    for u in frontier:
                        for nb in adj[u]:
                            if nb not in smooth_set and in_band[nb]:
                                nxt.add(nb)
                    smooth_set |= nxt
                    frontier = nxt

                smooth_list = sorted(smooth_set)
                if smooth_list:
                    # Precompute inverse-distance neighbor weights
                    nb_data = []
                    for u in smooth_list:
                        nbs = list(adj[u])
                        if not nbs:
                            nb_data.append((u, None, None))
                            continue
                        d = np.linalg.norm(wpos[nbs] - wpos[u], axis=1)
                        wt = 1.0 / np.maximum(d, 1e-4)
                        wt /= wt.sum()
                        nb_data.append((u, np.array(nbs, dtype=np.int64), wt))

                    for _ in range(iters):
                        W_new = W.copy()
                        for u, nbs, wt in nb_data:
                            if nbs is not None:
                                W_new[u] = 0.45 * W[u] + 0.55 * (wt[:, None] * W[nbs]).sum(axis=0)
                        W = W_new

                    # Re-pack top-4 normalized JOINTS_0 / WEIGHTS_0 onto all split vertices
                    top4_idx = np.argsort(-W, axis=1)[:, :4]
                    top4_w = np.take_along_axis(W, top4_idx, axis=1)
                    s = np.maximum(top4_w.sum(axis=1, keepdims=True), 1e-8)
                    top4_w = (top4_w / s).astype(np.float32)

                    new_j = top4_idx[inv].astype(j_dt)
                    new_w = top4_w[inv].astype(w_dt)
                    write_accessor(bin_buf, new_j, j_off, j_stride, j_dt, j_nc)
                    write_accessor(bin_buf, new_w, w_off, w_stride, w_dt, w_nc)
                    print(f"[polish] mesh[{mi}].prim[{pi}]: smoothed {len(smooth_list)} welded armpit vertices ({iters} iters)", flush=True)

    write_glb(out_glb, gltf, bin_buf)
    print(f"[polish] wrote {out_glb} ({out_glb.stat().st_size / 1e6:.2f} MB)", flush=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--in-glb", required=True)
    ap.add_argument("--out-glb", required=True)
    ap.add_argument("--no-armpit", action="store_true")
    ap.add_argument("--iters", type=int, default=32)
    args = ap.parse_args()
    smooth_normals_and_armpits(Path(args.in_glb), Path(args.out_glb), smooth_armpits=not args.no_armpit, iters=args.iters)


if __name__ == "__main__":
    main()
