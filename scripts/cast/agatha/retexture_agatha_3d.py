#!/usr/bin/env python3
"""Job 1: Clean adult Agatha 3D texture on agatha_mixamo.glb from agatha_mixamo-v1.glb.

Pass 2 refinements:
  - Unified clean fair skin across face, temples, ears, jaw, neck, and exposed collarbone/chest
    (no chin cutoff line, no collarbone dark mark, vest neckline razor-clean).
  - Wider face projection & blotch-free eye corners / full eyebrow arches / crisp pale silver-grey eyes.
  - Bone-weight gated forearm & shin masks (zero bleed onto tunic hem or gloves/boots).
  - Rich darker neutral charcoal gunmetal steel (not blue-grey) with subtle pewter-silver rim trim.
  - Complete removal of lower-braid white spot and its pale fringe.
"""

import io
import json
import struct
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

SRC_GLB = Path("D:/Git/ebook/.maestro/work/cast-mannequins/agatha-3d/agatha_mixamo-v1.glb")
DST_GLB = Path("D:/Git/ebook/.maestro/work/cast-mannequins/agatha-3d/agatha_mixamo.glb")
HEAD_REF = Path("D:/Git/ebook/TLP/characters/agatha/outfits/practice_braid/head-front.png")
SCRATCH = Path("C:/Users/user/.gemini/antigravity-cli/brain/51ee7346-f5a3-4bdd-9f5e-df105f8cf3ae/scratch")
SCRATCH.mkdir(parents=True, exist_ok=True)


def load_glb(path: Path):
    data = path.read_bytes()
    magic, version, length = struct.unpack_from("<III", data, 0)
    assert magic == 0x46546C67 and version == 2
    json_len, json_type = struct.unpack_from("<II", data, 12)
    assert json_type == 0x4E4F534A
    gltf = json.loads(data[20 : 20 + json_len].decode("utf-8"))
    bin_off = 20 + json_len
    bin_len, bin_type = struct.unpack_from("<II", data, bin_off)
    assert bin_type == 0x004E4942
    buf = data[bin_off + 8 : bin_off + 8 + bin_len]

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
    jnt = read_acc(prim["attributes"]["JOINTS_0"])
    wgt = read_acc(prim["attributes"]["WEIGHTS_0"]).astype(np.float32)
    tris = read_acc(prim["indices"]).reshape(-1, 3)

    img_info = gltf["images"][0]
    bv = gltf["bufferViews"][img_info["bufferView"]]
    ibytes = buf[bv.get("byteOffset", 0) : bv.get("byteOffset", 0) + bv["byteLength"]]
    tex = np.array(Image.open(io.BytesIO(ibytes)).convert("RGB"))
    return gltf, buf, pos, nrm, uv, jnt, wgt, tris, tex


def write_glb_with_edits(
    gltf: dict,
    old_buf: bytes,
    new_png_bytes: bytes,
    new_normals: np.ndarray | None,
    new_joints: np.ndarray | None,
    new_weights: np.ndarray | None,
    out_path: Path,
):
    gltf = json.loads(json.dumps(gltf))
    img_bv_idx = gltf["images"][0]["bufferView"]
    prim = gltf["meshes"][0]["primitives"][0]

    # Map bufferView index -> list of (acc_offset, array, expected_item_bytes)
    bv_patches: dict[int, list[tuple[int, np.ndarray]]] = {}
    for attr_name, arr in (("NORMAL", new_normals), ("JOINTS_0", new_joints), ("WEIGHTS_0", new_weights)):
        if arr is None:
            continue
        acc = gltf["accessors"][prim["attributes"][attr_name]]
        ctype = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}[acc["componentType"]]
        bv_patches.setdefault(acc["bufferView"], []).append((acc.get("byteOffset", 0), arr.astype(ctype)))

    chunks = []
    cur = 0
    for i, bv in enumerate(gltf["bufferViews"]):
        if i == img_bv_idx:
            raw = new_png_bytes
        elif i in bv_patches:
            off = bv.get("byteOffset", 0)
            raw_ba = bytearray(old_buf[off : off + bv["byteLength"]])
            stride = bv.get("byteStride", 0)
            for acc_off, arr in bv_patches[i]:
                row_bytes = arr.shape[1] * arr.dtype.itemsize
                if stride and stride != row_bytes:
                    for vi in range(len(arr)):
                        p0 = acc_off + vi * stride
                        raw_ba[p0 : p0 + row_bytes] = arr[vi].tobytes()
                else:
                    b = arr.tobytes()
                    raw_ba[acc_off : acc_off + len(b)] = b
            raw = bytes(raw_ba)
        else:
            off = bv.get("byteOffset", 0)
            raw = old_buf[off : off + bv["byteLength"]]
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

    json_bytes = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    jpad = (4 - (len(json_bytes) % 4)) % 4
    if jpad:
        json_bytes += b" " * jpad

    total_len = 12 + 8 + len(json_bytes) + 8 + len(new_buf)
    header = struct.pack("<III", 0x46546C67, 2, total_len)
    jhdr = struct.pack("<II", len(json_bytes), 0x4E4F534A)
    bhdr = struct.pack("<II", len(new_buf), 0x004E4942)
    out_path.write_bytes(header + jhdr + json_bytes + bhdr + new_buf)


