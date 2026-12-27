#!/usr/bin/env python3
"""Procedural Blender (bpy) builder and renderer for Akila (practice_sword_pipe).

Builds Akila as a smooth, sculpted character mannequin in flat sheet-sampled
colours (no image textures), rigged to a Mixamo-named skeleton (`mixamorig:*`)
in a T-pose ready for Blockout's mocap loader, <= 20,000 triangles.

Coordinate convention:
- Built in Blender Z-up, metres, soles at Z = 0, total height = 1.70 m.
- Faces -Y in Blender (anatomical Left = +X, anatomical Right = -X).
- Exported GLB (export_yup=True) faces +Z in glTF with Y-up, soles at Y = 0,
  height = 1.70 m — matching Mixamo & `scripts/verify_mixamo_glb.py` so Blockout's
  mocap loader (`fileToEntity` / `wrapper.rotation.y = Math.PI`) flips it cleanly
  to face -Z in entity space.

Outputs written to `--out-dir`:
  akila.blend, akila.glb, akila-empty-scabbard.glb, akila-sword.glb,
  front.png, threequarter.png, side.png, back.png, head.png, far.png
"""

from __future__ import annotations

import argparse
import math
from pathlib import Path
from typing import Callable

import bpy
import bmesh
from mathutils import Euler, Matrix, Quaternion, Vector


# ---------------------------------------------------------------------------
# Color utilities (sRGB hex -> Blender linear RGB)
# ---------------------------------------------------------------------------

def srgb_to_linear_channel(c: float) -> float:
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear(hex_color: str) -> tuple[float, float, float, float]:
    h = hex_color.lstrip("#")
    r = int(h[0:2], 16) / 255.0
    g = int(h[2:4], 16) / 255.0
    b = int(h[4:6], 16) / 255.0
    return (
        srgb_to_linear_channel(r),
        srgb_to_linear_channel(g),
        srgb_to_linear_channel(b),
        1.0,
    )


# Sampled flat palette from Akila's practice_sword_pipe sheets
PALETTE = {
    "skin": ("#cf7b46", 0.68, 0.0),          # deep weathered warm tan
    "skin_lip": ("#a65836", 0.64, 0.0),      # subtle warm closed lip tone
    "hair": ("#e2deda", 0.74, 0.0),          # bright silver-white hair & brows
    "moustache": ("#c9c4be", 0.76, 0.0),     # full silver moustache, slightly deeper root tone
    "hair_tie": ("#5e341c", 0.72, 0.0),      # brown leather cord hair tie
    "eye_sclera": ("#ebe5dc", 0.35, 0.0),    # eye white
    "eye_iris": ("#3a1c0c", 0.28, 0.0),      # calm dark brown iris
    "eye_pupil": ("#100906", 0.22, 0.0),     # pupil / dark lash line
    "tunic": ("#883925", 0.84, 0.0),         # deep rust-crimson woven tunic
    "tunic_trim": ("#6d2a1b", 0.86, 0.0),    # darker crimson wrap lapel/cuff/hem accent
    "sash": ("#312b28", 0.88, 0.0),          # dark charcoal wrapped waist sash
    "sash_tail": ("#473f3b", 0.86, 0.0),     # hanging charcoal sash tails
    "trousers": ("#53453e", 0.86, 0.0),      # loose gathered charcoal-taupe trousers
    "boot": ("#864e33", 0.78, 0.0),          # warm brown wrapped leather boots
    "boot_dark": ("#5c3521", 0.80, 0.0),     # darker brown wrap bands & flat soles
    "pipe_brass": ("#c99a40", 0.35, 0.45),   # brass pipe bowl, twin rings & end cap
    "pipe_silver": ("#6c6862", 0.40, 0.35),  # engraved pewter-silver pipe stem
    "pipe_dark": ("#241e1a", 0.90, 0.0),     # hollow inside pipe bowl
    "scabbard": ("#4d2d1d", 0.74, 0.0),      # dark brown leather scabbard & grip
    "scabbard_wrap": ("#381f13", 0.78, 0.0), # darker raised leather wrap ridges on scabbard & grip
    "scabbard_inside": ("#1c120d", 0.92, 0.0),  # dark hollow throat inside empty scabbard
    "gold": ("#d3a444", 0.45, 0.25),         # ornate gold pommel, guard, mid-band, chape
    "citrine": ("#f7c922", 0.45, 0.12),      # vivid faceted golden-yellow citrine diamond
    "blade_steel": ("#c2c9d1", 0.45, 0.25),  # forged steel longsword blade
}


def make_materials() -> dict[str, bpy.types.Material]:
    mats: dict[str, bpy.types.Material] = {}
    for name, (hx, rough, metal) in PALETTE.items():
        mat = bpy.data.materials.new(name=f"mat_{name}")
        mat.use_nodes = True
        bsdf = mat.node_tree.nodes.get("Principled BSDF")
        bsdf.inputs["Base Color"].default_value = hex_to_linear(hx)
        bsdf.inputs["Roughness"].default_value = rough
        bsdf.inputs["Metallic"].default_value = metal
        if "Specular IOR Level" in bsdf.inputs:
            bsdf.inputs["Specular IOR Level"].default_value = 0.35 if metal == 0.0 else 0.58
        mats[name] = mat
    return mats


# ---------------------------------------------------------------------------
# Smooth bmesh geometry helpers
# ---------------------------------------------------------------------------

def smooth_shade(obj: bpy.types.Object) -> None:
    me = obj.data
    me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    me.update()


def finish_bmesh(
    bm: bmesh.types.BMesh,
    name: str,
    mat: bpy.types.Material | list[bpy.types.Material],
    collection: bpy.types.Collection,
    smooth: bool = True,
) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    collection.objects.link(obj)
    if isinstance(mat, list):
        for m in mat:
            obj.data.materials.append(m)
    else:
        obj.data.materials.append(mat)
    if smooth:
        smooth_shade(obj)
    return obj


def add_loft(
    bm: bmesh.types.BMesh,
    rings: list[list[Vector]],
    cap_start: bool = True,
    cap_end: bool = True,
    closed_u: bool = False,
    mat_idx: int = 0,
) -> list[list[bmesh.types.BMVert]]:
    bm_rings: list[list[bmesh.types.BMVert]] = []
    for ring in rings:
        bm_rings.append([bm.verts.new(p) for p in ring])
    n = len(rings[0])
    ring_count = len(bm_rings)
    pairs = [(i, (i + 1) % ring_count) for i in range(ring_count if closed_u else ring_count - 1)]
    for i0, i1 in pairs:
        r0 = bm_rings[i0]
        r1 = bm_rings[i1]
        for j in range(n):
            jn = (j + 1) % n
            try:
                f = bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
                f.material_index = mat_idx
            except ValueError:
                pass
    if not closed_u and cap_start and len(bm_rings[0]) >= 3:
        c0 = sum((v.co for v in bm_rings[0]), Vector()) / n
        cv = bm.verts.new(c0)
        r0 = bm_rings[0]
        for j in range(n):
            jn = (j + 1) % n
            try:
                f = bm.faces.new((r0[jn], r0[j], cv))
                f.material_index = mat_idx
            except ValueError:
                pass
    if not closed_u and cap_end and len(bm_rings[-1]) >= 3:
        c1 = sum((v.co for v in bm_rings[-1]), Vector()) / n
        cv = bm.verts.new(c1)
        r1 = bm_rings[-1]
        for j in range(n):
            jn = (j + 1) % n
            try:
                f = bm.faces.new((r1[j], r1[jn], cv))
                f.material_index = mat_idx
            except ValueError:
                pass
    return bm_rings


def add_tube_along_curve(
    bm: bmesh.types.BMesh,
    points: list[Vector],
    radii: list[tuple[float, float]],
    segs: int = 12,
    cap_start: bool = True,
    cap_end: bool = True,
    closed_loop: bool = False,
    mat_idx: int = 0,
    up_hint: Vector = Vector((0.0, 0.0, 1.0)),
    twist_fn: Callable[[int, float], float] | None = None,
) -> None:
    m = len(points)
    rings: list[list[Vector]] = []
    prev_n: Vector | None = None
    for idx, p in enumerate(points):
        if closed_loop:
            t = (points[(idx + 1) % m] - points[(idx - 1) % m]).normalized()
            n_vec = up_hint - t * up_hint.dot(t)
            if n_vec.length < 1e-5:
                n_vec = Vector((1.0, 0.0, 0.0))
            n_vec.normalize()
        else:
            if idx == 0:
                t = (points[1] - points[0]).normalized()
            elif idx == m - 1:
                t = (points[-1] - points[-2]).normalized()
            else:
                t = (points[idx + 1] - points[idx - 1]).normalized()
            if prev_n is None:
                ref = up_hint if abs(t.dot(up_hint)) < 0.92 else Vector((1.0, 0.0, 0.0))
                n_vec = (ref - t * ref.dot(t)).normalized()
            else:
                n_vec = prev_n - t * prev_n.dot(t)
                if n_vec.length < 1e-5:
                    n_vec = Vector((1.0, 0.0, 0.0))
                n_vec.normalize()
            prev_n = n_vec
        b_vec = t.cross(n_vec).normalized()
        ra, rb = radii[idx]
        ring: list[Vector] = []
        for s in range(segs):
            ang = (2.0 * math.pi * s) / segs
            scale = 1.0 + (twist_fn(idx, ang) if twist_fn else 0.0)
            pt = p + (n_vec * (math.cos(ang) * ra) + b_vec * (math.sin(ang) * rb)) * scale
            ring.append(pt)
        rings.append(ring)
    add_loft(
        bm,
        rings,
        cap_start=(False if closed_loop else cap_start),
        cap_end=(False if closed_loop else cap_end),
        closed_u=closed_loop,
        mat_idx=mat_idx,
    )


def add_ellipsoid(
    bm: bmesh.types.BMesh,
    center: Vector,
    radii: tuple[float, float, float],
    rot: Matrix | None = None,
    u_segs: int = 14,
    v_segs: int = 9,
    mat_idx: int = 0,
) -> None:
    rx, ry, rz = radii
    R = rot if rot is not None else Matrix.Identity(3)
    top = bm.verts.new(center + R @ Vector((0.0, 0.0, rz)))
    bot = bm.verts.new(center + R @ Vector((0.0, 0.0, -rz)))
    rings: list[list[bmesh.types.BMVert]] = []
    for iv in range(1, v_segs):
        phi = math.pi * 0.5 - (math.pi * iv) / v_segs
        cp = math.cos(phi)
        sp = math.sin(phi)
        ring = []
        for iu in range(u_segs):
            th = (2.0 * math.pi * iu) / u_segs
            local = Vector((rx * cp * math.cos(th), ry * cp * math.sin(th), rz * sp))
            ring.append(bm.verts.new(center + R @ local))
        rings.append(ring)
    for iu in range(u_segs):
        iun = (iu + 1) % u_segs
        f = bm.faces.new((top, rings[0][iu], rings[0][iun]))
        f.material_index = mat_idx
    for iv in range(len(rings) - 1):
        r0 = rings[iv]
        r1 = rings[iv + 1]
        for iu in range(u_segs):
            iun = (iu + 1) % u_segs
            f = bm.faces.new((r0[iu], r1[iu], r1[iun], r0[iun]))
            f.material_index = mat_idx
    last = rings[-1]
    for iu in range(u_segs):
        iun = (iu + 1) % u_segs
        f = bm.faces.new((last[iu], bot, last[iun]))
        f.material_index = mat_idx


# ---------------------------------------------------------------------------
# Key anatomical anchors (Akila: 1.70 m, slightly stooped, Blender Z-up)
# Facing -Y, anatomical Left = +X, anatomical Right = -X, soles at Z = 0.0
# ---------------------------------------------------------------------------

SHOULDER_Z = 1.348
SHOULDER_Y = 0.016
SHOULDER_X = 0.172
ELBOW_X = 0.432
WRIST_X = 0.672
PALM_MID_X = 0.752
FINGERTIP_X = 0.838
HIP_X = 0.098
HIP_Z = 0.865
KNEE_Z = 0.475
ANKLE_Z = 0.085

# Sword rigid carry geometry measured directly from body-front.png, studio-front.png & body-side-left.png:
# - Total 3D length = 1.060 m (hilt 0.265 m + scabbard 0.795 m)
# - Front projection: pommel (-0.04, 1.02) -> guard (+0.105, 0.935) -> chape tip (+0.542, 0.681)
# - Side projection:  pommel (-0.346, 1.02) -> guard (-0.142, 0.935) -> chape tip (+0.470, 0.681)
SWORD_GUARD_POS = Vector((0.105, -0.148, 0.935))
SWORD_AXIS_X = Vector((0.55, 0.77, -0.32)).normalized()


# ---------------------------------------------------------------------------
# 1. Head, Neck, Face, Ears, Brows, Eyes, Continuous Moustache
# ---------------------------------------------------------------------------

