#!/usr/bin/env python3
"""Procedural Blender (bpy) builder & studio renderer for Hawk (TLP Scene 5).

Builds Hawk — Agatha's great brown eagle (wingspan 2.30 m, standing height 0.90 m) —
in two clean scenes inside hawk.blend:
  - Perched: folded wings, standing upright on ground (Z=0), facing +Y in Blender (-Z in GLB)
  - Flight:  open 2.30 m wingspan soaring pose, facing +Y in Blender (-Z in GLB)

Exports:
  - hawk.glb        (perched, Y-up, origin on ground Y=0, facing -Z, <= 20,000 tris)
  - hawk_wings.glb  (open 2.3 m wingspan, Y-up, facing -Z, <= 20,000 tris)
  - hawk.blend      (both scenes cleanly organized)
  - front.png, threequarter.png, side.png, back.png (1024x1536 ortho, framed to bird)
  - head.png (1024x1024 close-up), far.png (1280x720, ~90 px tall), wings.png (1600x900)

Anatomical sides (facing +Y in Blender / -Z in GLB):
  - Anatomical LEFT  = -X  (viewer RIGHT in front view) -> GOLD leg ring
  - Anatomical RIGHT = +X  (viewer LEFT  in front view) -> SILVER leg ring

Usage:
  /path/to/python build_hawk.py --out-dir /path/to/out [--samples 64] [--skip-renders]
"""

import argparse
import math
import random
from pathlib import Path

import bpy
import bmesh
from mathutils import Euler, Matrix, Vector


# ---------------------------------------------------------------------------
# Color & material helpers (exact sRGB hex -> Blender linear RGB)
# ---------------------------------------------------------------------------

def srgb_ch_to_linear(c: float) -> float:
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear(hex_str: str) -> tuple[float, float, float, float]:
    h = hex_str.lstrip("#")
    r = srgb_ch_to_linear(int(h[0:2], 16) / 255.0)
    g = srgb_ch_to_linear(int(h[2:4], 16) / 255.0)
    b = srgb_ch_to_linear(int(h[4:6], 16) / 255.0)
    return (r, g, b, 1.0)