def fix_armpit_weights_clean(gltf, pos, jnt, wgt, tris):
    """Symmetric, zero-deletion welded skin-weight fix for BOTH right & left armpits."""
    nodes = gltf["nodes"]
    joints = gltf["skins"][0]["joints"]
    J = len(joints)
    jnames = [nodes[ni].get("name", "") for ni in joints]
    ji = {nm: i for i, nm in enumerate(jnames)}

    sp1 = ji["mixamorig:Spine1"]
    sp2 = ji["mixamorig:Spine2"]
    r_sh = ji["mixamorig:RightShoulder"]
    r_arm = ji["mixamorig:RightArm"]
    l_sh = ji["mixamorig:LeftShoulder"]
    l_arm = ji["mixamorig:LeftArm"]

    q = np.round(pos.astype(np.float64) * 20000.0).astype(np.int64)
    _, first_idx, inv = np.unique(q, axis=0, return_index=True, return_inverse=True)
    U = len(first_idx)
    upos = pos[first_idx]

    Wmat = np.zeros((U, J), dtype=np.float64)
    for k in range(4):
        np.add.at(Wmat, (inv, jnt[:, k]), wgt[:, k])
    Wmat /= np.maximum(Wmat.sum(axis=1, keepdims=True), 1e-8)

    utris = inv[tris]
    edges_a = np.concatenate([utris[:, 0], utris[:, 1], utris[:, 2], utris[:, 1], utris[:, 2], utris[:, 0]])
    edges_b = np.concatenate([utris[:, 1], utris[:, 2], utris[:, 0], utris[:, 0], utris[:, 1], utris[:, 2]])
    elen = np.linalg.norm(upos[edges_a] - upos[edges_b], axis=1) + 1e-4
    ew = 1.0 / np.maximum(elen, 0.002)

    ux, uy, uz = upos[:, 0], upos[:, 1], upos[:, 2]

    for side_sign, sh_j, arm_j in [(-1.0, r_sh, r_arm), (+1.0, l_sh, l_arm)]:
        sx = side_sign * ux
        zone = (sx > 0.095) & (sx < 0.215) & (uy > 1.135) & (uy < 1.405)
        if not zone.any():
            continue
        front_braid_shift = (0.018 * smoothstep(0.012, 0.040, uz[zone])) if side_sign > 0 else 0.0
        sx_eff = sx[zone] - front_braid_shift

        t_out = smoothstep(0.105, 0.162, sx_eff)
        below_pit = smoothstep(1.250, 1.185, uy[zone]) * smoothstep(0.115, 0.145, sx_eff)
        w_arm_tgt = np.clip(0.08 + 0.92 * np.maximum(t_out, below_pit), 0.0, 1.0)

        rem = 1.0 - w_arm_tgt
        sp_frac = 0.48 * (1.0 - smoothstep(0.095, 0.138, sx_eff)) * (1.0 - 0.55 * smoothstep(1.25, 1.38, uy[zone]))
        w_sp2_tgt = rem * sp_frac
        w_sh_tgt = rem * (1.0 - sp_frac)

        grp_sum = Wmat[zone, sp1] + Wmat[zone, sp2] + Wmat[zone, sh_j] + Wmat[zone, arm_j]
        blend = (
            0.85
            * smoothstep(0.095, 0.115, sx[zone])
            * (1.0 - smoothstep(0.185, 0.215, sx[zone]))
            * smoothstep(1.135, 1.170, uy[zone])
            * (1.0 - smoothstep(1.375, 1.405, uy[zone]))
        )
        Wmat[zone, sp1] *= (1.0 - blend)
        Wmat[zone, sp2] = Wmat[zone, sp2] * (1.0 - blend) + (grp_sum * w_sp2_tgt) * blend
        Wmat[zone, sh_j] = Wmat[zone, sh_j] * (1.0 - blend) + (grp_sum * w_sh_tgt) * blend
        Wmat[zone, arm_j] = Wmat[zone, arm_j] * (1.0 - blend) + (grp_sum * w_arm_tgt) * blend

    w_sum = np.zeros(U, dtype=np.float64)
    np.add.at(w_sum, edges_a, ew)
    w_sum = np.maximum(w_sum, 1e-8)

    s_alpha = (
        smoothstep(0.082, 0.105, np.abs(ux))
        * (1.0 - smoothstep(0.190, 0.220, np.abs(ux)))
        * smoothstep(1.130, 1.165, uy)
        * (1.0 - smoothstep(1.390, 1.425, uy))
    ) * 0.65

    for _ in range(32):
        nbr = np.zeros_like(Wmat)
        np.add.at(nbr, edges_a, Wmat[edges_b] * ew[:, None])
        nbr /= w_sum[:, None]
        Wmat = Wmat * (1.0 - s_alpha[:, None]) + nbr * s_alpha[:, None]
        Wmat /= np.maximum(Wmat.sum(axis=1, keepdims=True), 1e-8)

    order = np.argsort(-Wmat, axis=1)[:, :4]
    top_w = np.take_along_axis(Wmat, order, axis=1)
    top_w = np.where(top_w < 1e-4, 0.0, top_w)
    top_w /= np.maximum(top_w.sum(axis=1, keepdims=True), 1e-8)
    return order[inv].astype(jnt.dtype), top_w[inv].astype(np.float32)


