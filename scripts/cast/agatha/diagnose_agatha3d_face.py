#!/usr/bin/env python3
"""Render fast z-buffer diagnostic views of agatha_mixamo-v1.glb to locate exact face/collar/guard 3D coordinates."""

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
    nrm = read_acc(prim["attributes"]["NORMAL"]).astype(np.float32)
    uv = read_acc(prim["attributes"]["TEXCOORD_0"]).astype(np.float32)
    idx = read_acc(prim["indices"]).reshape(-1, 3)

    img_info = gltf["images"][0]
    bv = gltf["bufferViews"][img_info["bufferView"]]
    ibytes = buf[bv.get("byteOffset", 0) : bv.get("byteOffset", 0) + bv["byteLength"]]
    import io
    tex = np.array(Image.open(io.BytesIO(ibytes)).convert("RGB"))
    return gltf, pos, nrm, uv, idx, tex


def rasterize_ortho(pos, nrm, uv, tris, tex, cx, cy, half_w, half_h, res=512, yaw_deg=0.0, pitch_deg=0.0, bg=(120, 124, 132)):
    """Orthographic z-buffer rasterizer returning (textured_rgb, clay_rgb)."""
    # Rotate around (cx, cy, 0)
    a = np.radians(yaw_deg)
    b = np.radians(pitch_deg)
    ca, sa = np.cos(a), np.sin(a)
    cb, sb = np.cos(b), np.sin(b)

    p = pos - np.array([cx, cy, 0.0], dtype=np.float32)
    # yaw around Y
    x1 = p[:, 0] * ca + p[:, 2] * sa
    z1 = -p[:, 0] * sa + p[:, 2] * ca
    y1 = p[:, 1]
    # pitch around X
    y2 = y1 * cb - z1 * sb
    z2 = y1 * sb + z1 * cb
    x2 = x1

    nx1 = nrm[:, 0] * ca + nrm[:, 2] * sa
    nz1 = -nrm[:, 0] * sa + nrm[:, 2] * ca
    ny1 = nrm[:, 1]
    ny2 = ny1 * cb - nz1 * sb
    nz2 = ny1 * sb + nz1 * cb
    nx2 = nx1

    W = res
    H = int(round(res * half_h / half_w))
    sx = (x2 / half_w * 0.5 + 0.5) * (W - 1)
    sy = (0.5 - y2 / half_h * 0.5) * (H - 1)

    zbuf = np.full((H, W), -1e9, dtype=np.float32)
    out_tex = np.full((H, W, 3), bg, dtype=np.uint8)
    out_clay = np.full((H, W, 3), bg, dtype=np.uint8)

    t_sx = sx[tris]
    t_sy = sy[tris]
    t_z = z2[tris]
    t_u = uv[tris, 0]
    t_v = uv[tris, 1]
    t_n = np.stack([nx2, ny2, nz2], axis=1)[tris]

    # Frustum cull
    in_x = (t_sx.max(1) >= 0) & (t_sx.min(1) <= W - 1)
    in_y = (t_sy.max(1) >= 0) & (t_sy.min(1) <= H - 1)
    # Front-facing cull (optional; keep all with area > 0)
    x0, y0 = t_sx[:, 0], t_sy[:, 0]
    x1_, y1_ = t_sx[:, 1], t_sy[:, 1]
    x2_, y2_ = t_sx[:, 2], t_sy[:, 2]
    area = (x1_ - x0) * (y2_ - y0) - (x2_ - x0) * (y1_ - y0)
    keep = np.where(in_x & in_y & (np.abs(area) > 1e-3))[0]

    th, tw = tex.shape[:2]
    light_dir = np.array([0.35, 0.45, 0.82], dtype=np.float32)
    light_dir /= np.linalg.norm(light_dir)

    for ti in keep:
        ax, ay = x0[ti], y0[ti]
        bx, by = x1_[ti], y1_[ti]
        cx_, cy_ = x2_[ti], y2_[ti]
        inv_a = 1.0 / area[ti]
        minx = max(0, int(np.floor(min(ax, bx, cx_))))
        maxx = min(W - 1, int(np.ceil(max(ax, bx, cx_))))
        miny = max(0, int(np.floor(min(ay, by, cy_))))
        maxy = min(H - 1, int(np.ceil(max(ay, by, cy_))))
        if minx > maxx or miny > maxy:
            continue
        xs = np.arange(minx, maxx + 1, dtype=np.float32) + 0.5
        ys = np.arange(miny, maxy + 1, dtype=np.float32) + 0.5
        gx, gy = np.meshgrid(xs, ys)
        w0 = ((bx - gx) * (cy_ - gy) - (cx_ - gx) * (by - gy)) * inv_a
        w1 = ((cx_ - gx) * (ay - gy) - (ax - gx) * (cy_ - gy)) * inv_a
        w2 = 1.0 - w0 - w1
        m = (w0 >= -1e-4) & (w1 >= -1e-4) & (w2 >= -1e-4)
        if not m.any():
            continue
        zz = w0 * t_z[ti, 0] + w1 * t_z[ti, 1] + w2 * t_z[ti, 2]
        sub_z = zbuf[miny : maxy + 1, minx : maxx + 1]
        hit = m & (zz > sub_z)
        if not hit.any():
            continue
        sub_z[hit] = zz[hit]
        u = w0[hit] * t_u[ti, 0] + w1[hit] * t_u[ti, 1] + w2[hit] * t_u[ti, 2]
        v = w0[hit] * t_v[ti, 0] + w1[hit] * t_v[ti, 1] + w2[hit] * t_v[ti, 2]
        ui = np.clip((u * (tw - 1)).round().astype(int), 0, tw - 1)
        vi = np.clip((v * (th - 1)).round().astype(int), 0, th - 1)
        nn = (
            w0[hit, None] * t_n[ti, 0]
            + w1[hit, None] * t_n[ti, 1]
            + w2[hit, None] * t_n[ti, 2]
        )
        nlen = np.linalg.norm(nn, axis=1, keepdims=True) + 1e-8
        nn /= nlen
        ndotl = np.clip((nn * light_dir).sum(axis=1), 0.0, 1.0)
        shade = 0.52 + 0.48 * ndotl
        c_tex = np.clip(tex[vi, ui].astype(np.float32) * shade[:, None], 0, 255).astype(np.uint8)
        c_clay = np.clip((0.25 + 0.75 * ndotl)[:, None] * np.array([220, 215, 210]), 0, 255).astype(np.uint8)
        out_tex[miny : maxy + 1, minx : maxx + 1][hit] = c_tex
        out_clay[miny : maxy + 1, minx : maxx + 1][hit] = c_clay
    return out_tex, out_clay