def make_material(
    name: str,
    hex_color: str,
    roughness: float = 0.76,
    metallic: float = 0.0,
    specular: float = 0.22,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf is None:
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = hex_to_linear(hex_color)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = specular
    elif "Specular" in bsdf.inputs:
        bsdf.inputs["Specular"].default_value = specular
    return mat


def create_palette() -> dict[str, bpy.types.Material]:
    # Sampled & albedo-calibrated from D:/Git/ebook/TLP/characters/hawk/outfits/practice_flight & default
    # so Cycles Standard renders match the sheet's warm russet & golden-brown plumage while keeping dark primaries.
    return {
        "body_brown":    make_material("Hawk_BodyBrown",    "#7c4123", roughness=0.78, specular=0.18),
        "body_warm":     make_material("Hawk_BodyWarm",     "#964f2a", roughness=0.76, specular=0.20),
        "wing_mid":      make_material("Hawk_WingMid",      "#ab5c2f", roughness=0.74, specular=0.22),
        "wing_shoulder": make_material("Hawk_WingShoulder", "#c46e36", roughness=0.72, specular=0.24),
        "wing_primary":  make_material("Hawk_WingPrimary",  "#3c1e11", roughness=0.70, specular=0.20),
        "tail_brown":    make_material("Hawk_TailBrown",    "#824322", roughness=0.75, specular=0.18),
        "nape_gold":     make_material("Hawk_NapeGold",     "#e89c46", roughness=0.70, specular=0.24),
        "nape_mid":      make_material("Hawk_NapeMid",      "#d47f38", roughness=0.72, specular=0.22),
        "brow_dark":     make_material("Hawk_BrowDark",     "#6c361c", roughness=0.76, specular=0.18),
        "brow_light":    make_material("Hawk_BrowLight",    "#e6b382", roughness=0.76, specular=0.16),
        "chest_white":   make_material("Hawk_ChestWhite",   "#efe8e0", roughness=0.90, specular=0.04),
        "chest_buff":    make_material("Hawk_ChestBuff",    "#cfa889", roughness=0.88, specular=0.05),
        "tail_white":    make_material("Hawk_TailWhite",    "#ede5de", roughness=0.76, specular=0.14),
        "beak_cere":     make_material("Hawk_BeakCere",     "#f6c33c", roughness=0.40, specular=0.42),
        "beak_hook":     make_material("Hawk_BeakHook",     "#f0c054", roughness=0.28, specular=0.52),
        "beak_dark":     make_material("Hawk_BeakDark",     "#3b2110", roughness=0.58, specular=0.18),
        "eye_sclera":    make_material("Hawk_EyeSclera",    "#efe2d5", roughness=0.14, specular=0.68),
        "eye_iris":      make_material("Hawk_EyeIris",      "#dc7f06", roughness=0.10, specular=0.75),
        "eye_pupil":     make_material("Hawk_EyePupil",     "#140d0a", roughness=0.08, specular=0.78),
        "foot_yellow":   make_material("Hawk_FootYellow",   "#e49c2c", roughness=0.52, specular=0.35),
        "talon":         make_material("Hawk_Talon",        "#2d2224", roughness=0.24, specular=0.58),
        "ring_gold":     make_material("Hawk_RingGold",     "#f0c24b", roughness=0.22, metallic=0.86, specular=0.65),
        "ring_silver":   make_material("Hawk_RingSilver",   "#d9dde5", roughness=0.20, metallic=0.88, specular=0.70),
    }


# ---------------------------------------------------------------------------
# Procedural bmesh geometry helpers
# ---------------------------------------------------------------------------

def smooth_mesh(obj: bpy.types.Object) -> None:
    me = obj.data
    if len(me.polygons) > 0:
        me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    me.update()


def link_mesh_obj(
    name: str,
    bm: bmesh.types.BMesh,
    collection: bpy.types.Collection,
    materials: list[bpy.types.Material],
    smooth: bool = True,
) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for m in materials:
        me.materials.append(m)
    obj = bpy.data.objects.new(name, me)
    collection.objects.link(obj)
    if smooth:
        smooth_mesh(obj)
    return obj


def interp_catmull(samples: list[tuple[float, ...]], u: float) -> list[float]:
    """Piecewise Catmull-Rom interpolation across ordered samples keyed by t in [0, 1]."""
    n = len(samples)
    if u <= samples[0][0]:
        return list(samples[0][1:])
    if u >= samples[-1][0]:
        return list(samples[-1][1:])
    idx = 0
    for i in range(n - 1):
        if samples[i][0] <= u <= samples[i + 1][0]:
            idx = i
            break
    t0 = samples[idx][0]
    t1 = samples[idx + 1][0]
    s = (u - t0) / max(t1 - t0, 1e-8)

    p0 = samples[max(0, idx - 1)][1:]
    p1 = samples[idx][1:]
    p2 = samples[idx + 1][1:]
    p3 = samples[min(n - 1, idx + 2)][1:]

    s2 = s * s
    s3 = s2 * s
    out = []
    for a, b, c, d in zip(p0, p1, p2, p3):
        val = 0.5 * (
            (2.0 * b)
            + (-a + c) * s
            + (2.0 * a - 5.0 * b + 4.0 * c - d) * s2
            + (-a + 3.0 * b - 3.0 * c + d) * s3
        )
        out.append(val)
    return out


def add_tube_loft(
    bm: bmesh.types.BMesh,
    rings: list[list[Vector]],
    cap_start: bool = True,
    cap_end: bool = True,
    mat_fn=None,
) -> None:
    """Connect equal-length closed rings of 3D points into a watertight tube."""
    bm_rings = [[bm.verts.new(p) for p in ring] for ring in rings]
    n_r = len(bm_rings)
    n_s = len(bm_rings[0])
    for i in range(n_r - 1):
        r0 = bm_rings[i]
        r1 = bm_rings[i + 1]
        for j in range(n_s):
            jn = (j + 1) % n_s
            try:
                f = bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
                if mat_fn is not None:
                    f.material_index = mat_fn(i, j, n_r - 1, n_s)
            except ValueError:
                pass
    if cap_start:
        c0 = sum((v.co for v in bm_rings[0]), Vector((0, 0, 0))) / n_s
        vc = bm.verts.new(c0)
        for j in range(n_s):
            jn = (j + 1) % n_s
            try:
                f = bm.faces.new((bm_rings[0][jn], bm_rings[0][j], vc))
                if mat_fn is not None:
                    f.material_index = mat_fn(0, j, max(n_r - 1, 1), n_s)
            except ValueError:
                pass
    if cap_end:
        c1 = sum((v.co for v in bm_rings[-1]), Vector((0, 0, 0))) / n_s
        vc = bm.verts.new(c1)
        for j in range(n_s):
            jn = (j + 1) % n_s
            try:
                f = bm.faces.new((bm_rings[-1][j], bm_rings[-1][jn], vc))
                if mat_fn is not None:
                    f.material_index = mat_fn(max(n_r - 2, 0), j, max(n_r - 1, 1), n_s)
            except ValueError:
                pass


def add_shingle_feather(
    bm: bmesh.types.BMesh,
    root: Vector,
    axis_len: Vector,
    axis_width: Vector,
    out_normal: Vector,
    length: float,
    width: float,
    thickness: float = 0.007,
    arch: float = 0.004,
    mat_idx: int = 0,
    rounded: bool = False,
) -> tuple[Vector, Vector, Vector, Vector]:
    """Low-poly (12-16 tris) watertight sculpted shingle feather hugging body/wing plumage.

    Returns (center_mid, u_dir, w_dir, n_dir) so surface markings can ride directly on it.
    """
    u_dir = axis_len.normalized()
    w_dir = (axis_width - u_dir * axis_width.dot(u_dir)).normalized()
    n_dir = u_dir.cross(w_dir).normalized()
    if n_dir.dot(out_normal) < 0:
        n_dir = -n_dir
        w_dir = -w_dir

    hw0 = 0.34 * width
    hw1 = 0.50 * width
    ht0 = 0.45 * thickness
    ht1 = 0.50 * thickness

    c0 = root
    c1 = root + u_dir * (0.56 * length) + n_dir * arch
    c_tip = root + u_dir * length + n_dir * (arch * 0.25)

    r0 = [
        bm.verts.new(c0 - w_dir * hw0),
        bm.verts.new(c0 + n_dir * ht0),
        bm.verts.new(c0 + w_dir * hw0),
        bm.verts.new(c0 - n_dir * (ht0 * 0.8)),
    ]
    r1 = [
        bm.verts.new(c1 - w_dir * hw1),
        bm.verts.new(c1 + n_dir * ht1),
        bm.verts.new(c1 + w_dir * hw1),
        bm.verts.new(c1 - n_dir * (ht1 * 0.7)),
    ]

    # Base cap (2 tris)
    for tri in ((r0[0], r0[3], r0[2]), (r0[0], r0[2], r0[1])):
        try:
            f = bm.faces.new(tri)
            f.material_index = mat_idx
        except ValueError:
            pass

    # Mid loft (4 quads = 8 tris)
    for j in range(4):
        jn = (j + 1) % 4
        try:
            f = bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
            f.material_index = mat_idx
        except ValueError:
            pass

    if rounded:
        # Broad scalloped covert tip (2 extra edge verts + tip = 16 tris total)
        c2 = root + u_dir * (0.88 * length) + n_dir * (arch * 0.55)
        hw2 = 0.30 * width
        ht2 = 0.28 * thickness
        r2 = [
            bm.verts.new(c2 - w_dir * hw2),
            bm.verts.new(c2 + n_dir * ht2),
            bm.verts.new(c2 + w_dir * hw2),
            bm.verts.new(c2 - n_dir * (ht2 * 0.7)),
        ]
        for j in range(4):
            jn = (j + 1) % 4
            try:
                f = bm.faces.new((r1[j], r1[jn], r2[jn], r2[j]))
                f.material_index = mat_idx
            except ValueError:
                pass
        vt = bm.verts.new(c_tip)
        for j in range(4):
            jn = (j + 1) % 4
            try:
                f = bm.faces.new((r2[j], r2[jn], vt))
                f.material_index = mat_idx
            except ValueError:
                pass
    else:
        # Clean pointed eagle feather tip (4 tris -> 14 tris total!)
        vt = bm.verts.new(c_tip)
        for j in range(4):
            jn = (j + 1) % 4
            try:
                f = bm.faces.new((r1[j], r1[jn], vt))
                f.material_index = mat_idx
            except ValueError:
                pass

    return (c1 + n_dir * ht1, u_dir, w_dir, n_dir)


def add_feather_blade(
    bm: bmesh.types.BMesh,
    root: Vector,
    axis_len: Vector,
    axis_width: Vector,
    length: float,
    width: float,
    thickness: float = 0.008,
    arch: float = 0.010,
    tip_curl: float = 0.0,
    curl_dir: Vector | None = None,
    tip_taper: float = 0.16,
    split_u: float | None = None,
    mat_base: int = 0,
    mat_tip: int = 0,
    n_len: int = 4,
    pointed: bool = False,
) -> None:
    """Create a solid, smoothly arched, double-sided sculpted flight/tail feather blade."""
    u_dir = axis_len.normalized()
    w_dir = (axis_width - u_dir * axis_width.dot(u_dir)).normalized()
    n_dir = u_dir.cross(w_dir).normalized()
    c_dir = curl_dir.normalized() if curl_dir is not None else n_dir

    us = [k / n_len for k in range(n_len + 1)]
    if split_u is not None and 0.05 < split_u < 0.95:
        if all(abs(u - split_u) > 0.03 for u in us):
            us.append(split_u)
            us.sort()

    rings = []
    for u in us:
        if pointed:
            if u < 0.22:
                wf = 0.60 + 0.40 * math.sin((u / 0.22) * math.pi * 0.5)
            else:
                s = (u - 0.22) / 0.78
                wf = max(0.05, (1.0 - s ** 1.75) ** 0.85)
        else:
            if u < 0.18:
                wf = 0.65 + 0.35 * math.sin((u / 0.18) * math.pi * 0.5)
            elif u < 0.74:
                wf = 1.0 - 0.06 * ((u - 0.18) / 0.56)
            else:
                s = (u - 0.74) / 0.26
                wf = max(tip_taper, 0.94 * math.cos(s * math.pi * 0.46))

        hw = 0.5 * width * wf
        ht = 0.5 * thickness * (1.0 - 0.65 * u)
        camber = arch * math.sin(u * math.pi)
        curl = tip_curl * (u ** 2.4)
        center = root + u_dir * (u * length) + n_dir * camber + c_dir * curl
        ring = [
            center - w_dir * hw,
            center + n_dir * ht,
            center + w_dir * hw,
            center - n_dir * (ht * 0.8),
        ]
        rings.append(ring)

    def mat_fn(i, _j, _nr, _ns):
        if split_u is None:
            return mat_base
        u_mid = 0.5 * (us[i] + us[i + 1])
        return mat_tip if u_mid >= split_u else mat_base

    add_tube_loft(bm, rings, cap_start=True, cap_end=True, mat_fn=mat_fn)


def add_curved_tube(
    bm: bmesh.types.BMesh,
    points: list[Vector],
    radii: list[tuple[float, float]],
    n_seg: int = 8,
    up_hint: Vector = Vector((0, 0, 1)),
    cap_start: bool = True,
    cap_end: bool = True,
    mat_idx: int = 0,
) -> None:
    """Loft an elliptical tube along a 3D polyline with twist-free parallel transport."""
    rings = []
    n = len(points)
    prev_side = None
    for i, p in enumerate(points):
        if i == 0:
            tan = (points[1] - points[0]).normalized()
        elif i == n - 1:
            tan = (points[-1] - points[-2]).normalized()
        else:
            tan = (points[i + 1] - points[i - 1]).normalized()
        side = tan.cross(up_hint)
        if side.length < 1e-4:
            side = tan.cross(Vector((1, 0, 0)))
        side.normalize()
        if prev_side is not None and side.dot(prev_side) < 0:
            side = -side
        prev_side = side
        up = side.cross(tan).normalized()
        rx, ry = radii[i]
        ring = []
        for j in range(n_seg):
            ang = 2.0 * math.pi * j / n_seg
            ring.append(p + side * (rx * math.cos(ang)) + up * (ry * math.sin(ang)))
        rings.append(ring)
    add_tube_loft(bm, rings, cap_start=cap_start, cap_end=cap_end, mat_fn=lambda *_: mat_idx)


# ---------------------------------------------------------------------------
# Torso / Neck / Head parametric profile (standing height H = 0.900 m)
# ---------------------------------------------------------------------------

# (u, z, rx, y_front, y_back, sq_power)
TORSO_PROFILE = [
    (0.00, 0.240, 0.068,  0.028, -0.095, 2.00),  # pelvis / vent
    (0.10, 0.305, 0.116,  0.078, -0.130, 2.00),  # lower belly / hip blend
    (0.22, 0.390, 0.144,  0.125, -0.146, 2.05),  # lower chest swell
    (0.36, 0.490, 0.158,  0.154, -0.144, 2.12),  # broad proud chest
    (0.50, 0.580, 0.154,  0.158, -0.126, 2.12),  # upper chest peak
    (0.62, 0.655, 0.135,  0.133, -0.110, 2.08),  # shoulder / lower neck flare
    (0.73, 0.725, 0.110,  0.100, -0.102, 2.05),  # lush thick eagle neck
    (0.82, 0.785, 0.095,  0.092, -0.100, 2.05),  # upper neck / throat
    (0.89, 0.830, 0.087,  0.106, -0.098, 2.08),  # cheek / eye socket level
    (0.94, 0.864, 0.079,  0.114, -0.087, 2.15),  # brow / forehead curve
    (0.975, 0.888, 0.059, 0.086, -0.061, 2.10),  # smooth rounded crown dome
    (1.00, 0.902, 0.014,  0.044, -0.022, 2.00),  # crown apex
]


def eval_torso_point(u: float, ang: float, extra_r: float = 0.0) -> tuple[Vector, Vector]:
    """Evaluate point and outward normal on the Hawk torso-neck-head loft.

    ang = 0 is +X (anatomical right), ang = pi/2 is +Y (front/chest/face),
    ang = pi is -X (anatomical left), ang = 3pi/2 is -Y (back/nape).
    """
    z, rx, yf, yb, sq = interp_catmull(TORSO_PROFILE, u)
    cy = 0.5 * (yf + yb)
    ry = 0.5 * (yf - yb)

    ca = math.cos(ang)
    sa = math.sin(ang)
    p = 2.0 / sq
    sx = math.copysign(abs(ca) ** p, ca)
    sy = math.copysign(abs(sa) ** p, sa)

    keel = 0.0
    if 0.20 < u < 0.65 and sa > 0:
        keel = 0.009 * math.sin((u - 0.20) / 0.45 * math.pi) * (sa ** 3)

    cheek = 0.0
    if 0.82 < u < 0.93 and abs(ca) > 0.35 and sa > -0.2:
        cheek = 0.007 * math.sin((u - 0.82) / 0.11 * math.pi) * (abs(ca) ** 1.5)

    x = (rx + extra_r + cheek) * sx
    y = cy + (ry + extra_r + keel) * sy
    pt = Vector((x, y, z))
    nrm = Vector((ca / max(rx, 0.01), sa / max(ry, 0.01), 0.0)).normalized()
    return pt, nrm


# ---------------------------------------------------------------------------
# Component builders
# ---------------------------------------------------------------------------

def build_body_core(col: bpy.types.Collection, pal: dict[str, bpy.types.Material]):
    """Build smooth continuous torso + neck + skull core (underneath layered body plumage)."""
    bm = bmesh.new()
    n_u = 24
    n_seg = 22
    us = [i / (n_u - 1) for i in range(n_u)]
    rings = [[eval_torso_point(u, 2.0 * math.pi * j / n_seg)[0] for j in range(n_seg)] for u in us]

    # 0=body_brown, 1=body_warm (back/mantle base), 2=nape_mid (nape sides), 3=nape_gold (crown/nape)
    mats = [pal["body_brown"], pal["body_warm"], pal["nape_mid"], pal["nape_gold"]]

    def mat_fn(i, j, _nr, ns):
        u_mid = 0.5 * (us[i] + us[i + 1])
        ang = 2.0 * math.pi * ((j + 0.5) / ns)
        sa = math.sin(ang)
        if u_mid > 0.72 and sa < 0.45:
            return 3 if (u_mid > 0.76 and sa < 0.20) else 2
        if u_mid > 0.91:
            return 2
        if u_mid > 0.76:
            return 1
        if 0.14 < u_mid <= 0.72 and sa < -0.05:
            return 1
        return 0

    add_tube_loft(bm, rings, cap_start=True, cap_end=True, mat_fn=mat_fn)
    return link_mesh_obj("Hawk_BodyCore", bm, col, mats, smooth=True)


def build_body_plumage_and_streaks(col: bpy.types.Collection, pal: dict[str, bpy.types.Material]):
    """Build full layered eagle plumage (crown, 360° neck collar, chest, belly, back) + organic white chest streaks.

    Replaces the smooth block torso with shingled sculpted feather edges across front, sides, and back,
    and places narrow, irregular, matte cream/buff feather streaks directly along individual chest feathers
    (NO diamond grid, NO metal-stud drop shadows!).
    """
    bm_plum = bmesh.new()
    # 0=body_brown, 1=body_warm, 2=wing_mid, 3=wing_shoulder, 4=nape_mid, 5=nape_gold
    plum_mats = [
        pal["body_brown"],
        pal["body_warm"],
        pal["wing_mid"],
        pal["wing_shoulder"],
        pal["nape_mid"],
        pal["nape_gold"],
    ]

    bm_streaks = bmesh.new()
    # 0=chest_white (muted matte warm cream), 1=chest_buff (soft taupe-buff blending streaks)
    streak_mats = [pal["chest_white"], pal["chest_buff"]]

    # 1. Smooth golden nape hood hugging back/sides of crown & neck (fades cleanly into cheeks)
    hood_us = [0.992, 0.972, 0.942, 0.896, 0.836, 0.772, 0.706, 0.648]
    hood_half_spans = [80, 100, 112, 118, 120, 114, 102, 86]
    hood_extra = [0.0022, 0.0050, 0.0078, 0.0102, 0.0124, 0.0132, 0.0110, 0.0048]
    n_arc = 14
    hood_rings = []
    for u, hspan, ex in zip(hood_us, hood_half_spans, hood_extra):
        outer, inner = [], []
        for k in range(n_arc + 1):
            t = (k / n_arc) * 2.0 - 1.0
            ang = -math.pi * 0.5 + math.radians(t * hspan)
            edge_fade = math.cos(t * math.pi * 0.5) ** 1.2
            p_out, _ = eval_torso_point(u, ang, extra_r=ex * edge_fade - 0.0015 * (1.0 - edge_fade))
            p_in, _ = eval_torso_point(u, ang, extra_r=-0.007)
            outer.append(p_out)
            inner.append(p_in)
        hood_rings.append(outer + list(reversed(inner[1:-1])))
    add_tube_loft(
        bm_plum,
        hood_rings,
        cap_start=True,
        cap_end=True,
        mat_fn=lambda *_: 5,
    )

    # 2. Sleek golden-brown crown-dome & occiput feathers (matches sunlit golden crown on sheet!)
    for row_u, angs, flen, fw, midx in [
        (0.962, [-42, -16, 16, 42], 0.044, 0.030, 4),
        (0.976, [-68, -36, 0, 36, 68], 0.052, 0.032, 5),
    ]:
        for deg in angs:
            ang = math.pi * 0.5 + math.radians(deg)
            pt, nrm = eval_torso_point(row_u, ang, extra_r=-0.001)
            back_dir = Vector((-math.sin(math.radians(deg)) * 0.22, -0.96, 0.08 if row_u < 0.97 else -0.22)).normalized()
            lat_dir = Vector((math.cos(math.radians(deg)), math.sin(math.radians(deg)) * 0.2, 0.0)).normalized()
            add_shingle_feather(
                bm_plum,
                root=pt - Vector((0, 0, 0.006)),
                axis_len=back_dir,
                axis_width=lat_dir,
                out_normal=Vector((0, 0.2, 1.0)).normalized(),
                length=flen,
                width=fw,
                thickness=0.0045,
                arch=0.003,
                mat_idx=midx,
                rounded=False,
            )

    # 3. 360-degree Layered Neck Hackles & Throat Collar (luminous golden nape wrapping into warm russet throat!)
    neck_tiers = [
        # (u, n_around, phase_shift, flen, fw, extra_out, back_mat, side_mat, front_mat)
        (0.950, 10, 0.5, 0.058, 0.036, 0.010, 5, 5, -1),  # high occiput golden feathers
        (0.910, 12, 0.0, 0.070, 0.038, 0.012, 5, 5, -1),  # upper golden nape & side cheeks
        (0.855, 14, 0.5, 0.082, 0.040, 0.012, 5, 5,  1),  # golden nape + warm russet throat
        (0.790, 15, 0.0, 0.095, 0.044, 0.013, 5, 4,  1),  # golden-copper ruff collar
        (0.725, 16, 0.5, 0.106, 0.048, 0.012, 4, 4,  1),  # lower golden-russet collar draping onto chest
        (0.660, 16, 0.0, 0.110, 0.054, 0.010, 3, 3,  1),  # shoulder/upper-chest warm russet cape
    ]
    for u, n_feath, phase, flen, fw, extra_out, m_back, m_side, m_front in neck_tiers:
        for k in range(n_feath):
            ang = -math.pi * 0.5 + 2.0 * math.pi * ((k + phase) / n_feath)
            diff_front = abs(math.atan2(math.sin(ang - math.pi * 0.5), math.cos(ang - math.pi * 0.5)))
            if m_front < 0 and diff_front < math.radians(60):
                continue
            u_j = u + 0.005 * math.sin(k * 2.7 + u * 19.0)
            is_front = diff_front < math.radians(46)
            ex_use = 0.0045 if is_front else extra_out
            pt, nrm = eval_torso_point(u_j, ang, extra_r=ex_use)
            pt_dn, _ = eval_torso_point(max(0.10, u_j - 0.11), ang, extra_r=ex_use)
            slope_dir = (pt_dn - pt).normalized()
            flare = 0.12 if not is_front else 0.075
            axis_len = (slope_dir + nrm * flare).normalized()
            tan_lat = Vector((-math.sin(ang), math.cos(ang), 0.0)).normalized()

            if is_front:
                midx = m_front
                l_use = flen * 0.80
                thick = 0.0055
                sink = 0.0045
            elif diff_front < math.radians(88):
                midx = m_side if (k % 2 == 0 or diff_front > math.radians(62)) else m_front
                l_use = flen * 0.92
                thick = 0.0062
                sink = 0.0055
            else:
                midx = m_back
                l_use = flen
                thick = 0.0065
                sink = 0.0055

            add_shingle_feather(
                bm_plum,
                root=pt - nrm * sink,
                axis_len=axis_len,
                axis_width=tan_lat,
                out_normal=nrm,
                length=l_use,
                width=fw,
                thickness=thick,
                arch=0.0040,
                mat_idx=midx,
                rounded=False,
            )

    # 4. Layered Chest, Belly & Back Mantle Plumage + Organic Irregular White/Buff Feather Streaks
    rng = random.Random(7331)

    chest_rows = [
        # (u, half_span_deg, n_feath, flen, fw)
        (0.625, 66, 10, 0.088, 0.050),
        (0.570, 72, 11, 0.094, 0.054),
        (0.512, 76, 11, 0.098, 0.056),
        (0.452, 74, 11, 0.098, 0.056),
        (0.392, 68, 10, 0.096, 0.054),
        (0.332, 58, 8,  0.094, 0.052),
        (0.272, 44, 6,  0.088, 0.050),
        (0.218, 30, 5,  0.080, 0.046),
    ]

    def add_irregular_streak_on_feather(
        f_surf: Vector,
        u_dir: Vector,
        w_dir: Vector,
        n_dir: Vector,
        slen: float,
        swid: float,
        style: int,
        mat_idx: int,
    ) -> None:
        """Lay a razor-flush, narrow irregular organic feather streak (NO stenciled Vs, NO metal studs!)."""
        off_f = n_dir * 0.0010
        off_b = -n_dir * 0.0002

        def emit_strip(pts_2d: list[tuple[float, float]]) -> None:
            pts_3d = [f_surf + u_dir * du + w_dir * dw for du, dw in pts_2d]
            vf = [bm_streaks.verts.new(p + off_f) for p in pts_3d]
            vb = [bm_streaks.verts.new(p + off_b) for p in pts_3d]
            try:
                f1 = bm_streaks.faces.new(vf)
                f1.material_index = mat_idx
                f2 = bm_streaks.faces.new(list(reversed(vb)))
                f2.material_index = mat_idx
            except ValueError:
                pass

        if style == 0:
            skew = rng.uniform(-0.22, 0.22) * swid
            emit_strip([
                (-0.48 * slen, skew * 0.5),
                (-0.15 * slen,  0.48 * swid + skew),
                ( 0.24 * slen,  0.32 * swid),
                ( 0.56 * slen,  0.02 * swid),
                ( 0.20 * slen, -0.36 * swid),
                (-0.18 * slen, -0.44 * swid + skew),
            ])
        elif style == 1:
            j1 = rng.uniform(-0.25, 0.25) * swid
            j2 = rng.uniform(-0.14, 0.14) * slen
            emit_strip([
                (-0.42 * slen + j2,  -0.70 * swid),
                (-0.16 * slen,       -0.18 * swid + j1),
                (-0.38 * slen - j2,   0.72 * swid),
                ( 0.12 * slen,        0.58 * swid),
                ( 0.56 * slen,        0.04 * swid),
                ( 0.10 * slen,       -0.55 * swid),
            ])
        else:
            gap = swid * rng.uniform(0.55, 0.85)
            for sgn_t, l_fac in ((-1.0, rng.uniform(0.75, 1.05)), (1.0, rng.uniform(0.60, 0.95))):
                du0 = rng.uniform(-0.12, 0.12) * slen
                sl = slen * 0.68 * l_fac
                sw = swid * 0.42
                emit_strip([
                    (du0 - 0.42 * sl, sgn_t * gap),
                    (du0 + 0.02 * sl, sgn_t * gap + sw),
                    (du0 + 0.48 * sl, sgn_t * gap * 0.72),
                    (du0 + 0.04 * sl, sgn_t * gap - sw),
                ])

    for r_i, (u_row, hspan, nf, flen, fw) in enumerate(chest_rows):
        for k in range(nf):
            t = (k / max(nf - 1, 1)) * 2.0 - 1.0
            deg = t * hspan + rng.uniform(-3.0, 3.0)
            u_j = u_row + rng.uniform(-0.010, 0.010) + (0.008 if (r_i % 2 == 1 and k % 2 == 0) else 0.0)
            ang = math.pi * 0.5 + math.radians(deg)
            # Lift cleanly outside convex BodyCore belly so ZERO clipping across the entire chest!
            pt, nrm = eval_torso_point(u_j, ang, extra_r=0.0055)
            pt_dn, _ = eval_torso_point(max(0.05, u_j - 0.11), ang, extra_r=0.0055)
            slope_dir = (pt_dn - pt).normalized()
            axis_len = (slope_dir + nrm * 0.072).normalized()
            tan_lat = Vector((-math.sin(ang), math.cos(ang), 0.0)).normalized()

            midx = 1 if (u_j > 0.52 and rng.random() < 0.32) or rng.random() < 0.20 else 0
            f_len_k = flen * rng.uniform(0.92, 1.08)
            f_surf, f_u, f_w, f_n = add_shingle_feather(
                bm_plum,
                root=pt - nrm * 0.0045,
                axis_len=axis_len,
                axis_width=tan_lat,
                out_normal=nrm,
                length=f_len_k,
                width=fw * rng.uniform(0.92, 1.08),
                thickness=0.0058,
                arch=0.0045,
                mat_idx=midx,
                rounded=False,
            )

            norm_u = (u_j - 0.515) / 0.165
            bias_deg = deg + 8.0 * norm_u
            norm_x = bias_deg / 36.0
            density = math.exp(-(norm_x * norm_x * 1.05 + norm_u * norm_u * 1.15))
            if u_j > 0.34 and density > 0.16 and rng.random() < min(0.95, density * 1.15):
                is_core = density > 0.45
                s_mat = 0 if (is_core or rng.random() < 0.65) else 1
                style = rng.choices([0, 1, 2], weights=[0.42, 0.36, 0.22] if is_core else [0.55, 0.15, 0.30])[0]
                slen = rng.uniform(0.022, 0.036) if is_core else rng.uniform(0.014, 0.024)
                swid = rng.uniform(0.0065, 0.0100) if style == 1 else rng.uniform(0.0042, 0.0070)
                shift_u = rng.uniform(0.004, 0.016)
                shift_w = rng.uniform(-0.007, 0.007)
                surf_pt = f_surf + f_u * shift_u + f_w * shift_w + f_n * 0.0006
                add_irregular_streak_on_feather(
                    surf_pt,
                    f_u, f_w, f_n,
                    slen=slen,
                    swid=swid,
                    style=style,
                    mat_idx=s_mat,
                )
                if is_core and rng.random() < 0.45:
                    su2 = rng.uniform(0.000, 0.018)
                    sw2 = rng.uniform(-0.012, 0.012)
                    add_irregular_streak_on_feather(
                        f_surf + f_u * su2 + f_w * sw2 + f_n * 0.0006,
                        f_u, f_w, f_n,
                        slen=rng.uniform(0.012, 0.022),
                        swid=rng.uniform(0.0038, 0.0060),
                        style=rng.choice([0, 2]),
                        mat_idx=0 if rng.random() < 0.55 else 1,
                    )

    # 5. Back Mantle Shingled Feathers (warm russet-chestnut cascade down the whole back!)
    back_rows = [
        # (u, half_span_deg, n_feath, flen, fw, mat_choices)
        (0.595, 62, 7, 0.112, 0.064, (3, 4)),
        (0.515, 62, 7, 0.118, 0.066, (2, 3)),
        (0.435, 58, 6, 0.120, 0.066, (2, 1)),
        (0.355, 52, 6, 0.118, 0.064, (1, 2)),
        (0.285, 44, 5, 0.112, 0.060, (1, 2)),
    ]
    for u_row, hspan, nf, flen, fw, mpair in back_rows:
        for k in range(nf):
            t = (k / max(nf - 1, 1)) * 2.0 - 1.0
            deg = t * hspan
            ang = -math.pi * 0.5 + math.radians(deg)
            pt, nrm = eval_torso_point(u_row, ang, extra_r=0.005)
            pt_dn, _ = eval_torso_point(max(0.04, u_row - 0.12), ang, extra_r=0.005)
            slope_dir = (pt_dn - pt).normalized()
            axis_len = (slope_dir + nrm * 0.09).normalized()
            tan_lat = Vector((-math.sin(ang), math.cos(ang), 0.0)).normalized()
            midx = mpair[0] if k % 2 == 0 else mpair[1]
            add_shingle_feather(
                bm_plum,
                root=pt - nrm * 0.007,
                axis_len=axis_len,
                axis_width=tan_lat,
                out_normal=nrm,
                length=flen,
                width=fw,
                thickness=0.007,
                arch=0.004,
                mat_idx=midx,
                rounded=False,
            )

    plum_obj = link_mesh_obj("Hawk_BodyPlumage", bm_plum, col, plum_mats, smooth=True)
    streak_obj = link_mesh_obj("Hawk_ChestStreaks", bm_streaks, col, streak_mats, smooth=True)
    # Prevent razor-flush chest streaks from casting raised stud-like shadows onto the chest in Cycles!
    if hasattr(streak_obj, "visible_shadow"):
        streak_obj.visible_shadow = False
    return [plum_obj, streak_obj]


def build_face(col: bpy.types.Collection, pal: dict[str, bpy.types.Material]):
    """Build Hawk's proud sculpted eagle face: bold hooked golden beak, hooded amber eyes, feathered V-brows."""
    objs = []

    # 1. Bold Sculpted Hooked Golden Beak
    bm_beak = bmesh.new()
    # 0=beak_hook, 1=beak_cere, 2=beak_dark
    beak_mats = [pal["beak_hook"], pal["beak_cere"], pal["beak_dark"]]

    beak_stations = [
        # (y, z, half_w, h_up, h_down, mat_slot)
        (0.082, 0.848, 0.036, 0.025, 0.018, 1),
        (0.106, 0.850, 0.033, 0.025, 0.019, 1),
        (0.128, 0.848, 0.029, 0.024, 0.019, 1),
        (0.146, 0.843, 0.025, 0.022, 0.018, 0),
        (0.165, 0.834, 0.021, 0.019, 0.016, 0),
        (0.181, 0.819, 0.016, 0.015, 0.013, 0),
        (0.191, 0.799, 0.011, 0.011, 0.010, 0),
        (0.192, 0.779, 0.0055, 0.0055, 0.0055, 0),
        (0.187, 0.764, 0.0020, 0.0020, 0.0020, 0),
    ]

    n_seg = 14
    rings, smats = [], []
    for i, (y, z, hw, hu, hd, mslot) in enumerate(beak_stations):
        if i == 0:
            tan = Vector((0, beak_stations[1][0] - y, beak_stations[1][1] - z)).normalized()
        elif i == len(beak_stations) - 1:
            tan = Vector((0, y - beak_stations[i - 1][0], z - beak_stations[i - 1][1])).normalized()
        else:
            tan = Vector((0, beak_stations[i + 1][0] - beak_stations[i - 1][0],
                          beak_stations[i + 1][1] - beak_stations[i - 1][1])).normalized()
        up = Vector((0, -tan.z, tan.y)).normalized()
        if up.z < 0 and i < 5:
            up = -up
        ring = []
        for j in range(n_seg):
            ang = 2.0 * math.pi * j / n_seg
            ca, sa = math.cos(ang), math.sin(ang)
            rad_u = hu if sa >= 0 else hd
            ridge = 1.08 if (sa > 0.65 and i >= 3) else 1.0
            x_off = hw * ca * (0.86 if sa > 0.3 else 1.0)
            ring.append(Vector((x_off, y, z)) + up * (rad_u * sa * ridge))
        rings.append(ring)
        smats.append(mslot)

    add_tube_loft(
        bm_beak,
        rings,
        cap_start=True,
        cap_end=True,
        mat_fn=lambda i, _j, _nr, _ns: smats[min(i + 1, len(smats) - 1)],
    )

    # Seamless lower mandible tucked cleanly right beneath upper beak
    lower_pts = [
        Vector((0.0, 0.082, 0.827)),
        Vector((0.0, 0.114, 0.826)),
        Vector((0.0, 0.144, 0.823)),
        Vector((0.0, 0.168, 0.816)),
        Vector((0.0, 0.180, 0.806)),
    ]
    lower_rad = [(0.030, 0.016), (0.026, 0.015), (0.020, 0.013), (0.012, 0.009), (0.004, 0.004)]
    add_curved_tube(bm_beak, lower_pts, lower_rad, n_seg=10, mat_idx=0)

    # Slender seamless golden gape line tucked smoothly into cheek corner
    for sgn in (-1, 1):
        gape_pts = [
            Vector((sgn * 0.016, 0.130, 0.835)),
            Vector((sgn * 0.028, 0.119, 0.832)),
            Vector((sgn * 0.039, 0.107, 0.832)),
            Vector((sgn * 0.047, 0.095, 0.834)),
        ]
        gape_rad = [(0.0052, 0.0042), (0.0038, 0.0032), (0.0028, 0.0024), (0.0014, 0.0014)]
        add_curved_tube(bm_beak, gape_pts, gape_rad, n_seg=6, mat_idx=1)

        # Recessed dark oval nostril on cere side
        nostril_mat = (
            Matrix.Translation(Vector((sgn * 0.0235, 0.126, 0.854)))
            @ Euler((math.radians(-16), math.radians(sgn * 14), math.radians(sgn * -24))).to_matrix().to_4x4()
            @ Matrix.Diagonal((0.0045, 0.0075, 0.0048, 1.0))
        )
        res = bmesh.ops.create_icosphere(bm_beak, subdivisions=1, radius=1.0, matrix=nostril_mat)
        for v in res["verts"]:
            for f in v.link_faces:
                f.material_index = 2

    objs.append(link_mesh_obj("Hawk_Beak", bm_beak, col, beak_mats, smooth=True))

    # 2. Fierce Hooded Amber Eyes (clean poly budget: 12x8 spheres)
    bm_eyes = bmesh.new()
    eye_mats = [pal["eye_sclera"], pal["eye_iris"], pal["eye_pupil"]]

    for sgn in (-1, 1):
        eye_center = Vector((sgn * 0.044, 0.090, 0.851))
        gaze = Vector((sgn * 0.42, 0.905, -0.04)).normalized()
        rot_q = gaze.to_track_quat("Z", "Y")
        base_m = Matrix.Translation(eye_center) @ rot_q.to_matrix().to_4x4()

        res_s = bmesh.ops.create_uvsphere(bm_eyes, u_segments=12, v_segments=8, radius=0.0185, matrix=base_m)
        for v in res_s["verts"]:
            for f in v.link_faces:
                f.material_index = 0

        iris_m = base_m @ Matrix.Translation((0, 0, 0.0110)) @ Matrix.Diagonal((0.0132, 0.0132, 0.0095, 1.0))
        res_i = bmesh.ops.create_uvsphere(bm_eyes, u_segments=12, v_segments=6, radius=1.0, matrix=iris_m)
        for v in res_i["verts"]:
            for f in v.link_faces:
                f.material_index = 1

        pupil_m = base_m @ Matrix.Translation((0, 0, 0.0155)) @ Matrix.Diagonal((0.0080, 0.0080, 0.0062, 1.0))
        res_p = bmesh.ops.create_uvsphere(bm_eyes, u_segments=10, v_segments=6, radius=1.0, matrix=pupil_m)
        for v in res_p["verts"]:
            for f in v.link_faces:
                f.material_index = 2

        lid_pts = []
        n_lid = 12
        for k in range(n_lid):
            ang = 2.0 * math.pi * k / n_lid
            lx = math.cos(ang) * 0.0192
            ly = math.sin(ang) * 0.0155
            if ly > 0:
                ly = min(ly, 0.0095 - 0.0045 * (sgn * lx / 0.0192))
            lid_pts.append(base_m @ Vector((lx, ly, 0.0055)))
        lid_pts.append(lid_pts[0])
        add_curved_tube(
            bm_eyes,
            lid_pts,
            [(0.0019, 0.0019)] * len(lid_pts),
            n_seg=5,
            up_hint=gaze,
            cap_start=False,
            cap_end=False,
            mat_idx=2,
        )

    objs.append(link_mesh_obj("Hawk_Eyes", bm_eyes, col, eye_mats, smooth=True))

    # 3. Sculpted Feathered Brow Hoods + Lower Cheek Socket Cushions
    bm_brow = bmesh.new()
    brow_mats = [pal["brow_dark"], pal["brow_light"]]

    for sgn in (-1, 1):
        hood_pts = [
            Vector((sgn * 0.006, 0.114, 0.858)),
            Vector((sgn * 0.026, 0.116, 0.861)),
            Vector((sgn * 0.048, 0.106, 0.866)),
            Vector((sgn * 0.066, 0.088, 0.869)),
            Vector((sgn * 0.074, 0.064, 0.865)),
            Vector((sgn * 0.070, 0.036, 0.856)),
        ]
        hood_r = [(0.011, 0.009), (0.014, 0.011), (0.015, 0.011), (0.013, 0.010), (0.010, 0.009), (0.006, 0.006)]
        add_curved_tube(bm_brow, hood_pts, hood_r, n_seg=8, mat_idx=0)

        light_pts = [
            Vector((sgn * 0.018, 0.114, 0.866)),
            Vector((sgn * 0.036, 0.111, 0.870)),
            Vector((sgn * 0.054, 0.099, 0.874)),
            Vector((sgn * 0.064, 0.084, 0.873)),
        ]
        light_r = [(0.0055, 0.0045), (0.0080, 0.0055), (0.0065, 0.0048), (0.0040, 0.0035)]
        add_curved_tube(bm_brow, light_pts, light_r, n_seg=6, mat_idx=1)

        cheek_pts = [
            Vector((sgn * 0.032, 0.100, 0.834)),
            Vector((sgn * 0.050, 0.092, 0.835)),
            Vector((sgn * 0.064, 0.075, 0.838)),
            Vector((sgn * 0.068, 0.052, 0.840)),
        ]
        cheek_r = [(0.008, 0.007), (0.010, 0.008), (0.010, 0.009), (0.007, 0.007)]
        add_curved_tube(bm_brow, cheek_pts, cheek_r, n_seg=6, mat_idx=0)

    objs.append(link_mesh_obj("Hawk_Brows", bm_brow, col, brow_mats, smooth=True))
    return objs


def build_legs_and_feet(
    col: bpy.types.Collection,
    pal: dict[str, bpy.types.Material],
    flight_pose: bool = False,
):
    """Build layered feathered eagle thighs, smooth yellow tarsi/ankles, gold(L)/silver(R) rings, curved talons."""
    objs = []

    # 1. Layered Feathered Eagle Thighs ("Trousers") — shingled feathers all the way down!
    bm_thigh = bmesh.new()
    thigh_mats = [pal["body_brown"], pal["body_warm"], pal["wing_mid"]]

    for sgn in (-1, 1):
        hip_x = sgn * 0.094
        if not flight_pose:
            pts = [
                Vector((hip_x * 0.72,  0.005, 0.452)),
                Vector((hip_x * 0.92,  0.010, 0.392)),
                Vector((hip_x * 1.02,  0.008, 0.322)),
                Vector((hip_x * 1.01,  0.000, 0.255)),
                Vector((hip_x * 1.00, -0.004, 0.205)),
                Vector((hip_x * 1.00, -0.005, 0.184)),
            ]
            rads = [(0.062, 0.076), (0.070, 0.084), (0.066, 0.076), (0.054, 0.062), (0.038, 0.042), (0.026, 0.028)]
        else:
            pts = [
                Vector((hip_x * 0.74,  0.010, 0.452)),
                Vector((hip_x * 0.96,  0.025, 0.388)),
                Vector((hip_x * 1.08,  0.040, 0.318)),
                Vector((hip_x * 1.11,  0.048, 0.255)),
                Vector((hip_x * 1.09,  0.048, 0.205)),
                Vector((hip_x * 1.08,  0.046, 0.184)),
            ]
            rads = [(0.062, 0.076), (0.070, 0.082), (0.064, 0.073), (0.052, 0.058), (0.037, 0.040), (0.026, 0.028)]

        add_curved_tube(bm_thigh, pts, rads, n_seg=12, up_hint=Vector((0, 1, 0)), mat_idx=0)

        # 4 staggered overlapping shingled feather tiers wrapping each feathered thigh!
        thigh_tiers = [
            # (pt_idx, n_feath, phase, flen, fw, rad_scale, flare)
            (1, 8, 0.0, 0.082, 0.048, 0.96, 0.08),
            (2, 8, 0.5, 0.078, 0.044, 0.96, 0.06),
            (3, 8, 0.0, 0.068, 0.038, 0.95, 0.02),
            (4, 8, 0.5, 0.044, 0.028, 0.90, -0.08),  # snug ankle cuff
        ]
        for pidx, nf, phase, flen, fw, rsc, flare in thigh_tiers:
            c_pt = pts[pidx]
            rx, ry = rads[pidx]
            dn = (pts[min(len(pts) - 1, pidx + 1)] - c_pt).normalized()
            for k in range(nf):
                ang = 2.0 * math.pi * ((k + phase) / nf)
                ca, sa = math.cos(ang), math.sin(ang)
                # Skip inner-most hip feathers tucked deeply into torso at top tier
                if pidx == 1 and ca * sgn < -0.55:
                    continue
                rad_vec = Vector((rx * rsc * ca, ry * rsc * sa, 0.0))
                out_dir = Vector((ca, sa, 0.0)).normalized()
                lat_dir = Vector((-sa, ca, 0.0)).normalized()
                axis_len = (dn + out_dir * flare).normalized()
                midx = 1 if (k + pidx) % 3 == 0 else 0
                add_shingle_feather(
                    bm_thigh,
                    root=c_pt + rad_vec - out_dir * 0.005,
                    axis_len=axis_len,
                    axis_width=lat_dir,
                    out_normal=out_dir,
                    length=flen,
                    width=fw,
                    thickness=0.006,
                    arch=0.003,
                    mat_idx=midx,
                    rounded=False,
                )

    objs.append(link_mesh_obj("Hawk_Thighs", bm_thigh, col, thigh_mats, smooth=True))

    # 2. Seamless Yellow Tarsi, Sculpted Ankle Bridge, Toes & Graceful Sickle Talons
    bm_feet = bmesh.new()
    feet_mats = [pal["foot_yellow"], pal["talon"]]

    # 3. Leg Rings: GOLD on anatomical LEFT (-X), SILVER on anatomical RIGHT (+X)
    bm_rings = bmesh.new()
    ring_mats = [pal["ring_gold"], pal["ring_silver"]]

    for sgn in (-1, 1):
        foot_x = sgn * (0.101 if flight_pose else 0.094)
        foot_y = 0.044 if flight_pose else -0.005

        if not flight_pose:
            ankle = Vector((foot_x, foot_y, 0.068))
            tarsus_pts = [
                Vector((foot_x, foot_y, 0.202)),
                Vector((foot_x, foot_y - 0.002, 0.160)),
                Vector((foot_x, foot_y + 0.001, 0.112)),
                Vector((foot_x, foot_y + 0.003, 0.072)),
                Vector((foot_x, foot_y + 0.005, 0.048)),
                Vector((foot_x, foot_y + 0.005, 0.032)),
            ]
            tarsus_r = [(0.025, 0.027), (0.022, 0.024), (0.023, 0.025), (0.029, 0.032), (0.031, 0.034), (0.018, 0.020)]
        else:
            ankle = Vector((foot_x, foot_y + 0.014, 0.092))
            tarsus_pts = [
                Vector((foot_x, foot_y, 0.202)),
                Vector((foot_x, foot_y + 0.005, 0.160)),
                Vector((foot_x, foot_y + 0.010, 0.122)),
                Vector((foot_x, foot_y + 0.014, 0.092)),
                Vector((foot_x, foot_y + 0.016, 0.072)),
            ]
            tarsus_r = [(0.025, 0.026), (0.022, 0.024), (0.023, 0.025), (0.028, 0.030), (0.020, 0.022)]

        add_curved_tube(bm_feet, tarsus_pts, tarsus_r, n_seg=12, up_hint=Vector((0, 1, 0)), mat_idx=0)

        # Metallic leg ring (GOLD on anatomical left -X, SILVER on anatomical right +X)
        ring_mat_idx = 0 if sgn == -1 else 1
        ring_z_mid = 0.140 if not flight_pose else 0.152
        ring_y_mid = foot_y + (-0.001 if not flight_pose else 0.005)
        ring_h = 0.029
        r_in, r_out, bevel = 0.021, 0.0325, 0.0038
        prof = [
            (r_in,          ring_z_mid - 0.5 * ring_h),
            (r_out - bevel, ring_z_mid - 0.5 * ring_h),
            (r_out,         ring_z_mid - 0.5 * ring_h + bevel),
            (r_out,         ring_z_mid + 0.5 * ring_h - bevel),
            (r_out - bevel, ring_z_mid + 0.5 * ring_h),
            (r_in,          ring_z_mid + 0.5 * ring_h),
        ]
        n_ring_seg = 20
        r_rings = []
        for k in range(n_ring_seg):
            ang = 2.0 * math.pi * k / n_ring_seg
            ca, sa = math.cos(ang), math.sin(ang)
            r_rings.append([Vector((foot_x + rr * ca, ring_y_mid + rr * sa, rz)) for rr, rz in prof])
        bm_r = [[bm_rings.verts.new(p) for p in ring] for ring in r_rings]
        np_p = len(prof)
        for k in range(n_ring_seg):
            kn = (k + 1) % n_ring_seg
            for j in range(np_p):
                jn = (j + 1) % np_p
                f = bm_rings.faces.new((bm_r[k][j], bm_r[kn][j], bm_r[kn][jn], bm_r[k][jn]))
                f.material_index = ring_mat_idx

        toe_defs = [
            (-sgn * 36.0, 0.092, 0.0165, 0.052),
            ( sgn *  2.0, 0.118, 0.0180, 0.058),
            ( sgn * 42.0, 0.095, 0.0165, 0.052),
            (180.0 - sgn * 10.0, 0.072, 0.0170, 0.054),
        ]
        for yaw_deg, tlen, trad, clen in toe_defs:
            yr = math.radians(yaw_deg)
            fdir = Vector((math.sin(yr), math.cos(yr), 0.0)).normalized()
            if not flight_pose:
                t_pts = [
                    ankle + Vector((0, 0, -0.012)) + fdir * 0.006,
                    ankle + Vector((0, 0, -0.028)) + fdir * (tlen * 0.35),
                    ankle + Vector((0, 0, -0.039)) + fdir * (tlen * 0.72),
                    ankle + Vector((0, 0, -0.035)) + fdir * tlen,
                ]
                t_r = [(trad * 1.12, trad * 1.15), (trad * 0.96, trad * 0.94), (trad * 0.86, trad * 0.85), (trad * 0.72, trad * 0.74)]
                c_root = t_pts[-1]
                c_pts = [
                    c_root - fdir * 0.005,
                    c_root + fdir * (clen * 0.24) + Vector((0, 0,  0.004)),
                    c_root + fdir * (clen * 0.50) + Vector((0, 0,  0.001)),
                    c_root + fdir * (clen * 0.72) + Vector((0, 0, -0.009)),
                    c_root + fdir * (clen * 0.86) + Vector((0, 0, -0.022)),
                    c_root + fdir * (clen * 0.90) + Vector((0, 0, -0.034)),
                ]
            else:
                t_pts = [
                    ankle + Vector((0, 0, -0.010)) + fdir * 0.006,
                    ankle + Vector((0, 0, -0.032)) + fdir * (tlen * 0.38),
                    ankle + Vector((0, 0, -0.052)) + fdir * (tlen * 0.74),
                    ankle + Vector((0, 0, -0.060)) + fdir * tlen,
                ]
                t_r = [(trad * 1.10, trad * 1.10), (trad * 0.94, trad * 0.92), (trad * 0.82, trad * 0.80), (trad * 0.70, trad * 0.70)]
                c_root = t_pts[-1]
                c_pts = [
                    c_root - fdir * 0.005,
                    c_root + fdir * (clen * 0.22) + Vector((0, 0, -0.002)),
                    c_root + fdir * (clen * 0.42) + Vector((0, 0, -0.011)),
                    c_root + fdir * (clen * 0.54) + Vector((0, 0, -0.025)),
                    c_root + fdir * (clen * 0.54) + Vector((0, 0, -0.041)),
                    c_root + fdir * (clen * 0.44) + Vector((0, 0, -0.054)),
                ]
            c_r = [
                (trad * 0.68, trad * 0.74),
                (trad * 0.60, trad * 0.66),
                (trad * 0.48, trad * 0.54),
                (trad * 0.34, trad * 0.38),
                (trad * 0.18, trad * 0.20),
                (0.0018, 0.0018),
            ]
            add_curved_tube(bm_feet, t_pts, t_r, n_seg=6, up_hint=Vector((0, 0, 1)), mat_idx=0)
            add_curved_tube(bm_feet, c_pts, c_r, n_seg=6, up_hint=Vector((0, 0, 1)), mat_idx=1)

    objs.append(link_mesh_obj("Hawk_Feet", bm_feet, col, feet_mats, smooth=True))
    objs.append(link_mesh_obj("Hawk_LegRings", bm_rings, col, ring_mats, smooth=True))
    return objs


def build_tail(col: bpy.types.Collection, pal: dict[str, bpy.types.Material], spread: bool = False):
    """Build Hawk's iconic white-tipped eagle tail fan (bold in side.png, unobstructed rings in back.png!)."""
    bm = bmesh.new()
    mats = [pal["tail_brown"], pal["tail_white"], pal["wing_mid"]]

    root_center = Vector((0.0, -0.108, 0.392 if not spread else 0.350))
    n_main = 11 if spread else 9
    max_fan_deg = 54.0 if spread else 26.0
    pitch_back_deg = 22.0 if spread else 45.0

    for i in range(n_main):
        t = (i / (n_main - 1)) * 2.0 - 1.0
        fan_ang = math.radians(t * max_fan_deg)
        d_layer = (1.0 - abs(t)) * 0.012
        pitch = math.radians(pitch_back_deg - abs(t) * 5.0)
        axis_len = Vector((
            math.sin(fan_ang) * 0.86,
            -math.sin(pitch) * math.cos(fan_ang * 0.85),
            -math.cos(pitch) * math.cos(fan_ang * 0.35),
        )).normalized()

        twist_ang = math.radians(t * (48.0 if not spread else 16.0))
        fan_normal = Vector((
            math.sin(twist_ang) * 0.92,
            -math.cos(pitch) * math.cos(twist_ang),
            math.sin(pitch) * math.cos(twist_ang),
        )).normalized()
        axis_w = fan_normal.cross(axis_len).normalized()

        if not spread:
            length = 0.342 * (1.0 - 0.19 * (abs(t) ** 1.45))
            width = 0.070
        else:
            length = 0.355 * (1.0 - 0.13 * (abs(t) ** 1.5))
            width = 0.090

        root = root_center + Vector((t * (0.048 if spread else 0.040), -d_layer, -0.004 * abs(t)))
        add_feather_blade(
            bm,
            root=root,
            axis_len=axis_len,
            axis_width=axis_w,
            length=length,
            width=width,
            thickness=0.010,
            arch=0.009,
            tip_taper=0.34,
            split_u=0.48 if spread else 0.46,
            mat_base=0,
            mat_tip=1,
            n_len=4,
            pointed=False,
        )

    n_cov = 7
    for i in range(n_cov):
        t = (i / (n_cov - 1)) * 2.0 - 1.0
        fan_ang = math.radians(t * (max_fan_deg * 0.82))
        pitch = math.radians(pitch_back_deg + 3.0)
        axis_len = Vector((
            math.sin(fan_ang) * 0.76,
            -math.sin(pitch) * math.cos(fan_ang * 0.8),
            -math.cos(pitch) * math.cos(fan_ang * 0.35),
        )).normalized()
        twist_ang = math.radians(t * (32.0 if not spread else 12.0))
        fan_normal = Vector((
            math.sin(twist_ang) * 0.85,
            -math.cos(pitch) * math.cos(twist_ang),
            math.sin(pitch) * math.cos(twist_ang),
        )).normalized()
        axis_w = fan_normal.cross(axis_len).normalized()
        root = root_center + Vector((t * 0.046, -0.022 - (1.0 - abs(t)) * 0.008, 0.045))
        add_shingle_feather(
            bm,
            root=root,
            axis_len=axis_len,
            axis_width=axis_w,
            out_normal=fan_normal,
            length=0.175 * (1.0 - 0.14 * abs(t)),
            width=0.068,
            thickness=0.009,
            arch=0.007,
            mat_idx=2,
            rounded=False,
        )

    return link_mesh_obj("Hawk_Tail", bm, col, mats, smooth=True)


def build_folded_wings(col: bpy.types.Collection, pal: dict[str, bpy.types.Material]):
    """Build fully shingled, seamlessly shaded folded eagle wings (ZERO bare shell, ZERO horizontal color step!)."""
    bm = bmesh.new()
    # 0=wing_shoulder, 1=wing_mid, 2=body_warm, 3=body_brown, 4=wing_primary
    mats = [pal["wing_shoulder"], pal["wing_mid"], pal["body_warm"], pal["body_brown"], pal["wing_primary"]]

    # Parametric wing flank evaluator so every single shingled covert feather hugs the rounded dome seamlessly!
    # Stations: (u, x_c, y_c, z_c, rx, ry_fwd, ry_back)
    wing_profile = [
        (0.00, 0.105, -0.008, 0.674, 0.016, 0.030, 0.034),
        (0.10, 0.142,  0.000, 0.660, 0.040, 0.060, 0.068),
        (0.24, 0.174,  0.004, 0.626, 0.055, 0.085, 0.095),
        (0.42, 0.188, -0.006, 0.562, 0.056, 0.094, 0.114),
        (0.60, 0.184, -0.028, 0.482, 0.049, 0.092, 0.124),
        (0.76, 0.166, -0.066, 0.392, 0.037, 0.076, 0.122),
        (0.90, 0.146, -0.110, 0.305, 0.024, 0.054, 0.104),
        (1.00, 0.126, -0.152, 0.232, 0.013, 0.032, 0.068),
    ]

    def eval_wing_pt(u: float, ang: float, sgn: float, extra_r: float = 0.0) -> tuple[Vector, Vector]:
        """Evaluate point & outward normal on folded wing surface.
        ang=0 is straight outward (sgn*+X), ang=+pi/2 is front (+Y), ang=-pi/2 is back (-Y).
        """
        xc, yc, zc, rx, ryf, ryb = interp_catmull(wing_profile, u)
        ym = yc + 0.5 * (ryf - ryb)
        ry = 0.5 * (ryf + ryb)
        ca, sa = math.cos(ang), math.sin(ang)
        x_scale = 0.55 if ca < 0 else 1.0
        px = sgn * (xc + (rx * x_scale + extra_r) * ca)
        py = ym + (ry + extra_r) * sa
        pt = Vector((px, py, zc))
        nrm = Vector((sgn * ca / max(rx, 0.01), sa / max(ry, 0.01), 0.18 * (1.0 - u))).normalized()
        return pt, nrm

    for sgn in (-1, 1):
        # 1. Single-material internal wing core shell (uniform body_warm -> ZERO horizontal color step!)
        n_u = 12
        n_seg = 12
        rings = []
        for i in range(n_u):
            u = i / (n_u - 1)
            rings.append([eval_wing_pt(u, 2.0 * math.pi * j / n_seg, sgn, extra_r=-0.004)[0] for j in range(n_seg)])
        add_tube_loft(bm, rings, cap_start=True, cap_end=True, mat_fn=lambda *_: 2)

        # 2. 7 Full-Wrap Shingled Covert & Secondary Tiers covering 100% of shoulder dome -> front -> flank -> back!
        # Interleaved natural color gradient across staggered feathers -> ZERO horizontal color line in any view!
        wing_tiers = [
            # (u_base, ang_min_deg, ang_max_deg, n_feath, flen, fw, rounded, mat_pair)
            (0.09, -82,  74, 6, 0.088, 0.054, True,  (0, 0)),  # top shoulder cap (wraps right over dome!)
            (0.18, -88,  82, 7, 0.104, 0.056, True,  (0, 1)),  # upper shoulder coverts
            (0.30, -90,  86, 8, 0.118, 0.056, True,  (1, 0)),  # upper-mid lesser coverts
            (0.42, -92,  86, 8, 0.132, 0.058, True,  (1, 2)),  # median coverts
            (0.55, -90,  82, 8, 0.150, 0.058, False, (2, 1)),  # greater coverts
            (0.68, -86,  72, 7, 0.182, 0.056, False, (2, 3)),  # upper secondaries
            (0.80, -80,  58, 6, 0.212, 0.054, False, (3, 4)),  # lower long secondaries
        ]
        for ti, (u_b, a0, a1, nf, flen, fw, is_rnd, mpair) in enumerate(wing_tiers):
            for k in range(nf):
                frac = k / max(nf - 1, 1)
                # Alternate stagger by half-step for natural shingled feather rows
                ang_deg = a0 + frac * (a1 - a0)
                ang = math.radians(ang_deg)
                u_j = u_b + 0.015 * ((k + ti) % 2 - 0.5)
                pt, nrm = eval_wing_pt(u_j, ang, sgn, extra_r=0.002)
                pt_dn, _ = eval_wing_pt(min(1.0, u_j + 0.20), ang, sgn, extra_r=0.002)
                slope = (pt_dn - pt).normalized()
                # Subtle outward shingle overlap (6-8 deg) so every feather rim catches soft shadow!
                axis_len = (slope + nrm * 0.08 + Vector((0.0, -0.10 * (u_b), 0.0))).normalized()
                # Width tangent to the curved wing dome around its perimeter
                pt_l, _ = eval_wing_pt(u_j, ang - 0.12, sgn)
                pt_r, _ = eval_wing_pt(u_j, ang + 0.12, sgn)
                w_dir = (pt_r - pt_l).normalized()
                # Natural per-feather tonal variation breaks any band line!
                midx = mpair[0] if (k + ti) % 2 == 0 else mpair[1]
                add_shingle_feather(
                    bm,
                    root=pt - nrm * 0.007,
                    axis_len=axis_len,
                    axis_width=w_dir,
                    out_normal=nrm,
                    length=flen * (0.90 + 0.12 * math.sin(frac * math.pi)),
                    width=fw,
                    thickness=0.007,
                    arch=0.004,
                    mat_idx=midx,
                    rounded=is_rnd,
                )

        # 3. 5 Sleek Pointed Espresso Primary Wingtips sweeping cleanly past the lower flank
        n_prim = 5
        for k in range(n_prim):
            frac = k / (n_prim - 1)
            root = Vector((
                sgn * (0.140 + 0.036 * frac),
                -0.148 + 0.108 * frac,
                0.365 + 0.032 * frac,
            ))
            axis_len = Vector((-sgn * (0.14 + 0.06 * frac), -0.39 - 0.04 * (1.0 - frac), -0.90)).normalized()
            w_dir = Vector((sgn * 0.18, 0.92, -0.26)).normalized()
            length = 0.242 + 0.026 * (1.0 - abs(frac - 0.45))
            add_feather_blade(
                bm,
                root=root,
                axis_len=axis_len,
                axis_width=w_dir,
                length=length,
                width=0.050,
                thickness=0.008,
                arch=0.005 * sgn,
                mat_base=4,
                mat_tip=4,
                n_len=3,
                pointed=True,
            )

    return link_mesh_obj("Hawk_FoldedWings", bm, col, mats, smooth=True)


def build_spread_wings(col: bpy.types.Collection, pal: dict[str, bpy.types.Material]):
    """Build Hawk's majestic seamless 2.30 m open soaring wings (matching practice_flight/body-front)."""
    bm = bmesh.new()
    # 0=wing_shoulder, 1=wing_mid, 2=body_warm, 3=body_brown, 4=wing_primary
    mats = [pal["wing_shoulder"], pal["wing_mid"], pal["body_warm"], pal["body_brown"], pal["wing_primary"]]

    def spar_point(s: float, sgn: float) -> Vector:
        pts = [
            (0.00, 0.120, -0.005, 0.590),
            (0.20, 0.275,  0.015, 0.592),
            (0.45, 0.470,  0.040, 0.635),
            (0.70, 0.675,  0.055, 0.725),
            (0.88, 0.815,  0.040, 0.810),
            (1.00, 0.895,  0.020, 0.855),
        ]
        x, y, z = interp_catmull(pts, s)
        return Vector((sgn * x, y, z))

    for sgn in (-1, 1):
        # 1. Slim uniform internal patagium core tucked inside feathered coverts
        n_s = 11
        spar_pts = [spar_point(i / (n_s - 1), sgn) for i in range(n_s)]
        rings = []
        for i in range(n_s):
            s = i / (n_s - 1)
            p = spar_pts[i]
            tan = (spar_pts[min(n_s - 1, i + 1)] - spar_pts[max(0, i - 1)]).normalized()
            back = Vector((0, -1, 0))
            back = (back - tan * back.dot(tan)).normalized()
            up = tan.cross(back).normalized()
            if up.z < 0:
                up = -up
            thick_z = 0.042 * (1.0 - 0.74 * s)
            chord_y = 0.088 * (1.0 - 0.64 * s)
            rings.append([
                p + back * (chord_y * (0.45 + 0.60 * math.cos(2.0 * math.pi * j / 8)))
                + up * (thick_z * math.sin(2.0 * math.pi * j / 8))
                for j in range(8)
            ])
        add_tube_loft(bm, rings, cap_start=True, cap_end=True, mat_fn=lambda *_: 1)

        # 2. 3 Lush Overlapping Shingled Covert Rows tapering cleanly into the wrist
        covert_rows = [
            (13, 0.04, 0.84,  0.008,  0.004, 0.128, 0.072, (0, 1)),
            (14, 0.04, 0.88, -0.012, -0.022, 0.205, 0.076, (1, 2)),
            (14, 0.05, 0.91, -0.032, -0.045, 0.278, 0.078, (2, 3)),
        ]
        for ri, (n_cov, s0, s1, z_off, y_off, flen, fw, mpair) in enumerate(covert_rows):
            for k in range(n_cov):
                u_k = k / (n_cov - 1)
                s = s0 + (s1 - s0) * u_k
                root = spar_point(s, sgn) + Vector((0, y_off, z_off))
                ang_deg = -84.0 + 78.0 * (u_k ** 1.45)
                ar = math.radians(ang_deg)
                axis_len = Vector((sgn * math.cos(ar), -0.18, math.sin(ar))).normalized()
                cam_nrm = Vector((0.0, 1.0, -0.12)).normalized()
                w_dir = cam_nrm.cross(axis_len).normalized()
                wrist_taper = 1.0 - 0.36 * max(0.0, (u_k - 0.68) / 0.32)
                flen_k = flen * (0.82 + 0.24 * math.sin(u_k * math.pi)) * wrist_taper
                fw_k = fw * (0.85 + 0.15 * math.sin(u_k * math.pi)) * (1.0 - 0.25 * max(0.0, (u_k - 0.72) / 0.28))
                m_k = mpair[0] if (k + ri) % 2 == 0 else mpair[1]
                if u_k > 0.84:
                    m_k = min(3, m_k + 1)
                add_shingle_feather(
                    bm,
                    root=root,
                    axis_len=axis_len,
                    axis_width=w_dir,
                    out_normal=cam_nrm,
                    length=flen_k,
                    width=fw_k,
                    thickness=0.008,
                    arch=0.006,
                    mat_idx=m_k,
                    rounded=(u_k <= 0.80),
                )

        # 3. Seamless 19-Feather Flight Fan (10 broad secondaries -> 9 sweeping upturned eagle primaries!)
        n_flight = 19
        for k in range(n_flight):
            u_k = k / (n_flight - 1)
            if u_k < 0.55:
                s = 0.04 + 0.64 * (u_k / 0.55)
            else:
                s = 0.68 + 0.31 * ((u_k - 0.55) / 0.45)
            root = spar_point(s, sgn) + Vector((0, -0.055, -0.020))

            ang_deg = -86.0 + 132.0 * (u_k ** 1.38)
            ar = math.radians(ang_deg)
            axis_len = Vector((
                sgn * math.cos(ar),
                -0.20 * (1.0 - 0.55 * u_k),
                math.sin(ar),
            )).normalized()

            cam_nrm = Vector((0.0, 1.0, -0.10)).normalized()
            w_dir = cam_nrm.cross(axis_len).normalized()

            if u_k < 0.52:
                flen = 0.345 + 0.065 * math.sin((u_k / 0.52) * math.pi * 0.85)
                fw = 0.082
                is_pt = False
                curl = 0.012
                midx = 3 if k % 2 == 0 else 2
            else:
                p_t = (u_k - 0.52) / 0.48
                flen = 0.410 + 0.060 * math.sin(p_t * math.pi) - 0.115 * (p_t ** 2.2)
                fw = 0.072 - 0.036 * (p_t ** 0.85)
                is_pt = p_t > 0.18
                curl = 0.035 + 0.050 * p_t
                midx = 4 if p_t > 0.22 else 3

            add_feather_blade(
                bm,
                root=root,
                axis_len=axis_len,
                axis_width=w_dir,
                length=flen,
                width=fw,
                thickness=0.008,
                arch=0.008,
                tip_curl=curl,
                curl_dir=Vector((0.0, 0.05, 1.0)),
                tip_taper=0.22 if not is_pt else 0.12,
                mat_base=midx,
                mat_tip=4 if u_k > 0.55 else midx,
                n_len=4 if u_k >= 0.52 else 3,
                pointed=is_pt,
            )

    return link_mesh_obj("Hawk_SpreadWings", bm, col, mats, smooth=True)


# ---------------------------------------------------------------------------
# Scene assembly, grounding, verification, export, and studio rendering
# ---------------------------------------------------------------------------

def world_bbox(objs: list[bpy.types.Object]) -> tuple[Vector, Vector]:
    lo = Vector((float("inf"), float("inf"), float("inf")))
    hi = Vector((float("-inf"), float("-inf"), float("-inf")))
    depsgraph = bpy.context.evaluated_depsgraph_get()
    for o in objs:
        if o.type != "MESH":
            continue
        eo = o.evaluated_get(depsgraph)
        me = eo.to_mesh()
        for v in me.vertices:
            p = eo.matrix_world @ v.co
            lo.x, lo.y, lo.z = min(lo.x, p.x), min(lo.y, p.y), min(lo.z, p.z)
            hi.x, hi.y, hi.z = max(hi.x, p.x), max(hi.y, p.y), max(hi.z, p.z)
        eo.to_mesh_clear()
    return lo, hi


def count_triangles(objs: list[bpy.types.Object]) -> int:
    total = 0
    depsgraph = bpy.context.evaluated_depsgraph_get()
    for o in objs:
        if o.type != "MESH":
            continue
        eo = o.evaluated_get(depsgraph)
        me = eo.to_mesh()
        me.calc_loop_triangles()
        total += len(me.loop_triangles)
        eo.to_mesh_clear()
    return total


def normalize_ground_and_span(
    objs: list[bpy.types.Object],
    target_wingspan: float | None = None,
) -> tuple[Vector, Vector]:
    """Shift all meshes so min Z == 0.000 exactly; optionally calibrate exact wingspan."""
    bpy.context.view_layer.update()
    lo, hi = world_bbox(objs)

    if target_wingspan is not None:
        span = hi.x - lo.x
        if span > 1e-4 and abs(span - target_wingspan) > 0.004:
            wing_obj = next((o for o in objs if "SpreadWings" in o.name), None)
            if wing_obj is not None:
                sx = target_wingspan / span
                for v in wing_obj.data.vertices:
                    v.co.x *= sx
                wing_obj.data.update()
                bpy.context.view_layer.update()
                lo, hi = world_bbox(objs)

    dz = -lo.z
    if abs(dz) > 1e-6:
        for o in objs:
            if o.type == "MESH":
                for v in o.data.vertices:
                    v.co.z += dz
                o.data.update()
    bpy.context.view_layer.update()
    return world_bbox(objs)


def setup_studio(scene: bpy.types.Scene, samples: int = 64) -> bpy.types.Object:
    """Configure Standard view transform, flat #6b7280 backdrop, 45° front-left sun + soft fill."""
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.max_bounces = 4
    scene.cycles.diffuse_bounces = 2
    scene.cycles.glossy_bounces = 2
    scene.cycles.transmission_bounces = 2
    scene.cycles.transparent_max_bounces = 2
    if hasattr(scene.cycles, "use_adaptive_sampling"):
        scene.cycles.use_adaptive_sampling = True
    if hasattr(scene.cycles, "use_denoising"):
        scene.cycles.use_denoising = True
        try:
            scene.cycles.denoiser = "OPENIMAGEDENOISE"
        except Exception:
            pass

    scene.view_settings.view_transform = "Standard"
    try:
        scene.view_settings.look = "None"
    except Exception:
        pass
    scene.view_settings.exposure = 0.0
    scene.view_settings.gamma = 1.0

    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.film_transparent = False

    world = bpy.data.worlds.new(f"StudioWorld_{scene.name}")
    scene.world = world
    nt = world.node_tree
    nt.nodes.clear()

    lp = nt.nodes.new("ShaderNodeLightPath")
    bg_cam = nt.nodes.new("ShaderNodeBackground")
    bg_cam.inputs["Color"].default_value = hex_to_linear("#6b7280")
    bg_cam.inputs["Strength"].default_value = 1.0

    bg_amb = nt.nodes.new("ShaderNodeBackground")
    bg_amb.inputs["Color"].default_value = (0.38, 0.37, 0.36, 1.0)
    bg_amb.inputs["Strength"].default_value = 0.72

    mix = nt.nodes.new("ShaderNodeMixShader")
    out = nt.nodes.new("ShaderNodeOutputWorld")
    nt.links.new(lp.outputs["Is Camera Ray"], mix.inputs["Fac"])
    nt.links.new(bg_amb.outputs["Background"], mix.inputs[1])
    nt.links.new(bg_cam.outputs["Background"], mix.inputs[2])
    nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])

    def add_sun(name: str, from_vec: Vector, energy: float, angle_deg: float, color=(1.0, 0.99, 0.97)):
        ldata = bpy.data.lights.new(name, type="SUN")
        ldata.energy = energy
        ldata.angle = math.radians(angle_deg)
        ldata.color = color
        lobj = bpy.data.objects.new(name, ldata)
        lobj.rotation_euler = (-from_vec.normalized()).to_track_quat("-Z", "Y").to_euler()
        scene.collection.objects.link(lobj)
        return lobj

    add_sun("KeySun_FrontLeft45", Vector((1.0, 1.0, 1.414)), energy=2.8, angle_deg=3.0, color=(1.0, 0.98, 0.95))
    add_sun("SoftFill_FrontRight", Vector((-1.0, 0.85, 0.70)), energy=0.90, angle_deg=38.0, color=(0.95, 0.97, 1.0))
    add_sun("SoftFill_Back", Vector((-0.3, -1.0, 0.80)), energy=0.60, angle_deg=45.0, color=(0.98, 0.96, 0.94))

    cdata = bpy.data.cameras.new(f"Cam_{scene.name}")
    cam = bpy.data.objects.new(f"Cam_{scene.name}", cdata)
    scene.collection.objects.link(cam)
    scene.camera = cam
    return cam