def compute_smooth_normals(pos: np.ndarray, tris: np.ndarray) -> np.ndarray:
    """Compute area-weighted smooth vertex normals welded across coincident UV-seam vertices."""
    v0 = pos[tris[:, 0]]
    v1 = pos[tris[:, 1]]
    v2 = pos[tris[:, 2]]
    fn = np.cross(v1 - v0, v2 - v0).astype(np.float64)

    # Quantize 3D positions to 0.05mm so UV-split vertices sharing the same point get identical smooth normals
    q = np.round(pos.astype(np.float64) * 20000.0).astype(np.int64)
    # Pack 3 int64 coords into unique rows
    _, inv = np.unique(q, axis=0, return_inverse=True)
    n_uniq = int(inv.max()) + 1
    acc = np.zeros((n_uniq, 3), dtype=np.float64)
    for corner in range(3):
        np.add.at(acc, inv[tris[:, corner]], fn)
    lens = np.linalg.norm(acc, axis=1, keepdims=True)
    acc = np.where(lens > 1e-12, acc / np.maximum(lens, 1e-12), np.array([[0.0, 1.0, 0.0]]))
    return acc[inv].astype(np.float32)


def rasterize_uv_maps(pos, nrm, uv, tris, arm_w, leg_w, H, W):
    """Rasterize 3D pos, nrm, and forearm/leg bone weights into UV space (H x W)."""
    pos_map = np.zeros((H, W, 3), dtype=np.float32)
    nrm_map = np.zeros((H, W, 3), dtype=np.float32)
    arm_map = np.zeros((H, W), dtype=np.float32)
    leg_map = np.zeros((H, W), dtype=np.float32)
    valid = np.zeros((H, W), dtype=bool)

    u_px = uv[:, 0] * (W - 1)
    v_px = uv[:, 1] * (H - 1)

    t_u = u_px[tris]
    t_v = v_px[tris]
    t_p = pos[tris]
    t_n = nrm[tris]
    t_aw = arm_w[tris]
    t_lw = leg_w[tris]

    x0, y0 = t_u[:, 0], t_v[:, 0]
    x1, y1 = t_u[:, 1], t_v[:, 1]
    x2, y2 = t_u[:, 2], t_v[:, 2]
    area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)

    for ti in range(len(tris)):
        a = area[ti]
        if abs(a) < 1e-4:
            continue
        ax, ay = x0[ti], y0[ti]
        bx, by = x1[ti], y1[ti]
        cx, cy = x2[ti], y2[ti]
        minx = max(0, int(np.floor(min(ax, bx, cx))))
        maxx = min(W - 1, int(np.ceil(max(ax, bx, cx))))
        miny = max(0, int(np.floor(min(ay, by, cy))))
        maxy = min(H - 1, int(np.ceil(max(ay, by, cy))))
        if minx > maxx or miny > maxy:
            continue
        inv_a = 1.0 / a
        xs = np.arange(minx, maxx + 1, dtype=np.float32)
        ys = np.arange(miny, maxy + 1, dtype=np.float32)
        gx, gy = np.meshgrid(xs, ys)
        w0 = ((bx - gx) * (cy - gy) - (cx - gx) * (by - gy)) * inv_a
        w1 = ((cx - gx) * (ay - gy) - (ax - gx) * (cy - gy)) * inv_a
        w2 = 1.0 - w0 - w1
        m = (w0 >= -1e-3) & (w1 >= -1e-3) & (w2 >= -1e-3)
        if not m.any():
            continue
        pp = w0[m, None] * t_p[ti, 0] + w1[m, None] * t_p[ti, 1] + w2[m, None] * t_p[ti, 2]
        nn = w0[m, None] * t_n[ti, 0] + w1[m, None] * t_n[ti, 1] + w2[m, None] * t_n[ti, 2]
        nlen = np.linalg.norm(nn, axis=1, keepdims=True) + 1e-8
        nn /= nlen
        aw = w0[m] * t_aw[ti, 0] + w1[m] * t_aw[ti, 1] + w2[m] * t_aw[ti, 2]
        lw = w0[m] * t_lw[ti, 0] + w1[m] * t_lw[ti, 1] + w2[m] * t_lw[ti, 2]
        sl = (slice(miny, maxy + 1), slice(minx, maxx + 1))
        pos_map[sl][m] = pp
        nrm_map[sl][m] = nn
        arm_map[sl][m] = aw
        leg_map[sl][m] = lw
        valid[sl][m] = True

    return pos_map, nrm_map, arm_map, leg_map, valid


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