def draw_grid(img: np.ndarray, cx, cy, half_w, half_h, step=0.05):
    im = Image.fromarray(img.copy())
    dr = ImageDraw.Draw(im)
    H, W = img.shape[:2]
    x_start = np.ceil((cx - half_w) / step) * step
    for x in np.arange(x_start, cx + half_w + 1e-6, step):
        px = int(round(((x - cx) / half_w * 0.5 + 0.5) * (W - 1)))
        col = (255, 255, 0) if abs(x) < 1e-4 else (80, 220, 255)
        dr.line([(px, 0), (px, H - 1)], fill=col, width=1)
        dr.text((px + 2, 2), f"{x:+.2f}", fill=col)
    y_start = np.ceil((cy - half_h) / step) * step
    for y in np.arange(y_start, cy + half_h + 1e-6, step):
        py = int(round((0.5 - (y - cy) / half_h * 0.5) * (H - 1)))
        dr.line([(0, py), (W - 1, py)], fill=(80, 255, 120), width=1)
        dr.text((2, py + 2), f"{y:.2f}", fill=(80, 255, 120))
    return np.array(im)


def main():
    _, pos, nrm, uv, tris, tex = load_glb(GLB)

    # 1. Head + collarbone front (textured + clay + grid)
    t_head, c_head = rasterize_ortho(pos, nrm, uv, tris, tex, cx=-0.005, cy=1.54, half_w=0.17, half_h=0.22, res=480, yaw_deg=0)
    t_head_g = draw_grid(t_head, -0.005, 1.54, 0.17, 0.22, step=0.04)
    c_head_g = draw_grid(c_head, -0.005, 1.54, 0.17, 0.22, step=0.04)
    Image.fromarray(np.hstack([t_head, t_head_g, c_head_g])).save(SCRATCH / "diag_head_front.png")

    # 2. Head 3/4 left and right
    t_3ql, _ = rasterize_ortho(pos, nrm, uv, tris, tex, cx=-0.005, cy=1.55, half_w=0.16, half_h=0.20, res=384, yaw_deg=35)
    t_3qr, _ = rasterize_ortho(pos, nrm, uv, tris, tex, cx=-0.005, cy=1.55, half_w=0.16, half_h=0.20, res=384, yaw_deg=-35)
    Image.fromarray(np.hstack([t_3ql, t_3qr])).save(SCRATCH / "diag_head_3q.png")

    # 3. Full front & back with Y grid (0.10m steps) to locate exact bracer, greave, collar, and braid zones
    t_front, _ = rasterize_ortho(pos, nrm, uv, tris, tex, cx=0.0, cy=0.88, half_w=0.35, half_h=0.92, res=420, yaw_deg=0)
    t_back, _ = rasterize_ortho(pos, nrm, uv, tris, tex, cx=0.0, cy=0.88, half_w=0.35, half_h=0.92, res=420, yaw_deg=180)
    t_front_g = draw_grid(t_front, 0.0, 0.88, 0.35, 0.92, step=0.10)
    t_back_g = draw_grid(t_back, 0.0, 0.88, 0.35, 0.92, step=0.10)
    Image.fromarray(np.hstack([t_front_g, t_back_g])).save(SCRATCH / "diag_body_grid.png")
    print("Saved diagnostic images to", SCRATCH)


if __name__ == "__main__":
    main()
