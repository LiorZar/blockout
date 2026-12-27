#!/usr/bin/env python3
"""Procedural Blender builder for Leaf (practice_buckler outfit, 1.65 m).

Builds:
1. Bare-handed stylized mannequin of Leaf around a T-pose Mixamo skeleton
   (`mixamorig:*`), exported as `leaf.glb` (metres, Y-up, soles at y=0,
   facing +Z in glTF / -Y in Blender, LeftArm at +X).
2. Standalone static held prop `leaf-buckler.glb` following `held-props.md`
   (metres, Y-up, bottom rim at y=0, outer boss/studs facing -Z in glTF / +Y
   in Blender, inner rear handle facing +Z in glTF / -Y in Blender, no
   armature or skin weights).
3. `leaf.blend` and the 6 studio approval renders (`front.png`,
   `threequarter.png`, `side.png`, `back.png`, `head.png`, `far.png`) with the
   buckler placed in Leaf's posed right hand.

Usage (on Colab / M6 seat with bpy):
    /content/bpy-venv/bin/python scripts/cast/leaf/build_leaf.py --out /content/leaf-out
"""

from __future__ import annotations

import argparse
import math
import sys
from pathlib import Path

import bpy
import bmesh
from mathutils import Euler, Matrix, Quaternion, Vector


# ---------------------------------------------------------------------------
# Constants & target measurements (metres, Blender Z-up, facing -Y)
# +X = character anatomical LEFT, -X = character anatomical RIGHT
# ---------------------------------------------------------------------------
TARGET_HEIGHT = 1.65
MAX_TRIANGLES = 20000
BACKDROP_HEX = (0x6B, 0x72, 0x80)  # #6b7280 flat studio backdrop


# Sampled flat colors from Leaf's neutral studio sheets (body-3q-left, studio-front, head-front, body-back)
PALETTE = {
    "skin":            ("#de9e72", 0.66, 0.00),
    "skin_shadow":     ("#c9845c", 0.68, 0.00),
    "lip":             ("#cc8761", 0.62, 0.00),
    "mouth_line":      ("#5e3120", 0.78, 0.00),
    "hair":            ("#362013", 0.72, 0.00),
    "hair_hi":         ("#4c2e1b", 0.68, 0.00),
    "hair_deep":       ("#28160c", 0.76, 0.00),
    "brow":            ("#1f120b", 0.80, 0.00),
    "lash":            ("#180d08", 0.75, 0.00),
    "eye_white":       ("#ede8e1", 0.32, 0.00),
    "eye_iris":        ("#5c2b0c", 0.24, 0.00),
    "eye_pupil":       ("#0f0805", 0.18, 0.00),
    "eye_glint":       ("#faf9f5", 0.08, 0.00),
    "gambeson":        ("#4a4f2d", 0.86, 0.00),
    "gambeson_trim":   ("#a2875e", 0.82, 0.00),
    "undershirt":      ("#cbb390", 0.85, 0.00),
    "leather_pauldron":("#855036", 0.64, 0.00),
    "leather_trim":    ("#9c6745", 0.66, 0.00),
    "leather_bracer":  ("#804b31", 0.64, 0.00),
    "leather_strap":   ("#6e3f21", 0.62, 0.00),
    "leather_boot":    ("#6e3f23", 0.64, 0.00),
    "leather_cuff":    ("#804b2d", 0.66, 0.00),
    "boot_sole":       ("#382215", 0.82, 0.00),
    "trousers":        ("#c29062", 0.88, 0.00),
    "brass":           ("#ba8b46", 0.45, 0.24),
    "bead":            ("#a87038", 0.50, 0.12),
    "buckler_wood":    ("#a36232", 0.74, 0.00),
    "buckler_groove":  ("#4b2912", 0.85, 0.00),
    "buckler_rim":     ("#60564d", 0.50, 0.24),
    "buckler_rivet":   ("#a0978c", 0.45, 0.24),
    "buckler_boss":    ("#8ad5dc", 0.24, 0.05),
    "buckler_boss_hi": ("#b8ecef", 0.18, 0.04),
}


def srgb_channel_to_linear(c: float) -> float:
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear_rgba(h: str) -> tuple[float, float, float, float]:
    h = h.lstrip("#")
    return (
        srgb_channel_to_linear(int(h[0:2], 16) / 255.0),
        srgb_channel_to_linear(int(h[2:4], 16) / 255.0),
        srgb_channel_to_linear(int(h[4:6], 16) / 255.0),
        1.0,
    )


def build_materials() -> dict[str, bpy.types.Material]:
    mats: dict[str, bpy.types.Material] = {}
    for name, (hx, rough, metal) in PALETTE.items():
        mat = bpy.data.materials.new(name=f"mat_{name}")
        if not getattr(mat, "node_tree", None):
            mat.use_nodes = True
        nt = mat.node_tree
        bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if bsdf is None:
            bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        bsdf.inputs["Base Color"].default_value = hex_to_linear_rgba(hx)
        bsdf.inputs["Roughness"].default_value = rough
        bsdf.inputs["Metallic"].default_value = metal
        if "Specular IOR Level" in bsdf.inputs:
            bsdf.inputs["Specular IOR Level"].default_value = 0.35 if metal == 0 else 0.55
        mats[name] = mat
    return mats


# ---------------------------------------------------------------------------
# Skeleton definition (Mixamo T-pose, Blender Z-up, facing -Y, +X = Left)
# ---------------------------------------------------------------------------
BONE_DEFS = [
    ("mixamorig:Hips",            None,                     (0.0,    0.000, 0.855), (0.0,    0.000, 0.945)),
    ("mixamorig:Spine",           "mixamorig:Hips",         (0.0,    0.000, 0.945), (0.0,    0.000, 1.045)),
    ("mixamorig:Spine1",          "mixamorig:Spine",        (0.0,    0.000, 1.045), (0.0,    0.000, 1.160)),
    ("mixamorig:Spine2",          "mixamorig:Spine1",       (0.0,    0.000, 1.160), (0.0,    0.000, 1.298)),
    ("mixamorig:Neck",            "mixamorig:Spine2",       (0.0,    0.002, 1.298), (0.0,   -0.002, 1.380)),
    ("mixamorig:Head",            "mixamorig:Neck",         (0.0,   -0.002, 1.380), (0.0,   -0.005, 1.570)),
    ("mixamorig:HeadTop_End",     "mixamorig:Head",         (0.0,   -0.005, 1.570), (0.0,   -0.005, 1.650)),

    # Left arm (+X)
    ("mixamorig:LeftShoulder",    "mixamorig:Spine2",       ( 0.042, 0.006, 1.275), ( 0.155, 0.010, 1.275)),
    ("mixamorig:LeftArm",         "mixamorig:LeftShoulder", ( 0.155, 0.010, 1.275), ( 0.405, 0.014, 1.275)),
    ("mixamorig:LeftForeArm",     "mixamorig:LeftArm",      ( 0.405, 0.014, 1.275), ( 0.635, 0.010, 1.275)),
    ("mixamorig:LeftHand",        "mixamorig:LeftForeArm",  ( 0.635, 0.010, 1.275), ( 0.715, 0.010, 1.275)),
    ("mixamorig:LeftHandMiddle1", "mixamorig:LeftHand",     ( 0.715, 0.010, 1.275), ( 0.785, 0.010, 1.275)),

    # Right arm (-X)
    ("mixamorig:RightShoulder",   "mixamorig:Spine2",       (-0.042, 0.006, 1.275), (-0.155, 0.010, 1.275)),
    ("mixamorig:RightArm",        "mixamorig:RightShoulder",(-0.155, 0.010, 1.275), (-0.405, 0.014, 1.275)),
    ("mixamorig:RightForeArm",    "mixamorig:RightArm",     (-0.405, 0.014, 1.275), (-0.635, 0.010, 1.275)),
    ("mixamorig:RightHand",       "mixamorig:RightForeArm", (-0.635, 0.010, 1.275), (-0.715, 0.010, 1.275)),
    ("mixamorig:RightHandMiddle1","mixamorig:RightHand",    (-0.715, 0.010, 1.275), (-0.785, 0.010, 1.275)),

    # Left leg (+X) - slim athletic slight stance
    ("mixamorig:LeftUpLeg",       "mixamorig:Hips",         ( 0.080, 0.000, 0.832), ( 0.092,-0.004, 0.452)),
    ("mixamorig:LeftLeg",         "mixamorig:LeftUpLeg",    ( 0.092,-0.004, 0.452), ( 0.104, 0.008, 0.082)),
    ("mixamorig:LeftFoot",        "mixamorig:LeftLeg",      ( 0.104, 0.008, 0.082), ( 0.114,-0.092, 0.024)),
    ("mixamorig:LeftToeBase",     "mixamorig:LeftFoot",     ( 0.114,-0.092, 0.024), ( 0.122,-0.175, 0.024)),
    ("mixamorig:LeftToe_End",     "mixamorig:LeftToeBase",  ( 0.122,-0.175, 0.024), ( 0.125,-0.205, 0.024)),

    # Right leg (-X)
    ("mixamorig:RightUpLeg",      "mixamorig:Hips",         (-0.080, 0.000, 0.832), (-0.092,-0.004, 0.452)),
    ("mixamorig:RightLeg",        "mixamorig:RightUpLeg",   (-0.092,-0.004, 0.452), (-0.104, 0.008, 0.082)),
    ("mixamorig:RightFoot",       "mixamorig:RightLeg",     (-0.104, 0.008, 0.082), (-0.114,-0.092, 0.024)),
    ("mixamorig:RightToeBase",    "mixamorig:RightFoot",    (-0.114,-0.092, 0.024), (-0.122,-0.175, 0.024)),
    ("mixamorig:RightToe_End",    "mixamorig:RightToeBase", (-0.122,-0.175, 0.024), (-0.125,-0.205, 0.024)),
]


def create_armature() -> bpy.types.Object:
    arm_data = bpy.data.armatures.new("LeafArmature")
    arm_obj = bpy.data.objects.new("LeafArmature", arm_data)
    bpy.context.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")

    ebones = arm_data.edit_bones
    created: dict[str, bpy.types.EditBone] = {}
    for name, parent, head, tail in BONE_DEFS:
        eb = ebones.new(name)
        eb.head = Vector(head)
        eb.tail = Vector(tail)
        if parent is not None:
            eb.parent = created[parent]
            eb.use_connect = (eb.head - created[parent].tail).length < 1e-4
        if "Arm" in name or "Hand" in name or "Shoulder" in name:
            eb.align_roll(Vector((0.0, 0.0, 1.0)))
        else:
            eb.align_roll(Vector((0.0, -1.0, 0.0)))
        created[name] = eb

    bpy.ops.object.mode_set(mode="OBJECT")
    return arm_obj


# ---------------------------------------------------------------------------
# Mesh / BMesh building helpers
# ---------------------------------------------------------------------------
def finish_mesh(
    name: str,
    bm: bmesh.types.BMesh,
    mat: bpy.types.Material,
    smooth: bool = True,
) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    if smooth and len(me.polygons) > 0:
        me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    me.materials.append(mat)
    obj = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(obj)
    return obj


def make_loft(
    name: str,
    rings: list[list[Vector]],
    mat: bpy.types.Material,
    cap_start: bool = True,
    cap_end: bool = True,
    smooth: bool = True,
) -> bpy.types.Object:
    bm = bmesh.new()
    n_seg = len(rings[0])
    bm_rings = [[bm.verts.new(p) for p in ring] for ring in rings]
    for r_i in range(len(bm_rings) - 1):
        r0 = bm_rings[r_i]
        r1 = bm_rings[r_i + 1]
        for j in range(n_seg):
            jn = (j + 1) % n_seg
            bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
    if cap_start:
        c = sum(rings[0], Vector()) / n_seg
        vc = bm.verts.new(c)
        r0 = bm_rings[0]
        for j in range(n_seg):
            jn = (j + 1) % n_seg
            bm.faces.new((r0[jn], r0[j], vc))
    if cap_end:
        c = sum(rings[-1], Vector()) / n_seg
        vc = bm.verts.new(c)
        r1 = bm_rings[-1]
        for j in range(n_seg):
            jn = (j + 1) % n_seg
            bm.faces.new((r1[j], r1[jn], vc))
    return finish_mesh(name, bm, mat, smooth=smooth)


def make_tube(
    name: str,
    pts: list[Vector],
    radii: list[float],
    mat: bpy.types.Material,
    sides: int = 6,
    scale_ab: tuple[float, float] = (1.0, 1.0),
    cap_start: bool = True,
    cap_end: bool = True,
    smooth: bool = True,
    up_hint: Vector | None = None,
) -> bpy.types.Object:
    assert len(pts) == len(radii) and len(pts) >= 2
    tangents: list[Vector] = []
    for i in range(len(pts)):
        if i == 0:
            t = pts[1] - pts[0]
        elif i == len(pts) - 1:
            t = pts[-1] - pts[-2]
        else:
            t = pts[i + 1] - pts[i - 1]
        if t.length < 1e-6:
            t = Vector((0, 0, 1))
        tangents.append(t.normalized())

    if up_hint is None:
        up_hint = Vector((0, -1, 0)) if abs(tangents[0].y) < 0.85 else Vector((0, 0, 1))
    n_vec = tangents[0].cross(up_hint)
    if n_vec.length < 1e-5:
        n_vec = tangents[0].cross(Vector((1, 0, 0)))
    n_vec.normalize()
    b_vec = tangents[0].cross(n_vec).normalized()

    rings: list[list[Vector]] = []
    sa, sb = scale_ab
    for i, (p, rad) in enumerate(zip(pts, radii)):
        if i > 0:
            rot = tangents[i - 1].rotation_difference(tangents[i])
            n_vec = (rot @ n_vec).normalized()
            b_vec = tangents[i].cross(n_vec).normalized()
        ring = []
        for k in range(sides):
            ang = 2.0 * math.pi * k / sides
            ca, sn = math.cos(ang), math.sin(ang)
            off = n_vec * (ca * rad * sa) + b_vec * (sn * rad * sb)
            ring.append(p + off)
        rings.append(ring)
    return make_loft(name, rings, mat, cap_start=cap_start, cap_end=cap_end, smooth=smooth)