def dilate_into_gutter(tex: np.ndarray, valid: np.ndarray, iters: int = 10) -> np.ndarray:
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


def retexture():
    print("[retex] Loading GLB and head-front.png...", flush=True)
    gltf, old_buf, pos, nrm, uv, jnt, wgt, tris, tex_orig = load_glb(SRC_GLB)
    H, W = tex_orig.shape[:2]
    head_ref = np.array(Image.open(HEAD_REF).convert("RGB"))

    # Fix armpit skin weights FIRST (eliminates torn white spikes at right armpit & jagged left armpit!)
    new_jnt, new_wgt = fix_armpit_weights_clean(gltf, pos, jnt, wgt, tris)
    print(f"[retex] Smoothed welded armpit skin weights for {len(pos)} verts", flush=True)

    # Compute per-vertex bone weights from the CLEANED skinning for forearm/sleeve/leg masks
    nodes = gltf["nodes"]
    joints = gltf["skins"][0]["joints"]
    name_to_si = {nodes[ni].get("name", ""): si for si, ni in enumerate(joints)}

    def bone_weight(names):
        acc = np.zeros(len(pos), dtype=np.float32)
        for nm in names:
            si = name_to_si.get(nm, -1)
            if si >= 0:
                acc += np.where(new_jnt == si, new_wgt, 0.0).sum(axis=1)
        return acc

    arm_w = bone_weight(["mixamorig:LeftForeArm", "mixamorig:RightForeArm", "mixamorig:LeftArm", "mixamorig:RightArm"])
    leg_w = bone_weight(["mixamorig:LeftLeg", "mixamorig:RightLeg", "mixamorig:LeftFoot", "mixamorig:RightFoot"])

    # Compute smooth welded vertex normals FIRST (used for both shading masks and written back to GLB!)
    smooth_nrm = compute_smooth_normals(pos, tris)
    print(f"[retex] Computed welded smooth normals for {len(pos)} verts", flush=True)

    print(f"[retex] Rasterizing {len(tris)} triangles into {W}x{H} UV space...", flush=True)
    pos_map, nrm_map, arm_map, leg_map, valid = rasterize_uv_maps(pos, smooth_nrm, uv, tris, arm_w, leg_w, H, W)

    out = tex_orig.astype(np.float32).copy()
    px = pos_map[:, :, 0]
    py = pos_map[:, :, 1]
    pz = pos_map[:, :, 2]
    nx = nrm_map[:, :, 0]
    ny = nrm_map[:, :, 1]
    nz = nrm_map[:, :, 2]

    orig_r = tex_orig[:, :, 0].astype(np.float32)
    orig_g = tex_orig[:, :, 1].astype(np.float32)
    orig_b = tex_orig[:, :, 2].astype(np.float32)
    orig_L = 0.299 * orig_r + 0.587 * orig_g + 0.114 * orig_b

    # Sample canonical fair skin tones from head-front.png (outer cheek/forehead/jaw so blend is invisible!)
    fh_patch = head_ref[int(0.32 * head_ref.shape[0]):int(0.39 * head_ref.shape[0]),
                        int(0.36 * head_ref.shape[1]):int(0.64 * head_ref.shape[1])]
    outer_cheek = head_ref[int(0.58 * head_ref.shape[0]):int(0.70 * head_ref.shape[0]),
                           int(0.28 * head_ref.shape[1]):int(0.34 * head_ref.shape[1])]
    jaw_patch = head_ref[int(0.84 * head_ref.shape[0]):int(0.90 * head_ref.shape[0]),
                         int(0.42 * head_ref.shape[1]):int(0.58 * head_ref.shape[1])]
    skin_base = (
        0.45 * np.median(fh_patch.reshape(-1, 3), axis=0)
        + 0.30 * np.median(outer_cheek.reshape(-1, 3), axis=0)
        + 0.25 * np.median(jaw_patch.reshape(-1, 3), axis=0)
    ).astype(np.float32)
    # Soft warm-fair skin on neck/collarbone seamlessly matched to jaw!
    skin_neck = skin_base * np.array([0.97, 0.97, 0.97], dtype=np.float32)
    skin_ear = skin_base * np.array([0.98, 0.92, 0.89], dtype=np.float32)
    print(f"[retex] Sampled skin_base={skin_base.round(1)}, skin_neck={skin_neck.round(1)}", flush=True)

    # =========================================================================
    # 1. CLEAN FACE + SILVER-GREY EYES + UNIFIED HEAD/JAW/NECK/COLLARBONE SKIN
    # =========================================================================
    x_mid = -0.0055
    y_knots = np.array([1.445, 1.466, 1.498, 1.525, 1.568, 1.592, 1.648, 1.680], dtype=np.float32)
    v_knots = np.array([0.995, 0.935, 0.785, 0.680, 0.528, 0.455, 0.255, 0.150], dtype=np.float32)

    # Single unified skin field spanning chin -> neck -> collarbone -> chest V-neck (no horizontal seam!)
    skin_region = valid & (py >= 1.295) & (py <= 1.675) & (np.abs(px - x_mid) < 0.125)
    if skin_region.any():
        u_ref = 0.500 + (px - x_mid) / 0.275
        v_ref = np.interp(py, y_knots, v_knots).astype(np.float32)

        proj_rgb = np.zeros_like(out)
        head_sub = skin_region & (py > 1.445) & (pz > -0.045)
        proj_rgb[head_sub] = sample_bilinear(head_ref, u_ref[head_sub], v_ref[head_sub])

        # Build unified smooth fair base skin for temples, outer cheeks, ears, jawline, neck & chest
        # Gentle vertical transition from face skin_base to neck/chest skin_neck (smooth over y=1.44..1.52)
        t_neck = smoothstep(1.520, 1.440, py)
        clean_skin = (
            skin_base[None, None, :] * (1.0 - t_neck[..., None])
            + skin_neck[None, None, :] * t_neck[..., None]
        )
        # Subtle warm under-chin shading (smooth, never a hard line!)
        under_chin = (
            smoothstep(0.05, -0.50, ny)
            * smoothstep(1.505, 1.468, py)
            * smoothstep(1.425, 1.460, py)
            * smoothstep(0.068, 0.015, np.abs(px - x_mid))
        )
        # Subtle ear warmth
        ear_zone = (
            smoothstep(0.068, 0.082, np.abs(px - x_mid))
            * smoothstep(1.495, 1.522, py)
            * smoothstep(1.612, 1.588, py)
            * smoothstep(-0.040, -0.005, pz)
        )
        # Very soft collarbone dip warmth (no dark lines, just natural fair skin depth)
        clean_skin = clean_skin * (1.0 - 0.07 * under_chin[..., None])
        clean_skin = clean_skin * (1.0 - 0.55 * ear_zone[..., None]) + skin_ear[None, None, :] * (0.55 * ear_zone[..., None])

        # Contour-matched projection of head-front.png with wide smooth feathering across cheeks/jaw/forehead
        # so zero cheek-blush seam, zero temple hair specks, and zero grey background pixels appear!
        half_w_max = np.interp(
            v_ref,
            [0.26, 0.32, 0.41, 0.47, 0.56, 0.68, 0.78, 0.86, 0.93],
            [0.155, 0.182, 0.222, 0.246, 0.244, 0.218, 0.178, 0.125, 0.060],
        ).astype(np.float32)
        # Keep eyes & brows at 100% sharpness (narrower feather near brow tails), wider soft feather on cheeks/forehead/jaw!
        eye_brow_band = smoothstep(0.40, 0.44, v_ref) * (1.0 - smoothstep(0.56, 0.61, v_ref))
        feather_u = 0.080 * (1.0 - 0.65 * eye_brow_band)
        w_u = 1.0 - smoothstep(half_w_max - feather_u, half_w_max, np.abs(u_ref - 0.500))
        w_v_top = smoothstep(0.275, 0.355, v_ref)
        w_v_bot = 1.0 - smoothstep(0.865, 0.940, v_ref)
        w_nz = smoothstep(0.20, 0.52, nz)
        w_z = smoothstep(0.018, 0.048, pz)
        w_proj = (w_u * w_v_top * w_v_bot * w_nz * w_z) * head_sub.astype(np.float32)

        target_skin = proj_rgb * w_proj[..., None] + clean_skin * (1.0 - w_proj[..., None])

        # --- Determine EXACT skin mask (protect hair, braid, vest, linen sleeves, NEVER protect face/collar blotches!) ---
        # A. Head / Face / Ears / Upper Neck (y >= 1.455):
        head_mask = skin_region & (py >= 1.455)
        # Hairline contour curves smoothly down toward temples
        hairline_y = 1.644 - 0.032 * np.clip((px - x_mid) / 0.078, -1.35, 1.35) ** 2
        above_hairline = smoothstep(hairline_y - 0.010, hairline_y + 0.008, py)
        behind_head = smoothstep(0.012, -0.025, pz) * smoothstep(1.488, 1.520, py)
        braid_guard_head = smoothstep(0.036, 0.052, px) * smoothstep(1.520, 1.490, py)

        # Guaranteed blotch-free face interior: covers brows, outer eye corners, cheeks, temples, jaw, chin!
        # Never lets old Hunyuan3D-Paint eye-corner dark blotches masquerade as hair!
        dx_f = (px - x_mid) / 0.082
        dy_f = (py - 1.552) / 0.092
        face_ell = np.sqrt(dx_f * dx_f + dy_f * dy_f)
        core_face = (
            head_mask
            & (face_ell < 0.98)
            & (py < hairline_y - 0.008)
            & (pz > 0.014)
            & (nz > 0.10)
            & (braid_guard_head < 0.3)
        )
        # Outside core_face (hairline wisps, sideburns, behind ears): preserve dark brown hair
        is_hair_orig = (1.0 - smoothstep(78.0, 126.0, orig_L)) * smoothstep(10.0, 26.0, orig_r - orig_b)
        hair_keep = np.clip(np.maximum.reduce([is_hair_orig, above_hairline, behind_head, braid_guard_head]), 0.0, 1.0)
        hair_keep[core_face] = 0.0
        w_head = (1.0 - hair_keep) * head_mask.astype(np.float32)
        w_head = np.where(core_face, 1.0, w_head)

        # B. Lower Neck + Collarbone + V-Neck Chest (y in [1.295, 1.460]):
        chest_mask = skin_region & (py < 1.460)
        # Exact V-neck interior boundary traced from diag_head_front.png (safe inside brown vest straps & clear of braid!)
        # Vest right inner border: (-0.006, 1.300) -> (-0.048, 1.360) -> (-0.072, 1.390) -> (-0.080, 1.425) -> (-0.072, 1.455)
        # Braid / vest left inner border: (+0.006, 1.300) -> (+0.036, 1.360) -> (+0.044, 1.395) -> (+0.044, 1.455)
        x_r_edge = np.interp(py, [1.295, 1.325, 1.360, 1.390, 1.418, 1.455], [-0.006, -0.018, -0.048, -0.072, -0.080, -0.070])
        x_l_edge = np.interp(py, [1.295, 1.325, 1.360, 1.395, 1.430, 1.455], [ 0.006,  0.016,  0.036,  0.044,  0.044,  0.042])

        # Normal skin pixels on neck/chest/back-of-neck (keep vest leather L < 115 and braid L < 115 crisp!)
        is_skin_chest = smoothstep(108.0, 134.0, orig_L)
        # Keep cream linen sleeves untouched (sleeves start outside vest straps at |x| > 0.095)
        not_sleeve = 1.0 - smoothstep(0.088, 0.102, np.abs(px))

        # Force-clean the RIGHT COLLARBONE dark mark ONLY strictly inside the V-neck skin polygon
        # (never nibbling the brown vest strap at x < x_r_edge!)
        in_collar_clean = (
            chest_mask
            & (py >= 1.380) & (py <= 1.456)
            & (px >= x_r_edge + 0.002)
            & (px <= x_l_edge - 0.002)
            & (pz > -0.008)
            & ((nz > 0.08) | (ny > 0.25))
        )
        # Also force-clean front of neck right under chin (y in [1.435, 1.460], |x - x_mid| < 0.052, z > 0.015)
        in_upper_neck = (
            chest_mask
            & (py >= 1.430)
            & (np.abs(px - x_mid) < 0.052)
            & (pz > 0.012)
        )

        w_chest = np.where(in_collar_clean | in_upper_neck, 1.0, is_skin_chest * not_sleeve * chest_mask.astype(np.float32))
        # Extra guard: never touch dark braid on left side (px > 0.044, orig_L < 120) or dark vest straps outside x_r_edge
        w_chest = np.where((px > x_l_edge) & (orig_L < 125.0) & (py < 1.455), 0.0, w_chest)
        w_chest = np.where((px < x_r_edge) & (orig_L < 125.0) & (py < 1.440), 0.0, w_chest)
        # Back of neck skin above vest collar (y in [1.425, 1.460], pz < -0.015, orig_L > 118)
        w_chest = np.where(chest_mask & (pz < -0.015) & (py > 1.425) & (orig_L > 118.0), 0.95, w_chest)

        # Seamless vertical crossfade between head_mask and chest_mask (both use the SAME target_skin!)
        w_skin = np.where(py >= 1.455, w_head, w_chest)
        # Also handle any overlap smoothly around y=1.455
        out = out * (1.0 - w_skin[..., None]) + target_skin * w_skin[..., None]

    # =========================================================================
    # 2. REMOVE BRIGHT WHITE DOT + GREY RING ON LOWER BRAID + LEFT UNDER-SLEEVE BRAID BLEED
    # =========================================================================
    braid_spot = (
        valid
        & (px > 0.068) & (px < 0.152)
        & (py > 1.115) & (py < 1.248)
        & (pz > 0.015)
        & ((orig_L > 74.0) | ((orig_r - orig_b) < 20.0))
    )
    if braid_spot.any():
        braid_clean_zone = (
            valid
            & (px > 0.075) & (px < 0.145)
            & (py > 1.120) & (py < 1.280)
            & (pz > 0.015)
            & (orig_L < 88.0)
        )
        braid_med = np.median(tex_orig[braid_clean_zone], axis=0).astype(np.float32) if braid_clean_zone.any() else np.array([78.0, 48.0, 31.0])
        bshade = 0.85 + 0.28 * np.clip(nz, 0.0, 1.0)
        out[braid_spot] = np.clip(braid_med[None, :] * bshade[braid_spot, None], 0, 255)
        print(f"[retex] Cleaned braid white spot: {braid_spot.sum()} texels -> braid_med={braid_med.round(1)}", flush=True)

    # Clean baked dark-brown braid shadow bleed on the inner-lower LEFT cream linen sleeve (visible when left arm raises!)
    left_sleeve_bleed = (
        valid
        & (arm_map > 0.45)
        & (px > 0.122) & (px < 0.215)
        & (py > 1.115) & (py < 1.295)
        & (pz < 0.025)
        & (orig_L < 135.0)
    )
    if left_sleeve_bleed.any():
        sleeve_ref_zone = valid & (arm_map > 0.60) & (px > 0.145) & (py > 1.15) & (py < 1.32) & (orig_L > 165.0)
        sleeve_med = np.median(tex_orig[sleeve_ref_zone], axis=0).astype(np.float32) if sleeve_ref_zone.any() else np.array([216.0, 194.0, 168.0])
        # Subtle warm under-sleeve shade so it blends seamlessly with the linen sleeve
        w_ls = smoothstep(0.45, 0.62, arm_map) * (1.0 - smoothstep(110.0, 138.0, orig_L)) * left_sleeve_bleed.astype(np.float32)
        sshade = 0.82 + 0.16 * np.clip(0.5 + 0.5 * ny, 0.0, 1.0)
        target_ls = np.clip(sleeve_med[None, None, :] * sshade[..., None], 0, 255)
        out = out * (1.0 - w_ls[..., None]) + target_ls * w_ls[..., None]
        print(f"[retex] Cleaned left under-sleeve brown bleed: {(w_ls > 0.4).sum()} texels -> sleeve_med={sleeve_med.round(1)}", flush=True)

    # =========================================================================
    # 3. RECOLOR FOREARM GUARDS -> RICH DARK CHARCOAL STEEL (bone-gated!)
    # =========================================================================
    # Strictly gated by arm bone weight (arm_map > 0.45) so tunic hem is NEVER touched!
    forearm_zone = (
        valid
        & (arm_map > 0.45)
        & (py >= 0.930)
        & (py <= 1.115)
        & (orig_L < 126.0)
    )
    if forearm_zone.any():
        t = np.clip((orig_L - 26.0) / 72.0, 0.0, 1.0)
        # Subtle metallic sheen along the curved outer/front armor plate (neutral dark steel, NOT blue!)
        spec = np.clip(0.55 * np.abs(nx) + 0.55 * np.clip(nz, 0.0, 1.0), 0.0, 1.0) ** 2.6
        steel_r = 38.0 + 34.0 * t + 26.0 * spec
        steel_g = 39.0 + 35.0 * t + 27.0 * spec
        steel_b = 40.0 + 36.0 * t + 28.0 * spec
        steel_rgb = np.stack([steel_r, steel_g, steel_b], axis=-1)

        # Crisp thin pewter-silver rim strictly on the dark bracer side (orig_L < 104 so never on cream sleeve!)
        sleeve_edge_y = 1.064 + 0.036 * np.clip((np.abs(px) - 0.175) / 0.065, 0.0, 1.0)
        top_rim = (np.abs(py - (sleeve_edge_y - 0.004)) < 0.0045) & (py > 1.056) & (orig_L < 104.0)
        bot_rim = (py >= 0.935) & (py <= 0.942)
        # Keep the thin upper brown leather strap (y in [1.042, 1.057]) warm brown leather like practice_braid!
        upper_strap = (py >= 1.042) & (py <= 1.057)

        rim_mask = (top_rim | bot_rim) & forearm_zone
        rim_rgb = np.array([134.0, 138.0, 143.0], dtype=np.float32)

        w_fa = (
            smoothstep(0.928, 0.935, py)
            * (1.0 - smoothstep(106.0, 126.0, orig_L))
            * smoothstep(0.45, 0.65, arm_map)
        )
        w_fa = np.where(upper_strap, 0.0, w_fa) * forearm_zone.astype(np.float32)

        target_fa = np.where(rim_mask[..., None], rim_rgb[None, None, :], steel_rgb)
        out = out * (1.0 - w_fa[..., None]) + target_fa * w_fa[..., None]
        print(f"[retex] Recolored forearm guards to dark steel: {(w_fa > 0.5).sum()} texels", flush=True)

    # =========================================================================
    # 4. RECOLOR SHIN GUARDS (GREAVES) -> RICH DARK CHARCOAL STEEL (bone-gated!)
    # =========================================================================
    leg_zone = valid & (leg_map > 0.45) & (py >= 0.200) & (py <= 0.508)
    if leg_zone.any():
        is_left = px > 0.0
        xc = np.where(is_left, 0.132, -0.138)
        zc = -0.026
        dx_l = px - xc
        dz_l = pz - zc
        outer_x = np.where(is_left, dx_l, -dx_l)

        y_top_rim = 0.462 + 0.028 * np.clip((outer_x + 0.015) / 0.065, 0.0, 1.0) + 0.006 * np.clip(-dz_l / 0.05, 0.0, 1.0)
        y_bot_rim = 0.212

        # Preserve protruding brown leather side buckles at y~0.388 and y~0.240
        in_buckle_y = ((py >= 0.365) & (py <= 0.412)) | ((py >= 0.220) & (py <= 0.265))
        is_buckle = in_buckle_y & (np.abs(dx_l) > 0.052) & (np.abs(dz_l) < 0.036)

        in_greave = leg_zone & (py >= y_bot_rim - 0.004) & (py <= y_top_rim + 0.005) & (~is_buckle)

        # Rich dark neutral charcoal gunmetal steel matching practice_braid/body-front.png
        t_g = np.clip((orig_L - 22.0) / 76.0, 0.0, 1.0)
        spec_g = np.clip(0.85 * np.abs(nz) + 0.35 * np.abs(nx), 0.0, 1.0) ** 2.6
        g_r = 36.0 + 36.0 * t_g + 28.0 * spec_g
        g_g = 37.0 + 37.0 * t_g + 29.0 * spec_g
        g_b = 38.0 + 38.0 * t_g + 30.0 * spec_g
        greave_rgb = np.stack([g_r, g_g, g_b], axis=-1)

        # Thin subtle pewter-silver top V-rim and bottom rim
        rim_top_g = (np.abs(py - y_top_rim) < 0.0048) & in_greave
        rim_bot_g = (np.abs(py - y_bot_rim) < 0.0045) & in_greave
        rim_g_col = np.array([138.0, 141.0, 146.0], dtype=np.float32)

        target_g = np.where((rim_top_g | rim_bot_g)[..., None], rim_g_col[None, None, :], greave_rgb)

        w_g = (
            smoothstep(y_bot_rim - 0.005, y_bot_rim + 0.002, py)
            * (1.0 - smoothstep(y_top_rim + 0.002, y_top_rim + 0.008, py))
            * in_greave.astype(np.float32)
        )
        out = out * (1.0 - w_g[..., None]) + target_g * w_g[..., None]
        print(f"[retex] Recolored shin guards to dark steel: {(w_g > 0.5).sum()} texels", flush=True)

    # =========================================================================
    # 5. DILATE UV GUTTERS & PACK INTO agatha_mixamo.glb
    # =========================================================================
    out_u8 = np.clip(out, 0, 255).astype(np.uint8)
    out_u8 = dilate_into_gutter(out_u8, valid, iters=10)

    tex_out_path = SCRATCH / "agatha3d_tex_cleaned.png"
    Image.fromarray(out_u8).save(tex_out_path)

    buf_io = io.BytesIO()
    Image.fromarray(out_u8).save(buf_io, format="PNG", optimize=True)
    new_png = buf_io.getvalue()
    write_glb_with_edits(gltf, old_buf, new_png, smooth_nrm, new_jnt, new_wgt, DST_GLB)
    print(f"[retex] Wrote {DST_GLB} ({DST_GLB.stat().st_size / 1e6:.2f} MB, tex PNG {len(new_png) / 1e6:.2f} MB)", flush=True)


if __name__ == "__main__":
    retexture()