def point_camera(cam: bpy.types.Object, pos: Vector, target: Vector) -> None:
    cam.location = pos
    direction = (target - pos).normalized()
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def build_hawk_scene(
    scene_name: str,
    flight: bool,
    pal: dict[str, bpy.types.Material],
) -> tuple[bpy.types.Scene, list[bpy.types.Object], Vector, Vector, int]:
    scene = bpy.data.scenes.new(scene_name)
    bpy.context.window.scene = scene
    col = bpy.data.collections.new(f"Hawk_{scene_name}")
    scene.collection.children.link(col)

    objs = []
    objs.append(build_body_core(col, pal))
    objs.extend(build_body_plumage_and_streaks(col, pal))
    objs.extend(build_face(col, pal))
    objs.extend(build_legs_and_feet(col, pal, flight_pose=flight))
    objs.append(build_tail(col, pal, spread=flight))
    if flight:
        objs.append(build_spread_wings(col, pal))
    else:
        objs.append(build_folded_wings(col, pal))

    lo, hi = normalize_ground_and_span(objs, target_wingspan=2.30 if flight else None)
    tris = count_triangles(objs)
    return scene, objs, lo, hi, tris


def export_glb(scene: bpy.types.Scene, objs: list[bpy.types.Object], out_path: Path) -> None:
    """Export strictly the objects belonging to `scene` (never leaking another scene)."""
    bpy.context.window.scene = scene
    for o in bpy.data.objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    out_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format="GLB",
        use_selection=True,
        use_active_scene=True,
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_materials="EXPORT",
        export_animations=False,
    )


