#!/usr/bin/env python3
"""Project crisp reference face (head-front.png) cleanly onto Child Agatha's GLB UV texture.

Preserves all geometry, welded smooth normals, and armpit-smoothed skin weights untouched.
Eliminates Hunyuan3D-Paint blurry eyes/brows and dark muddy chin/cheek shadows.
"""

import argparse
import io
import json
import struct
from pathlib import Path

import cv2
import numpy as np
from PIL import Image


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def sample_bilinear(img: np.ndarray, u: np.ndarray, v: np.ndarray) -> np.ndarray:
    H, W = img.shape[:2]
    fx = np.clip(u * (W - 1), 0.0, W - 1.001)
    fy = np.clip(v * (H - 1), 0.0, H - 1.001)
    x0 = fx.astype(np.int32)
    y0 = fy.astype(np.int32)
    x1 = np.minimum(x0 + 1, W - 1)
    y1 = np.minimum(y0 + 1, H - 1)
    wx = (fx - x0)[..., None]
    wy = (fy - y0)[..., None]
    c00 = img[y0, x0].astype(np.float32)
    c10 = img[y0, x1].astype(np.float32)
    c01 = img[y1, x0].astype(np.float32)
    c11 = img[y1, x1].astype(np.float32)
    return (c00 * (1 - wx) + c10 * wx) * (1 - wy) + (c01 * (1 - wx) + c11 * wx) * wy


def load_glb(path: Path):
    data = path.read_bytes()
    magic, version, _ = struct.unpack_from("<III", data, 0)
    assert magic == 0x46546C67 and version == 2
    jlen, _ = struct.unpack_from("<II", data, 12)
    gltf = json.loads(data[20 : 20 + jlen].decode("utf-8"))
    blen, _ = struct.unpack_from("<II", data, 20 + jlen)
    buf = data[28 + jlen : 28 + jlen + blen]

    def read_acc(idx):
        acc = gltf["accessors"][idx]
        bv = gltf["bufferViews"][acc["bufferView"]]
        off = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
        ctype = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}[acc["componentType"]]
        ncomp = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}[acc["type"]]
        stride = bv.get("byteStride", 0)
        cnt = acc["count"]
        if stride and stride != np.dtype(ctype).itemsize * ncomp:
            arr = np.zeros((cnt, ncomp), dtype=ctype)
            for i in range(cnt):
                arr[i] = np.frombuffer(buf, dtype=ctype, count=ncomp, offset=off + i * stride)
            return arr
        return np.frombuffer(buf, dtype=ctype, count=cnt * ncomp, offset=off).reshape(cnt, ncomp)

    prim = gltf["meshes"][0]["primitives"][0]
    pos = read_acc(prim["attributes"]["POSITION"]).astype(np.float32)
    nrm = read_acc(prim["attributes"]["NORMAL"]).astype(np.float32)
    uv = read_acc(prim["attributes"]["TEXCOORD_0"]).astype(np.float32)
    tris = read_acc(prim["indices"]).reshape(-1, 3)

    img_info = gltf["images"][0]
    bv = gltf["bufferViews"][img_info["bufferView"]]
    ibytes = buf[bv.get("byteOffset", 0) : bv.get("byteOffset", 0) + bv["byteLength"]]
    tex = np.array(Image.open(io.BytesIO(ibytes)).convert("RGB"))
    return gltf, buf, pos, nrm, uv, tris, tex


def write_glb_with_tex(gltf: dict, old_buf: bytes, new_png_bytes: bytes, out_path: Path):
    gltf = json.loads(json.dumps(gltf))
    img_bv_idx = gltf["images"][0]["bufferView"]
    chunks = []
    cur = 0
    for i, bv in enumerate(gltf["bufferViews"]):
        raw = new_png_bytes if i == img_bv_idx else old_buf[bv.get("byteOffset", 0) : bv.get("byteOffset", 0) + bv["byteLength"]]
        pad = (4 - (cur % 4)) % 4
        if pad:
            chunks.append(b"\x00" * pad)
            cur += pad
        bv["byteOffset"] = cur
        bv["byteLength"] = len(raw)
        chunks.append(raw)
        cur += len(raw)
    bin_pad = (4 - (cur % 4)) % 4
    if bin_pad:
        chunks.append(b"\x00" * bin_pad)
        cur += bin_pad
    new_buf = b"".join(chunks)
    gltf["buffers"][0]["byteLength"] = len(new_buf)
    jbytes = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    jpad = (4 - (len(jbytes) % 4)) % 4
    if jpad:
        jbytes += b" " * jpad
    total = 12 + 8 + len(jbytes) + 8 + len(new_buf)
    out = bytearray()
    out += struct.pack("<III", 0x46546C67, 2, total)
    out += struct.pack("<II", len(jbytes), 0x4E4F534A)
    out += jbytes
    out += struct.pack("<II", len(new_buf), 0x004E4942)
    out += new_buf
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(out)