def build_head_and_neck(mats: dict[str, bpy.types.Material], col: bpy.types.Collection) -> list[bpy.types.Object]:
    objs: list[bpy.types.Object] = []

    # --- Silky-smooth bald cranium + long lean angular elderly face + sinewy neck ---
    bm = bmesh.new()
    segs = 44
    neck_head_slices = [
        # (z, yc, rx, ry_front, ry_back, tag)
        (1.260, -0.014, 0.092, 0.072, 0.068, "chest"),
        (1.315, -0.016, 0.068, 0.056, 0.058, "chest"),
        (1.358, -0.015, 0.047, 0.045, 0.048, "neck"),
        (1.400, -0.023, 0.044, 0.044, 0.046, "neck"),
        (1.436, -0.032, 0.043, 0.046, 0.045, "neck_top"),
        # Clean crisp under-jaw shelf
        (1.454, -0.044, 0.042, 0.054, 0.040, "underchin"),
        # Prominent lean squared chin
        (1.470, -0.042, 0.046, 0.083, 0.042, "chin"),
        (1.492, -0.038, 0.058, 0.087, 0.056, "jaw"),
        # Mouth / lean hollow cheeks
        (1.516, -0.035, 0.065, 0.088, 0.073, "mouth"),
        (1.540, -0.033, 0.070, 0.088, 0.088, "cheek_low"),
        # Defined cheekbones
        (1.565, -0.031, 0.077, 0.087, 0.098, "cheekbone"),
        # Deep-set orbital level
        (1.588, -0.030, 0.076, 0.081, 0.104, "eyes"),
        # Prominent supraorbital brow ridge
        (1.608, -0.029, 0.077, 0.088, 0.106, "brow"),
        # Extra-smooth tall elderly bald dome (dense top rings for butter-smooth silhouette!)
        (1.624, -0.026, 0.077, 0.085, 0.105, "forehead"),
        (1.640, -0.023, 0.075, 0.081, 0.101, "crown1"),
        (1.654, -0.020, 0.071, 0.076, 0.095, "crown2"),
        (1.666, -0.017, 0.065, 0.068, 0.086, "crown3"),
        (1.676, -0.014, 0.057, 0.059, 0.074, "crown4"),
        (1.684, -0.012, 0.047, 0.048, 0.060, "crown5"),
        (1.691, -0.010, 0.035, 0.036, 0.045, "crown6"),
        (1.696, -0.009, 0.022, 0.023, 0.028, "crown7"),
        (1.699, -0.008, 0.010, 0.010, 0.012, "crown8"),
        (1.700, -0.007, 0.003, 0.003, 0.004, "crown_tip"),
    ]

    rings: list[list[Vector]] = []
    for z, yc, rx, ry_f, ry_b, tag in neck_head_slices:
        ring: list[Vector] = []
        for s in range(segs):
            ang = (2.0 * math.pi * s) / segs
            ca = math.cos(ang)
            sa = math.sin(ang)
            x = rx * ca
            y = yc + (ry_b * sa if sa >= 0 else ry_f * sa)

            front_w = max(0.0, -sa)
            side_w = abs(ca)

            if tag == "chin":
                if front_w > 0.45:
                    y -= 0.008 * (front_w ** 2)
                    x *= 0.86 + 0.14 * side_w
            elif tag == "jaw":
                y -= 0.004 * (front_w ** 2)
                if 0.42 < side_w < 0.88 and sa < 0.25:
                    x *= 1.03
            elif tag == "mouth":
                y -= 0.004 * (front_w ** 3)
                if 0.48 < side_w < 0.90 and sa < 0.05:
                    x *= 0.91
            elif tag == "cheek_low":
                if 0.50 < side_w < 0.90 and sa < 0.10:
                    x *= 0.92
            elif tag == "cheekbone":
                if 0.55 < side_w < 0.92 and sa < -0.05:
                    x *= 1.05
                    y -= 0.005
            elif tag == "eyes":
                eye_lobe = math.exp(-((abs(ca) - 0.42) / 0.22) ** 2) * (front_w ** 2)
                y += 0.010 * eye_lobe
                bridge = math.exp(-(ca / 0.14) ** 2) * (front_w ** 2)
                y -= 0.008 * bridge
            elif tag == "brow":
                brow_ridge = math.exp(-((abs(ca) - 0.36) / 0.36) ** 2) * (front_w ** 2)
                y -= 0.007 * brow_ridge
            elif tag == "neck":
                if front_w > 0.7:
                    y -= 0.003 * (front_w ** 3)

            ring.append(Vector((x, y, z)))
        rings.append(ring)

    add_loft(bm, rings, cap_start=True, cap_end=True, mat_idx=0)
    objs.append(finish_bmesh(bm, "akila_head_neck", mats["skin"], col))

    # --- Prominent long slightly aquiline nose (seamlessly fused into mid-face) ---
    bm_nose = bmesh.new()
    nose_sections = [
        (-0.116, 1.608, 0.011, -0.090),
        (-0.126, 1.595, 0.010, -0.092),
        (-0.140, 1.577, 0.012, -0.095),
        (-0.151, 1.559, 0.014, -0.098),
        (-0.154, 1.547, 0.013, -0.100),
        (-0.138, 1.539, 0.012, -0.102),
        (-0.118, 1.538, 0.011, -0.098),
    ]
    n_rings = []
    for y_t, z_t, hw, y_b in nose_sections:
        ring = []
        for s in range(12):
            a = (2.0 * math.pi * s) / 12
            px = hw * math.cos(a) * (0.74 if math.sin(a) < 0 else 1.08)
            py = 0.5 * (y_t + y_b) + 0.5 * (y_b - y_t) * math.sin(a)
            ring.append(Vector((px, py, z_t)))
        n_rings.append(ring)
    add_loft(bm_nose, n_rings, cap_start=True, cap_end=True)
    for side in (-1.0, 1.0):
        add_ellipsoid(bm_nose, Vector((side * 0.0125, -0.125, 1.547)), (0.0085, 0.0115, 0.0075), u_segs=9, v_segs=6)
    objs.append(finish_bmesh(bm_nose, "akila_nose", mats["skin"], col))

    # --- Subtle amused closed lower lip beneath moustache ---
    bm_lips = bmesh.new()
    lip_pts = []
    lip_rad = []
    for i in range(9):
        u = -1.0 + 2.0 * i / 8.0
        x = u * 0.024
        y = -0.127 + 0.009 * (u * u)
        z = 1.512 + 0.0028 * (u * u)
        lip_pts.append(Vector((x, y, z)))
        taper = max(0.25, 1.0 - 0.72 * (u * u))
        lip_rad.append((0.0052 * taper, 0.0046 * taper))
    add_tube_along_curve(bm_lips, lip_pts, lip_rad, segs=8)
    objs.append(finish_bmesh(bm_lips, "akila_lips", mats["skin_lip"], col))

    # --- Solid sculpted ears, compact and tucked close to the head (NO open-loop handles!) ---
    bm_ears = bmesh.new()
    for side in (-1.0, 1.0):
        # Single continuous solid ear pinna lofted from deep head-root (x=0.066) smoothly out
        # to a rounded outer rim (x=0.086), angled gently backward along the side of the skull.
        ear_slices = [
            # (x_abs, y_center, z_center, ry_half, rz_half)
            (0.064, -0.024, 1.572, 0.014, 0.020),  # deep root embedded cleanly inside head
            (0.072, -0.021, 1.573, 0.017, 0.025),  # ear attachment base
            (0.079, -0.017, 1.574, 0.018, 0.027),  # full solid pinna body
            (0.084, -0.014, 1.574, 0.016, 0.025),  # sculpted outer edge
            (0.086, -0.012, 1.574, 0.010, 0.018),  # rounded smooth outer rim
        ]
        e_rings: list[list[Vector]] = []
        e_segs = 14
        for idx_e, (xa, yc, zc, ry, rz) in enumerate(ear_slices):
            ring = []
            for s in range(e_segs):
                a = (2.0 * math.pi * s) / e_segs
                ca = math.cos(a)  # -1 = front (-Y), +1 = back (+Y)
                sa = math.sin(a)  # +1 = top (+Z), -1 = bottom lobe (-Z)
                # Slightly wider at top helix, gently narrower toward earlobe at bottom
                width_taper = 1.0 + 0.16 * sa - 0.14 * max(0.0, -sa)
                py = yc + ry * ca * width_taper
                pz = zc + rz * sa
                # Gentle shallow concha cup on front-inner face (solid, never a hole!)
                cup = -0.0022 * max(0.0, -ca) if idx_e == 3 else 0.0
                px = side * (xa + cup)
                ring.append(Vector((px, py, pz)))
            if side < 0:
                ring.reverse()
            e_rings.append(ring)
        add_loft(bm_ears, e_rings, cap_start=True, cap_end=True)
    objs.append(finish_bmesh(bm_ears, "akila_ears", mats["skin"], col))

    # --- Deep-set attentive dark brown eyes + eyelids + dark lash rim ---
    bm_eyes = bmesh.new()
    bm_lids = bmesh.new()
    eye_y = -0.109
    eye_z = 1.586
    eye_x = 0.029
    for side in (-1.0, 1.0):
        ec = Vector((side * eye_x, eye_y, eye_z))
        add_ellipsoid(bm_eyes, ec, (0.0125, 0.0115, 0.0110), u_segs=10, v_segs=7, mat_idx=0)
        ic = ec + Vector((side * 0.0005, -0.0098, 0.0000))
        add_ellipsoid(bm_eyes, ic, (0.0068, 0.0032, 0.0068), u_segs=10, v_segs=5, mat_idx=1)
        pc = ec + Vector((side * 0.0005, -0.0124, 0.0000))
        add_ellipsoid(bm_eyes, pc, (0.0033, 0.0014, 0.0033), u_segs=8, v_segs=4, mat_idx=2)

        up_pts = [
            ec + Vector((side * (-0.014), -0.005, 0.001)),
            ec + Vector((side * (-0.006), -0.011, 0.0082)),
            ec + Vector((side * 0.005, -0.010, 0.0082)),
            ec + Vector((side * 0.015, -0.003, 0.001)),
        ]
        add_tube_along_curve(bm_lids, up_pts, [(0.003, 0.003), (0.0046, 0.0048), (0.0046, 0.0048), (0.003, 0.003)], segs=7, mat_idx=0)
        lash_pts = [p + Vector((0.0, -0.0020, -0.0024)) for p in up_pts]
        add_tube_along_curve(bm_lids, lash_pts, [(0.0012, 0.0012), (0.0018, 0.0018), (0.0018, 0.0018), (0.0012, 0.0012)], segs=5, mat_idx=1)
        lo_pts = [
            ec + Vector((side * (-0.013), -0.005, -0.001)),
            ec + Vector((side * (-0.004), -0.010, -0.0072)),
            ec + Vector((side * 0.006, -0.009, -0.0068)),
            ec + Vector((side * 0.014, -0.003, -0.001)),
        ]
        add_tube_along_curve(bm_lids, lo_pts, [(0.0024, 0.0024), (0.0036, 0.0036), (0.0034, 0.0034), (0.0024, 0.0024)], segs=7, mat_idx=0)

    objs.append(finish_bmesh(bm_eyes, "akila_eyes", [mats["eye_sclera"], mats["eye_iris"], mats["eye_pupil"]], col))
    objs.append(finish_bmesh(bm_lids, "akila_eyelids", [mats["skin"], mats["eye_pupil"]], col))

    # --- High expressive bushy white eyebrows (tapered organic ends) ---
    bm_brows = bmesh.new()
    for side in (-1.0, 1.0):
        brow_pts = [
            Vector((side * 0.010, -0.116, 1.601)),
            Vector((side * 0.022, -0.121, 1.608)),
            Vector((side * 0.037, -0.117, 1.610)),
            Vector((side * 0.052, -0.106, 1.606)),
            Vector((side * 0.063, -0.093, 1.599)),
        ]
        brow_rads = [
            (0.0038, 0.0036),
            (0.0072, 0.0060),
            (0.0075, 0.0058),
            (0.0056, 0.0044),
            (0.0022, 0.0020),
        ]
        add_tube_along_curve(bm_brows, brow_pts, brow_rads, segs=8)
    objs.append(finish_bmesh(bm_brows, "akila_eyebrows", mats["hair"], col))

    # --- ONE continuous seamless brushed silver moustache (zero center crease!) ---
    bm_stache = bmesh.new()
    st_pts = [
        Vector((-0.048, -0.105, 1.514)),
        Vector((-0.039, -0.114, 1.520)),
        Vector((-0.026, -0.124, 1.526)),
        Vector((-0.013, -0.128, 1.529)),
        Vector((0.000, -0.129, 1.530)),
        Vector((0.013, -0.128, 1.529)),
        Vector((0.026, -0.124, 1.526)),
        Vector((0.039, -0.114, 1.520)),
        Vector((0.048, -0.105, 1.514)),
    ]
    st_rads = [
        (0.0024, 0.0020),
        (0.0068, 0.0048),
        (0.0102, 0.0068),
        (0.0112, 0.0074),
        (0.0098, 0.0068),
        (0.0112, 0.0074),
        (0.0102, 0.0068),
        (0.0068, 0.0048),
        (0.0024, 0.0020),
    ]
    add_tube_along_curve(bm_stache, st_pts, st_rads, segs=10)
    objs.append(finish_bmesh(bm_stache, "akila_moustache", mats["moustache"], col))

    return objs


# ---------------------------------------------------------------------------
# 2. Continuous Swept White Side/Back Hair + Temple Framing + Tie + Full Ponytail
# ---------------------------------------------------------------------------