def make_flat_strap(
    name: str,
    pts: list[Vector],
    normals: list[Vector],
    half_width: float,
    thickness: float,
    mat: bpy.types.Material,
    smooth: bool = False,
) -> bpy.types.Object:
    """Build a crisp flat rectangular leather strap lying flush against a surface."""
    rings: list[list[Vector]] = []
    n_pts = len(pts)
    for i in range(n_pts):
        if i == 0:
            t = pts[1] - pts[0]
        elif i == n_pts - 1:
            t = pts[-1] - pts[-2]
        else:
            t = pts[i + 1] - pts[i - 1]
        t = t.normalized() if t.length > 1e-6 else Vector((1, 0, 0))
        n = normals[i].normalized()
        b = t.cross(n)
        if b.length < 1e-5:
            b = Vector((0, 0, 1))
        b.normalize()
        p = pts[i]
        # 4-corner crisp rectangular cross-section
        rings.append([
            p - b * half_width - n * (thickness * 0.35),
            p - b * half_width + n * (thickness * 0.65),
            p + b * half_width + n * (thickness * 0.65),
            p + b * half_width - n * (thickness * 0.35),
        ])
    return make_loft(name, rings, mat, cap_start=True, cap_end=True, smooth=smooth)


def make_box(
    name: str,
    center: Vector,
    size: tuple[float, float, float],
    mat: bpy.types.Material,
    rot_euler: tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> bpy.types.Object:
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    rot_m = Euler(rot_euler, "XYZ").to_matrix().to_4x4()
    scl_m = Matrix.Diagonal((size[0], size[1], size[2], 1.0))
    bmesh.ops.transform(bm, matrix=Matrix.Translation(center) @ rot_m @ scl_m, verts=bm.verts)
    return finish_mesh(name, bm, mat, smooth=False)


def make_ellipsoid(
    name: str,
    center: Vector,
    radii: tuple[float, float, float],
    mat: bpy.types.Material,
    segs: int = 10,
    rings_n: int = 6,
    rot_euler: tuple[float, float, float] = (0.0, 0.0, 0.0),
    smooth: bool = True,
) -> bpy.types.Object:
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings_n, radius=1.0)
    rot_m = Euler(rot_euler, "XYZ").to_matrix().to_4x4()
    scl_m = Matrix.Diagonal((radii[0], radii[1], radii[2], 1.0))
    xf = Matrix.Translation(center) @ rot_m @ scl_m
    bmesh.ops.transform(bm, matrix=xf, verts=bm.verts)
    return finish_mesh(name, bm, mat, smooth=smooth)


def make_curved_shell(
    name: str,
    surface_fn,
    u_steps: int,
    v_steps: int,
    thickness: float,
    mat: bpy.types.Material,
    smooth: bool = True,
) -> bpy.types.Object:
    bm = bmesh.new()
    outer = []
    inner = []
    for iu in range(u_steps + 1):
        u = iu / u_steps
        row_o = []
        row_i = []
        for iv in range(v_steps + 1):
            v = iv / v_steps
            p, n = surface_fn(u, v)
            row_o.append(bm.verts.new(p + n * (thickness * 0.5)))
            row_i.append(bm.verts.new(p - n * (thickness * 0.5)))
        outer.append(row_o)
        inner.append(row_i)

    for iu in range(u_steps):
        for iv in range(v_steps):
            bm.faces.new((outer[iu][iv], outer[iu + 1][iv], outer[iu + 1][iv + 1], outer[iu][iv + 1]))
            bm.faces.new((inner[iu][iv], inner[iu][iv + 1], inner[iu + 1][iv + 1], inner[iu + 1][iv]))

    for iu in range(u_steps):
        bm.faces.new((outer[iu][0], inner[iu][0], inner[iu + 1][0], outer[iu + 1][0]))
        bm.faces.new((outer[iu][v_steps], outer[iu + 1][v_steps], inner[iu + 1][v_steps], inner[iu][v_steps]))
    for iv in range(v_steps):
        bm.faces.new((outer[0][iv], outer[0][iv + 1], inner[0][iv + 1], inner[0][iv]))
        bm.faces.new((outer[u_steps][iv], inner[u_steps][iv], inner[u_steps][iv + 1], outer[u_steps][iv + 1]))

    return finish_mesh(name, bm, mat, smooth=smooth)


def catmull_rom(ctrl: list[Vector], samples_per_seg: int = 3) -> list[Vector]:
    if len(ctrl) < 2:
        return list(ctrl)
    pts = [ctrl[0]] + list(ctrl) + [ctrl[-1]]
    out: list[Vector] = []
    for i in range(1, len(pts) - 2):
        p0, p1, p2, p3 = pts[i - 1], pts[i], pts[i + 1], pts[i + 2]
        for s in range(samples_per_seg):
            t = s / samples_per_seg
            t2, t3 = t * t, t * t * t
            p = 0.5 * (
                (2.0 * p1)
                + (-p0 + p2) * t
                + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2
                + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3
            )
            out.append(p)
    out.append(ctrl[-1])
    return out