def rasterize_head_uv(pos, nrm, uv, tris, H, W, y_min=0.89):
    pos_map = np.zeros((H, W, 3), dtype=np.float32)
    nrm_map = np.zeros((H, W, 3), dtype=np.float32)
    valid = np.zeros((H, W), dtype=bool)
    u_px = uv[:, 0] * (W - 1)
    v_px = uv[:, 1] * (H - 1)
    keep = pos[tris, 1].max(axis=1) >= y_min
    sub_tris = tris[keep]
    t_u = u_px[sub_tris]
    t_v = v_px[sub_tris]
    t_p = pos[sub_tris]
    t_n = nrm[sub_tris]
    x0, y0 = t_u[:, 0], t_v[:, 0]
    x1, y1 = t_u[:, 1], t_v[:, 1]
    x2, y2 = t_u[:, 2], t_v[:, 2]
    area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)
    for ti in range(len(sub_tris)):
        a = area[ti]
        if abs(a) < 1e-4:
            continue
        ax, ay, bx, by, cx, cy = x0[ti], y0[ti], x1[ti], y1[ti], x2[ti], y2[ti]
        minx, maxx = max(0, int(np.floor(min(ax, bx, cx)))), min(W - 1, int(np.ceil(max(ax, bx, cx))))
        miny, maxy = max(0, int(np.floor(min(ay, by, cy)))), min(H - 1, int(np.ceil(max(ay, by, cy))))
        if minx > maxx or miny > maxy:
            continue
        inv_a = 1.0 / a
        gx, gy = np.meshgrid(np.arange(minx, maxx + 1, dtype=np.float32), np.arange(miny, maxy + 1, dtype=np.float32))
        w0 = ((bx - gx) * (cy - gy) - (cx - gx) * (by - gy)) * inv_a
        w1 = ((cx - gx) * (ay - gy) - (ax - gx) * (cy - gy)) * inv_a
        w2 = 1.0 - w0 - w1
        m = (w0 >= -1e-3) & (w1 >= -1e-3) & (w2 >= -1e-3)
        if not m.any():
            continue
        pp = w0[m, None] * t_p[ti, 0] + w1[m, None] * t_p[ti, 1] + w2[m, None] * t_p[ti, 2]
        nn = w0[m, None] * t_n[ti, 0] + w1[m, None] * t_n[ti, 1] + w2[m, None] * t_n[ti, 2]
        nn /= np.linalg.norm(nn, axis=1, keepdims=True) + 1e-8
        sl = (slice(miny, maxy + 1), slice(minx, maxx + 1))
        pos_map[sl][m] = pp
        nrm_map[sl][m] = nn
        valid[sl][m] = True
    return pos_map, nrm_map, valid