def build_hair(mats: dict[str, bpy.types.Material], col: bpy.types.Collection) -> list[bpy.types.Object]:
    objs: list[bpy.types.Object] = []
    bm_hair = bmesh.new()
    tie_pos = Vector((0.0, 0.086, 1.484))

    # Smooth continuous horseshoe hair shell hugging sides & back of skull,
    # leaving the shiny bald top crown wide & clean while framing the temples nicely from front!
    u_steps = 10
    v_steps = 24
    outer_grid: list[list[bmesh.types.BMVert]] = []
    inner_grid: list[list[bmesh.types.BMVert]] = []

    for iu in range(u_steps + 1):
        u = iu / u_steps
        outer_row: list[bmesh.types.BMVert] = []
        inner_row: list[bmesh.types.BMVert] = []
        for iv in range(v_steps + 1):
            v = -1.0 + 2.0 * iv / v_steps
            av = abs(v)
            # Sweeps smoothly around temples (106 deg from dead back), tapering gently at ends
            max_span = math.radians(106.0) * (1.0 - 0.80 * (u ** 1.45))
            theta = math.pi * 0.5 - v * max_span

            # Smooth horseshoe hairline: rises gently over temples (~1.640), curves smoothly
            # over the ears without dropping into the ear, dips softly at back-crown rim (~1.618)
            z_rim = 1.616 + 0.024 * math.sin(av * math.pi) - 0.026 * (av ** 3)
            z_base = z_rim * (1.0 - u) + tie_pos.z * u + 0.018 * math.sin(u * math.pi) * (1.0 - 0.35 * av)

            # Organic soft taper at both the front temple tips (av->1) and front hairline (u->0):
            # gives clean, fluffy side hair framing the face without blocky corners or lump tubes!
            temple_taper = math.cos(av * math.pi * 0.44) ** 0.55
            side_swell = 0.008 * math.exp(-((av - 0.72) / 0.25) ** 2) * (1.0 - 0.55 * u)
            hair_thick = (0.019 * (math.sin(u * math.pi) ** 0.62) + 0.007 * (1.0 - u) + side_swell) * temple_taper
            strand_wave = 0.0026 * math.sin(v * math.pi * 8.0) * math.sin(u * math.pi) * temple_taper

            rx_skull = 0.077 * (1.0 - 0.72 * (u ** 1.6))
            ry_skull = 0.105 * (1.0 - 0.10 * u)
            yc = -0.029 * (1.0 - u) + 0.004 * u

            ca = math.cos(theta)
            sa = math.sin(theta)
            rx_o = rx_skull + (hair_thick + strand_wave) * (1.0 - 0.50 * (u ** 2))
            ry_o = ry_skull + (hair_thick + strand_wave) * (1.0 - 0.35 * (u ** 2))
            px_o = rx_o * ca
            py_o = yc + ry_o * sa

            blend_tie = u ** 3.2
            p_out = Vector((px_o, py_o, z_base)).lerp(
                tie_pos + Vector((0.015 * ca, 0.008 * sa, 0.005 * (1.0 - av))),
                blend_tie,
            )
            p_in = Vector((px_o * 0.78, yc + ry_skull * 0.76 * sa, z_base - 0.004)).lerp(tie_pos, blend_tie)

            outer_row.append(bm_hair.verts.new(p_out))
            inner_row.append(bm_hair.verts.new(p_in))
        outer_grid.append(outer_row)
        inner_grid.append(inner_row)

    for iu in range(u_steps):
        for iv in range(v_steps):
            bm_hair.faces.new((outer_grid[iu][iv], outer_grid[iu + 1][iv], outer_grid[iu + 1][iv + 1], outer_grid[iu][iv + 1]))
            bm_hair.faces.new((inner_grid[iu][iv], inner_grid[iu][iv + 1], inner_grid[iu + 1][iv + 1], inner_grid[iu + 1][iv]))
    for iv in range(v_steps):
        bm_hair.faces.new((outer_grid[0][iv], outer_grid[0][iv + 1], inner_grid[0][iv + 1], inner_grid[0][iv]))
        bm_hair.faces.new((outer_grid[u_steps][iv], inner_grid[u_steps][iv], inner_grid[u_steps][iv + 1], outer_grid[u_steps][iv + 1]))
    for iu in range(u_steps):
        bm_hair.faces.new((outer_grid[iu][0], inner_grid[iu][0], inner_grid[iu + 1][0], outer_grid[iu + 1][0]))
        bm_hair.faces.new((outer_grid[iu][v_steps], outer_grid[iu + 1][v_steps], inner_grid[iu + 1][v_steps], inner_grid[iu][v_steps]))

    # Full, soft, tapered short white ponytail hanging over back collar
    tail_specs = [
        (0.000, 0.014, 0.125, 0.030),
        (-0.017, 0.008, 0.108, 0.020),
        (0.017, 0.008, 0.108, 0.020),
        (0.000, 0.026, 0.100, 0.018),
    ]
    for dx, dy, length, mr in tail_specs:
        pts = [
            tie_pos,
            tie_pos + Vector((dx * 0.5, 0.016 + dy * 0.4, -length * 0.22)),
            tie_pos + Vector((dx * 1.1, 0.032 + dy * 0.85, -length * 0.54)),
            tie_pos + Vector((dx * 0.9, 0.032 + dy * 1.0, -length * 0.82)),
            tie_pos + Vector((dx * 0.35, 0.022 + dy * 0.8, -length)),
        ]
        rads = [
            (0.012, 0.012),
            (mr * 0.92, mr * 0.88),
            (mr * 1.06, mr * 0.94),
            (mr * 0.62, mr * 0.56),
            (0.003, 0.003),
        ]
        add_tube_along_curve(bm_hair, pts, rads, segs=9)

    objs.append(finish_bmesh(bm_hair, "akila_hair", mats["hair"], col))

    # Seamless brown leather cord hair tie
    bm_tie = bmesh.new()
    tie_axis = Vector((0.0, 0.36, -0.93)).normalized()
    tie_rot = Vector((0.0, 0.0, 1.0)).rotation_difference(tie_axis).to_matrix()
    for ring_off in (-0.0045, 0.0045):
        c = tie_pos + tie_axis * ring_off
        ring_pts = [
            c + tie_rot @ Vector((math.cos(2 * math.pi * s / 14) * 0.019, math.sin(2 * math.pi * s / 14) * 0.019, 0.0))
            for s in range(14)
        ]
        add_tube_along_curve(bm_tie, ring_pts, [(0.0048, 0.0048)] * len(ring_pts), segs=6, closed_loop=True, up_hint=tie_axis)
    objs.append(finish_bmesh(bm_tie, "akila_hair_tie", mats["hair_tie"], col))

    return objs


# ---------------------------------------------------------------------------
# 3. Engraved Brass & Silver Pipe (anchored cleanly between lips at right mouth corner)
# ---------------------------------------------------------------------------

def build_pipe(mats: dict[str, bpy.types.Material], col: bpy.types.Collection) -> bpy.types.Object:
    bm = bmesh.new()
    p_mouth = Vector((-0.023, -0.118, 1.515))
    p_dir = Vector((-0.58, -0.81, 0.05)).normalized()
    up = Vector((0.0, 0.0, 1.0))
    p_up = (up - p_dir * up.dot(p_dir)).normalized()

    # Brass mouthpiece
    add_tube_along_curve(
        bm,
        [p_mouth - p_dir * 0.012, p_mouth + p_dir * 0.018, p_mouth + p_dir * 0.038],
        [(0.0030, 0.0022), (0.0036, 0.0030), (0.0045, 0.0040)],
        segs=10,
        mat_idx=0,
    )
    # Pewter-silver main stem tube
    add_tube_along_curve(
        bm,
        [p_mouth + p_dir * 0.036, p_mouth + p_dir * 0.072, p_mouth + p_dir * 0.114],
        [(0.0053, 0.0053), (0.0059, 0.0059), (0.0065, 0.0065)],
        segs=10,
        mat_idx=1,
    )
    # Twin gold rings + front brass end cap
    for d_ring, rad in [(0.040, 0.0064), (0.051, 0.0066), (0.113, 0.0076)]:
        add_tube_along_curve(
            bm,
            [p_mouth + p_dir * (d_ring - 0.0030), p_mouth + p_dir * (d_ring + 0.0030)],
            [(rad, rad), (rad, rad)],
            segs=10,
            mat_idx=0,
        )
    # Upright flared brass bowl
    bowl_base = p_mouth + p_dir * 0.094
    bowl_pts = [
        bowl_base - p_up * 0.002,
        bowl_base + p_up * 0.007,
        bowl_base + p_up * 0.016,
        bowl_base + p_up * 0.024,
        bowl_base + p_up * 0.027,
    ]
    bowl_rads = [(0.0066, 0.0066), (0.0074, 0.0074), (0.0084, 0.0084), (0.0104, 0.0104), (0.0114, 0.0114)]
    add_tube_along_curve(bm, bowl_pts, bowl_rads, segs=12, mat_idx=0, up_hint=p_dir)
    # Dark tobacco recess
    add_tube_along_curve(
        bm,
        [bowl_base + p_up * 0.024, bowl_base + p_up * 0.0276],
        [(0.0078, 0.0078), (0.0078, 0.0078)],
        segs=10,
        mat_idx=2,
        up_hint=p_dir,
    )

    return finish_bmesh(bm, "akila_pipe", [mats["pipe_brass"], mats["pipe_silver"], mats["pipe_dark"]], col)


# ---------------------------------------------------------------------------
# 4. Seamless Arms + Sculpted 5-Finger Hands
# ---------------------------------------------------------------------------

def build_arms_and_hands(mats: dict[str, bpy.types.Material], col: bpy.types.Collection) -> list[bpy.types.Object]:
    objs: list[bpy.types.Object] = []
    bm = bmesh.new()

    for side in (-1.0, 1.0):
        arm_palm_stations = [
            (0.215, 0.044, 0.045, 0.000, 0.000),
            (0.285, 0.043, 0.044, 0.000, 0.000),
            (0.345, 0.041, 0.041, 0.000, -0.001),
            (0.405, 0.038, 0.038, 0.002, -0.001),
            (0.435, 0.039, 0.038, 0.004, -0.001),
            (0.490, 0.042, 0.040, 0.001, 0.002),
            (0.555, 0.035, 0.033, 0.000, 0.001),
            (0.620, 0.028, 0.025, 0.000, 0.000),
            (0.668, 0.026, 0.020, 0.000, 0.000),
            (0.696, 0.036, 0.017, -0.003, 0.000),
            (0.730, 0.042, 0.015, -0.002, 0.000),
            (0.758, 0.039, 0.013, 0.000, -0.001),
        ]
        segs = 14
        rings: list[list[Vector]] = []
        for xa, ry, rz, yo, zo in arm_palm_stations:
            ring = [
                Vector((side * xa, SHOULDER_Y + yo + ry * math.cos(2 * math.pi * s / segs), SHOULDER_Z + zo + rz * math.sin(2 * math.pi * s / segs)))
                for s in range(segs)
            ]
            if side < 0:
                ring.reverse()
            rings.append(ring)
        add_loft(bm, rings, cap_start=True, cap_end=True, mat_idx=0)

        finger_specs = [
            (-0.028, 0.072, 0.0085, 0.0056),
            (-0.009, 0.080, 0.0088, 0.0058),
            (0.010, 0.074, 0.0083, 0.0055),
            (0.027, 0.058, 0.0074, 0.0049),
        ]
        for y_off, flen, r0, r1 in finger_specs:
            fpts = [
                Vector((side * 0.748, SHOULDER_Y + y_off, SHOULDER_Z - 0.001)),
                Vector((side * (0.748 + flen * 0.45), SHOULDER_Y + y_off, SHOULDER_Z - 0.003)),
                Vector((side * (0.748 + flen * 0.80), SHOULDER_Y + y_off, SHOULDER_Z - 0.006)),
                Vector((side * (0.748 + flen), SHOULDER_Y + y_off, SHOULDER_Z - 0.009)),
            ]
            frads = [(r0, r0 * 0.92), (r0 * 0.90, r0 * 0.85), (r1 * 1.12, r1 * 1.05), (r1, r1 * 0.92)]
            add_tube_along_curve(bm, fpts, frads, segs=6, mat_idx=0)

        thumb_pts = [
            Vector((side * 0.692, SHOULDER_Y - 0.025, SHOULDER_Z - 0.003)),
            Vector((side * 0.720, SHOULDER_Y - 0.043, SHOULDER_Z - 0.009)),
            Vector((side * 0.748, SHOULDER_Y - 0.055, SHOULDER_Z - 0.015)),
            Vector((side * 0.768, SHOULDER_Y - 0.061, SHOULDER_Z - 0.018)),
        ]
        thumb_rads = [(0.0115, 0.0105), (0.0100, 0.0092), (0.0088, 0.0080), (0.0066, 0.0060)]
        add_tube_along_curve(bm, thumb_pts, thumb_rads, segs=6, mat_idx=0)

    objs.append(finish_bmesh(bm, "akila_arms_hands", mats["skin"], col))
    return objs


# ---------------------------------------------------------------------------
# 5. Deep Crimson Wrap Tunic (ball-joint smooth shoulders + flat lapels + natural flared skirt)
# ---------------------------------------------------------------------------