def render_views(
    perched_scene: bpy.types.Scene,
    perched_lo: Vector,
    perched_hi: Vector,
    flight_scene: bpy.types.Scene,
    flight_lo: Vector,
    flight_hi: Vector,
    out_dir: Path,
    samples: int,
) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)

    # --- Perched views ---
    bpy.context.window.scene = perched_scene
    cam = setup_studio(perched_scene, samples=samples)
    h = perched_hi.z - perched_lo.z
    ortho_h = h * 1.24
    cz = ortho_h * 0.405
    dist = 5.0

    cam.data.type = "ORTHO"
    cam.data.sensor_fit = "VERTICAL"
    cam.data.ortho_scale = ortho_h
    cam.data.clip_start = 0.05
    cam.data.clip_end = 100.0
    perched_scene.render.resolution_x = 1024
    perched_scene.render.resolution_y = 1536

    ang_3q = math.radians(38.0)
    turnaround = [
        ("front.png",        Vector((0.0, dist, cz)),                                        Vector((0.0, 0.0, cz))),
        ("threequarter.png", Vector((dist * math.sin(ang_3q), dist * math.cos(ang_3q), cz)), Vector((0.0, 0.0, cz))),
        ("side.png",         Vector((-dist, 0.0, cz)),                                       Vector((0.0, -0.02, cz))),
        ("back.png",         Vector((0.0, -dist, cz)),                                       Vector((0.0, 0.0, cz))),
    ]
    for fname, pos, tgt in turnaround:
        point_camera(cam, pos, tgt)
        perched_scene.render.filepath = str(out_dir / fname)
        bpy.ops.render.render(write_still=True)
        print(f"[render] {fname}", flush=True)

    # Head close-up: 1024x1024 (crown margin + fierce face + upper white-streaked chest)
    cam.data.type = "PERSP"
    cam.data.sensor_fit = "VERTICAL"
    cam.data.lens = 85.0
    perched_scene.render.resolution_x = 1024
    perched_scene.render.resolution_y = 1024
    point_camera(cam, Vector((0.0, 1.42, 0.770)), Vector((0.0, 0.04, 0.728)))
    perched_scene.render.filepath = str(out_dir / "head.png")
    bpy.ops.render.render(write_still=True)
    print("[render] head.png", flush=True)

    # Far view: 1280x720, whole perched figure 90 px tall
    cam.data.type = "ORTHO"
    cam.data.sensor_fit = "VERTICAL"
    cam.data.ortho_scale = h * (720.0 / 90.0)
    perched_scene.render.resolution_x = 1280
    perched_scene.render.resolution_y = 720
    far_cz = perched_lo.z + h * 0.50
    point_camera(cam, Vector((0.0, 10.0, far_cz)), Vector((0.0, 0.0, far_cz)))
    perched_scene.render.filepath = str(out_dir / "far.png")
    bpy.ops.render.render(write_still=True)
    print("[render] far.png", flush=True)

    # --- Open-wings view (wings.png) ---
    bpy.context.window.scene = flight_scene
    fcam = setup_studio(flight_scene, samples=samples)
    fspan = flight_hi.x - flight_lo.x
    fcz = 0.5 * (flight_lo.z + flight_hi.z)
    fcam.data.type = "ORTHO"
    fcam.data.sensor_fit = "HORIZONTAL"
    fcam.data.ortho_scale = fspan * 1.14
    fcam.data.clip_start = 0.05
    fcam.data.clip_end = 100.0
    flight_scene.render.resolution_x = 1600
    flight_scene.render.resolution_y = 900
    point_camera(fcam, Vector((0.0, 6.0, fcz)), Vector((0.0, 0.0, fcz)))
    flight_scene.render.filepath = str(out_dir / "wings.png")
    bpy.ops.render.render(write_still=True)
    print("[render] wings.png", flush=True)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out-dir", required=True, help="Output folder for PNGs, hawk.blend, hawk.glb")
    ap.add_argument("--samples", type=int, default=64, help="Cycles samples per view")
    ap.add_argument("--skip-renders", action="store_true")
    args = ap.parse_args()

    out_dir = Path(args.out_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    default_scene = bpy.context.scene
    pal = create_palette()

    perched_scene, perched_objs, p_lo, p_hi, p_tris = build_hawk_scene("Perched", False, pal)
    flight_scene, flight_objs, f_lo, f_hi, f_tris = build_hawk_scene("Flight", True, pal)

    if default_scene and default_scene.name in bpy.data.scenes and len(bpy.data.scenes) > 1:
        bpy.data.scenes.remove(default_scene)

    print(
        f"[hawk] Perched: tris={p_tris} (limit 20000) | "
        f"X={p_lo.x:.3f}..{p_hi.x:.3f} ({p_hi.x - p_lo.x:.3f}m) | "
        f"Y={p_lo.y:.3f}..{p_hi.y:.3f} ({p_hi.y - p_lo.y:.3f}m) | "
        f"Z={p_lo.z:.3f}..{p_hi.z:.3f} ({p_hi.z - p_lo.z:.3f}m)",
        flush=True,
    )
    print(
        f"[hawk] Flight:  tris={f_tris} (limit 20000) | "
        f"X={f_lo.x:.3f}..{f_hi.x:.3f} (wingspan {f_hi.x - f_lo.x:.3f}m) | "
        f"Y={f_lo.y:.3f}..{f_hi.y:.3f} | "
        f"Z={f_lo.z:.3f}..{f_hi.z:.3f} ({f_hi.z - f_lo.z:.3f}m)",
        flush=True,
    )
    assert p_tris <= 20000, f"Perched triangle budget exceeded: {p_tris} > 20000"
    assert f_tris <= 20000, f"Flight triangle budget exceeded: {f_tris} > 20000"

    export_glb(perched_scene, perched_objs, out_dir / "hawk.glb")
    export_glb(flight_scene, flight_objs, out_dir / "hawk_wings.glb")
    print(
        f"[export] hawk.glb={(out_dir / 'hawk.glb').stat().st_size / 1024:.1f} KB, "
        f"hawk_wings.glb={(out_dir / 'hawk_wings.glb').stat().st_size / 1024:.1f} KB",
        flush=True,
    )

    if not args.skip_renders:
        render_views(
            perched_scene, p_lo, p_hi,
            flight_scene, f_lo, f_hi,
            out_dir,
            samples=args.samples,
        )

    bpy.context.window.scene = perched_scene
    bpy.ops.wm.save_as_mainfile(filepath=str(out_dir / "hawk.blend"))
    print(f"[save] {out_dir / 'hawk.blend'}", flush=True)


if __name__ == "__main__":
    main()