def dilate_into_gutter(tex: np.ndarray, valid: np.ndarray, iters: int = 8) -> np.ndarray:
    out = tex.copy()
    filled = valid.copy()
    kernel = np.ones((3, 3), np.uint8)
    for _ in range(iters):
        border = cv2.dilate(filled.astype(np.uint8), kernel).astype(bool) & (~filled)
        if not border.any():
            break
        w = filled.astype(np.float32)
        wsum = cv2.boxFilter(w, ddepth=-1, ksize=(3, 3), normalize=False)
        for c in range(3):
            csum = cv2.boxFilter(out[:, :, c].astype(np.float32) * w, ddepth=-1, ksize=(3, 3), normalize=False)
            out[:, :, c][border] = np.clip(csum[border] / np.maximum(wsum[border], 1e-6), 0, 255).astype(np.uint8)
        filled |= border
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--in-glb", required=True)
    ap.add_argument("--out-glb", required=True)
    ap.add_argument("--head-ref", required=True)
    ap.add_argument("--debug-png", default="")
    args = ap.parse_args()

    gltf, old_buf, pos, nrm, uv, tris, tex_orig = load_glb(Path(args.in_glb))
    H, W = tex_orig.shape[:2]
    head_ref = np.array(Image.open(args.head_ref).convert("RGB"))
    pos_map, nrm_map, valid = rasterize_head_uv(pos, nrm, uv, tris, H, W, y_min=0.90)

    out = tex_orig.astype(np.float32).copy()
    px, py, pz = pos_map[:, :, 0], pos_map[:, :, 1], pos_map[:, :, 2]
    nx, ny, nz = nrm_map[:, :, 0], nrm_map[:, :, 1], nrm_map[:, :, 2]

    orig_r = tex_orig[:, :, 0].astype(np.float32)
    orig_g = tex_orig[:, :, 1].astype(np.float32)
    orig_b = tex_orig[:, :, 2].astype(np.float32)
    orig_L = 0.299 * orig_r + 0.587 * orig_g + 0.114 * orig_b

    # Sample clean fair child skin tones directly from head-front.png (forehead & jaw)
    fh = head_ref[int(0.22 * head_ref.shape[0]) : int(0.28 * head_ref.shape[0]),
                  int(0.49 * head_ref.shape[1]) : int(0.62 * head_ref.shape[1])]
    jaw = head_ref[int(0.49 * head_ref.shape[0]) : int(0.53 * head_ref.shape[0]),
                   int(0.51 * head_ref.shape[1]) : int(0.60 * head_ref.shape[1])]
    skin_base = (0.60 * np.median(fh.reshape(-1, 3), axis=0) + 0.40 * np.median(jaw.reshape(-1, 3), axis=0)).astype(np.float32)
    skin_neck = skin_base * np.array([0.96, 0.95, 0.95], dtype=np.float32)
    print(f"[face-child] skin_base={skin_base.round(1)}", flush=True)

    # Landmark-matched correspondence measured from child_head_grid.png vs child_ref_grid.png
    x_mid = 0.002
    u_mid = 0.553
    u_scale = 1.82
    y_knots = np.array([0.920, 0.946, 0.972, 0.996, 1.038, 1.058, 1.125, 1.160], dtype=np.float32)
    v_knots = np.array([0.595, 0.535, 0.468, 0.432, 0.348, 0.312, 0.185, 0.120], dtype=np.float32)

    region = valid & (py >= 0.915) & (py <= 1.135) & (np.abs(px - x_mid) < 0.095)
    u_ref = u_mid + (px - x_mid) * u_scale
    v_ref = np.interp(py, y_knots, v_knots).astype(np.float32)

    proj_rgb = np.zeros_like(out)
    proj_sub = region & (py >= 0.940) & (pz > 0.005)
    proj_rgb[proj_sub] = sample_bilinear(head_ref, u_ref[proj_sub], v_ref[proj_sub])

    # Smooth clean skin base (with subtle under-chin shading, zero blotch)
    t_neck = smoothstep(0.965, 0.935, py)
    clean_skin = skin_base[None, None, :] * (1.0 - t_neck[..., None]) + skin_neck[None, None, :] * t_neck[..., None]
    under_chin = smoothstep(0.05, -0.55, ny) * smoothstep(0.975, 0.948, py) * smoothstep(0.915, 0.945, py)
    clean_skin = clean_skin * (1.0 - 0.08 * under_chin[..., None])

    # Reference face contour width in u around u_mid (keeps hair/staff/bg out of projection!)
    half_w_max = np.interp(
        v_ref,
        [0.19, 0.24, 0.30, 0.35, 0.42, 0.47, 0.51, 0.54],
        [0.045, 0.090, 0.128, 0.138, 0.128, 0.098, 0.065, 0.032],
    ).astype(np.float32)
    eye_band = smoothstep(0.28, 0.31, v_ref) * (1.0 - smoothstep(0.39, 0.42, v_ref))
    feather_u = 0.032 * (1.0 - 0.55 * eye_band)
    w_u = 1.0 - smoothstep(half_w_max - feather_u, half_w_max, np.abs(u_ref - u_mid))
    w_v_top = smoothstep(0.195, 0.245, v_ref)
    w_v_bot = 1.0 - smoothstep(0.505, 0.545, v_ref)
    w_nz = smoothstep(0.18, 0.50, nz)
    w_z = smoothstep(0.015, 0.045, pz)
    w_proj = (w_u * w_v_top * w_v_bot * w_nz * w_z) * proj_sub.astype(np.float32)

    target_skin = proj_rgb * w_proj[..., None] + clean_skin * (1.0 - w_proj[..., None])

    # Exact inverted-V hairline contour on Child Agatha's mesh (protects chestnut bangs & braids!)
    dx_abs = np.abs(px - x_mid)
    hairline_y = np.interp(dx_abs, [0.0, 0.025, 0.050, 0.072, 0.090], [1.116, 1.096, 1.072, 1.044, 1.015]).astype(np.float32)
    above_hair = smoothstep(hairline_y - 0.008, hairline_y + 0.006, py)
    behind_face = smoothstep(0.022, -0.015, pz) * smoothstep(0.955, 0.990, py)

    # Guaranteed blotch-free front face interior (never lets muddy old eye/chin shadows masquerade as hair!)
    face_ell = np.sqrt(((px - x_mid) / 0.074) ** 2 + ((py - 1.022) / 0.078) ** 2)
    core_face = region & (face_ell < 0.98) & (py < hairline_y - 0.006) & (py >= 0.946) & (pz > 0.018) & (nz > 0.08)

    # Outside core_face (hairline wisps, braids, green coat collar): protect hair & green coat
    is_hair_orig = (1.0 - smoothstep(82.0, 128.0, orig_L)) * smoothstep(10.0, 26.0, orig_r - orig_b)
    is_coat_green = smoothstep(-4.0, 8.0, orig_g - orig_r) * (1.0 - smoothstep(95.0, 135.0, orig_L))
    # Neck below chin (y in 0.918..0.952, |x| < 0.036): clean smooth fair neck above green collar!
    neck_core = region & (py >= 0.922) & (py < 0.955) & (dx_abs < 0.036) & (pz > 0.000) & (is_coat_green < 0.35) & (is_hair_orig < 0.55)

    keep = np.clip(np.maximum.reduce([is_hair_orig, is_coat_green, above_hair, behind_face]), 0.0, 1.0)
    keep[core_face] = 0.0
    w_apply = (1.0 - keep) * region.astype(np.float32)
    w_apply = np.where(core_face, 1.0, w_apply)
    w_apply = np.where(neck_core, np.maximum(w_apply, 0.92), w_apply)

    out = out * (1.0 - w_apply[..., None]) + target_skin * w_apply[..., None]
    out_u8 = np.clip(np.round(out), 0, 255).astype(np.uint8)
    out_u8 = dilate_into_gutter(out_u8, valid, iters=8)

    buf_png = io.BytesIO()
    Image.fromarray(out_u8).save(buf_png, format="PNG", optimize=True)
    write_glb_with_tex(gltf, old_buf, buf_png.getvalue(), Path(args.out_glb))
    print(f"[face-child] Wrote {args.out_glb} ({Path(args.out_glb).stat().st_size / 1e6:.2f} MB)", flush=True)

    if args.debug_png:
        # Render orthographic front preview of the updated face for instant visual verification
        S = 512
        img = np.full((S, S, 3), 200, dtype=np.uint8)
        zbuf = np.full((S, S), -1e9, dtype=np.float32)
        hmask = (pos[tris, 1].max(axis=1) > 0.88) & (pos[tris, 2].max(axis=1) > -0.02)
        x0, x1, y0, y1 = -0.14, 0.14, 0.90, 1.24
        for t in tris[hmask]:
            p = pos[t]
            sx = (p[:, 0] - x0) / (x1 - x0) * (S - 1)
            sy = (1.0 - (p[:, 1] - y0) / (y1 - y0)) * (S - 1)
            minx, maxx = max(0, int(np.floor(sx.min()))), min(S - 1, int(np.ceil(sx.max())))
            miny, maxy = max(0, int(np.floor(sy.min()))), min(S - 1, int(np.ceil(sy.max())))
            if minx > maxx or miny > maxy:
                continue
            area = (sx[1] - sx[0]) * (sy[2] - sy[0]) - (sx[2] - sx[0]) * (sy[1] - sy[0])
            if abs(area) < 1e-4:
                continue
            gx, gy = np.meshgrid(np.arange(minx, maxx + 1), np.arange(miny, maxy + 1))
            w0 = ((sx[1] - gx) * (sy[2] - gy) - (sx[2] - gx) * (sy[1] - gy)) / area
            w1 = ((sx[2] - gx) * (sy[0] - gy) - (sx[0] - gx) * (sy[2] - gy)) / area
            w2 = 1.0 - w0 - w1
            m = (w0 >= -1e-3) & (w1 >= -1e-3) & (w2 >= -1e-3)
            if not m.any():
                continue
            zz = w0[m] * p[0, 2] + w1[m] * p[1, 2] + w2[m] * p[2, 2]
            sl = (slice(miny, maxy + 1), slice(minx, maxx + 1))
            zb = zbuf[sl]
            upd = m.copy()
            upd[m] = zz > zb[m]
            if not upd.any():
                continue
            u = np.clip((w0[upd] * uv[t[0], 0] + w1[upd] * uv[t[1], 0] + w2[upd] * uv[t[2], 0]) * (W - 1), 0, W - 1).astype(np.int32)
            v = np.clip((w0[upd] * uv[t[0], 1] + w1[upd] * uv[t[1], 1] + w2[upd] * uv[t[2], 1]) * (H - 1), 0, H - 1).astype(np.int32)
            zb[upd] = w0[upd] * p[0, 2] + w1[upd] * p[1, 2] + w2[upd] * p[2, 2]
            img[sl][upd] = out_u8[v, u]
        Image.fromarray(img).save(args.debug_png)
        print(f"[face-child] Saved preview: {args.debug_png}", flush=True)


if __name__ == "__main__":
    main()