def build_tunic(mats: dict[str, bpy.types.Material], col: bpy.types.Collection) -> list[bpy.types.Object]:
    objs: list[bpy.types.Object] = []

    # --- A. Torso + naturally draped flared skirt (zero clipping, zero collar boxy ears!) ---
    bm_body = bmesh.new()
    segs = 30
    torso_slices = [
        # (z, yc, rx, ry_f, ry_b, pleat_amp)
        (0.715, 0.004, 0.214, 0.146, 0.156, 0.009),  # natural draped crimson skirt hem
        (0.765, 0.003, 0.198, 0.136, 0.146, 0.007),
        (0.822, 0.002, 0.178, 0.124, 0.132, 0.005),
        (0.875, 0.002, 0.154, 0.112, 0.116, 0.002),  # cinched under waist sash
        (0.940, 0.005, 0.146, 0.108, 0.112, 0.001),
        (1.015, 0.013, 0.160, 0.118, 0.126, 0.003),
        (1.095, 0.022, 0.174, 0.125, 0.134, 0.002),
        (1.185, 0.026, 0.186, 0.125, 0.138, 0.001),
        (1.270, 0.022, 0.194, 0.116, 0.134, 0.000),  # broad wiry upper chest
        (1.338, 0.017, 0.188, 0.098, 0.116, 0.000),  # smooth deltoid base
        (1.376, 0.012, 0.146, 0.078, 0.094, 0.000),  # natural rounded trapezius slope
        (1.402, 0.006, 0.088, 0.058, 0.070, 0.000),  # neck base tucked cleanly behind wrap collar!
        (1.410, 0.004, 0.056, 0.044, 0.052, 0.000),  # inner collar rim tucked snugly around neck
    ]

    rings: list[list[Vector]] = []
    for z, yc, rx, ry_f, ry_b, p_amp in torso_slices:
        ring = []
        for s in range(segs):
            ang = (2.0 * math.pi * s) / segs
            ca = math.cos(ang)
            sa = math.sin(ang)
            pleat = 1.0 + p_amp * math.sin(ang * 9.0 + 0.5) * (1.0 / max(rx, 0.1))
            px = rx * ca * pleat
            py = yc + (ry_b * sa if sa >= 0 else ry_f * sa) * pleat

            # Clean V-neck recess on front upper chest
            if z >= 1.24 and sa < -0.15:
                front_frac = max(0.0, (-sa - 0.15) / 0.85)
                t_v = min(1.0, (z - 1.24) / 0.17)
                v_half_ang = 0.24 + 0.44 * t_v
                if abs(ca) < v_half_ang:
                    recess = (1.0 - (abs(ca) / v_half_ang) ** 2) * front_frac * (0.050 * t_v)
                    py += recess
            z_out = z + (0.004 * math.sin(ang * 16.0) if z < 0.73 else 0.0)
            ring.append(Vector((px, py, z_out)))
        rings.append(ring)

    add_loft(bm_body, rings, cap_start=True, cap_end=False, mat_idx=0)
    hem_pts = [p + Vector((0.0, 0.0, 0.002)) for p in rings[0]]
    add_tube_along_curve(bm_body, hem_pts, [(0.007, 0.0055)] * len(hem_pts), segs=6, closed_loop=True, mat_idx=1)
    objs.append(finish_bmesh(bm_body, "akila_tunic_body", [mats["tunic"], mats["tunic_trim"]], col))

    # --- B. Broad Flat Layered Wrap Collar & Crossover Lapels (hugs neck smoothly!) ---
    bm_lapel = bmesh.new()

    def add_flat_lapel(pts: list[Vector], widths: list[float], thick: float, mat_idx: int = 1) -> None:
        rings_l: list[list[Vector]] = []
        n = len(pts)
        for i, p in enumerate(pts):
            if i == 0:
                t = (pts[1] - pts[0]).normalized()
            elif i == n - 1:
                t = (pts[-1] - pts[-2]).normalized()
            else:
                t = (pts[i + 1] - pts[i - 1]).normalized()
            out_n = Vector((p.x, p.y - 0.01, 0.0))
            if out_n.length < 1e-4:
                out_n = Vector((0.0, -1.0, 0.0))
            out_n = (out_n - t * out_n.dot(t)).normalized()
            side_b = t.cross(out_n).normalized()
            hw = widths[i] * 0.5
            ht = thick * 0.5
            ring = [
                p - side_b * hw - out_n * ht,
                p + side_b * hw - out_n * ht,
                p + side_b * (hw * 1.05),
                p + side_b * (hw * 0.92) + out_n * ht,
                p + out_n * (ht * 1.15),
                p - side_b * (hw * 0.92) + out_n * ht,
                p - side_b * (hw * 1.05),
            ]
            rings_l.append(ring)
        add_loft(bm_lapel, rings_l, cap_start=True, cap_end=True, mat_idx=mat_idx)

    right_lapel_pts = [
        Vector((0.005, 0.058, 1.404)),
        Vector((-0.050, 0.032, 1.400)),
        Vector((-0.064, -0.016, 1.376)),
        Vector((-0.056, -0.072, 1.322)),
        Vector((-0.028, -0.106, 1.248)),
        Vector((0.008, -0.120, 1.155)),
    ]
    add_flat_lapel(right_lapel_pts, [0.030, 0.034, 0.038, 0.042, 0.038, 0.030], thick=0.012, mat_idx=1)

    left_lapel_pts = [
        Vector((-0.005, 0.060, 1.406)),
        Vector((0.052, 0.034, 1.402)),
        Vector((0.066, -0.014, 1.376)),
        Vector((0.058, -0.075, 1.318)),
        Vector((0.028, -0.114, 1.240)),
        Vector((-0.014, -0.128, 1.145)),
        Vector((-0.056, -0.120, 1.045)),
        Vector((-0.088, -0.102, 0.962)),
    ]
    add_flat_lapel(left_lapel_pts, [0.030, 0.036, 0.042, 0.045, 0.046, 0.045, 0.042, 0.036], thick=0.013, mat_idx=1)

    objs.append(finish_bmesh(bm_lapel, "akila_tunic_lapels", [mats["tunic"], mats["tunic_trim"]], col))

    # --- C. Smooth Natural Ball-Joint Short Sleeves + Seamless Double-Rolled Cuffs ---
    # Flush deltoid cap centered on shoulder joint (compact radius 0.060 m) so shoulder slopes
    # seamlessly out of the trapezius with ZERO puffy bump or pauldron ledge!
    bm_sleeves = bmesh.new()
    for side in (-1.0, 1.0):
        r_cap = 0.059
        sleeve_stations = [
            # (x_abs, ry, rz, z_drop)
            (SHOULDER_X - 0.052, 0.024, 0.024, -0.008),
            (SHOULDER_X - 0.038, 0.045, 0.044, -0.008),
            (SHOULDER_X - 0.016, 0.056, 0.055, -0.008),
            (SHOULDER_X + 0.010, r_cap, r_cap, -0.008),
            (0.228, 0.061, 0.061, -0.006),
            (0.285, 0.061, 0.061, -0.005),
            (0.330, 0.060, 0.060, -0.004),
            (0.350, 0.053, 0.053, -0.003),
        ]
        s_rings = []
        segs_s = 18
        for idx_s, (xa, ry, rz, zd) in enumerate(sleeve_stations):
            ring = []
            fold_amp = 0.0 if idx_s < 4 else 0.030
            for s in range(segs_s):
                a = (2.0 * math.pi * s) / segs_s
                fold = 1.0 + fold_amp * math.sin(a * 5.0 + xa * 9.0)
                ring.append(Vector((side * xa, SHOULDER_Y + ry * math.cos(a) * fold, SHOULDER_Z + zd + rz * math.sin(a) * fold)))
            if side < 0:
                ring.reverse()
            s_rings.append(ring)
        add_loft(bm_sleeves, s_rings, cap_start=True, cap_end=True, mat_idx=0)

        # Seamless chunky double-rolled sleeve cuffs
        for cx_abs, r_maj, r_min, m_id in [(0.324, 0.063, 0.0145, 1), (0.350, 0.060, 0.0155, 0)]:
            cuff_pts = [
                Vector((
                    side * (cx_abs + 0.0025 * math.cos(2 * math.pi * s / 16 * 2.0)),
                    SHOULDER_Y + r_maj * math.cos(2 * math.pi * s / 16) * (1.0 + 0.03 * math.sin(2 * math.pi * s / 16 * 4.0)),
                    SHOULDER_Z - 0.004 + r_maj * math.sin(2 * math.pi * s / 16) * (1.0 + 0.03 * math.sin(2 * math.pi * s / 16 * 4.0)),
                ))
                for s in range(16)
            ]
            add_tube_along_curve(
                bm_sleeves,
                cuff_pts,
                [(r_min, r_min * 0.90)] * len(cuff_pts),
                segs=7,
                closed_loop=True,
                up_hint=Vector((side, 0.0, 0.0)),
                mat_idx=m_id,
            )

    objs.append(finish_bmesh(bm_sleeves, "akila_tunic_sleeves", [mats["tunic"], mats["tunic_trim"]], col))
    return objs


# ---------------------------------------------------------------------------
# 6. Wide Seamless Multi-Wrap Charcoal Waist Sash + Snug Hanging Tails
# ---------------------------------------------------------------------------

def build_sash(mats: dict[str, bpy.types.Material], col: bpy.types.Collection) -> list[bpy.types.Object]:
    objs: list[bpy.types.Object] = []

    bm_belt = bmesh.new()
    coil_specs = [
        (0.882, 0.160, 0.120, 0.124, 0.0165),
        (0.905, 0.156, 0.118, 0.122, 0.0170),
        (0.929, 0.154, 0.117, 0.121, 0.0175),
        (0.953, 0.156, 0.118, 0.122, 0.0170),
        (0.976, 0.160, 0.120, 0.124, 0.0155),
    ]
    for ci, (z, rx, ry_f, ry_b, tr) in enumerate(coil_specs):
        pts = [
            Vector((rx * math.cos(2 * math.pi * s / 22), 0.003 + (ry_b if math.sin(2 * math.pi * s / 22) >= 0 else ry_f) * math.sin(2 * math.pi * s / 22), z + 0.0045 * math.sin(2 * math.pi * s / 22 + ci * 0.9)))
            for s in range(22)
        ]
        add_tube_along_curve(bm_belt, pts, [(tr, tr * 0.85)] * len(pts), segs=6, closed_loop=True, up_hint=Vector((0, 0, 1)), mat_idx=0)
    objs.append(finish_bmesh(bm_belt, "akila_sash_belt", mats["sash"], col))

    # Hanging sash tails draped SNUGLY against the front of the skirt & upper thigh (zero side-view air gap!)
    bm_tails = bmesh.new()

    def add_draped_ribbon(
        x_center: float,
        y_top: float,
        z_top: float,
        z_bot: float,
        w_top: float,
        w_bot: float,
        thick: float,
        x_drift: float,
        y_mid_bulge: float,
        y_bot_tuck: float,
        phase: float,
    ) -> None:
        rows = 10
        cols = 6
        rings: list[list[Vector]] = []
        for ir in range(rows + 1):
            t = ir / rows
            z = z_top + (z_bot - z_top) * t
            w = w_top + (w_bot - w_top) * t
            xc = x_center + x_drift * (t ** 1.2)
            # Hugs skirt cleanly (peaks softly around hem z=0.72, then hangs straight down thigh!)
            yc = y_top - y_mid_bulge * math.sin(t * math.pi) - y_bot_tuck * t
            pts_f: list[Vector] = []
            pts_b: list[Vector] = []
            for ic in range(cols):
                u = -1.0 + 2.0 * ic / (cols - 1)
                ripple = 0.005 * math.sin(u * math.pi * 1.6 + phase) * (0.3 + 0.7 * t)
                px = xc + u * (w * 0.5)
                py = yc + ripple
                pts_f.append(Vector((px, py - thick * 0.5, z)))
                pts_b.append(Vector((px, py + thick * 0.5, z)))
            rings.append(pts_f + list(reversed(pts_b)))
        add_loft(bm_tails, rings, cap_start=True, cap_end=True, mat_idx=0)

    add_draped_ribbon(
        x_center=0.028, y_top=-0.126, z_top=0.892, z_bot=0.610,
        w_top=0.068, w_bot=0.088, thick=0.012, x_drift=0.006,
        y_mid_bulge=0.024, y_bot_tuck=0.016, phase=0.4,
    )
    add_draped_ribbon(
        x_center=0.066, y_top=-0.118, z_top=0.892, z_bot=0.550,
        w_top=0.068, w_bot=0.092, thick=0.012, x_drift=0.020,
        y_mid_bulge=0.020, y_bot_tuck=0.014, phase=2.1,
    )
    objs.append(finish_bmesh(bm_tails, "akila_sash_tails", mats["sash_tail"], col))
    return objs


# ---------------------------------------------------------------------------
# 7. Loose Gathered Charcoal Trousers (tucked inside skirt, billowing cleanly below)
# ---------------------------------------------------------------------------