# ---------------------------------------------------------------------------
# 1. Head, Neck, Expressive Leaf Face, Soft Tousled Wavy Hair & Left-Ear Braid
# ---------------------------------------------------------------------------
def build_head_and_hair(mats: dict[str, bpy.types.Material]) -> list[tuple[bpy.types.Object, str]]:
    objs: list[tuple[bpy.types.Object, str]] = []

    # --- Slender Neck (slightly longer, cleaner contour above collar V) ---
    neck_spec = [
        (1.268, 0.008, 0.054, 0.050),
        (1.298, 0.006, 0.044, 0.043),
        (1.335, 0.004, 0.041, 0.041),
        (1.368, 0.002, 0.043, 0.043),
        (1.396,-0.001, 0.048, 0.050),
    ]
    neck_rings = [
        [Vector((math.cos(2*math.pi*k/14)*rx, yc + math.sin(2*math.pi*k/14)*ry, z)) for k in range(14)]
        for z, yc, rx, ry in neck_spec
    ]
    objs.append((make_loft("Neck", neck_rings, mats["skin"], True, True), "neck"))

    # --- Sculpted Stylized Triangular Head (narrow sharp chin, lean cheekbones, expressive brows) ---
    # Lifted slightly (chin at 1.366, eyes at 1.468, skull crown at 1.578)
    head_slices = [
        # (z, y_center, rx, ry_front, ry_back, jaw_pinch, eye_recess, cheek_push)
        (1.364, -0.068, 0.014, 0.025, 0.016, 0.00, 0.000, 0.000),  # sharp chin point
        (1.374, -0.054, 0.029, 0.044, 0.028, 0.24, 0.000, 0.000),  # lower chin
        (1.390, -0.036, 0.045, 0.060, 0.044, 0.28, 0.000, 0.000),  # narrow jawline
        (1.408, -0.020, 0.057, 0.073, 0.064, 0.20, 0.000, 0.000),  # mouth / jaw corner
        (1.428, -0.010, 0.066, 0.081, 0.078, 0.09, 0.000, 0.004),  # lower cheek
        (1.448, -0.004, 0.073, 0.084, 0.088, 0.02, 0.004, 0.007),  # cheekbones (wider midface!)
        (1.468, -0.002, 0.075, 0.084, 0.094, 0.00, 0.012, 0.003),  # recessed eye sockets
        (1.484, -0.002, 0.076, 0.088, 0.096, 0.00, 0.006, 0.000),  # upper orbital rim
        (1.498, -0.001, 0.076, 0.091, 0.097, 0.00,-0.004, 0.000),  # confident brow ridge
        (1.522,  0.002, 0.076, 0.087, 0.097, 0.00, 0.000, 0.000),  # forehead
        (1.548,  0.006, 0.071, 0.078, 0.090, 0.00, 0.000, 0.000),  # upper skull
        (1.570,  0.008, 0.052, 0.056, 0.066, 0.00, 0.000, 0.000),  # crown
        (1.582,  0.008, 0.022, 0.024, 0.028, 0.00, 0.000, 0.000),  # top
    ]
    h_seg = 24
    head_rings = []
    for z, yc, rx, ryf, ryb, jpinch, erec, cpush in head_slices:
        ring = []
        for k in range(h_seg):
            a = 2.0 * math.pi * k / h_seg
            ca, sa = math.cos(a), math.sin(a)
            ry = ryf if sa < 0 else ryb
            x = ca * rx
            y = yc + sa * ry
            if sa < 0 and jpinch > 0:
                front_w = (-sa) ** 1.4
                x *= 1.0 - jpinch * 0.42 * front_w
                if abs(ca) < 0.45:
                    y -= 0.008 * jpinch * (1.0 - abs(ca) / 0.45)
            if sa < 0 and cpush > 0:
                cheek_bump = math.exp(-((abs(ca) - 0.56) / 0.24) ** 2) * (-sa)
                y -= cpush * cheek_bump
                x += math.copysign(cpush * 0.45 * cheek_bump, x)
            if sa < -0.50 and erec != 0:
                eye_bump = math.exp(-((abs(ca) - 0.40) / 0.21) ** 2) * (-sa)
                y += erec * eye_bump
            ring.append(Vector((x, y, z)))
        head_rings.append(ring)
    objs.append((make_loft("Head", head_rings, mats["skin"], True, True), "head"))

    # --- Sharp Slightly Upturned Animated-Feature Nose (matches head-side-left.png!) ---
    nose_rings = [
        # Embedded root
        [
            Vector(( 0.000, -0.076, 1.486)),
            Vector(( 0.011, -0.074, 1.472)),
            Vector(( 0.018, -0.074, 1.440)),
            Vector(( 0.015, -0.076, 1.428)),
            Vector(( 0.000, -0.078, 1.424)),
            Vector((-0.015, -0.076, 1.428)),
            Vector((-0.018, -0.074, 1.440)),
            Vector((-0.011, -0.074, 1.472)),
        ],
        # Bridge & nostril wings
        [
            Vector(( 0.000, -0.091, 1.482)),
            Vector(( 0.008, -0.090, 1.468)),
            Vector(( 0.014, -0.094, 1.438)),
            Vector(( 0.011, -0.096, 1.431)),
            Vector(( 0.000, -0.098, 1.428)),
            Vector((-0.011, -0.096, 1.431)),
            Vector((-0.014, -0.094, 1.438)),
            Vector((-0.008, -0.090, 1.468)),
        ],
        # Sharp tapered ridge
        [
            Vector(( 0.000, -0.095, 1.474)),
            Vector(( 0.004, -0.099, 1.460)),
            Vector(( 0.007, -0.111, 1.443)),
            Vector(( 0.005, -0.112, 1.436)),
            Vector(( 0.000, -0.113, 1.435)),
            Vector((-0.005, -0.112, 1.436)),
            Vector((-0.007, -0.111, 1.443)),
            Vector((-0.004, -0.099, 1.460)),
        ],
        # Charming slightly upturned rounded-sharp nose tip (matches head-side-left.png!)
        [
            Vector(( 0.000, -0.106, 1.454)),
            Vector(( 0.002, -0.113, 1.446)),
            Vector(( 0.003, -0.119, 1.442)),
            Vector(( 0.002, -0.118, 1.438)),
            Vector(( 0.000, -0.119, 1.439)),
            Vector((-0.002, -0.118, 1.438)),
            Vector((-0.003, -0.119, 1.442)),
            Vector((-0.002, -0.113, 1.446)),
        ],
    ]
    objs.append((make_loft("Nose", nose_rings, mats["skin"], False, True), "head"))

    # --- Large Expressive Almond Dark-Brown Eyes + Bold Angled Brows (head-front.png!) ---
    for s, tag in ((1, "L"), (-1, "R")):
        ex = s * 0.0315
        ey = -0.0742
        ez = 1.467
        # Wide stylized almond sclera (slightly lifted outer corner!)
        objs.append((make_ellipsoid(f"EyeWhite_{tag}", Vector((ex, ey, ez)), (0.0185, 0.0145, 0.0142), mats["eye_white"], 12, 8, (0, -s * 0.08, s * 0.16)), "head"))
        # Large rich dark warm-brown iris
        ix = ex - s * 0.0012
        iy = ey - 0.0085
        objs.append((make_ellipsoid(f"EyeIris_{tag}", Vector((ix, iy, ez)), (0.0104, 0.0078, 0.0108), mats["eye_iris"], 12, 7, (0, 0, s * 0.14)), "head"))
        # Dark pupil
        objs.append((make_ellipsoid(f"EyePupil_{tag}", Vector((ix, iy - 0.0049, ez)), (0.0054, 0.0038, 0.0056), mats["eye_pupil"], 10, 6), "head"))
        # Crisp specular glint dot
        objs.append((make_ellipsoid(f"EyeGlint_{tag}", Vector((ix - 0.0032, iy - 0.0072, ez + 0.0040)), (0.0025, 0.0015, 0.0025), mats["eye_glint"], 6, 4), "head"))

        # Crisp dark upper lash/eyelid rim curving boldly across top of eye
        lash_pts = [
            Vector((ex - s * 0.0182, ey - 0.0082, ez - 0.0015)),
            Vector((ex - s * 0.0092, ey - 0.0144, ez + 0.0102)),
            Vector((ex + s * 0.0028, ey - 0.0146, ez + 0.0124)),
            Vector((ex + s * 0.0142, ey - 0.0104, ez + 0.0094)),
            Vector((ex + s * 0.0205, ey - 0.0042, ez + 0.0024)),
        ]
        objs.append((make_tube(f"Eyelash_{tag}", catmull_rom(lash_pts, 2), [0.0016, 0.0031, 0.0038, 0.0040, 0.0039, 0.0036, 0.0032, 0.0026, 0.0016], mats["lash"], sides=5, scale_ab=(0.75, 1.30)), "head"))

        # Thick, bold, confident angled eyebrows sitting cleanly above eye sockets (head-front.png!)
        brow_pts = [
            Vector((ex - s * 0.0225, ey - 0.0142, ez + 0.0155)),
            Vector((ex - s * 0.0090, ey - 0.0176, ez + 0.0188)),
            Vector((ex + s * 0.0070, ey - 0.0164, ez + 0.0218)),
            Vector((ex + s * 0.0205, ey - 0.0105, ez + 0.0215)),
            Vector((ex + s * 0.0275, ey - 0.0030, ez + 0.0172)),
        ]
        brow_s = catmull_rom(brow_pts, 2)  # 9 pts
        brow_r = [0.0048, 0.0057, 0.0061, 0.0061, 0.0058, 0.0052, 0.0043, 0.0032, 0.0016]
        objs.append((make_tube(f"Eyebrow_{tag}", brow_s, brow_r, mats["brow"], sides=6, scale_ab=(0.72, 1.48)), "head"))

    # --- Wide, Sly Mischievous Crooked Smirk (signature Leaf expression!) ---
    mouth_pts = [
        Vector((-0.0360, -0.0685, 1.4210)),  # right corner pulled UP in roguish smirk!
        Vector((-0.0235, -0.0835, 1.4118)),
        Vector((-0.0105, -0.0920, 1.4068)),
        Vector(( 0.0015, -0.0948, 1.4055)),  # center
        Vector(( 0.0150, -0.0902, 1.4075)),
        Vector(( 0.0275, -0.0790, 1.4130)),
        Vector(( 0.0338, -0.0710, 1.4168)),  # left corner gently lifted
    ]
    m_curve = catmull_rom(mouth_pts, 2)  # 13 pts
    m_r_line = [0.0009] + [0.0018] * (len(m_curve) - 2) + [0.0009]
    objs.append((make_tube("MouthLine", m_curve, m_r_line, mats["mouth_line"], sides=5), "head"))

    # Subtle natural lower lip pillow (skin-blended peach, no lipstick look!)
    llip_pts = [p + Vector((0, -0.0010, -0.0030)) for p in m_curve[3:-3]]
    objs.append((make_tube("LowerLip", llip_pts, [0.0014 + 0.0016 * math.sin(math.pi * i / (len(llip_pts)-1)) for i in range(len(llip_pts))], mats["lip"], sides=5, scale_ab=(1.0, 0.55)), "head"))
    # Crisp sly corner dimple at lifted right corner
    dimple_pts = [
        Vector((-0.0380, -0.0672, 1.4250)),
        Vector((-0.0362, -0.0685, 1.4210)),
        Vector((-0.0372, -0.0670, 1.4165)),
    ]
    objs.append((make_tube("SmirkDimple", dimple_pts, [0.0008, 0.0015, 0.0008], mats["skin_shadow"], sides=4), "head"))

    # --- Expressive Stylized Ears peeking cleanly beneath wavy side hair ---
    for s, tag in ((1, "L"), (-1, "R")):
        objs.append((make_ellipsoid(f"Ear_{tag}", Vector((s * 0.078, 0.004, 1.452)), (0.012, 0.021, 0.029), mats["skin"], 10, 7, (0.10, s * 0.18, -s * 0.45)), "head"))
        objs.append((make_ellipsoid(f"EarInner_{tag}", Vector((s * 0.080, -0.002, 1.451)), (0.005, 0.011, 0.016), mats["skin_shadow"], 8, 5, (0.10, s * 0.18, -s * 0.45)), "head"))

    # --- Soft Voluminous Tousled Wavy Hair (Silky curved waves, fuller back loft, NO angular blocks!) ---
    hair_vol_slices = [
        # (z, yc, rx, ryf, ryb, wave_amp)
        (1.388, 0.048, 0.056, 0.016, 0.074, 0.005),  # shaggy nape
        (1.426, 0.038, 0.086, 0.036, 0.102, 0.008),  # behind ears (fuller back volume!)
        (1.468, 0.026, 0.106, 0.064, 0.122, 0.010),  # ear/temple level
        (1.512, 0.015, 0.118, 0.095, 0.132, 0.011),  # brow/temple fullness
        (1.556, 0.010, 0.118, 0.106, 0.132, 0.011),  # upper head fullness
        (1.596, 0.010, 0.102, 0.098, 0.116, 0.010),  # tousled crown
        (1.626, 0.008, 0.072, 0.070, 0.084, 0.006),  # rounded crown swell
        (1.644, 0.006, 0.032, 0.034, 0.040, 0.002),  # smooth peak
    ]
    hv_seg = 24
    hv_rings = []
    for iz, (z, yc, rx, ryf, ryb, wamp) in enumerate(hair_vol_slices):
        ring = []
        for k in range(hv_seg):
            a = 2.0 * math.pi * k / hv_seg
            ca, sa = math.cos(a), math.sin(a)
            ry = ryf if sa < 0 else ryb
            wave = wamp * (0.65 * math.sin(5.0 * a + iz * 0.65) + 0.35 * math.cos(3.0 * a - iz * 0.45))
            asym_z = 0.008 * ca * (1.0 if z > 1.54 else 0.0)
            x = ca * (rx + wave)
            y = yc + sa * (ry + wave)
            if z < 1.518 and sa < -0.18:
                y = max(y, -0.025 + (1.518 - z) * 0.55)
            # Tuck nicely behind lower half of ears so ear lobes peek out cleanly
            if 1.425 < z < 1.472 and abs(ca) > 0.75 and -0.35 < sa < 0.20:
                x *= 0.84
            ring.append(Vector((x, y, z + asym_z)))
        hv_rings.append(ring)
    objs.append((make_loft("HairMass", hv_rings, mats["hair"], True, True), "head"))

    # Smooth curved wavy locks (sides=6, samples_per_seg=3 -> zero blocky polygonal kinks!)
    def add_wave_lock(name: str, ctrl: list[tuple[float, float, float]], r0: float, rmid: float, mat_key: str = "hair", flat: tuple[float, float] = (1.65, 0.50)) -> None:
        pts = catmull_rom([Vector(c) for c in ctrl], samples_per_seg=3)
        n = len(pts)
        rads = []
        for i in range(n):
            t = i / (n - 1)
            if t < 0.35:
                r = r0 + (rmid - r0) * (t / 0.35)
            else:
                u = (t - 0.35) / 0.65
                r = rmid * ((1.0 - u) ** 1.35) + 0.0014
            rads.append(r)
        objs.append((make_tube(name, pts, rads, mats[mat_key], sides=6, scale_ab=flat, cap_start=True, cap_end=True), "head"))

    # A) Sleek curved forehead bangs (iconic diagonal strand between brows + soft framing sweeps!)
    add_wave_lock("Bang_CenterThin", [( 0.026,-0.056, 1.578), ( 0.020,-0.097, 1.544), ( 0.009,-0.103, 1.510), (-0.001,-0.095, 1.478)], 0.009, 0.0085, "hair_deep", (1.35, 0.45))
    add_wave_lock("Bang_CenterSide", [( 0.038,-0.050, 1.580), ( 0.038,-0.096, 1.545), ( 0.025,-0.100, 1.512), ( 0.014,-0.093, 1.488)], 0.009, 0.0085, "hair_hi", (1.35, 0.45))
    add_wave_lock("Bang_SweepR1",    [(-0.004,-0.068, 1.592), (-0.044,-0.104, 1.568), (-0.078,-0.092, 1.532), (-0.095,-0.062, 1.494)], 0.017, 0.016, "hair_hi")
    add_wave_lock("Bang_SweepR2",    [(-0.024,-0.064, 1.566), (-0.064,-0.092, 1.534), (-0.088,-0.070, 1.496), (-0.096,-0.038, 1.468)], 0.015, 0.014, "hair")
    add_wave_lock("Bang_SweepL1",    [( 0.026,-0.064, 1.592), ( 0.066,-0.095, 1.562), ( 0.094,-0.076, 1.524), ( 0.105,-0.042, 1.486)], 0.017, 0.016, "hair_hi")
    add_wave_lock("Bang_SweepL2",    [( 0.048,-0.052, 1.562), ( 0.084,-0.072, 1.528), ( 0.106,-0.046, 1.490), ( 0.112,-0.014, 1.464)], 0.015, 0.014, "hair")

    # B) Smooth Sweeping Crown Waves (rounded fluffy curls curving back/sideways, ZERO vertical horns!)
    add_wave_lock("Crown_Wave1", [(-0.012,-0.040, 1.592), (-0.030,-0.052, 1.638), (-0.068,-0.038, 1.644), (-0.106,-0.010, 1.612)], 0.020, 0.019, "hair_hi")
    add_wave_lock("Crown_Wave2", [( 0.010,-0.028, 1.595), ( 0.020,-0.036, 1.644), ( 0.058,-0.024, 1.648), ( 0.098, 0.002, 1.616)], 0.020, 0.019, "hair")
    add_wave_lock("Crown_Wave3", [(-0.024, 0.012, 1.598), (-0.058, 0.018, 1.640), (-0.098, 0.032, 1.622), (-0.124, 0.052, 1.582)], 0.019, 0.018, "hair_hi")
    add_wave_lock("Crown_Wave4", [( 0.024, 0.012, 1.598), ( 0.060, 0.018, 1.638), ( 0.100, 0.032, 1.620), ( 0.126, 0.052, 1.580)], 0.019, 0.018, "hair")
    add_wave_lock("Crown_Wave5", [( 0.000, 0.032, 1.602), (-0.008, 0.072, 1.642), (-0.012, 0.118, 1.622), (-0.014, 0.148, 1.578)], 0.020, 0.019, "hair_hi")
    add_wave_lock("Crown_Wave6", [( 0.026, 0.038, 1.598), ( 0.052, 0.078, 1.632), ( 0.078, 0.116, 1.608), ( 0.094, 0.142, 1.564)], 0.019, 0.018, "hair")
    add_wave_lock("Crown_Wave7", [(-0.026, 0.038, 1.598), (-0.054, 0.078, 1.632), (-0.080, 0.116, 1.608), (-0.096, 0.142, 1.564)], 0.019, 0.018, "hair_deep")

    # C) Feathered Wavy Side Sweeps (graceful curls draping over upper ears and kicking lightly back!)
    for s, tag in ((1, "L"), (-1, "R")):
        add_wave_lock(f"SideWave_U_{tag}", [(s*0.068, 0.006, 1.570), (s*0.110, 0.004, 1.556), (s*0.135, 0.022, 1.526), (s*0.144, 0.042, 1.502)], 0.017, 0.016, "hair_hi")
        add_wave_lock(f"SideWave_M_{tag}", [(s*0.076, 0.022, 1.532), (s*0.114, 0.030, 1.510), (s*0.132, 0.048, 1.478), (s*0.136, 0.066, 1.454)], 0.016, 0.015, "hair")
        add_wave_lock(f"SideWave_L_{tag}", [(s*0.070, 0.040, 1.488), (s*0.098, 0.058, 1.456), (s*0.112, 0.074, 1.422), (s*0.110, 0.084, 1.394)], 0.015, 0.013, "hair_deep")

    # D) Layered Flowing Back & Nape Waves (sweeping fuller backward & downward like head-side-left & head-back!)
    back_waves = [
        ("BackWave_C1", [( 0.000, 0.086, 1.572), ( 0.004, 0.132, 1.542), ( 0.006, 0.148, 1.494), ( 0.002, 0.142, 1.452)], 0.020, 0.019, "hair_hi"),
        ("BackWave_L1", [( 0.044, 0.080, 1.564), ( 0.074, 0.120, 1.536), ( 0.088, 0.136, 1.488), ( 0.082, 0.130, 1.446)], 0.019, 0.018, "hair"),
        ("BackWave_R1", [(-0.044, 0.080, 1.564), (-0.074, 0.120, 1.536), (-0.088, 0.136, 1.488), (-0.082, 0.130, 1.446)], 0.019, 0.018, "hair"),
        ("BackWave_C2", [(-0.016, 0.092, 1.514), (-0.020, 0.130, 1.476), (-0.022, 0.132, 1.428), (-0.016, 0.114, 1.388)], 0.018, 0.017, "hair"),
        ("BackWave_C3", [( 0.022, 0.092, 1.514), ( 0.028, 0.128, 1.474), ( 0.032, 0.130, 1.426), ( 0.024, 0.112, 1.386)], 0.018, 0.017, "hair_hi"),
        ("BackWave_L2", [( 0.058, 0.074, 1.500), ( 0.084, 0.106, 1.464), ( 0.094, 0.112, 1.418), ( 0.084, 0.100, 1.384)], 0.017, 0.015, "hair_deep"),
        ("BackWave_R2", [(-0.058, 0.074, 1.500), (-0.084, 0.106, 1.464), (-0.094, 0.112, 1.418), (-0.084, 0.100, 1.384)], 0.017, 0.015, "hair_deep"),
        ("BackWave_N1", [( 0.000, 0.076, 1.448), ( 0.002, 0.100, 1.412), ( 0.000, 0.098, 1.376), (-0.004, 0.082, 1.354)], 0.016, 0.014, "hair_deep"),
        ("BackWave_N2", [(-0.034, 0.072, 1.446), (-0.046, 0.094, 1.410), (-0.048, 0.092, 1.376), (-0.042, 0.078, 1.356)], 0.015, 0.013, "hair"),
        ("BackWave_N3", [( 0.034, 0.072, 1.446), ( 0.048, 0.094, 1.410), ( 0.050, 0.092, 1.376), ( 0.044, 0.078, 1.356)], 0.015, 0.013, "hair"),
    ]
    for bname, ctrl, r0, rm, mk in back_waves:
        add_wave_lock(bname, ctrl, r0, rm, mk)

    # --- Signature Thin Beaded Braid Behind Anatomical LEFT Ear ONLY (+X) ---
    braid_x = 0.078
    braid_y = 0.015
    for idx in range(7):
        z_link = 1.434 - idx * 0.0098
        ox = 0.0022 if idx % 2 == 0 else -0.0022
        objs.append((make_ellipsoid(f"BraidLink_{idx}", Vector((braid_x + ox, braid_y, z_link)), (0.0062, 0.0058, 0.0074), mats["hair"], 6, 4, (0.0, 0.25 if idx % 2 == 0 else -0.25, 0.0)), "head"))
    # Three stacked warm wooden/brass beads wrapping the braid
    for b_i, z_b in enumerate((1.364, 1.356, 1.348)):
        objs.append((make_ellipsoid(f"BraidBead_{b_i}", Vector((braid_x, braid_y, z_b)), (0.0088, 0.0088, 0.0045), mats["bead"], 8, 5), "head"))
    # Tapered hair tassel tip below the beads
    tassel_pts = [
        Vector((braid_x, braid_y, 1.344)),
        Vector((braid_x, braid_y, 1.333)),
        Vector((braid_x, braid_y, 1.322)),
        Vector((braid_x, braid_y, 1.310)),
    ]
    objs.append((make_tube("BraidTassel", tassel_pts, [0.0065, 0.0080, 0.0052, 0.0014], mats["hair"], sides=6), "head"))

    return objs