def build_trousers(mats: dict[str, bpy.types.Material], col: bpy.types.Collection) -> bpy.types.Object:
    bm = bmesh.new()

    seat_slices = [
        (0.715, 0.005, 0.146, 0.104, 0.110),
        (0.775, 0.005, 0.148, 0.104, 0.112),
        (0.835, 0.004, 0.142, 0.100, 0.106),
        (0.880, 0.003, 0.136, 0.096, 0.102),
    ]
    s_rings = [
        [Vector((rx * math.cos(2 * math.pi * s / 20), yc + (ry_b if math.sin(2 * math.pi * s / 20) >= 0 else ry_f) * math.sin(2 * math.pi * s / 20), z)) for s in range(20)]
        for z, yc, rx, ry_f, ry_b in seat_slices
    ]
    add_loft(bm, s_rings, cap_start=True, cap_end=True)

    leg_profile = [
        (0.835, -0.014, 0.004, 0.072, 0.082, 0.01),
        (0.765, -0.008, 0.004, 0.082, 0.090, 0.02),
        (0.715, 0.002, 0.002, 0.098, 0.106, 0.05),
        (0.650, 0.012, 0.000, 0.120, 0.128, 0.07),
        (0.575, 0.015, -0.002, 0.128, 0.134, 0.08),
        (0.502, 0.013, 0.000, 0.126, 0.132, 0.09),
        (0.452, 0.007, 0.002, 0.100, 0.106, 0.08),
        (0.422, 0.002, 0.004, 0.066, 0.070, 0.04),
        (0.395, 0.000, 0.005, 0.052, 0.055, 0.00),
    ]

    segs = 22
    for side in (-1.0, 1.0):
        l_rings = []
        for z, xs, ys, rx, ry, fa in leg_profile:
            ring = []
            for s in range(segs):
                a = (2.0 * math.pi * s) / segs
                x_local = rx * math.cos(a)
                if side * x_local < 0:
                    max_in = HIP_X + xs - 0.005
                    if abs(x_local) > max_in:
                        x_local = -side * max_in
                fold = 1.0 + fa * math.sin(a * 5.0 + z * 9.0 + (0.0 if side > 0 else 1.7))
                px = side * (HIP_X + xs) + x_local * fold
                py = ys + ry * math.sin(a) * fold
                pz = z - (0.008 * abs(math.sin(a * 2.5)) if 0.44 < z < 0.52 else 0.0)
                ring.append(Vector((px, py, pz)))
            l_rings.append(ring)
        add_loft(bm, l_rings, cap_start=True, cap_end=True)

    return finish_bmesh(bm, "akila_trousers", mats["trousers"], col)


# ---------------------------------------------------------------------------
# 8. Brown Wrapped Leather Boots (tapered slender ankles + seamless wraps + flat soles)
# ---------------------------------------------------------------------------

def build_boots(mats: dict[str, bpy.types.Material], col: bpy.types.Collection) -> bpy.types.Object:
    bm = bmesh.new()

    for side in (-1.0, 1.0):
        cx = side * HIP_X

        shaft_slices = [
            (0.065, 0.008, 0.041, 0.052),
            (0.115, 0.012, 0.039, 0.045),
            (0.165, 0.013, 0.042, 0.047),
            (0.220, 0.013, 0.046, 0.052),
            (0.280, 0.011, 0.051, 0.057),
            (0.340, 0.008, 0.055, 0.061),
            (0.395, 0.006, 0.059, 0.064),
            (0.432, 0.005, 0.062, 0.066),
        ]
        s_rings = [
            [Vector((cx + rx * math.cos(2 * math.pi * s / 16), yc + ry * math.sin(2 * math.pi * s / 16), z)) for s in range(16)]
            for z, yc, rx, ry in shaft_slices
        ]
        add_loft(bm, s_rings, cap_start=True, cap_end=True, mat_idx=0)

        wrap_zs = [0.115, 0.160, 0.208, 0.258, 0.308, 0.358, 0.408]
        for wi, wz in enumerate(wrap_zs):
            t = (wz - 0.10) / 0.33
            rx = 0.041 + 0.021 * t
            ry = 0.047 + 0.019 * t
            yc = 0.013 - 0.008 * t
            w_pts = [
                Vector((cx + rx * math.cos(2 * math.pi * s / 16), yc + ry * math.sin(2 * math.pi * s / 16), wz + 0.010 * math.sin(2 * math.pi * s / 16 + wi * 1.1)))
                for s in range(16)
            ]
            m_id = 1 if (wi % 2 == 0) else 0
            add_tube_along_curve(bm, w_pts, [(0.014, 0.0072)] * len(w_pts), segs=6, closed_loop=True, up_hint=Vector((0, 0, 1)), mat_idx=m_id)

        foot_slices = [
            (0.064, 0.014, 0.072, 0.036),
            (0.035, 0.013, 0.088, 0.044),
            (-0.010, 0.012, 0.092, 0.046),
            (-0.060, 0.012, 0.078, 0.049),
            (-0.112, 0.012, 0.064, 0.051),
            (-0.155, 0.013, 0.052, 0.045),
            (-0.184, 0.015, 0.039, 0.031),
            (-0.194, 0.019, 0.029, 0.014),
        ]
        f_rings = []
        for y, zb, zt, hw in foot_slices:
            zc = 0.5 * (zb + zt)
            rz = 0.5 * (zt - zb)
            f_rings.append([
                Vector((cx + hw * math.cos(2 * math.pi * s / 14), y, zc + (rz if math.sin(2 * math.pi * s / 14) >= 0 else rz * 0.90) * math.sin(2 * math.pi * s / 14)))
                for s in range(14)
            ])
        add_loft(bm, f_rings, cap_start=True, cap_end=True, mat_idx=0)

        for dy_s in (-0.015, -0.055):
            strap_pts = [
                Vector((cx - 0.048, dy_s - 0.010, 0.018)),
                Vector((cx - 0.044, dy_s - 0.026, 0.060)),
                Vector((cx, dy_s - 0.042, 0.074 if dy_s > -0.03 else 0.064)),
                Vector((cx + 0.044, dy_s - 0.026, 0.060)),
                Vector((cx + 0.048, dy_s - 0.010, 0.018)),
            ]
            add_tube_along_curve(bm, strap_pts, [(0.0082, 0.0048)] * len(strap_pts), segs=5, mat_idx=1)

        sole_slices = [
            (0.065, 0.000, 0.018, 0.037),
            (0.030, 0.000, 0.018, 0.044),
            (-0.015, 0.003, 0.017, 0.044),
            (-0.060, 0.000, 0.017, 0.049),
            (-0.115, 0.000, 0.017, 0.051),
            (-0.160, 0.000, 0.017, 0.045),
            (-0.187, 0.002, 0.017, 0.031),
            (-0.196, 0.005, 0.016, 0.013),
        ]
        sole_rings = [
            [Vector((cx - hw, y, zb)), Vector((cx + hw, y, zb)), Vector((cx + hw * 0.98, y, zt)), Vector((cx - hw * 0.98, y, zt))]
            for y, zb, zt, hw in sole_slices
        ]
        add_loft(bm, sole_rings, cap_start=True, cap_end=True, mat_idx=1)

    return finish_bmesh(bm, "akila_boots", [mats["boot"], mats["boot_dark"]], col)


# ---------------------------------------------------------------------------
# 9. Straight Sheathed Longsword, Empty Hip Scabbard, and Standalone Drawn Sword Prop
# ---------------------------------------------------------------------------

def build_sword(
    mats: dict[str, bpy.types.Material],
    col: bpy.types.Collection,
    include_hilt: bool = True,
    obj_name: str = "akila_sword",
) -> bpy.types.Object:
    """Build Akila's hip sword/scabbard measured directly from body-front.png &
    body-side-left.png (total 1.060 m: 0.265 m hilt + 0.795 m scabbard, bold
    56-58 mm wrapped dark scabbard, gold buckle + twin bands, 130 mm ornate gold
    chape, 204 mm gold crossguard with big faceted citrine diamond stone).
    """
    bm = bmesh.new()
    # Materials: 0=scabbard, 1=gold, 2=citrine, 3=scabbard_inside, 4=scabbard_wrap

    if include_hilt:
        # 1. Chunky ornate gold pommel cap (u = -0.265 .. -0.205, 54 mm x 44 mm)
        pommel_rings = [
            [Vector((u, ry * math.cos(2 * math.pi * s / 14), rz * math.sin(2 * math.pi * s / 14))) for s in range(14)]
            for u, ry, rz in [
                (-0.265, 0.015, 0.013),
                (-0.258, 0.027, 0.022),
                (-0.224, 0.0275, 0.0225),
                (-0.214, 0.030, 0.0245),
                (-0.204, 0.023, 0.019),
            ]
        ]
        add_loft(bm, pommel_rings, cap_start=True, cap_end=True, mat_idx=1)

        # 2. Substantial dark leather-wrapped oval grip (u = -0.208 .. -0.026, 48 mm x 38 mm)
        grip_rings = [
            [Vector((u, ry * math.cos(2 * math.pi * s / 14), rz * math.sin(2 * math.pi * s / 14))) for s in range(14)]
            for u, ry, rz in [
                (-0.208, 0.023, 0.0185),
                (-0.155, 0.024, 0.019),
                (-0.095, 0.025, 0.020),
                (-0.026, 0.025, 0.020),
            ]
        ]
        add_loft(bm, grip_rings, cap_start=True, cap_end=True, mat_idx=0)
        # Raised diagonal/ribbed leather wrap bands along grip (mat 4 = scabbard_wrap)
        for ug in (-0.184, -0.154, -0.124, -0.094, -0.064):
            rpts = [
                Vector((ug + 0.005 * math.sin(2 * math.pi * s / 10), 0.0252 * math.cos(2 * math.pi * s / 10), 0.0202 * math.sin(2 * math.pi * s / 10)))
                for s in range(10)
            ]
            add_tube_along_curve(bm, rpts, [(0.0034, 0.0030)] * len(rpts), segs=4, closed_loop=True, up_hint=Vector((1, 0, 0)), mat_idx=4)
        # Chunky gold ferrule collar at base of grip (mat 1 = gold)
        add_tube_along_curve(
            bm,
            [Vector((-0.034, 0, 0)), Vector((-0.014, 0, 0))],
            [(0.029, 0.023), (0.030, 0.024)],
            segs=12,
            mat_idx=1,
        )

        # 3. Bold ornate gold crossguard (204 mm quillon span, flared tips, sweeping slightly forward!)
        guard_pts = [
            Vector((0.014, -0.102, 0.0)),
            Vector((0.006, -0.078, 0.0)),
            Vector((0.000, -0.036, 0.0)),
            Vector((0.000, 0.000, 0.0)),
            Vector((0.000, 0.036, 0.0)),
            Vector((0.006, 0.078, 0.0)),
            Vector((0.014, 0.102, 0.0)),
        ]
        guard_rads = [
            (0.017, 0.012),
            (0.011, 0.0095),
            (0.019, 0.016),
            (0.034, 0.026),
            (0.019, 0.016),
            (0.011, 0.0095),
            (0.017, 0.012),
        ]
        add_tube_along_curve(bm, guard_pts, guard_rads, segs=10, mat_idx=1, up_hint=Vector((1.0, 0.0, 0.0)))

        # 4. Big faceted golden-yellow CITRINE diamond stone on both faces of crossguard (64 mm x 58 mm!)
        v_n = bm.verts.new(Vector((0.036, 0.0, 0.0)))
        v_s = bm.verts.new(Vector((-0.036, 0.0, 0.0)))
        v_u = bm.verts.new(Vector((0.0, 0.034, 0.0)))
        v_d = bm.verts.new(Vector((0.0, -0.034, 0.0)))
        v_out = bm.verts.new(Vector((0.0, 0.0, 0.036)))
        v_in = bm.verts.new(Vector((0.0, 0.0, -0.036)))
        for tri in [
            (v_out, v_n, v_u), (v_out, v_u, v_s), (v_out, v_s, v_d), (v_out, v_d, v_n),
            (v_in, v_u, v_n), (v_in, v_s, v_u), (v_in, v_d, v_s), (v_in, v_n, v_d),
        ]:
            f = bm.faces.new(tri)
            f.material_index = 2

    # 5. Bold wrapped dark-brown leather scabbard (u = 0.014 .. 0.672, 58 mm -> 46 mm wide!)
    scab_rings = [
        [Vector((u, ry * math.cos(2 * math.pi * s / 14), rz * math.sin(2 * math.pi * s / 14))) for s in range(14)]
        for u, ry, rz in [
            (0.014, 0.0295, 0.0190),
            (0.160, 0.0285, 0.0185),
            (0.350, 0.0270, 0.0175),
            (0.520, 0.0252, 0.0165),
            (0.672, 0.0230, 0.0150),
        ]
    ]
    add_loft(bm, scab_rings, cap_start=True, cap_end=False, mat_idx=0)

    # Raised diagonal leather wrap ridges along scabbard (matching cross-wrapped sheet look!)
    for us in (0.095, 0.175, 0.255, 0.450, 0.530, 0.610):
        t = (us - 0.014) / 0.658
        ry = (0.0295 * (1.0 - t) + 0.0230 * t) + 0.0012
        rz = (0.0190 * (1.0 - t) + 0.0150 * t) + 0.0012
        wpts = [
            Vector((us + 0.009 * math.sin(2 * math.pi * s / 10), ry * math.cos(2 * math.pi * s / 10), rz * math.sin(2 * math.pi * s / 10)))
            for s in range(10)
        ]
        add_tube_along_curve(bm, wpts, [(0.0040, 0.0032)] * len(wpts), segs=4, closed_loop=True, up_hint=Vector((1, 0, 0)), mat_idx=4)

    # Gold throat collar right behind guard (mat 1)
    add_tube_along_curve(bm, [Vector((0.012, 0, 0)), Vector((0.042, 0, 0))], [(0.032, 0.021), (0.031, 0.0205)], segs=12, mat_idx=1)
    if not include_hilt:
        # Dark oval mouth slot recessed cleanly inside the empty gold throat collar
        add_tube_along_curve(
            bm,
            [Vector((0.010, 0, 0)), Vector((0.016, 0, 0))],
            [(0.025, 0.012), (0.024, 0.0115)],
            segs=10,
            mat_idx=3,
        )

    # Prominent mid-scabbard gold buckle fitting: twin raised gold bands + top buckle frame!
    for ub0, ub1 in ((0.342, 0.362), (0.376, 0.396)):
        add_tube_along_curve(bm, [Vector((ub0, 0, 0)), Vector((ub1, 0, 0))], [(0.031, 0.0205), (0.031, 0.0205)], segs=12, mat_idx=1)
    # Central dark strap between twin gold bands + gold buckle frame on outer face (+Z_s) & upper edge (+Y_s)
    add_tube_along_curve(bm, [Vector((0.360, 0, 0)), Vector((0.378, 0, 0))], [(0.029, 0.019), (0.029, 0.019)], segs=12, mat_idx=4)
    # Gold buckle loop projecting proudly along the scabbard side/face (visible in front, 3Q, side & back!)
    add_ellipsoid(bm, Vector((0.369, 0.029, 0.0)), (0.020, 0.009, 0.012), u_segs=8, v_segs=5, mat_idx=1)
    add_ellipsoid(bm, Vector((0.369, 0.0, 0.021)), (0.022, 0.016, 0.006), u_segs=8, v_segs=5, mat_idx=1)

    # 6. Ornate 130 mm pointed gold chape tip cap (u = 0.662 .. 0.795, bold decorative tip!)
    chape_rings = [
        [Vector((u, ry * math.cos(2 * math.pi * s / 14), rz * math.sin(2 * math.pi * s / 14))) for s in range(14)]
        for u, ry, rz in [
            (0.660, 0.0255, 0.0168),
            (0.680, 0.0265, 0.0172),  # decorative gold lip ridge
            (0.715, 0.0235, 0.0155),
            (0.752, 0.0165, 0.0110),
            (0.780, 0.0080, 0.0058),
            (0.795, 0.0022, 0.0018),
        ]
    ]
    add_loft(bm, chape_rings, cap_start=True, cap_end=True, mat_idx=1)

    axis_x = SWORD_AXIS_X
    world_up = Vector((0.0, 0.0, 1.0))
    axis_y0 = (world_up - axis_x * world_up.dot(axis_x)).normalized()
    axis_z0 = axis_x.cross(axis_y0).normalized()
    # Roll ~18 deg so the big yellow citrine diamond & gold buckle face squarely toward front/3Q/side!
    roll = math.radians(18.0)
    axis_y = (axis_y0 * math.cos(roll) + axis_z0 * math.sin(roll)).normalized()
    axis_z = axis_x.cross(axis_y).normalized()

    rot_m = Matrix((
        (axis_x.x, axis_y.x, axis_z.x, SWORD_GUARD_POS.x),
        (axis_x.y, axis_y.y, axis_z.y, SWORD_GUARD_POS.y),
        (axis_x.z, axis_y.z, axis_z.z, SWORD_GUARD_POS.z),
        (0.0, 0.0, 0.0, 1.0),
    ))
    bmesh.ops.transform(bm, matrix=rot_m, verts=bm.verts)

    mat_list = [mats["scabbard"], mats["gold"], mats["citrine"], mats["scabbard_inside"], mats["scabbard_wrap"]]
    obj = finish_bmesh(bm, obj_name, mat_list, col, smooth=True)
    for poly in obj.data.polygons:
        if poly.material_index == 2:
            poly.use_smooth = False
    obj.data.update()
    return obj


def export_drawn_sword_prop(
    mats: dict[str, bpy.types.Material],
    col: bpy.types.Collection,
    glb_path: Path,
) -> dict[str, object]:
    """Build and export Akila's standalone drawn citrine-guard longsword prop GLB
    at exact sheet scale (1.060 m total length, matching the sheathed sword 1:1!)
    per `held-props.md` Section 2A:
    - Static mesh (no armature / no skin weights), metres, scale (1,1,1) applied.
    - Upright on pommel at Z = 0 in Blender (Y = 0 in glTF), blade straight along +Z (+Y glTF).
    - Crossguard & blade cutting edges widen along +/-X; flat blade faces & citrine stone face +/-Y (+/-Z glTF).
    """
    bm = bmesh.new()
    # Materials: 0=scabbard (grip leather), 1=gold, 2=citrine, 3=blade_steel, 4=scabbard_wrap
    # Exact 1:1 match to sheathed sword: 0.265 m hilt + 0.795 m drawn steel blade = 1.060 m!

    # 1. Chunky ornate gold pommel resting at EXACT Z = 0.000 (z = 0.000 .. 0.061)
    pommel_rings = [
        [Vector((rx * math.cos(2 * math.pi * s / 16), ry * math.sin(2 * math.pi * s / 16), z)) for s in range(16)]
        for z, rx, ry in [
            (0.000, 0.015, 0.013),
            (0.007, 0.027, 0.022),
            (0.041, 0.0275, 0.0225),
            (0.051, 0.030, 0.0245),
            (0.061, 0.023, 0.019),
        ]
    ]
    add_loft(bm, pommel_rings, cap_start=True, cap_end=True, mat_idx=1)

    # 2. Substantial dark leather-wrapped oval grip (z = 0.057 .. 0.240 -> grip center Z = 0.148)
    grip_rings = [
        [Vector((rx * math.cos(2 * math.pi * s / 16), ry * math.sin(2 * math.pi * s / 16), z)) for s in range(16)]
        for z, rx, ry in [
            (0.057, 0.023, 0.0185),
            (0.110, 0.024, 0.019),
            (0.170, 0.025, 0.020),
            (0.240, 0.025, 0.020),
        ]
    ]
    add_loft(bm, grip_rings, cap_start=True, cap_end=True, mat_idx=0)
    for zg in (0.081, 0.111, 0.141, 0.171, 0.201):
        rpts = [
            Vector((0.0252 * math.cos(2 * math.pi * s / 14), 0.0202 * math.sin(2 * math.pi * s / 14), zg + 0.005 * math.sin(2 * math.pi * s / 14)))
            for s in range(14)
        ]
        add_tube_along_curve(bm, rpts, [(0.0034, 0.0030)] * len(rpts), segs=6, closed_loop=True, up_hint=Vector((0, 0, 1)), mat_idx=4)
    # Chunky gold ferrule collar right below crossguard
    add_tube_along_curve(bm, [Vector((0, 0, 0.231)), Vector((0, 0, 0.251))], [(0.029, 0.023), (0.030, 0.024)], segs=14, mat_idx=1, up_hint=Vector((1, 0, 0)))

    # 3. Bold ornate gold crossguard widening along +/-X (204 mm span, z = 0.265 center)
    guard_z = 0.265
    guard_pts = [
        Vector((-0.102, 0.0, guard_z + 0.014)),
        Vector((-0.078, 0.0, guard_z + 0.006)),
        Vector((-0.036, 0.0, guard_z)),
        Vector((0.000, 0.0, guard_z)),
        Vector((0.036, 0.0, guard_z)),
        Vector((0.078, 0.0, guard_z + 0.006)),
        Vector((0.102, 0.0, guard_z + 0.014)),
    ]
    guard_rads = [
        (0.017, 0.012), (0.011, 0.0095), (0.019, 0.016),
        (0.034, 0.026),
        (0.019, 0.016), (0.011, 0.0095), (0.017, 0.012),
    ]
    add_tube_along_curve(bm, guard_pts, guard_rads, segs=10, mat_idx=1, up_hint=Vector((0.0, 0.0, 1.0)))

    # 4. Big faceted golden-yellow CITRINE diamond stone centered on +/-Y faces (+/-Z in glTF)
    v_top = bm.verts.new(Vector((0.0, 0.0, guard_z + 0.036)))
    v_bot = bm.verts.new(Vector((0.0, 0.0, guard_z - 0.036)))
    v_r = bm.verts.new(Vector((0.034, 0.0, guard_z)))
    v_l = bm.verts.new(Vector((-0.034, 0.0, guard_z)))
    v_f = bm.verts.new(Vector((0.0, -0.036, guard_z)))
    v_b = bm.verts.new(Vector((0.0, 0.036, guard_z)))
    for tri in [
        (v_f, v_top, v_r), (v_f, v_r, v_bot), (v_f, v_bot, v_l), (v_f, v_l, v_top),
        (v_b, v_r, v_top), (v_b, v_bot, v_r), (v_b, v_l, v_bot), (v_b, v_top, v_l),
    ]:
        f = bm.faces.new(tri)
        f.material_index = 2

    # 5. Broad authoritative straight double-edged steel longsword blade (52 mm wide base -> 1.060 m tip!)
    # Matches the 58 mm scabbard proportions so the drawn sword reads clearly in wide shots & fights!
    blade_stations = [
        # (z, half_width_x, half_thick_y)
        (0.272, 0.0265, 0.0085),
        (0.420, 0.0250, 0.0078),
        (0.620, 0.0230, 0.0068),
        (0.810, 0.0205, 0.0058),
        (0.935, 0.0175, 0.0048),
        (1.008, 0.0100, 0.0030),
        (1.060, 0.0006, 0.0005),
    ]
    blade_rings = []
    for z, hw, ht in blade_stations:
        blade_rings.append([
            Vector((hw, 0.0, z)),
            Vector((hw * 0.45, ht * 0.55, z)),
            Vector((0.0, ht, z)),
            Vector((-hw * 0.45, ht * 0.55, z)),
            Vector((-hw, 0.0, z)),
            Vector((-hw * 0.45, -ht * 0.55, z)),
            Vector((0.0, -ht, z)),
            Vector((hw * 0.45, -ht * 0.55, z)),
        ])
    add_loft(bm, blade_rings, cap_start=True, cap_end=True, mat_idx=3)

    prop_obj = finish_bmesh(
        bm,
        "AkilaSword",
        [mats["scabbard"], mats["gold"], mats["citrine"], mats["blade_steel"], mats["scabbard_wrap"]],
        col,
        smooth=True,
    )
    for poly in prop_obj.data.polygons:
        if poly.material_index in (2, 3):
            poly.use_smooth = False
    prop_obj.data.update()

    bpy.ops.object.select_all(action="DESELECT")
    prop_obj.select_set(True)
    bpy.context.view_layer.objects.active = prop_obj
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    lo, hi = world_bbox([prop_obj])
    prop_obj.data.calc_loop_triangles()
    prop_tris = len(prop_obj.data.loop_triangles)

    bpy.ops.export_scene.gltf(
        filepath=str(glb_path),
        use_selection=True,
        export_format="GLB",
        export_yup=True,
        export_texcoords=False,
        export_normals=True,
        export_materials="EXPORT",
        export_skins=False,
        export_animations=False,
    )

    prop_mesh = prop_obj.data
    bpy.data.objects.remove(prop_obj, do_unlink=True)
    bpy.data.meshes.remove(prop_mesh, do_unlink=True)

    return {
        "path": str(glb_path),
        "tris": prop_tris,
        "height": round(float(hi.z - lo.z), 4),
        "grip": [0.0, 0.148, 0.0],
        "tip": [0.0, round(float(hi.z), 4), 0.0],
        "bbox_blender": (
            (round(lo.x, 4), round(hi.x, 4)),
            (round(lo.y, 4), round(hi.y, 4)),
            (round(lo.z, 4), round(hi.z, 4)),
        ),
    }


# ---------------------------------------------------------------------------
# 10. Mixamo Skeleton (`mixamorig:*`) & Smooth Analytical Skin Weights
# ---------------------------------------------------------------------------

def build_armature(col: bpy.types.Collection) -> bpy.types.Object:
    arm_data = bpy.data.armatures.new("Armature")
    arm_obj = bpy.data.objects.new("Armature", arm_data)
    col.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")

    eb = arm_data.edit_bones

    def add_bone(name: str, parent_name: str | None, head: tuple[float, float, float], tail: tuple[float, float, float]) -> None:
        b = eb.new(f"mixamorig:{name}")
        b.head = Vector(head)
        b.tail = Vector(tail)
        if parent_name is not None:
            b.parent = eb[f"mixamorig:{parent_name}"]
            b.use_connect = False

    add_bone("Hips", None, (0.0, 0.002, 0.890), (0.0, 0.004, 0.965))
    add_bone("Spine", "Hips", (0.0, 0.004, 0.965), (0.0, 0.018, 1.090))
    add_bone("Spine1", "Spine", (0.0, 0.018, 1.090), (0.0, 0.026, 1.225))
    add_bone("Spine2", "Spine1", (0.0, 0.026, 1.225), (0.0, 0.010, 1.352))
    add_bone("Neck", "Spine2", (0.0, 0.010, 1.352), (0.0, -0.029, 1.464))
    add_bone("Head", "Neck", (0.0, -0.029, 1.464), (0.0, -0.031, 1.665))
    add_bone("HeadTop_End", "Head", (0.0, -0.031, 1.665), (0.0, -0.031, 1.700))

    for side, sgn in (("Left", 1.0), ("Right", -1.0)):
        add_bone(f"{side}Shoulder", "Spine2", (sgn * 0.045, 0.014, 1.338), (sgn * SHOULDER_X, SHOULDER_Y, SHOULDER_Z))
        add_bone(f"{side}Arm", f"{side}Shoulder", (sgn * SHOULDER_X, SHOULDER_Y, SHOULDER_Z), (sgn * ELBOW_X, SHOULDER_Y, SHOULDER_Z))
        add_bone(f"{side}ForeArm", f"{side}Arm", (sgn * ELBOW_X, SHOULDER_Y, SHOULDER_Z), (sgn * WRIST_X, SHOULDER_Y, SHOULDER_Z))
        add_bone(f"{side}Hand", f"{side}ForeArm", (sgn * WRIST_X, SHOULDER_Y, SHOULDER_Z), (sgn * PALM_MID_X, SHOULDER_Y, SHOULDER_Z))
        add_bone(f"{side}HandMiddle1", f"{side}Hand", (sgn * PALM_MID_X, SHOULDER_Y, SHOULDER_Z), (sgn * FINGERTIP_X, SHOULDER_Y, SHOULDER_Z))

    for side, sgn in (("Left", 1.0), ("Right", -1.0)):
        add_bone(f"{side}UpLeg", "Hips", (sgn * HIP_X, 0.002, HIP_Z), (sgn * HIP_X, 0.002, KNEE_Z))
        add_bone(f"{side}Leg", f"{side}UpLeg", (sgn * HIP_X, 0.002, KNEE_Z), (sgn * HIP_X, 0.010, ANKLE_Z))
        add_bone(f"{side}Foot", f"{side}Leg", (sgn * HIP_X, 0.010, ANKLE_Z), (sgn * HIP_X, -0.108, 0.022))
        add_bone(f"{side}ToeBase", f"{side}Foot", (sgn * HIP_X, -0.108, 0.022), (sgn * HIP_X, -0.188, 0.020))

    bpy.ops.object.mode_set(mode="OBJECT")
    return arm_obj