# ---------------------------------------------------------------------------
# 2. Quilted Olive Gambeson, Stand Collar, Trim Piping, Flush Straps & Two-Tier Pauldrons
# ---------------------------------------------------------------------------
def torso_radii(z: float) -> tuple[float, float, float]:
    """Slim wiry gambeson contour with clean skirt flare covering hips/trousers completely."""
    pts = [
        (0.772, 0.168, 0.114,  0.002),  # gambeson hem (clean flare over hips — zero trouser poke-through!)
        (0.835, 0.158, 0.108,  0.002),  # hips
        (0.915, 0.138, 0.097,  0.002),  # lower waist
        (0.990, 0.128, 0.092,  0.003),  # narrow wiry waist
        (1.075, 0.138, 0.099,  0.004),  # lower ribs
        (1.165, 0.154, 0.110,  0.004),  # chest
        (1.238, 0.164, 0.108,  0.006),  # upper chest
        (1.288, 0.148, 0.094,  0.008),  # shoulder top
        (1.308, 0.082, 0.068,  0.005),  # collar base
    ]
    if z <= pts[0][0]:
        return pts[0][1], pts[0][2], pts[0][3]
    if z >= pts[-1][0]:
        return pts[-1][1], pts[-1][2], pts[-1][3]
    for i in range(len(pts) - 1):
        z0, rx0, ry0, yc0 = pts[i]
        z1, rx1, ry1, yc1 = pts[i + 1]
        if z0 <= z <= z1:
            t = (z - z0) / (z1 - z0)
            return rx0 + (rx1 - rx0) * t, ry0 + (ry1 - ry0) * t, yc0 + (yc1 - yc0) * t
    return pts[-1][1], pts[-1][2], pts[-1][3]


def gambeson_point_and_normal(z: float, theta: float, extra: float = 0.0, quilt: bool = True) -> tuple[Vector, Vector]:
    rx, ry, yc = torso_radii(z)
    q = 1.0 + (0.017 * abs(math.sin(9.0 * theta)) if quilt and z < 1.295 else 0.0)
    ca, sa = math.cos(theta), math.sin(theta)
    r_x = (rx * q + extra) * ca
    r_y = yc + (ry * q + extra) * sa
    if sa < -0.2 and 1.10 < z < 1.26:
        r_y -= 0.005 * ((-sa) ** 2)
    n = Vector((ca / max(rx, 0.05), sa / max(ry, 0.05), 0.0)).normalized()
    return Vector((r_x, r_y, z)), n


def gambeson_point(z: float, theta: float, extra: float = 0.0, quilt: bool = True) -> Vector:
    return gambeson_point_and_normal(z, theta, extra=extra, quilt=quilt)[0]


def build_torso_and_armor(mats: dict[str, bpy.types.Material]) -> list[tuple[bpy.types.Object, str]]:
    objs: list[tuple[bpy.types.Object, str]] = []

    # --- Cream-tan undershirt visible inside front collar V ---
    under_rings = [
        [Vector((math.cos(2*math.pi*k/14)*rx, yc + math.sin(2*math.pi*k/14)*ry, z)) for k in range(14)]
        for z, rx, ry, yc in [
            (1.225, 0.072, 0.064, 0.002),
            (1.275, 0.060, 0.056, 0.002),
            (1.310, 0.053, 0.051, 0.002),
            (1.338, 0.049, 0.048, 0.002),
        ]
    ]
    objs.append((make_loft("UndershirtCollar", under_rings, mats["undershirt"], True, True), "torso"))

    # --- Main Quilted Olive Gambeson Torso with clean crisp front skirt slit ---
    n_seg = 28
    z_levels = [0.772, 0.808, 0.848, 0.895, 0.948, 0.995, 1.050, 1.105, 1.162, 1.218, 1.262, 1.290, 1.306]
    g_rings = []
    for z in z_levels:
        ring = []
        for k in range(n_seg):
            th = -math.pi * 0.5 + 2.0 * math.pi * k / n_seg
            p = gambeson_point(z, th, extra=0.0, quilt=True)
            # Clean tailored front center overlap slit at bottom hem (studio-front.png)
            ang_f = abs(((th + math.pi * 0.5 + math.pi) % (2.0 * math.pi)) - math.pi)
            if z < 0.855 and ang_f < 0.11:
                lift = (0.855 - z) * (1.0 - ang_f / 0.11)
                p.z += lift * 0.72
                p.y += 0.008 * (1.0 - ang_f / 0.11)
            ring.append(p)
        g_rings.append(ring)
    objs.append((make_loft("Gambeson", g_rings, mats["gambeson"], True, True), "torso"))

    # --- Stand-up Green Collar with Crisp Front V-Notch ---
    def collar_surf(u: float, v: float) -> tuple[Vector, Vector]:
        ang = -math.pi * 0.5 + 0.28 + u * (2.0 * math.pi - 0.56)
        edge_drop = 0.020 * (math.exp(-((u) / 0.10) ** 2) + math.exp(-((1.0 - u) / 0.10) ** 2))
        z = 1.296 + v * (0.044 - edge_drop)
        r = 0.060 - 0.004 * v
        cx, cy = math.cos(ang) * r, 0.004 + math.sin(ang) * r
        n = Vector((math.cos(ang), math.sin(ang), 0.0)).normalized()
        return Vector((cx, cy, z)), n

    objs.append((make_curved_shell("GambesonCollar", collar_surf, 18, 4, 0.010, mats["gambeson"]), "torso"))

    # --- Warm Tan-Ochre Piping Trim (Collar rim, Front placket, Hem & Skirt slit) ---
    col_rim = []
    for i in range(19):
        p, n = collar_surf(i / 18.0, 1.0)
        col_rim.append(p + n * 0.0035 + Vector((0, 0, 0.002)))
    objs.append((make_tube("TrimCollar", col_rim, [0.0040] * len(col_rim), mats["gambeson_trim"], sides=5), "torso"))

    placket = [gambeson_point(z, -math.pi * 0.5, extra=0.0032, quilt=False) for z in [1.300, 1.24, 1.16, 1.08, 1.00, 0.92, 0.855]]
    objs.append((make_tube("TrimPlacket", placket, [0.0042] * len(placket), mats["gambeson_trim"], sides=5), "torso"))

    hem_pts = []
    for k in range(29):
        th = -math.pi * 0.5 + 2.0 * math.pi * k / 28.0
        ang_f = abs(((th + math.pi * 0.5 + math.pi) % (2.0 * math.pi)) - math.pi)
        z_h = 0.772
        if ang_f < 0.11:
            z_h += (0.855 - 0.772) * 0.72 * (1.0 - ang_f / 0.11)
        hem_pts.append(gambeson_point(z_h, th, extra=0.0035, quilt=False))
    objs.append((make_tube("TrimHem", hem_pts, [0.0045] * len(hem_pts), mats["gambeson_trim"], sides=5), "torso"))

    # --- Flush Flat Leather Chest/Waist/Back Straps + Crisp Rectangular Buckles ---
    def add_flat_torso_strap(name: str, z_fn, th0: float, th1: float, steps: int = 20, hw: float = 0.011, thick: float = 0.007, extra: float = 0.0045):
        pts, norms = [], []
        for i in range(steps + 1):
            u = i / steps
            th = th0 + (th1 - th0) * u
            p, n = gambeson_point_and_normal(z_fn(u), th, extra=extra, quilt=False)
            pts.append(p)
            norms.append(n)
        objs.append((make_flat_strap(name, pts, norms, half_width=hw, thickness=thick, mat=mats["leather_strap"]), "torso"))

    # 1) Upper diagonal chest clasp strap (front center z=1.185 down-left to side z=1.085, studio-front.png!)
    add_flat_torso_strap("StrapChestDiag", lambda u: 1.186 - 0.105 * u, -math.pi * 0.50, -math.pi * 0.02, steps=12, hw=0.0105)
    # 2) Middle full-wrap waist belt (z=1.045, subtly angled across front)
    add_flat_torso_strap("StrapBeltMid", lambda u: 1.036 + 0.015 * math.sin(2.0 * math.pi * u), -math.pi * 0.5, 1.5 * math.pi, steps=24, hw=0.0115)
    # 3) Lower full-wrap waist belt (z=0.958)
    add_flat_torso_strap("StrapBeltLow", lambda u: 0.954 + 0.012 * math.sin(2.0 * math.pi * u), -math.pi * 0.5, 1.5 * math.pi, steps=24, hw=0.0115)
    # 4) Back diagonal harness baldric (tucks cleanly from right back strap down to left mid-back belt!)
    add_flat_torso_strap("StrapBackDiag", lambda u: 1.258 - 0.220 * u, math.pi * 0.65, math.pi * 0.34, steps=12, hw=0.0105)
    # 5) Back vertical shoulder straps running ALL THE WAY UP under the rear edge of each pauldron (ZERO exposed ends!)
    for s, tag in ((1, "L"), (-1, "R")):
        pts_b, norms_b = [], []
        for idx, z in enumerate((1.302, 1.265, 1.210, 1.150, 1.092, 1.036)):
            # Gently curve outward near top to tuck cleanly under the back of the pauldron!
            th_b = math.pi * 0.5 - s * (0.48 if idx == 0 else (0.45 if idx == 1 else 0.42))
            p, n = gambeson_point_and_normal(z, th_b, extra=0.0045, quilt=False)
            pts_b.append(p)
            norms_b.append(n)
        objs.append((make_flat_strap(f"StrapPauldronBack_{tag}", pts_b, norms_b, half_width=0.010, thickness=0.007, mat=mats["leather_strap"]), "torso"))

    # Crisp flat rectangular leather-keeper + brass clasps on front straps (NO round balls!)
    for idx, (z_b, th_b, tilt) in enumerate(((1.182, -math.pi * 0.47, -0.35), (1.038, -math.pi * 0.46, 0.0), (0.956, -math.pi * 0.46, 0.0))):
        pb, nb = gambeson_point_and_normal(z_b, th_b, extra=0.0085, quilt=False)
        objs.append((make_box(f"StrapBuckle_{idx}", pb, (0.022, 0.009, 0.026), mats["brass"], (0.0, tilt, 0.0)), "torso"))

    # --- Bold Two-Tier Overlapping Brown Leather Pauldrons (draping proudly over shoulders!) ---
    for s, tag in ((1, "L"), (-1, "R")):
        sh = Vector((s * 0.148, 0.008, 1.282))

        # Upper sculpted dome cap plate (thick, proud, overlapping shoulder top cleanly!)
        def upper_plate(u: float, v: float, side=s, center=sh) -> tuple[Vector, Vector]:
            phi = (v - 0.5) * 2.15  # generous front-to-back shoulder wrap
            x_arc = side * (0.070 + 0.158 * u)
            z_base = 1.325 + 0.018 * math.sin(math.pi * u) - 0.026 * (u ** 1.7)
            r_wrap = 0.076 + 0.016 * math.sin(math.pi * u)
            y = center.y + math.sin(phi) * r_wrap
            z = z_base - (1.0 - math.cos(phi)) * (r_wrap * 0.78)
            n = Vector((side * 0.28 * u, math.sin(phi) * 0.85, math.cos(phi) * 0.90)).normalized()
            return Vector((x_arc, y, z)), n

        objs.append((make_curved_shell(f"PauldronUpper_{tag}", upper_plate, 7, 8, 0.014, mats["leather_pauldron"]), f"pauldron_upper_{tag}"))

        # Raised leather stitched border rim along the outer arc of upper pauldron
        u_edge = [upper_plate(1.0, iv / 8.0)[0] + upper_plate(1.0, iv / 8.0)[1] * 0.004 for iv in range(9)]
        objs.append((make_tube(f"PauldronUpperRim_{tag}", u_edge, [0.0055]*9, mats["leather_trim"], sides=5), f"pauldron_upper_{tag}"))

        # Lower overlapping curved plate (extends cleanly over deltoid, stays proud & domed!)
        def lower_plate(u: float, v: float, side=s, center=sh) -> tuple[Vector, Vector]:
            phi = (v - 0.5) * 1.95
            x_arc = side * (0.158 + 0.118 * u)
            z_base = 1.310 - 0.016 * u
            r_wrap = 0.072 - 0.006 * u
            y = center.y + math.sin(phi) * r_wrap
            z = z_base - (1.0 - math.cos(phi)) * (r_wrap * 0.80)
            n = Vector((side * 0.25, math.sin(phi) * 0.85, math.cos(phi) * 0.90)).normalized()
            return Vector((x_arc, y, z)), n

        objs.append((make_curved_shell(f"PauldronLower_{tag}", lower_plate, 6, 8, 0.012, mats["leather_pauldron"]), f"pauldron_lower_{tag}"))

        l_edge = [lower_plate(1.0, iv / 8.0)[0] + lower_plate(1.0, iv / 8.0)[1] * 0.004 for iv in range(9)]
        objs.append((make_tube(f"PauldronLowerRim_{tag}", l_edge, [0.0050]*9, mats["leather_trim"], sides=5), f"pauldron_lower_{tag}"))

        # Brass dome rivets along front & back lips of pauldrons
        for r_i, (u_r, v_r, fn, sk) in enumerate([
            (0.28, 0.09, upper_plate, f"pauldron_upper_{tag}"),
            (0.78, 0.09, upper_plate, f"pauldron_upper_{tag}"),
            (0.28, 0.91, upper_plate, f"pauldron_upper_{tag}"),
            (0.78, 0.91, upper_plate, f"pauldron_upper_{tag}"),
            (0.68, 0.11, lower_plate, f"pauldron_lower_{tag}"),
            (0.68, 0.89, lower_plate, f"pauldron_lower_{tag}"),
        ]):
            pr, nr = fn(u_r, v_r)
            objs.append((make_ellipsoid(f"PauldronRivet_{tag}_{r_i}", pr + nr * 0.0075, (0.0058, 0.0058, 0.0058), mats["brass"], 6, 4), sk))

    return objs


# ---------------------------------------------------------------------------
# 3. Arms (Quilted Green Sleeves, Flared Leather Bracers, Sculpted Hands)
# ---------------------------------------------------------------------------
def build_arms(mats: dict[str, bpy.types.Material]) -> list[tuple[bpy.types.Object, str]]:
    objs: list[tuple[bpy.types.Object, str]] = []

    for s, tag in ((1, "L"), (-1, "R")):
        # Green quilted sleeve (shoulder to mid-forearm)
        sleeve_profile = [
            (0.115, 0.056, 0.062),
            (0.160, 0.052, 0.056),
            (0.220, 0.047, 0.050),
            (0.290, 0.045, 0.047),
            (0.355, 0.042, 0.044),
            (0.405, 0.041, 0.042),
            (0.455, 0.040, 0.041),
            (0.505, 0.036, 0.037),
        ]
        s_rings = []
        for idx, (dist, ry, rz) in enumerate(sleeve_profile):
            ripple = 1.0 + (0.035 if idx % 2 == 1 and 1 <= idx <= 6 else 0.0)
            y_c = 0.010 + (0.004 if 0.35 <= dist <= 0.45 else 0.0)
            s_rings.append([
                Vector((s * dist, y_c + math.cos(2*math.pi*k/14)*ry*ripple, 1.275 + math.sin(2*math.pi*k/14)*rz*ripple))
                for k in range(14)
            ])
        objs.append((make_loft(f"Sleeve_{tag}", s_rings, mats["gambeson"], True, True), f"arm_{tag}"))

        # Brown leather forearm bracer with flared rolled elbow cuff + wrist lip + brass studs
        bracer_profile = [
            (0.466, 0.049, 0.050),  # crisp flared elbow-end lip
            (0.484, 0.045, 0.046),
            (0.530, 0.041, 0.042),
            (0.585, 0.036, 0.037),
            (0.626, 0.032, 0.033),
            (0.638, 0.035, 0.036),  # wrist rolled lip
        ]
        b_rings = [
            [Vector((s * dist, 0.011 + math.cos(2*math.pi*k/14)*ry, 1.275 + math.sin(2*math.pi*k/14)*rz)) for k in range(14)]
            for dist, ry, rz in bracer_profile
        ]
        objs.append((make_loft(f"Bracer_{tag}", b_rings, mats["leather_bracer"], True, True), f"forearm_{tag}"))

        for r_end, dist, rad in (("Top", 0.468, 0.0495), ("Bot", 0.635, 0.0355)):
            pts = [Vector((s * dist, 0.011 + math.cos(2*math.pi*k/14)*rad, 1.275 + math.sin(2*math.pi*k/14)*rad)) for k in range(15)]
            objs.append((make_tube(f"BracerTrim_{r_end}_{tag}", pts, [0.0042]*15, mats["leather_trim"], sides=5), f"forearm_{tag}"))
        for r_i, dist in enumerate((0.488, 0.618)):
            objs.append((make_ellipsoid(f"BracerRivet_{tag}_{r_i}", Vector((s * dist, 0.011 - 0.037, 1.275 + 0.018)), (0.0048, 0.0048, 0.0048), mats["brass"], 6, 4), f"forearm_{tag}"))

        # Sculpted Hand (Left: naturally curved agile fingers; Right: closed fist gripping buckler handle!)
        wrist_rings = [
            [Vector((s * 0.625, 0.010 + math.cos(2*math.pi*k/12)*0.025, 1.275 + math.sin(2*math.pi*k/12)*0.022)) for k in range(12)],
            [Vector((s * 0.646, 0.010 + math.cos(2*math.pi*k/12)*0.027, 1.275 + math.sin(2*math.pi*k/12)*0.020)) for k in range(12)],
            [Vector((s * 0.680, 0.010 + math.cos(2*math.pi*k/12)*0.035, 1.275 + math.sin(2*math.pi*k/12)*0.016)) for k in range(12)],
            [Vector((s * 0.714, 0.010 + math.cos(2*math.pi*k/12)*0.036, 1.275 + math.sin(2*math.pi*k/12)*0.014)) for k in range(12)],
        ]
        objs.append((make_loft(f"HandPalm_{tag}", wrist_rings, mats["skin"], True, True), f"hand_{tag}"))

        if tag == "L":
            # Gracefully curled relaxed fingers (matches studio-front.png!)
            finger_specs = [
                ("Index",  -0.025, 0.068, 0.0080, 1.00),
                ("Middle", -0.008, 0.075, 0.0083, 1.15),
                ("Ring",    0.009, 0.070, 0.0078, 1.25),
                ("Pinky",   0.025, 0.056, 0.0068, 1.35),
            ]
            for fn, fy, flen, frad, curl in finger_specs:
                pts = [
                    Vector((s * 0.708, 0.010 + fy, 1.275)),
                    Vector((s * (0.708 + flen * 0.42), 0.010 + fy, 1.275 - 0.010 * curl)),
                    Vector((s * (0.708 + flen * 0.72), 0.010 + fy, 1.275 - 0.028 * curl)),
                    Vector((s * (0.708 + flen * 0.80), 0.010 + fy, 1.275 - 0.044 * curl)),
                ]
                objs.append((make_tube(f"Finger_{fn}_{tag}", pts, [frad, frad*0.92, frad*0.80, frad*0.62], mats["skin"], sides=5), f"hand_{tag}"))
            th_pts = [
                Vector((s * 0.658, -0.016, 1.271)),
                Vector((s * 0.680, -0.036, 1.258)),
                Vector((s * 0.702, -0.046, 1.246)),
                Vector((s * 0.716, -0.046, 1.236)),
            ]
            objs.append((make_tube(f"Thumb_{tag}", th_pts, [0.0102, 0.0092, 0.0080, 0.0064], mats["skin"], sides=5), f"hand_{tag}"))
        else:
            # Right fist wrapped firmly around the buckler's rear handle bar!
            finger_specs = [
                ("Index",  -0.025, 0.0088),
                ("Middle", -0.008, 0.0092),
                ("Ring",    0.009, 0.0086),
                ("Pinky",   0.025, 0.0076),
            ]
            for fn, fy, frad in finger_specs:
                pts = [
                    Vector((-0.710, 0.010 + fy, 1.275)),
                    Vector((-0.732, 0.010 + fy, 1.259)),
                    Vector((-0.716, 0.010 + fy, 1.239)),
                    Vector((-0.686, 0.010 + fy, 1.245)),
                ]
                objs.append((make_tube(f"Finger_{fn}_{tag}", pts, [frad, frad*0.94, frad*0.84, frad*0.68], mats["skin"], sides=5), f"hand_{tag}"))
            th_pts = [
                Vector((-0.658, -0.016, 1.269)),
                Vector((-0.682, -0.034, 1.253)),
                Vector((-0.708, -0.032, 1.241)),
                Vector((-0.718, -0.016, 1.245)),
            ]
            objs.append((make_tube(f"Thumb_{tag}", th_pts, [0.0105, 0.0096, 0.0085, 0.0068], mats["skin"], sides=5), f"hand_{tag}"))

    return objs


# ---------------------------------------------------------------------------
# 4. Athletic Contoured Tan Trousers & Seamless Brown Leather Cuffed Boots
# ---------------------------------------------------------------------------
def build_legs_and_boots(mats: dict[str, bpy.types.Material]) -> list[tuple[bpy.types.Object, str]]:
    objs: list[tuple[bpy.types.Object, str]] = []

    # Compact tapered pelvis bridge tucked cleanly ABOVE the gambeson hem (ZERO flat shelf between legs!)
    pelv_rings = [
        [Vector((math.cos(2*math.pi*k/14)*rx, math.sin(2*math.pi*k/14)*ry, z)) for k in range(14)]
        for z, rx, ry in [(0.768, 0.068, 0.064), (0.798, 0.114, 0.084), (0.852, 0.120, 0.088)]
    ]
    objs.append((make_loft("TrouserPelvis", pelv_rings, mats["trousers"], True, True), "hips"))

    for s, tag in ((1, "L"), (-1, "R")):
        # Slim athletic trousers: organic thighs meeting cleanly under skirt, sculpted knees, soft cuff blousing!
        t_profile = [
            (0.842, s*0.068,  0.000, 0.066, 0.072),  # tucked well inside gambeson skirt
            (0.772, s*0.072,  0.000, 0.068, 0.075),  # natural upper thigh meeting inner thigh cleanly!
            (0.675, s*0.082, -0.004, 0.065, 0.070),  # mid thigh (athletic quad curve)
            (0.575, s*0.089, -0.008, 0.056, 0.060),  # lower thigh taper
            (0.488, s*0.092, -0.010, 0.050, 0.056),  # sculpted knee
            (0.452, s*0.093, -0.006, 0.056, 0.059),  # soft trouser bunching right above boot cuff
            (0.425, s*0.094, -0.002, 0.059, 0.061),  # bloused fold over cuff edge
            (0.388, s*0.096,  0.002, 0.047, 0.049),  # tucked inside boot cuff
        ]
        t_rings = [
            [Vector((xc + math.cos(2*math.pi*k/14)*rx, yc + math.sin(2*math.pi*k/14)*ry, z)) for k in range(14)]
            for z, xc, yc, rx, ry in t_profile
        ]
        objs.append((make_loft(f"Trouser_{tag}", t_rings, mats["trousers"], True, True), f"leg_{tag}"))

        # Prominent wide flared turned-down leather boot cuff (signature silhouette!)
        cuff_profile = [
            (0.336, s*0.098,  0.004, 0.061, 0.063),
            (0.348, s*0.098,  0.004, 0.069, 0.071),
            (0.386, s*0.096,  0.002, 0.073, 0.075),  # proud flared turned cuff
            (0.418, s*0.094, -0.001, 0.076, 0.078),
            (0.426, s*0.094, -0.001, 0.069, 0.071),  # soft rolled upper rim
            (0.408, s*0.094, -0.001, 0.050, 0.052),
        ]
        c_rings = [
            [Vector((xc + math.cos(2*math.pi*k/16)*rx, yc + math.sin(2*math.pi*k/16)*ry, z)) for k in range(16)]
            for z, xc, yc, rx, ry in cuff_profile
        ]
        objs.append((make_loft(f"BootCuff_{tag}", c_rings, mats["leather_cuff"], True, False), f"leg_{tag}"))

        # Seamless Tall Fitted Brown Leather Boot Shaft merging cleanly deep into the boot vamp/heel!
        shaft_profile = [
            (0.358, s*0.098,  0.004, 0.058, 0.060),
            (0.285, s*0.100,  0.008, 0.054, 0.058),  # athletic calf curve
            (0.215, s*0.102,  0.009, 0.047, 0.050),  # lower shin
            (0.155, s*0.104,  0.008, 0.044, 0.048),  # fitted ankle
            (0.100, s*0.106,  0.002, 0.045, 0.055),  # ankle flare into vamp
            (0.058, s*0.107, -0.004, 0.046, 0.058),  # deep seamless overlap into boot foot (ZERO notch!)
        ]
        sh_rings = [
            [Vector((xc + math.cos(2*math.pi*k/14)*rx, yc + math.sin(2*math.pi*k/14)*ry, z)) for k in range(14)]
            for z, xc, yc, rx, ry in shaft_profile
        ]
        objs.append((make_loft(f"BootShaft_{tag}", sh_rings, mats["leather_boot"], True, True), f"leg_{tag}"))

        # Crisp flat ankle strap + flat rectangular brass buckle on outside of boot!
        ax_c = s * 0.104
        ay_c = 0.008
        st_pts, st_norms = [], []
        for k in range(17):
            a = 2.0 * math.pi * k / 16.0
            ca, sa = math.cos(a), math.sin(a)
            st_pts.append(Vector((ax_c + ca * 0.046, ay_c + sa * 0.050, 0.165)))
            st_norms.append(Vector((ca, sa, 0.0)))
        objs.append((make_flat_strap(f"BootAnkleStrap_{tag}", st_pts, st_norms, half_width=0.011, thickness=0.006, mat=mats["leather_strap"]), f"leg_{tag}"))
        objs.append((make_box(f"BootBuckle_{tag}", Vector((ax_c + s * 0.048, ay_c - 0.006, 0.165)), (0.008, 0.022, 0.024), mats["brass"]), f"leg_{tag}"))

        # Sculpted Rounded-Toe Boot Foot (with confident ~9 deg natural outward splay!)
        cx_foot = s * 0.106
        toe_splay = 0.115
        foot_slices = [
            ( 0.056, 0.024, 0.078, 0.032),  # heel back
            ( 0.024, 0.022, 0.102, 0.044),  # heel/ankle (seamlessly meets shaft!)
            (-0.022, 0.020, 0.095, 0.046),  # instep
            (-0.075, 0.018, 0.078, 0.049),  # arch/vamp
            (-0.132, 0.018, 0.065, 0.051),  # ball of foot
            (-0.175, 0.020, 0.054, 0.044),  # rounded toe box
            (-0.200, 0.026, 0.042, 0.025),  # toe tip
        ]
        f_rings = []
        for yf, zb, zt, hw in foot_slices:
            zc = 0.5 * (zb + zt)
            hz = 0.5 * (zt - zb)
            ring = []
            for k in range(14):
                a = 2.0 * math.pi * k / 14
                ca, sa = math.cos(a), math.sin(a)
                z_pt = zc + sa * hz
                if sa < -0.35:
                    z_pt = zb + (z_pt - zb) * 0.22
                x_pt = cx_foot + ca * hw + s * (-yf) * toe_splay
                ring.append(Vector((x_pt, yf, z_pt)))
            f_rings.append(ring)
        objs.append((make_loft(f"BootFoot_{tag}", f_rings, mats["leather_boot"], True, True), f"foot_{tag}"))

        # Angled flat instep strap across top of boot foot
        in_pts = [
            Vector((cx_foot - s*0.046 + s*0.028*toe_splay, -0.028, 0.034)),
            Vector((cx_foot - s*0.044 + s*0.048*toe_splay, -0.048, 0.072)),
            Vector((cx_foot           + s*0.064*toe_splay, -0.064, 0.088)),
            Vector((cx_foot + s*0.044 + s*0.048*toe_splay, -0.048, 0.072)),
            Vector((cx_foot + s*0.046 + s*0.028*toe_splay, -0.028, 0.034)),
        ]
        in_norms = [Vector((-s, 0, 0.3)), Vector((-s*0.7, -0.3, 0.7)), Vector((0, -0.3, 1.0)), Vector((s*0.7, -0.3, 0.7)), Vector((s, 0, 0.3))]
        objs.append((make_flat_strap(f"BootInstepStrap_{tag}", in_pts, in_norms, half_width=0.011, thickness=0.006, mat=mats["leather_strap"]), f"foot_{tag}"))

        # Distinct Dark Leather Sole & Low Stacked Heel (bottom strictly at Z = 0.000!)
        sole_slices = [
            ( 0.058, 0.000, 0.027, 0.034),
            ( 0.016, 0.000, 0.026, 0.045),
            (-0.012, 0.007, 0.023, 0.040),  # crisp heel arch step!
            (-0.055, 0.002, 0.021, 0.047),
            (-0.128, 0.000, 0.021, 0.053),
            (-0.178, 0.001, 0.022, 0.046),
            (-0.204, 0.005, 0.025, 0.027),
        ]
        prof = [
            ( 0.92, 0.0), ( 1.00, 0.35), ( 0.96, 1.0), ( 0.00, 1.0),
            (-0.96, 1.0), (-1.00, 0.35), (-0.92, 0.0), ( 0.00, 0.0),
        ]
        sole_rings = [
            [Vector((cx_foot + px * hw + s * (-yf) * toe_splay, yf, zb + pz * (zt - zb))) for px, pz in prof]
            for yf, zb, zt, hw in sole_slices
        ]
        objs.append((make_loft(f"BootSole_{tag}", sole_rings, mats["boot_sole"], True, True, smooth=False), f"foot_{tag}"))

    return objs