def smoothstep(edge0: float, edge1: float, x: float) -> float:
    if edge1 == edge0:
        return 1.0 if x >= edge1 else 0.0
    t = max(0.0, min(1.0, (x - edge0) / (edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)


def assign_weights(obj: bpy.types.Object, arm: bpy.types.Object) -> None:
    obj.parent = arm
    mod = obj.modifiers.new(name="Armature", type="ARMATURE")
    mod.object = arm

    vgroups: dict[str, bpy.types.VertexGroup] = {}
    for b in arm.data.bones:
        vgroups[b.name] = obj.vertex_groups.new(name=b.name)

    def set_w(vi: int, weights: dict[str, float]) -> None:
        items = sorted(((k, v) for k, v in weights.items() if v > 1e-5), key=lambda kv: -kv[1])[:4]
        tot = sum(v for _, v in items)
        if tot <= 1e-6:
            vgroups["mixamorig:Hips"].add([vi], 1.0, "REPLACE")
            return
        for k, v in items:
            vgroups[f"mixamorig:{k}"].add([vi], v / tot, "REPLACE")

    name = obj.name
    verts = obj.data.vertices

    if name in (
        "akila_nose", "akila_lips", "akila_ears", "akila_eyes", "akila_eyelids",
        "akila_eyebrows", "akila_moustache", "akila_hair", "akila_hair_tie", "akila_pipe",
    ):
        for v in verts:
            set_w(v.index, {"Head": 1.0})
        return

    if name == "akila_head_neck":
        for v in verts:
            z = v.co.z
            if z >= 1.460:
                set_w(v.index, {"Head": 1.0})
            elif z >= 1.380:
                t = smoothstep(1.380, 1.460, z)
                set_w(v.index, {"Head": t, "Neck": 1.0 - t})
            elif z >= 1.320:
                t = smoothstep(1.320, 1.380, z)
                set_w(v.index, {"Neck": t, "Spine2": 1.0 - t})
            else:
                set_w(v.index, {"Spine2": 1.0})
        return

    if name in ("akila_sword", "akila_empty_scabbard"):
        for v in verts:
            set_w(v.index, {"Hips": 1.0})
        return

    if name == "akila_sash_belt":
        for v in verts:
            t = smoothstep(0.90, 0.97, v.co.z)
            set_w(v.index, {"Spine": t, "Hips": 1.0 - t})
        return

    if name == "akila_sash_tails":
        for v in verts:
            set_w(v.index, {"Hips": 1.0})
        return

    if name == "akila_arms_hands":
        for v in verts:
            side = "Left" if v.co.x >= 0 else "Right"
            xa = abs(v.co.x)
            if xa < ELBOW_X - 0.055:
                set_w(v.index, {f"{side}Arm": 1.0})
            elif xa < ELBOW_X + 0.055:
                t = smoothstep(ELBOW_X - 0.055, ELBOW_X + 0.055, xa)
                set_w(v.index, {f"{side}ForeArm": t, f"{side}Arm": 1.0 - t})
            elif xa < WRIST_X - 0.025:
                set_w(v.index, {f"{side}ForeArm": 1.0})
            elif xa < WRIST_X + 0.020:
                t = smoothstep(WRIST_X - 0.025, WRIST_X + 0.020, xa)
                set_w(v.index, {f"{side}Hand": t, f"{side}ForeArm": 1.0 - t})
            elif xa < PALM_MID_X:
                set_w(v.index, {f"{side}Hand": 1.0})
            else:
                t = smoothstep(PALM_MID_X, PALM_MID_X + 0.025, xa)
                set_w(v.index, {f"{side}HandMiddle1": t, f"{side}Hand": 1.0 - t})
        return

    # Ball-joint deltoid sleeves: 100% rigid with Arm so spherical shoulder cap rotates cleanly with ZERO pinch!
    if name == "akila_tunic_sleeves":
        for v in verts:
            side = "Left" if v.co.x >= 0 else "Right"
            set_w(v.index, {f"{side}Arm": 1.0})
        return

    if name in ("akila_tunic_body", "akila_tunic_lapels"):
        for v in verts:
            z = v.co.z
            xa = abs(v.co.x)
            side = "Left" if v.co.x >= 0 else "Right"
            if z < 0.90:
                set_w(v.index, {"Hips": 1.0})
            elif z < 1.04:
                t = smoothstep(0.90, 1.04, z)
                set_w(v.index, {"Spine": t, "Hips": 1.0 - t})
            elif z < 1.18:
                t = smoothstep(1.04, 1.18, z)
                set_w(v.index, {"Spine1": t, "Spine": 1.0 - t})
            elif z < 1.31:
                t = smoothstep(1.18, 1.31, z)
                set_w(v.index, {"Spine2": t, "Spine1": 1.0 - t})
            else:
                sh = smoothstep(0.145, 0.195, xa) * 0.30
                nk = smoothstep(1.37, 1.42, z) * (1.0 - smoothstep(0.06, 0.12, xa)) * 0.45
                set_w(v.index, {"Spine2": max(0.25, 1.0 - sh - nk), f"{side}Shoulder": sh, "Neck": nk})
        return

    if name == "akila_trousers":
        for v in verts:
            z = v.co.z
            side = "Left" if v.co.x >= 0 else "Right"
            if z > 0.855:
                set_w(v.index, {"Hips": 1.0})
            elif z > 0.785:
                t = smoothstep(0.855, 0.785, z)
                set_w(v.index, {f"{side}UpLeg": t, "Hips": 1.0 - t})
            elif z > KNEE_Z + 0.055:
                set_w(v.index, {f"{side}UpLeg": 1.0})
            elif z > KNEE_Z - 0.055:
                t = smoothstep(KNEE_Z + 0.055, KNEE_Z - 0.055, z)
                set_w(v.index, {f"{side}Leg": t, f"{side}UpLeg": 1.0 - t})
            else:
                set_w(v.index, {f"{side}Leg": 1.0})
        return

    if name == "akila_boots":
        for v in verts:
            z = v.co.z
            y = v.co.y
            side = "Left" if v.co.x >= 0 else "Right"
            if z > ANKLE_Z + 0.03:
                set_w(v.index, {f"{side}Leg": 1.0})
            elif z > ANKLE_Z - 0.025:
                t = smoothstep(ANKLE_Z + 0.03, ANKLE_Z - 0.025, z)
                set_w(v.index, {f"{side}Foot": t, f"{side}Leg": 1.0 - t})
            elif y > -0.105:
                set_w(v.index, {f"{side}Foot": 1.0})
            else:
                t = smoothstep(-0.095, -0.125, y)
                set_w(v.index, {f"{side}ToeBase": t, f"{side}Foot": 1.0 - t})
        return

    for v in verts:
        set_w(v.index, {"Hips": 1.0})


# ---------------------------------------------------------------------------
# Verification & Stats
# ---------------------------------------------------------------------------

def count_triangles(objs: list[bpy.types.Object]) -> tuple[int, dict[str, int]]:
    total = 0
    per: dict[str, int] = {}
    for o in objs:
        if o.type != "MESH":
            continue
        o.data.calc_loop_triangles()
        n = len(o.data.loop_triangles)
        per[o.name] = n
        total += n
    return total, per


def world_bbox(objs: list[bpy.types.Object]) -> tuple[Vector, Vector]:
    lo = Vector((float("inf"), float("inf"), float("inf")))
    hi = Vector((float("-inf"), float("-inf"), float("-inf")))
    deps = bpy.context.evaluated_depsgraph_get()
    for o in objs:
        if o.type != "MESH":
            continue
        eo = o.evaluated_get(deps)
        me = eo.to_mesh()
        for v in me.vertices:
            p = eo.matrix_world @ v.co
            lo.x, lo.y, lo.z = min(lo.x, p.x), min(lo.y, p.y), min(lo.z, p.z)
            hi.x, hi.y, hi.z = max(hi.x, p.x), max(hi.y, p.y), max(hi.z, p.z)
        eo.to_mesh_clear()
    return lo, hi


# ---------------------------------------------------------------------------
# Preview Standing Pose with Exact 2-Bone Analytical IK for Left Hand on Scabbard!
# ---------------------------------------------------------------------------

def solve_two_bone_ik(root: Vector, target: Vector, l1: float, l2: float, pole_dir: Vector) -> Vector:
    """Return exact world-space elbow position for a 2-bone chain root -> elbow -> target."""
    d_vec = target - root
    d = max(1e-4, min(l1 + l2 - 1e-4, d_vec.length))
    u = d_vec.normalized()
    # Law of cosines for distance along u from root to elbow projection
    x = (l1 * l1 - l2 * l2 + d * d) / (2.0 * d)
    h = math.sqrt(max(0.0, l1 * l1 - x * x))
    perp = pole_dir - u * pole_dir.dot(u)
    if perp.length < 1e-5:
        perp = Vector((0.0, 1.0, 0.0))
    perp.normalize()
    return root + u * x + perp * h


def set_preview_pose(arm: bpy.types.Object, enable: bool) -> None:
    """Relaxed standing preview pose matching Akila's practice sheets:
    - Right arm relaxed at side.
    - Left arm solved by exact 2-bone IK so left wrist/palm rests cleanly on the
      scabbard immediately behind the yellow citrine crossguard!
    - Subtle balanced foot turnout (soles stay strictly flat at Z=0).
    """
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="POSE")
    pb = arm.pose.bones

    for b in pb:
        b.rotation_mode = "QUATERNION"
        b.rotation_quaternion = Quaternion((1.0, 0.0, 0.0, 0.0))
        b.location = Vector((0.0, 0.0, 0.0))

    if not enable:
        bpy.ops.object.mode_set(mode="OBJECT")
        bpy.context.view_layer.update()
        return

    def rotate_bone_world(bone_name: str, world_rot: Quaternion) -> None:
        p = pb[f"mixamorig:{bone_name}"]
        bone_world = (arm.matrix_world @ p.matrix).to_quaternion()
        local_q = bone_world.inverted() @ world_rot @ bone_world
        p.rotation_quaternion = p.rotation_quaternion @ local_q
        bpy.context.view_layer.update()

    def aim_bone_world(bone_name: str, target_dir: Vector) -> None:
        p = pb[f"mixamorig:{bone_name}"]
        cur_head = arm.matrix_world @ p.head
        cur_tail = arm.matrix_world @ p.tail
        cur_dir = (cur_tail - cur_head).normalized()
        q = cur_dir.rotation_difference(target_dir.normalized())
        rotate_bone_world(bone_name, q)

    # Right arm (-X): relaxed hang at side with natural slight forward elbow bend
    rotate_bone_world("RightArm", Quaternion((0.0, 1.0, 0.0), math.radians(-73.0)))
    rotate_bone_world("RightArm", Quaternion((0.0, 0.0, 1.0), math.radians(5.0)))
    rotate_bone_world("RightForeArm", Quaternion((1.0, 0.0, 0.0), math.radians(-14.0)))
    rotate_bone_world("RightForeArm", Quaternion((0.0, 1.0, 0.0), math.radians(-4.0)))
    rotate_bone_world("RightHand", Quaternion((0.0, 1.0, 0.0), math.radians(-8.0)))
    rotate_bone_world("RightHandMiddle1", Quaternion((0.0, 1.0, 0.0), math.radians(-26.0)))

    # Left arm (+X): exact 2-bone IK placing left palm cleanly right behind the citrine guard!
    sh_pos = arm.matrix_world @ pb["mixamorig:LeftArm"].head
    el_rest = arm.matrix_world @ pb["mixamorig:LeftForeArm"].head
    wr_rest = arm.matrix_world @ pb["mixamorig:LeftHand"].head
    l1 = (el_rest - sh_pos).length
    l2 = (wr_rest - el_rest).length
    # Grip point on scabbard ~10 cm behind big crossguard, wrist resting cleanly over top of wider scabbard
    scab_grip = SWORD_GUARD_POS + SWORD_AXIS_X * 0.105
    wrist_target = scab_grip + Vector((0.036, 0.008, 0.044))
    elbow_target = solve_two_bone_ik(sh_pos, wrist_target, l1, l2, Vector((0.88, 0.48, -0.10)))
    aim_bone_world("LeftArm", elbow_target - sh_pos)
    aim_bone_world("LeftForeArm", wrist_target - elbow_target)
    aim_bone_world("LeftHand", (scab_grip + Vector((-0.020, -0.025, -0.042))) - wrist_target)
    rotate_bone_world("LeftHandMiddle1", Quaternion(SWORD_AXIS_X, math.radians(-68.0)))

    # Subtle balanced stance turnout (~7 deg each, soles strictly flat at Z=0!)
    rotate_bone_world("LeftUpLeg", Quaternion((0.0, 0.0, 1.0), math.radians(-7.0)))
    rotate_bone_world("RightUpLeg", Quaternion((0.0, 0.0, 1.0), math.radians(7.0)))

    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.context.view_layer.update()


# ---------------------------------------------------------------------------
# Rendering (Standard transform, exact #6b7280 flat bg, sun front-left 45° + soft fill)
# ---------------------------------------------------------------------------

def setup_render_environment(scene: bpy.types.Scene) -> bpy.types.Object:
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 48
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 4
    scene.cycles.diffuse_bounces = 2
    scene.cycles.glossy_bounces = 2
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.film_transparent = False

    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0.0
    scene.view_settings.gamma = 1.0

    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()

    out_n = nt.nodes.new("ShaderNodeOutputWorld")
    mix_n = nt.nodes.new("ShaderNodeMixShader")
    lp_n = nt.nodes.new("ShaderNodeLightPath")
    bg_cam = nt.nodes.new("ShaderNodeBackground")
    bg_amb = nt.nodes.new("ShaderNodeBackground")

    bg_cam.inputs["Color"].default_value = hex_to_linear("#6b7280")
    bg_cam.inputs["Strength"].default_value = 1.0
    bg_amb.inputs["Color"].default_value = (0.78, 0.80, 0.84, 1.0)
    bg_amb.inputs["Strength"].default_value = 0.42

    nt.links.new(lp_n.outputs["Is Camera Ray"], mix_n.inputs["Fac"])
    nt.links.new(bg_amb.outputs["Background"], mix_n.inputs[1])
    nt.links.new(bg_cam.outputs["Background"], mix_n.inputs[2])
    nt.links.new(mix_n.outputs["Shader"], out_n.inputs["Surface"])

    def add_sun(name: str, energy: float, direction_from: Vector, angle_deg: float, color=(1.0, 1.0, 1.0)) -> None:
        ld = bpy.data.lights.new(name, type="SUN")
        ld.energy = energy
        ld.angle = math.radians(angle_deg)
        ld.color = color
        lo = bpy.data.objects.new(name, ld)
        scene.collection.objects.link(lo)
        to_origin = (-direction_from).normalized()
        lo.rotation_euler = to_origin.to_track_quat("-Z", "Y").to_euler()

    add_sun("KeySun_FrontLeft45", 2.45, Vector((-1.0, -1.0, 1.414)), 6.0, (1.0, 0.99, 0.97))
    add_sun("SoftFill_FrontRight", 0.72, Vector((1.0, -0.7, 0.65)), 24.0, (0.94, 0.97, 1.0))
    add_sun("SoftFill_Back", 0.65, Vector((0.35, 1.0, 0.75)), 26.0, (0.97, 0.98, 1.0))

    cdata = bpy.data.cameras.new("RenderCam")
    cam = bpy.data.objects.new("RenderCam", cdata)
    scene.collection.objects.link(cam)
    scene.camera = cam
    return cam


def aim_camera(cam: bpy.types.Object, location: Vector, target: Vector) -> None:
    cam.location = location
    cam.rotation_euler = (target - location).to_track_quat("-Z", "Y").to_euler()


def render_all_views(scene: bpy.types.Scene, cam: bpy.types.Object, out_dir: Path) -> None:
    cdata = cam.data

    scene.render.resolution_x = 1024
    scene.render.resolution_y = 1536
    cdata.type = "ORTHO"
    cdata.sensor_fit = "VERTICAL"
    cdata.ortho_scale = 2.3

    target_full = Vector((0.0, 0.0, 1.00))
    dist = 4.5
    full_views = [
        ("front.png", Vector((0.0, -dist, 1.00))),
        ("threequarter.png", Vector((dist * math.sin(math.radians(36)), -dist * math.cos(math.radians(36)), 1.00))),
        ("side.png", Vector((dist, 0.0, 1.00))),
        ("back.png", Vector((0.0, dist, 1.00))),
    ]
    for fname, loc in full_views:
        aim_camera(cam, loc, target_full)
        scene.render.filepath = str(out_dir / fname)
        bpy.ops.render.render(write_still=True)
        print(f"[render] wrote {fname}", flush=True)

    # head.png: 1024x1024 crisp close-up (straight front with tiny 8° turn so nose, ears, pipe & collar shine!)
    scene.render.resolution_x = 1024
    scene.render.resolution_y = 1024
    cdata.type = "ORTHO"
    cdata.sensor_fit = "VERTICAL"
    cdata.ortho_scale = 0.44
    head_target = Vector((-0.008, -0.028, 1.546))
    aim_camera(cam, head_target + Vector((0.24, -1.80, 0.02)), head_target)
    scene.render.filepath = str(out_dir / "head.png")
    bpy.ops.render.render(write_still=True)
    print("[render] wrote head.png", flush=True)

    # far.png: 1280x720, whole figure ~90 px tall
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    cdata.type = "ORTHO"
    cdata.sensor_fit = "VERTICAL"
    cdata.ortho_scale = 13.6
    far_target = Vector((0.0, 0.0, 0.85))
    aim_camera(cam, Vector((3.0, -7.0, 0.85)), far_target)
    scene.render.filepath = str(out_dir / "far.png")
    bpy.ops.render.render(write_still=True)
    print("[render] wrote far.png", flush=True)


# ---------------------------------------------------------------------------
# Export helper: join duplicates into ONE SkinnedMesh for GLB so every piece
# stays skinned (prevents glTF exporter dropping skin on single-bone meshes!)
# ---------------------------------------------------------------------------

def export_unified_glb(arm: bpy.types.Object, mesh_objs: list[bpy.types.Object], glb_path: Path, col: bpy.types.Collection) -> None:
    clones: list[bpy.types.Object] = []
    for o in mesh_objs:
        c = o.copy()
        c.data = o.data.copy()
        col.objects.link(c)
        clones.append(c)

    bpy.ops.object.select_all(action="DESELECT")
    for c in clones:
        c.select_set(True)
    bpy.context.view_layer.objects.active = clones[0]
    bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = "Akila"
    joined.parent = arm
    # Ensure a single clean Armature modifier + limit 4 normalized weights
    joined.modifiers.clear()
    mod = joined.modifiers.new(name="Armature", type="ARMATURE")
    mod.object = arm
    bpy.ops.object.vertex_group_limit_total(group_select_mode="ALL", limit=4)
    bpy.ops.object.vertex_group_normalize_all(group_select_mode="ALL", lock_active=False)

    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    joined.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.export_scene.gltf(
        filepath=str(glb_path),
        use_selection=True,
        export_format="GLB",
        export_yup=True,
        export_texcoords=False,
        export_normals=True,
        export_materials="EXPORT",
        export_skins=True,
        export_all_influences=False,
        export_def_bones=False,
        export_animations=False,
    )

    # Clean up temporary joined mesh so .blend keeps clean separate outfit objects!
    joined_mesh = joined.data
    bpy.data.objects.remove(joined, do_unlink=True)
    bpy.data.meshes.remove(joined_mesh, do_unlink=True)


# ---------------------------------------------------------------------------
# Main entry point
# ---------------------------------------------------------------------------

def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out-dir", required=True, help="Output directory for .blend, .glb, and PNG renders")
    ap.add_argument("--samples", type=int, default=48, help="Cycles samples per render")
    args = ap.parse_args()

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    col = scene.collection
    mats = make_materials()

    base_objs: list[bpy.types.Object] = []
    base_objs.extend(build_head_and_neck(mats, col))
    base_objs.extend(build_hair(mats, col))
    base_objs.append(build_pipe(mats, col))
    base_objs.extend(build_arms_and_hands(mats, col))
    base_objs.extend(build_tunic(mats, col))
    base_objs.extend(build_sash(mats, col))
    base_objs.append(build_trousers(mats, col))
    base_objs.append(build_boots(mats, col))

    sword_sheathed = build_sword(mats, col, include_hilt=True, obj_name="akila_sword")
    scabbard_empty = build_sword(mats, col, include_hilt=False, obj_name="akila_empty_scabbard")

    mesh_objs = base_objs + [sword_sheathed]
    empty_scab_objs = base_objs + [scabbard_empty]

    arm = build_armature(col)
    for obj in base_objs + [sword_sheathed, scabbard_empty]:
        assign_weights(obj, arm)

    # Normalize cleanly to 1.700 m with soles at Z = 0.000
    bpy.context.view_layer.update()
    lo, hi = world_bbox(mesh_objs)
    cur_h = hi.z - lo.z
    target_h = 1.700
    if abs(lo.z) > 1e-4 or abs(cur_h - target_h) > 1e-3:
        scale_k = target_h / cur_h
        arm.location.z -= lo.z
        bpy.context.view_layer.update()
        arm.scale *= scale_k
        arm.location *= scale_k
        bpy.context.view_layer.update()
        bpy.ops.object.select_all(action="DESELECT")
        arm.select_set(True)
        for o in base_objs + [sword_sheathed, scabbard_empty]:
            o.select_set(True)
        bpy.context.view_layer.objects.active = arm
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    lo2, hi2 = world_bbox(mesh_objs)
    tris, per_obj = count_triangles(mesh_objs)
    empty_tris, _ = count_triangles(empty_scab_objs)
    assert tris <= 20000, f"Exceeded 20,000 triangle limit: {tris}"
    assert empty_tris <= 20000, f"Empty-scabbard exceeded 20,000 triangle limit: {empty_tris}"

    # 1. Export full sheathed Akila GLB in strict T-pose (facing +Z in glTF)
    glb_path = out_dir / "akila.glb"
    export_unified_glb(arm, mesh_objs, glb_path, col)

    # 2. Export empty-scabbard Akila GLB in strict T-pose (for sword-in-hand fights!)
    empty_glb_path = out_dir / "akila-empty-scabbard.glb"
    export_unified_glb(arm, empty_scab_objs, empty_glb_path, col)

    # Remove temporary empty-scabbard variant so .blend & studio renders show full sheathed gear!
    scab_mesh = scabbard_empty.data
    bpy.data.objects.remove(scabbard_empty, do_unlink=True)
    bpy.data.meshes.remove(scab_mesh, do_unlink=True)

    # 3. Export standalone upright drawn citrine-guard longsword prop GLB (held-props.md)
    prop_glb_path = out_dir / "akila-sword.glb"
    prop_info = export_drawn_sword_prop(mats, col, prop_glb_path)

    cam = setup_render_environment(scene)
    scene.cycles.samples = args.samples

    blend_path = out_dir / "akila.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))

    set_preview_pose(arm, True)
    lo_p, hi_p = world_bbox(mesh_objs)
    render_all_views(scene, cam, out_dir)

    bg_info = "n/a"
    far_h = "n/a"
    try:
        import numpy as np
        from PIL import Image

        front_arr = np.array(Image.open(out_dir / "front.png").convert("RGB"))
        bg_px = tuple(int(c) for c in front_arr[8, 8])
        bg_info = f"{bg_px} (target (107, 114, 128))"

        far_arr = np.array(Image.open(out_dir / "far.png").convert("RGB"))
        fbg = far_arr[8, 8]
        diff = np.abs(far_arr.astype(int) - fbg.astype(int)).max(axis=2)
        ys = np.where(diff.max(axis=1) > 8)[0]
        if len(ys):
            far_h = f"{int(ys[-1] - ys[0] + 1)} px (target ~90 px)"
    except Exception as exc:
        bg_info = f"skipped: {exc}"

    print("\n=== AKILA v6 SUMMARY ===", flush=True)
    print(f"Sheathed GLB : {glb_path} ({glb_path.stat().st_size / 1024:.1f} KB) | tris={tris}", flush=True)
    print(f"EmptyScab GLB: {empty_glb_path} ({empty_glb_path.stat().st_size / 1024:.1f} KB) | tris={empty_tris}", flush=True)
    print(f"SwordProp GLB: {prop_glb_path} ({prop_glb_path.stat().st_size / 1024:.1f} KB) | tris={prop_info['tris']}", flush=True)
    print(f"SwordProp glTF: grip={prop_info['grip']} tip={prop_info['tip']} height={prop_info['height']} bbox_blender={prop_info['bbox_blender']}", flush=True)
    print(f"T-pose bbox  : X={lo2.x:.3f}..{hi2.x:.3f}, Y={lo2.y:.3f}..{hi2.y:.3f}, Z={lo2.z:.4f}..{hi2.z:.4f} (H={hi2.z - lo2.z:.4f}m)", flush=True)
    print(f"Pose bbox    : X={lo_p.x:.3f}..{hi_p.x:.3f}, Y={lo_p.y:.3f}..{hi_p.y:.3f}, Z={lo_p.z:.4f}..{hi_p.z:.4f}", flush=True)
    print(f"Bones        : {len(arm.data.bones)} | Total tris: {tris} / 20000", flush=True)
    for k, v in per_obj.items():
        print(f"  - {k:22s}: {v:5d} tris", flush=True)
    print(f"BG check     : {bg_info}", flush=True)
    print(f"far.png H    : {far_h}", flush=True)
    print("=== AKILA BUILD & RENDER COMPLETE ===", flush=True)


if __name__ == "__main__":
    main()