# ---------------------------------------------------------------------------
# 5. Standalone Round Oak Buckler Prop (`leaf-buckler.glb`, per held-props.md)
# ---------------------------------------------------------------------------
BUCKLER_RADIUS = 0.212        # outer diameter = 0.424 m (matches studio-front.png)
BUCKLER_GRIP_DEPTH = 0.056    # rear handle bar center behind disk midplane
BUCKLER_BOSS_PEAK = 0.0475    # front aquamarine crystal boss peak ahead of midplane


def build_standalone_buckler(mats: dict[str, bpy.types.Material]) -> tuple[bpy.types.Object, dict[str, object]]:
    """Build Leaf's round oak buckler as a standalone static prop following `held-props.md`.

    Blender Z-up -> glTF Y-up (`export_yup=True` maps (x, y, z) -> (x, z, -y)):
      - Bottom rim sits at z = 0 in Blender -> y = 0 in glTF.
      - Disk centered at x = 0, y = 0, z = R_OUT in Blender -> (0, R_OUT, 0) in glTF.
      - Outer face (oak planks, iron rim, 4 rivets, 4 compass studs, aquamarine boss)
        faces +Y in Blender -> -Z in glTF.
      - Inner back (rear oak planks, bolted brackets, vertical grip bar)
        faces -Y in Blender -> +Z in glTF.
      - Vertical oak planks & vertical grip bar run along Z in Blender -> Y in glTF.
    """
    local_parts: list[bpy.types.Object] = []
    R_OUT = BUCKLER_RADIUS
    R_WOOD = 0.187
    SEGS = 24

    # Build in local disk coordinates (disk in XY, front +Z_loc, vertical planks/handle along Y_loc),
    # then rotate by Rx(-90 deg) and lift by +R_OUT along Z so:
    #   (x, y, z)_loc -> (x, z, R_OUT - y)_blender -> (x, R_OUT - y, -z)_gltf!
    # 1) Slightly domed circular oak plank body
    bm = bmesh.new()
    f_rings, b_rings = [], []
    r_fracs = [0.22, 0.55, 0.86, 1.0]
    for rf in r_fracs:
        r = R_WOOD * rf
        zf = 0.017 * (1.0 - 0.55 * (rf ** 2)) + 0.005
        zb = -0.010 + 0.004 * (1.0 - rf ** 2)
        f_rings.append([bm.verts.new(Vector((math.cos(2*math.pi*k/SEGS)*r, math.sin(2*math.pi*k/SEGS)*r, zf))) for k in range(SEGS)])
        b_rings.append([bm.verts.new(Vector((math.cos(2*math.pi*k/SEGS)*r, math.sin(2*math.pi*k/SEGS)*r, zb))) for k in range(SEGS)])
    vc_f = bm.verts.new(Vector((0, 0, 0.023)))
    vc_b = bm.verts.new(Vector((0, 0, -0.006)))
    for k in range(SEGS):
        kn = (k + 1) % SEGS
        bm.faces.new((vc_f, f_rings[0][k], f_rings[0][kn]))
        bm.faces.new((vc_b, b_rings[0][kn], b_rings[0][k]))
        for ri in range(len(r_fracs) - 1):
            bm.faces.new((f_rings[ri][k], f_rings[ri+1][k], f_rings[ri+1][kn], f_rings[ri][kn]))
            bm.faces.new((b_rings[ri][k], b_rings[ri][kn], b_rings[ri+1][kn], b_rings[ri+1][k]))
        bm.faces.new((f_rings[-1][k], b_rings[-1][k], b_rings[-1][kn], f_rings[-1][kn]))
    local_parts.append(finish_mesh("BucklerWood", bm, mats["buckler_wood"], smooth=True))

    # 2) Vertical oak plank seam grooves (front & back)
    for i, px in enumerate((-0.112, -0.037, 0.037, 0.112)):
        half_len = math.sqrt(max(0.0, R_WOOD * R_WOOD - px * px)) - 0.004
        for face_tag, sign_z in (("F", 1.0), ("B", -1.0)):
            pts = []
            for j in range(5):
                y_p = -half_len + (2.0 * half_len * j / 4.0)
                rf = math.hypot(px, y_p) / R_WOOD
                z_p = (0.017 * (1.0 - 0.55 * rf * rf) + 0.0055) if sign_z > 0 else (-0.0105 + 0.004 * (1.0 - rf * rf))
                pts.append(Vector((px, y_p, z_p)))
            local_parts.append(make_tube(f"BucklerGroove_{face_tag}_{i}", pts, [0.0024]*len(pts), mats["buckler_groove"], sides=4))

    # 3) Thick weathered iron outer rim ring
    bm_rim = bmesh.new()
    rim_prof = [
        (R_WOOD - 0.004,  0.014),
        (R_WOOD + 0.002,  0.020),
        (R_OUT  - 0.003,  0.018),
        (R_OUT,           0.003),
        (R_OUT  - 0.003, -0.013),
        (R_WOOD - 0.004, -0.013),
    ]
    rim_rings = [
        [bm_rim.verts.new(Vector((math.cos(2*math.pi*k/SEGS)*r, math.sin(2*math.pi*k/SEGS)*r, z))) for r, z in rim_prof]
        for k in range(SEGS)
    ]
    for k in range(SEGS):
        kn = (k + 1) % SEGS
        for p_i in range(len(rim_prof)):
            p_n = (p_i + 1) % len(rim_prof)
            bm_rim.faces.new((rim_rings[k][p_i], rim_rings[kn][p_i], rim_rings[kn][p_n], rim_rings[k][p_n]))
    local_parts.append(finish_mesh("BucklerRim", bm_rim, mats["buckler_rim"], smooth=True))

    # 4) Four large iron dome rivets at 12, 3, 6, 9 o'clock
    r_riv = 0.5 * (R_WOOD + R_OUT)
    for idx, ang in enumerate((0.0, 0.5*math.pi, math.pi, 1.5*math.pi)):
        rx, ry = math.cos(ang) * r_riv, math.sin(ang) * r_riv
        local_parts.append(make_ellipsoid(f"BucklerRivet_{idx}", Vector((rx, ry, 0.020)), (0.0128, 0.0128, 0.0092), mats["buckler_rivet"], 8, 5))

    # 5) Central iron bezel ring
    bm_bez = bmesh.new()
    bez_prof = [(0.042, 0.022), (0.047, 0.033), (0.058, 0.032), (0.062, 0.020)]
    b_segs = 16
    bz_rings = [
        [bm_bez.verts.new(Vector((math.cos(2*math.pi*k/b_segs)*r, math.sin(2*math.pi*k/b_segs)*r, z))) for r, z in bez_prof]
        for k in range(b_segs)
    ]
    for k in range(b_segs):
        kn = (k + 1) % b_segs
        for p_i in range(len(bez_prof)):
            p_n = (p_i + 1) % len(bez_prof)
            bm_bez.faces.new((bz_rings[k][p_i], bz_rings[kn][p_i], bz_rings[kn][p_n], bz_rings[k][p_n]))
    local_parts.append(finish_mesh("BucklerBezel", bm_bez, mats["buckler_rim"], smooth=True))

    # 6) Four faceted diamond compass metal studs at 12, 3, 6, 9 o'clock
    for idx, ang in enumerate((0.0, 0.5*math.pi, math.pi, 1.5*math.pi)):
        bm_s = bmesh.new()
        v_in  = bm_s.verts.new(Vector((0.045,  0.000, 0.027)))
        v_l   = bm_s.verts.new(Vector((0.061,  0.018, 0.024)))
        v_out = bm_s.verts.new(Vector((0.089,  0.000, 0.021)))
        v_r   = bm_s.verts.new(Vector((0.061, -0.018, 0.024)))
        v_top = bm_s.verts.new(Vector((0.063,  0.000, 0.041)))
        bm_s.faces.new((v_in, v_l, v_top))
        bm_s.faces.new((v_l, v_out, v_top))
        bm_s.faces.new((v_out, v_r, v_top))
        bm_s.faces.new((v_r, v_in, v_top))
        bm_s.faces.new((v_in, v_r, v_out, v_l))
        bmesh.ops.transform(bm_s, matrix=Matrix.Rotation(ang, 4, "Z"), verts=bm_s.verts)
        local_parts.append(finish_mesh(f"BucklerStud_{idx}", bm_s, mats["buckler_rivet"], smooth=False))

    # 7) Luminous Pale Aquamarine Faceted Central Gemstone Boss (2-tone crystal!)
    bm_gem = bmesh.new()
    g_segs = 8
    g_r0 = [bm_gem.verts.new(Vector((math.cos(2*math.pi*k/g_segs)*0.044, math.sin(2*math.pi*k/g_segs)*0.044, 0.022))) for k in range(g_segs)]
    g_r1 = [bm_gem.verts.new(Vector((math.cos(2*math.pi*(k+0.5)/g_segs)*0.036, math.sin(2*math.pi*(k+0.5)/g_segs)*0.036, 0.037))) for k in range(g_segs)]
    g_r2 = [bm_gem.verts.new(Vector((math.cos(2*math.pi*k/g_segs)*0.021, math.sin(2*math.pi*k/g_segs)*0.021, 0.045))) for k in range(g_segs)]
    for k in range(g_segs):
        kn = (k + 1) % g_segs
        bm_gem.faces.new((g_r0[k], g_r0[kn], g_r1[k]))
        bm_gem.faces.new((g_r0[kn], g_r1[kn], g_r1[k]))
        bm_gem.faces.new((g_r1[k], g_r1[kn], g_r2[kn]))
        bm_gem.faces.new((g_r1[k], g_r2[kn], g_r2[k]))
    local_parts.append(finish_mesh("BucklerBossGem", bm_gem, mats["buckler_boss"], smooth=False))

    bm_gt = bmesh.new()
    gt_r = [bm_gt.verts.new(Vector((math.cos(2*math.pi*k/g_segs)*0.021, math.sin(2*math.pi*k/g_segs)*0.021, 0.0452))) for k in range(g_segs)]
    gt_c = bm_gt.verts.new(Vector((0, 0, BUCKLER_BOSS_PEAK)))
    for k in range(g_segs):
        bm_gt.faces.new((gt_r[k], gt_r[(k + 1) % g_segs], gt_c))
    local_parts.append(finish_mesh("BucklerBossTable", bm_gt, mats["buckler_boss_hi"], smooth=False))

    # 8) Rear iron handle & bolted mounting brackets (at z_loc = -BUCKLER_GRIP_DEPTH)
    for idx, y_br in enumerate((-0.068, 0.068)):
        local_parts.append(make_box(f"BucklerBracket_{idx}", Vector((0.0, y_br, -0.016)), (0.046, 0.024, 0.010), mats["buckler_rim"]))
    gd = BUCKLER_GRIP_DEPTH
    handle_pts = [
        Vector((0.0, -0.068, -0.016)),
        Vector((0.0, -0.066, -(gd - 0.004))),
        Vector((0.0, -0.048, -gd)),
        Vector((0.0,  0.000, -gd)),
        Vector((0.0,  0.048, -gd)),
        Vector((0.0,  0.066, -(gd - 0.004))),
        Vector((0.0,  0.068, -0.016)),
    ]
    local_parts.append(make_tube("BucklerHandle", handle_pts, [0.011, 0.011, 0.013, 0.014, 0.013, 0.011, 0.011], mats["buckler_rim"], sides=7))

    # Join all buckler parts into one static multi-material mesh object "LeafBuckler"
    bpy.ops.object.select_all(action="DESELECT")
    for p in local_parts:
        p.select_set(True)
    buckler = local_parts[0]
    bpy.context.view_layer.objects.active = buckler
    bpy.ops.object.join()
    buckler.name = "LeafBuckler"
    buckler.data.name = "LeafBucklerMesh"

    # Orient into standalone held-props.md convention:
    #   Rx(-90 deg): front +Z_loc -> +Y_blender (-Z_gltf), rear handle -Z_loc -> -Y_blender (+Z_gltf),
    #   vertical planks/handle Y_loc -> Z_blender (+Y_gltf), then lift so bottom rim sits strictly at Z = 0!
    prop_xf = Matrix.Translation(Vector((0.0, 0.0, R_OUT))) @ Matrix.Rotation(-0.5 * math.pi, 4, "X")
    buckler.data.transform(prop_xf)
    buckler.data.update()

    # Exact bottom grounding to z = 0.0000 in Blender (= y = 0.0000 in glTF)
    lo_b, hi_b = world_bbox_of(buckler)
    dz = -lo_b.z
    if abs(dz) > 1e-7:
        buckler.data.transform(Matrix.Translation(Vector((0.0, 0.0, dz))))
        buckler.data.update()
        lo_b, hi_b = world_bbox_of(buckler)

    center_y_gltf = R_OUT + dz
    height = hi_b.z - lo_b.z
    radius = 0.5 * (hi_b.x - lo_b.x)
    # glTF coordinates from Blender (x, y, z) -> (x, z, -y):
    #   grip in Blender = (0, -BUCKLER_GRIP_DEPTH, center_y_gltf) -> glTF [0, center_y_gltf, +BUCKLER_GRIP_DEPTH]
    #   tip  in Blender = (0, +BUCKLER_BOSS_PEAK,  center_y_gltf) -> glTF [0, center_y_gltf, -BUCKLER_BOSS_PEAK]
    metrics = {
        "grip": [0.0, round(center_y_gltf, 4), round(BUCKLER_GRIP_DEPTH, 4)],
        "tip": [0.0, round(center_y_gltf, 4), round(-BUCKLER_BOSS_PEAK, 4)],
        "height": round(height, 4),
        "radius": round(radius, 4),
        "tris": count_triangles(buckler),
        "center_z_blender": center_y_gltf,
    }
    return buckler, metrics


# ---------------------------------------------------------------------------
# 6. Analytical Smooth Skinning (max 4 weights, normalized to 1.0)
# ---------------------------------------------------------------------------
def smoothstep(edge0: float, edge1: float, x: float) -> float:
    if edge1 == edge0:
        return 0.0 if x < edge0 else 1.0
    t = max(0.0, min(1.0, (x - edge0) / (edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)


def compute_weights(p: Vector, mode: str) -> dict[str, float]:
    if mode == "head":
        return {"mixamorig:Head": 1.0}
    if mode == "neck":
        t = smoothstep(1.298, 1.380, p.z)
        if p.z < 1.308:
            b = smoothstep(1.270, 1.308, p.z)
            return {"mixamorig:Spine2": 1.0 - b, "mixamorig:Neck": b}
        return {"mixamorig:Neck": 1.0 - t, "mixamorig:Head": t}
    if mode == "hips":
        return {"mixamorig:Hips": 1.0}
    if mode == "torso":
        z = p.z
        if z <= 0.905:
            return {"mixamorig:Hips": 1.0}
        if z <= 0.995:
            t = smoothstep(0.905, 0.995, z)
            return {"mixamorig:Hips": 1.0 - t, "mixamorig:Spine": t}
        if z <= 1.105:
            t = smoothstep(0.995, 1.105, z)
            return {"mixamorig:Spine": 1.0 - t, "mixamorig:Spine1": t}
        if z <= 1.225:
            t = smoothstep(1.105, 1.225, z)
            return {"mixamorig:Spine1": 1.0 - t, "mixamorig:Spine2": t}
        if z <= 1.315:
            return {"mixamorig:Spine2": 1.0}
        t = smoothstep(1.315, 1.348, z)
        return {"mixamorig:Spine2": 1.0 - t, "mixamorig:Neck": t}
    if mode.startswith("pauldron_upper_"):
        # Proud armor cap: anchored mainly to Shoulder/Spine2 so it never collapses flat when arms lower!
        sd = "Left" if mode.endswith("_L") else "Right"
        ax = abs(p.x)
        arm_w = 0.12 * smoothstep(0.16, 0.23, ax)
        sh_w = 0.72
        sp_w = max(0.16, 1.0 - arm_w - sh_w)
        return {f"mixamorig:{sd}Arm": arm_w, f"mixamorig:{sd}Shoulder": sh_w, "mixamorig:Spine2": sp_w}
    if mode.startswith("pauldron_lower_"):
        # Lower overlapping plate: follows arm ~38% so it fans out cleanly over the upper bicep!
        sd = "Left" if mode.endswith("_L") else "Right"
        ax = abs(p.x)
        arm_w = 0.25 + 0.22 * smoothstep(0.16, 0.27, ax)
        return {f"mixamorig:{sd}Arm": arm_w, f"mixamorig:{sd}Shoulder": 1.0 - arm_w}
    if mode.startswith("arm_"):
        sd = "Left" if mode.endswith("_L") else "Right"
        ax = abs(p.x)
        if ax < 0.145:
            t = smoothstep(0.110, 0.145, ax)
            return {"mixamorig:Spine2": (1.0 - t) * 0.55, f"mixamorig:{sd}Shoulder": (1.0 - t) * 0.45 + t * 0.60, f"mixamorig:{sd}Arm": t * 0.40}
        if ax < 0.200:
            t = smoothstep(0.145, 0.200, ax)
            return {f"mixamorig:{sd}Shoulder": (1.0 - t) * 0.60, f"mixamorig:{sd}Arm": 0.40 + t * 0.60}
        if ax < 0.365:
            return {f"mixamorig:{sd}Arm": 1.0}
        if ax < 0.445:
            t = smoothstep(0.365, 0.445, ax)
            return {f"mixamorig:{sd}Arm": 1.0 - t, f"mixamorig:{sd}ForeArm": t}
        return {f"mixamorig:{sd}ForeArm": 1.0}
    if mode.startswith("forearm_"):
        sd = "Left" if mode.endswith("_L") else "Right"
        ax = abs(p.x)
        if ax > 0.615:
            t = smoothstep(0.615, 0.645, ax) * 0.20
            return {f"mixamorig:{sd}ForeArm": 1.0 - t, f"mixamorig:{sd}Hand": t}
        return {f"mixamorig:{sd}ForeArm": 1.0}
    if mode.startswith("hand_"):
        sd = "Left" if mode.endswith("_L") else "Right"
        return {f"mixamorig:{sd}Hand": 1.0}
    if mode.startswith("leg_"):
        sd = "Left" if mode.endswith("_L") else "Right"
        z = p.z
        if z > 0.785:
            t = smoothstep(0.785, 0.850, z)
            return {f"mixamorig:{sd}UpLeg": 1.0 - t * 0.5, "mixamorig:Hips": t * 0.5}
        if z > 0.495:
            return {f"mixamorig:{sd}UpLeg": 1.0}
        if z > 0.415:
            t = smoothstep(0.415, 0.495, z)
            return {f"mixamorig:{sd}UpLeg": t, f"mixamorig:{sd}Leg": 1.0 - t}
        if z > 0.110:
            return {f"mixamorig:{sd}Leg": 1.0}
        t = smoothstep(0.060, 0.110, z)
        return {f"mixamorig:{sd}Leg": t, f"mixamorig:{sd}Foot": 1.0 - t}
    if mode.startswith("foot_"):
        sd = "Left" if mode.endswith("_L") else "Right"
        if p.y < -0.095:
            t = smoothstep(-0.095, -0.130, p.y)
            return {f"mixamorig:{sd}Foot": 1.0 - t, f"mixamorig:{sd}ToeBase": t}
        return {f"mixamorig:{sd}Foot": 1.0}
    return {"mixamorig:Hips": 1.0}


def apply_skinning_and_join(
    arm_obj: bpy.types.Object,
    tagged_objs: list[tuple[bpy.types.Object, str]],
) -> bpy.types.Object:
    all_bone_names = [b[0] for b in BONE_DEFS]

    for obj, mode in tagged_objs:
        vg_map: dict[str, bpy.types.VertexGroup] = {}
        for v in obj.data.vertices:
            weights = compute_weights(v.co, mode)
            items = sorted(((k, w) for k, w in weights.items() if w > 1e-5), key=lambda kv: -kv[1])[:4]
            total = sum(w for _, w in items) or 1.0
            for bname, w in items:
                vg = vg_map.get(bname)
                if vg is None:
                    vg = obj.vertex_groups.new(name=bname)
                    vg_map[bname] = vg
                vg.add([v.index], w / total, "REPLACE")

    bpy.ops.object.select_all(action="DESELECT")
    for obj, _ in tagged_objs:
        obj.select_set(True)
    master = tagged_objs[0][0]
    bpy.context.view_layer.objects.active = master
    bpy.ops.object.join()
    master.name = "Leaf"
    master.data.name = "LeafMesh"

    for bname in all_bone_names:
        if bname not in master.vertex_groups:
            master.vertex_groups.new(name=bname)

    master.parent = arm_obj
    mod = master.modifiers.new(name="Armature", type="ARMATURE")
    mod.object = arm_obj
    return master


# ---------------------------------------------------------------------------
# 7. Exact Height Normalization (soles at Z=0, hair crown at Z=1.650 m)
# ---------------------------------------------------------------------------
def world_bbox_of(obj: bpy.types.Object) -> tuple[Vector, Vector]:
    deps = bpy.context.evaluated_depsgraph_get()
    eo = obj.evaluated_get(deps)
    me = eo.to_mesh()
    lo = Vector((float("inf"), float("inf"), float("inf")))
    hi = Vector((float("-inf"), float("-inf"), float("-inf")))
    for v in me.vertices:
        p = eo.matrix_world @ v.co
        lo.x, lo.y, lo.z = min(lo.x, p.x), min(lo.y, p.y), min(lo.z, p.z)
        hi.x, hi.y, hi.z = max(hi.x, p.x), max(hi.y, p.y), max(hi.z, p.z)
    eo.to_mesh_clear()
    return lo, hi


def normalize_to_height(arm_obj: bpy.types.Object, mesh_obj: bpy.types.Object, height: float) -> None:
    lo, hi = world_bbox_of(mesh_obj)
    cur_h = hi.z - lo.z
    scale = height / cur_h
    dz = -lo.z

    for v in mesh_obj.data.vertices:
        v.co.z += dz
        v.co *= scale
    mesh_obj.data.update()

    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")
    for eb in arm_obj.data.edit_bones:
        eb.head = Vector((eb.head.x * scale, eb.head.y * scale, (eb.head.z + dz) * scale))
        eb.tail = Vector((eb.tail.x * scale, eb.tail.y * scale, (eb.tail.z + dz) * scale))
    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.context.view_layer.update()


# ---------------------------------------------------------------------------
# 8. Natural Standing Pose for Renders (analytical 2-bone IK holding buckler at ribs!)
# ---------------------------------------------------------------------------
def set_bone_world_rotation(
    arm_obj: bpy.types.Object,
    bone_name: str,
    target_world_rot: Matrix,
) -> None:
    pb = arm_obj.pose.bones[bone_name]
    pb.rotation_mode = "QUATERNION"
    bpy.context.view_layer.update()
    cur_m = pb.matrix.to_3x3()
    base_m = cur_m @ pb.rotation_quaternion.to_matrix().inverted()
    local_m = base_m.inverted() @ target_world_rot
    pb.rotation_quaternion = local_m.to_quaternion()
    bpy.context.view_layer.update()


def solve_two_bone_ik(
    shoulder: Vector,
    target: Vector,
    l1: float,
    l2: float,
    pole_hint: Vector,
) -> Vector:
    to_t = target - shoulder
    d = max(1e-4, min(l1 + l2 - 1e-4, to_t.length))
    u = to_t.normalized()
    cos_a = max(-1.0, min(1.0, (l1 * l1 + d * d - l2 * l2) / (2.0 * l1 * d)))
    a = l1 * cos_a
    h = math.sqrt(max(0.0, l1 * l1 - a * a))
    pv = pole_hint - u * pole_hint.dot(u)
    if pv.length < 1e-5:
        pv = Vector((0, 1, 0))
    pv.normalize()
    return shoulder + u * a + pv * h


def apply_render_pose(
    arm_obj: bpy.types.Object,
    buckler_obj: bpy.types.Object | None = None,
    buckler_center_z: float = BUCKLER_RADIUS,
) -> None:
    bpy.context.view_layer.objects.active = arm_obj
    arm_obj.data.pose_position = "POSE"
    for pb in arm_obj.pose.bones:
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = Quaternion((1, 0, 0, 0))
        pb.location = Vector((0, 0, 0))
    bpy.context.view_layer.update()

    def rest_rot(name: str) -> Matrix:
        return arm_obj.data.bones[name].matrix_local.to_3x3()

    def pose_bone_to_dir(name: str, new_dir: Vector, twist_rad: float = 0.0) -> None:
        b = arm_obj.data.bones[name]
        old_dir = (b.tail_local - b.head_local).normalized()
        q = old_dir.rotation_difference(new_dir.normalized())
        twist = Quaternion(new_dir.normalized(), twist_rad)
        set_bone_world_rotation(arm_obj, name, (twist @ q).to_matrix() @ rest_rot(name))

    # --- Left arm: relaxed natural agile hang clearing gambeson skirt cleanly ---
    pose_bone_to_dir("mixamorig:LeftShoulder", Vector((1.0, 0.02, -0.07)))
    pose_bone_to_dir("mixamorig:LeftArm",      Vector((0.23, 0.05, -0.972)), twist_rad=0.10)
    pose_bone_to_dir("mixamorig:LeftForeArm",  Vector((0.06, -0.22, -0.974)), twist_rad=0.05)
    pose_bone_to_dir("mixamorig:LeftHand",     Vector((0.00, -0.18, -0.984)), twist_rad=0.0)

    # --- Right arm: analytical 2-bone IK holding round buckler close to right ribs! ---
    pose_bone_to_dir("mixamorig:RightShoulder", Vector((-1.0, -0.02, -0.06)))
    bpy.context.view_layer.update()

    pb_rarm = arm_obj.pose.bones["mixamorig:RightArm"]
    pb_rfore = arm_obj.pose.bones["mixamorig:RightForeArm"]
    pb_rhand = arm_obj.pose.bones["mixamorig:RightHand"]
    l1 = (arm_obj.data.bones["mixamorig:RightArm"].tail_local - arm_obj.data.bones["mixamorig:RightArm"].head_local).length
    l2 = (arm_obj.data.bones["mixamorig:RightForeArm"].tail_local - arm_obj.data.bones["mixamorig:RightForeArm"].head_local).length

    sh_pos = pb_rarm.head.copy()
    # Buckler front face normal points front-right (-0.48, -0.875, 0.03), 12 o'clock straight up!
    n_buckler = Vector((-0.48, -0.875, 0.03)).normalized()
    up_buckler = Vector((0.0, 0.0, 1.0))
    up_buckler = (up_buckler - n_buckler * up_buckler.dot(n_buckler)).normalized()
    y_new = -up_buckler
    z_new = n_buckler
    x_new = y_new.cross(z_new).normalized()
    R_hand_delta = Matrix((
        (x_new.x, y_new.x, z_new.x),
        (x_new.y, y_new.y, z_new.y),
        (x_new.z, y_new.z, z_new.z),
    ))

    rhand_head_rest = arm_obj.data.bones["mixamorig:RightHand"].head_local
    s_norm = rhand_head_rest.z / 1.275
    rel_grip = Vector((-0.057 * s_norm, 0.0, -0.024 * s_norm))
    rel_buckler = Vector((-0.057 * s_norm, 0.0, (BUCKLER_GRIP_DEPTH - 0.024) * s_norm))

    # Position buckler close to right ribs while giving right fist crisp clearance outside waist belt!
    desired_buckler_ctr = Vector((-0.216, -0.165, 0.988))
    wrist_target = desired_buckler_ctr - (R_hand_delta @ rel_buckler)

    elbow_pos = solve_two_bone_ik(sh_pos, wrist_target, l1, l2, pole_hint=Vector((-0.65, 0.72, -0.22)))
    pose_bone_to_dir("mixamorig:RightArm", elbow_pos - sh_pos, twist_rad=0.12)
    bpy.context.view_layer.update()
    elbow_actual = pb_rfore.head.copy()
    pose_bone_to_dir("mixamorig:RightForeArm", wrist_target - elbow_actual, twist_rad=-0.22)
    bpy.context.view_layer.update()
    set_bone_world_rotation(arm_obj, "mixamorig:RightHand", R_hand_delta @ rest_rot("mixamorig:RightHand"))
    bpy.context.view_layer.update()

    # Place standalone buckler cleanly into Leaf's posed right fist for the 6 studio approval renders!
    if buckler_obj is not None:
        # In standalone prop space: +Y is front boss normal, +Z is 12 o'clock up, +X = +Y x +Z!
        x_prop = n_buckler.cross(up_buckler).normalized()
        R_prop = Matrix((
            (x_prop.x, n_buckler.x, up_buckler.x),
            (x_prop.y, n_buckler.y, up_buckler.y),
            (x_prop.z, n_buckler.z, up_buckler.z),
        ))
        posed_grip_world = pb_rhand.head + (R_hand_delta @ rel_grip)
        handle_local = Vector((0.0, -BUCKLER_GRIP_DEPTH, buckler_center_z))
        loc = posed_grip_world - (R_prop @ handle_local)
        M = R_prop.to_4x4()
        M.translation = loc
        buckler_obj.matrix_world = M
        bpy.context.view_layer.update()


# ---------------------------------------------------------------------------
# 9. Scene Lighting, Standard View Transform, Flat #6b7280 Backdrop & Cameras
# ---------------------------------------------------------------------------
def setup_render_scene(samples: int = 48) -> bpy.types.Scene:
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 4
    scene.cycles.diffuse_bounces = 2
    scene.cycles.glossy_bounces = 2
    scene.cycles.transparent_max_bounces = 2

    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0.0
    scene.view_settings.gamma = 1.0

    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"

    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    if not getattr(world, "node_tree", None):
        world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()

    out_node = nt.nodes.new("ShaderNodeOutputWorld")
    mix_node = nt.nodes.new("ShaderNodeMixShader")
    lp_node = nt.nodes.new("ShaderNodeLightPath")
    bg_cam = nt.nodes.new("ShaderNodeBackground")
    bg_fill = nt.nodes.new("ShaderNodeBackground")

    bg_cam.inputs["Color"].default_value = (
        srgb_channel_to_linear(BACKDROP_HEX[0] / 255.0),
        srgb_channel_to_linear(BACKDROP_HEX[1] / 255.0),
        srgb_channel_to_linear(BACKDROP_HEX[2] / 255.0),
        1.0,
    )
    bg_cam.inputs["Strength"].default_value = 1.0

    bg_fill.inputs["Color"].default_value = (0.74, 0.76, 0.80, 1.0)
    bg_fill.inputs["Strength"].default_value = 0.65

    nt.links.new(lp_node.outputs["Is Camera Ray"], mix_node.inputs["Fac"])
    nt.links.new(bg_fill.outputs["Background"], mix_node.inputs[1])
    nt.links.new(bg_cam.outputs["Background"], mix_node.inputs[2])
    nt.links.new(mix_node.outputs["Shader"], out_node.inputs["Surface"])

    # One Sun from front-left at 45 degrees + soft fill
    sun_data = bpy.data.lights.new(name="KeySun", type="SUN")
    sun_data.energy = 2.4
    sun_data.angle = math.radians(8.0)
    sun_data.color = (1.0, 0.985, 0.96)
    sun_obj = bpy.data.objects.new(name="KeySun", object_data=sun_data)
    bpy.context.collection.objects.link(sun_obj)
    sun_dir = (Vector((0, 0, 0)) - Vector((-1.0, -1.0, 1.0))).normalized()
    sun_obj.rotation_euler = sun_dir.to_track_quat("-Z", "Y").to_euler()

    fill_data = bpy.data.lights.new(name="SoftFill", type="SUN")
    fill_data.energy = 0.68
    fill_data.angle = math.radians(35.0)
    fill_data.color = (0.94, 0.96, 1.0)
    fill_obj = bpy.data.objects.new(name="SoftFill", object_data=fill_data)
    bpy.context.collection.objects.link(fill_obj)
    fill_dir = (Vector((0, 0, 0)) - Vector((1.0, 0.85, 0.65))).normalized()
    fill_obj.rotation_euler = fill_dir.to_track_quat("-Z", "Y").to_euler()

    return scene


def aim_camera(cam_obj: bpy.types.Object, loc: Vector, target: Vector) -> None:
    cam_obj.location = loc
    direction = (target - loc).normalized()
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def render_views(scene: bpy.types.Scene, out_dir: Path) -> None:
    cam_data = bpy.data.cameras.new("RenderCam")
    cam_obj = bpy.data.objects.new("RenderCam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    z_mid = 1.02
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = 2.3
    cam_data.sensor_fit = "AUTO"
    scene.render.resolution_x = 1024
    scene.render.resolution_y = 1536
    scene.render.resolution_percentage = 100

    ortho_shots = [
        ("front.png",        Vector(( 0.00, -4.00, z_mid)), Vector((0.0, 0.0, z_mid))),
        ("threequarter.png", Vector(( 2.83, -2.83, z_mid)), Vector((0.0, 0.0, z_mid))),
        ("side.png",         Vector(( 4.00,  0.00, z_mid)), Vector((0.0, 0.0, z_mid))),
        ("back.png",         Vector(( 0.00,  4.00, z_mid)), Vector((0.0, 0.0, z_mid))),
    ]
    for fn, loc, tgt in ortho_shots:
        aim_camera(cam_obj, loc, tgt)
        scene.render.filepath = str(out_dir / fn)
        bpy.ops.render.render(write_still=True)
        print(f"[render] wrote {fn}", flush=True)

    # head.png: 1024x1024 close-up
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = 0.56
    scene.render.resolution_x = 1024
    scene.render.resolution_y = 1024
    aim_camera(cam_obj, Vector((0.0, -2.5, 1.44)), Vector((0.0, 0.0, 1.44)))
    scene.render.filepath = str(out_dir / "head.png")
    bpy.ops.render.render(write_still=True)
    print("[render] wrote head.png", flush=True)

    # far.png: 1280x720, whole figure ~90 px tall
    cam_data.type = "PERSP"
    cam_data.lens = 50.0
    cam_data.sensor_width = 36.0
    cam_data.sensor_fit = "HORIZONTAL"
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    dist = 32.6
    ang = math.radians(22.0)
    aim_camera(cam_obj, Vector((math.sin(ang) * dist, -math.cos(ang) * dist, 1.5)), Vector((0.0, 0.0, 0.85)))
    scene.render.filepath = str(out_dir / "far.png")
    bpy.ops.render.render(write_still=True)
    print("[render] wrote far.png", flush=True)


# ---------------------------------------------------------------------------
# 10. Main Build, Verification, GLB / .blend Export & Renders
# ---------------------------------------------------------------------------
def count_triangles(mesh_obj: bpy.types.Object) -> int:
    me = mesh_obj.data
    me.calc_loop_triangles()
    return len(me.loop_triangles)


def export_glb(arm_obj: bpy.types.Object, mesh_obj: bpy.types.Object, glb_path: Path) -> None:
    arm_obj.data.pose_position = "REST"
    bpy.context.view_layer.update()

    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.select_set(True)
    mesh_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj

    desired_kwargs = {
        "filepath": str(glb_path),
        "use_selection": True,
        "export_format": "GLB",
        "export_yup": True,
        "export_texcoords": False,
        "export_normals": True,
        "export_materials": "EXPORT",
        "export_skins": True,
        "export_all_influences": False,
        "export_def_bones": False,
        "export_animations": False,
    }
    valid_keys = set(bpy.ops.export_scene.gltf.get_rna_type().properties.keys())
    filtered = {k: v for k, v in desired_kwargs.items() if k in valid_keys}
    bpy.ops.export_scene.gltf(**filtered)
    print(f"[export] wrote {glb_path} ({glb_path.stat().st_size / 1e3:.1f} KB)", flush=True)


def export_static_prop_glb(prop_obj: bpy.types.Object, glb_path: Path) -> None:
    """Export standalone static held-prop GLB (metres, Y-up, no armature, no skin weights)."""
    bpy.ops.object.select_all(action="DESELECT")
    prop_obj.select_set(True)
    bpy.context.view_layer.objects.active = prop_obj
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    desired_kwargs = {
        "filepath": str(glb_path),
        "use_selection": True,
        "export_format": "GLB",
        "export_yup": True,
        "export_texcoords": False,
        "export_normals": True,
        "export_materials": "EXPORT",
        "export_skins": False,
        "export_animations": False,
    }
    valid_keys = set(bpy.ops.export_scene.gltf.get_rna_type().properties.keys())
    filtered = {k: v for k, v in desired_kwargs.items() if k in valid_keys}
    bpy.ops.export_scene.gltf(**filtered)
    print(f"[export] wrote {glb_path} ({glb_path.stat().st_size / 1e3:.1f} KB)", flush=True)


def main() -> None:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else sys.argv[1:]
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True, help="Output directory for .glb, .blend and PNG renders")
    ap.add_argument("--samples", type=int, default=48, help="Cycles samples per render")
    ap.add_argument("--skip-renders", action="store_true", help="Only build and export GLB/.blend")
    args = ap.parse_args(argv)

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    mats = build_materials()
    arm_obj = create_armature()

    # 1) Build bare-handed Leaf character (no buckler baked into character mesh!)
    tagged: list[tuple[bpy.types.Object, str]] = []
    tagged.extend(build_head_and_hair(mats))
    tagged.extend(build_torso_and_armor(mats))
    tagged.extend(build_arms(mats))
    tagged.extend(build_legs_and_boots(mats))

    mesh_obj = apply_skinning_and_join(arm_obj, tagged)
    normalize_to_height(arm_obj, mesh_obj, TARGET_HEIGHT)

    char_tris = count_triangles(mesh_obj)
    lo_t, hi_t = world_bbox_of(mesh_obj)
    print(
        f"[check] Bare-handed Leaf T-pose: tris={char_tris} (limit {MAX_TRIANGLES}) | "
        f"bones={len(arm_obj.data.bones)} | height={hi_t.z - lo_t.z:.4f}m | soles_z={lo_t.z:.4f}m | "
        f"x=[{lo_t.x:.3f},{hi_t.x:.3f}] y=[{lo_t.y:.3f},{hi_t.y:.3f}]",
        flush=True,
    )
    if char_tris > MAX_TRIANGLES:
        raise RuntimeError(f"Character triangle count {char_tris} exceeds limit {MAX_TRIANGLES}")

    # Export bare-handed T-pose character GLB
    export_glb(arm_obj, mesh_obj, out_dir / "leaf.glb")

    # 2) Build & export standalone round oak buckler prop GLB (per held-props.md)
    buckler_obj, b_metrics = build_standalone_buckler(mats)
    total_tris = char_tris + int(b_metrics["tris"])
    lo_b, hi_b = world_bbox_of(buckler_obj)
    print(
        f"[check] Standalone Buckler: tris={b_metrics['tris']} (combined={total_tris}) | "
        f"height={b_metrics['height']:.4f}m | radius={b_metrics['radius']:.4f}m | "
        f"grip={b_metrics['grip']} | tip={b_metrics['tip']} | "
        f"bl_bbox=([{lo_b.x:.4f},{hi_b.x:.4f}], [{lo_b.y:.4f},{hi_b.y:.4f}], [{lo_b.z:.4f},{hi_b.z:.4f}])",
        flush=True,
    )
    if total_tris > MAX_TRIANGLES:
        raise RuntimeError(f"Combined triangle count {total_tris} exceeds limit {MAX_TRIANGLES}")

    export_static_prop_glb(buckler_obj, out_dir / "leaf-buckler.glb")

    # 3) Pose Leaf + place buckler in his posed right hand for .blend & all 6 approval renders
    apply_render_pose(arm_obj, buckler_obj=buckler_obj, buckler_center_z=float(b_metrics["center_z_blender"]))
    lo_p, hi_p = world_bbox_of(mesh_obj)
    print(
        f"[check] Posed Leaf: height={hi_p.z - lo_p.z:.4f}m | soles_z={lo_p.z:.4f}m | "
        f"x=[{lo_p.x:.3f},{hi_p.x:.3f}] y=[{lo_p.y:.3f},{hi_p.y:.3f}]",
        flush=True,
    )

    scene = setup_render_scene(samples=args.samples)
    bpy.ops.wm.save_as_mainfile(filepath=str(out_dir / "leaf.blend"))
    print(f"[export] wrote {out_dir / 'leaf.blend'}", flush=True)

    if not args.skip_renders:
        render_views(scene, out_dir)


if __name__ == "__main__":
    main()
