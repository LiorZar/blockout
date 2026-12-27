#!/usr/bin/env python3
"""Procedural Blender mannequin builder + studio renderer for Rock (practice_kite).

Builds a stylized 2.00 m mannequin of Rock (TLP Scene 5) in a Mixamo T-pose
(`mixamorig:*` skeleton, basic skin weights, <= 20,000 triangles, flat sampled
colors, no image textures), exports `rock.glb` in T-pose for Blockout's mocap
loader, poses Rock into his iconic standing guard pose holding his giant
pointed oak kite shield, saves `rock.blend`, and renders all required views.

Coordinate convention:
- Blender scene is Z-up, metres, origin on the ground (soles at Z=0).
- Character faces -Y in Blender (anatomical Left at +X, Right at -X).
- glTF export (`export_yup=True`) maps Blender (+X, +Y, +Z) -> glTF (+X, +Z, -Y),
  so the GLB is Y-up facing +Z, which Blockout's mocap loader (`extract.ts`
  `fileToEntity` + `body.ts` `wrapper.rotation.y = Math.PI`) rotates 180 deg
  around Y to face -Z in Blockout entity space with LeftArm at -X and RightArm at +X.
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import bpy
import bmesh
from mathutils import Euler, Matrix, Quaternion, Vector


# ---------------------------------------------------------------------------
# Color utilities (sRGB hex -> linear RGBA for Blender Standard view transform)
# ---------------------------------------------------------------------------

def srgb_ch_to_linear(c: float) -> float:
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear(hx: str) -> tuple[float, float, float, float]:
    hx = hx.lstrip("#")
    r = int(hx[0:2], 16) / 255.0
    g = int(hx[2:4], 16) / 255.0
    b = int(hx[4:6], 16) / 255.0
    return (srgb_ch_to_linear(r), srgb_ch_to_linear(g), srgb_ch_to_linear(b), 1.0)


# Sampled flat colors from Rock practice_kite studio views
PALETTE = {
    "skin": ("#dc9061", 0.62, 0.0, 0.0),
    "lips": ("#cf7d58", 0.56, 0.0, 0.0),
    "hair": ("#221712", 0.78, 0.0, 0.0),
    "brow": ("#1b110d", 0.72, 0.0, 0.0),
    "sclera": ("#f3efe9", 0.25, 0.0, 0.0),
    "iris": ("#4c260d", 0.20, 0.0, 0.0),
    "pupil": ("#110905", 0.14, 0.0, 0.0),
    "lash": ("#23150f", 0.62, 0.0, 0.0),
    "mouth_dark": ("#351512", 0.88, 0.0, 0.0),
    "teeth": ("#faf8f3", 0.24, 0.0, 0.0),
    "gambeson": ("#3d4830", 0.84, 0.0, 0.0),
    "gambeson_trim": ("#b0a38b", 0.80, 0.0, 0.0),
    "pauldron": ("#814f36", 0.62, 0.0, 0.0),
    "leather_dark": ("#633a26", 0.62, 0.0, 0.0),
    "trousers": ("#c59566", 0.85, 0.0, 0.0),
    "boot_leather": ("#653c27", 0.60, 0.0, 0.0),
    "boot_cuff": ("#74472e", 0.62, 0.0, 0.0),
    "boot_sole": ("#3a2115", 0.78, 0.0, 0.0),
    "brass": ("#be9550", 0.44, 0.25, 0.0),
    "shield_oak": ("#ac6834", 0.74, 0.0, 0.0),
    "shield_oak_back": ("#865028", 0.76, 0.0, 0.0),
    "shield_iron": ("#76706a", 0.48, 0.25, 0.0),
    "shield_rivet": ("#928b84", 0.45, 0.25, 0.0),
    "shield_aqua": ("#72cedc", 0.24, 0.05, 0.10),
    "shield_handle": ("#593422", 0.68, 0.0, 0.0),
}

MATERIALS: dict[str, bpy.types.Material] = {}


def build_materials() -> None:
    MATERIALS.clear()
    for name, (hx, rough, metal, emit_strength) in PALETTE.items():
        mat = bpy.data.materials.new(name=f"mat_{name}")
        mat.use_nodes = True
        bsdf = mat.node_tree.nodes.get("Principled BSDF")
        col = hex_to_linear(hx)
        bsdf.inputs["Base Color"].default_value = col
        bsdf.inputs["Roughness"].default_value = rough
        bsdf.inputs["Metallic"].default_value = metal
        if "Specular IOR Level" in bsdf.inputs:
            bsdf.inputs["Specular IOR Level"].default_value = 0.34 if metal == 0.0 else 0.50
        if emit_strength > 0.0 and "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = col
            bsdf.inputs["Emission Strength"].default_value = emit_strength
        MATERIALS[name] = mat


# ---------------------------------------------------------------------------
# BMesh helpers
# ---------------------------------------------------------------------------

def finalize_mesh(bm: bmesh.types.BMesh, name: str, mat_name: str | list[str], smooth: bool = True) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.polygons.foreach_set("use_smooth", [smooth] * len(me.polygons))
    me.update()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    if isinstance(mat_name, str):
        obj.data.materials.append(MATERIALS[mat_name])
    else:
        for mn in mat_name:
            obj.data.materials.append(MATERIALS[mn])
    return obj


def add_loft(
    bm: bmesh.types.BMesh,
    rings: list[list[Vector]],
    closed_u: bool = True,
    cap_start: bool = True,
    cap_end: bool = True,
    mat_idx: int = 0,
) -> list[list[bmesh.types.BMVert]]:
    bm_rings = [[bm.verts.new(p) for p in ring] for ring in rings]
    n = len(rings[0])
    for r in range(len(bm_rings) - 1):
        r0 = bm_rings[r]
        r1 = bm_rings[r + 1]
        lim = n if closed_u else n - 1
        for i in range(lim):
            j = (i + 1) % n
            try:
                f = bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
                f.material_index = mat_idx
            except ValueError:
                pass
    if cap_start and closed_u and n >= 3:
        c = sum((v.co for v in bm_rings[0]), Vector()) / n
        cv = bm.verts.new(c)
        r0 = bm_rings[0]
        for i in range(n):
            j = (i + 1) % n
            try:
                bm.faces.new((r0[j], r0[i], cv)).material_index = mat_idx
            except ValueError:
                pass
    if cap_end and closed_u and n >= 3:
        c = sum((v.co for v in bm_rings[-1]), Vector()) / n
        cv = bm.verts.new(c)
        r1 = bm_rings[-1]
        for i in range(n):
            j = (i + 1) % n
            try:
                bm.faces.new((r1[i], r1[j], cv)).material_index = mat_idx
            except ValueError:
                pass
    return bm_rings


def add_ellipsoid(
    bm: bmesh.types.BMesh,
    center: Vector,
    radii: tuple[float, float, float],
    rot: Euler | Matrix | None = None,
    u_seg: int = 14,
    v_seg: int = 8,
    mat_idx: int = 0,
) -> None:
    rx, ry, rz = radii
    rot_m = rot.to_matrix() if isinstance(rot, Euler) else (rot.to_3x3() if isinstance(rot, Matrix) else Matrix.Identity(3))
    rings = []
    for iv in range(1, v_seg):
        phi = -0.5 * math.pi + math.pi * (iv / v_seg)
        cp, sp = math.cos(phi), math.sin(phi)
        ring = []
        for iu in range(u_seg):
            th = 2.0 * math.pi * (iu / u_seg)
            p = Vector((rx * cp * math.cos(th), ry * cp * math.sin(th), rz * sp))
            ring.append(center + rot_m @ p)
        rings.append(ring)
    bm_rings = add_loft(bm, rings, closed_u=True, cap_start=False, cap_end=False, mat_idx=mat_idx)
    p_bot = bm.verts.new(center + rot_m @ Vector((0, 0, -rz)))
    p_top = bm.verts.new(center + rot_m @ Vector((0, 0, rz)))
    for iu in range(u_seg):
        ju = (iu + 1) % u_seg
        try:
            bm.faces.new((bm_rings[0][ju], bm_rings[0][iu], p_bot)).material_index = mat_idx
        except ValueError:
            pass
        try:
            bm.faces.new((bm_rings[-1][iu], bm_rings[-1][ju], p_top)).material_index = mat_idx
        except ValueError:
            pass


def add_tube(
    bm: bmesh.types.BMesh,
    pts: list[Vector],
    radii: list[float] | list[tuple[float, float]],
    n_seg: int = 8,
    cap_start: bool = True,
    cap_end: bool = True,
    mat_idx: int = 0,
    up_hint: Vector = Vector((0, 0, 1)),
) -> None:
    rings = []
    prev_b1: Vector | None = None
    for idx, p in enumerate(pts):
        if idx == 0:
            t = (pts[1] - pts[0]).normalized()
        elif idx == len(pts) - 1:
            t = (pts[-1] - pts[-2]).normalized()
        else:
            t = (pts[idx + 1] - pts[idx - 1]).normalized()
        if prev_b1 is None:
            hint = up_hint if abs(t.dot(up_hint)) < 0.90 else Vector((0, 1, 0))
            b1 = t.cross(hint).normalized()
        else:
            # Parallel transport to prevent tube twist artifacts!
            b1 = (prev_b1 - t * prev_b1.dot(t))
            if b1.length < 1e-5:
                hint = up_hint if abs(t.dot(up_hint)) < 0.90 else Vector((0, 1, 0))
                b1 = t.cross(hint).normalized()
            else:
                b1.normalize()
        prev_b1 = b1
        b2 = t.cross(b1).normalized()
        r = radii[idx]
        rx, ry = (r, r) if isinstance(r, (int, float)) else r
        ring = [p + b1 * (rx * math.cos(2.0 * math.pi * k / n_seg)) + b2 * (ry * math.sin(2.0 * math.pi * k / n_seg)) for k in range(n_seg)]
        rings.append(ring)
    add_loft(bm, rings, closed_u=True, cap_start=cap_start, cap_end=cap_end, mat_idx=mat_idx)


def add_box(
    bm: bmesh.types.BMesh,
    center: Vector,
    size: tuple[float, float, float],
    rot: Euler | Matrix | None = None,
    mat_idx: int = 0,
) -> None:
    hx, hy, hz = size[0] * 0.5, size[1] * 0.5, size[2] * 0.5
    rot_m = rot.to_matrix() if isinstance(rot, Euler) else (rot.to_3x3() if isinstance(rot, Matrix) else Matrix.Identity(3))
    corners = [
        Vector((-hx, -hy, -hz)), Vector((hx, -hy, -hz)), Vector((hx, hy, -hz)), Vector((-hx, hy, -hz)),
        Vector((-hx, -hy, hz)), Vector((hx, -hy, hz)), Vector((hx, hy, hz)), Vector((-hx, hy, hz)),
    ]
    vs = [bm.verts.new(center + rot_m @ c) for c in corners]
    for q in [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (2, 3, 7, 6), (1, 2, 6, 5), (3, 0, 4, 7)]:
        bm.faces.new([vs[i] for i in q]).material_index = mat_idx


def add_buckle_frame(
    bm: bmesh.types.BMesh,
    center: Vector,
    width: float,
    height: float,
    depth: float,
    bar: float,
    rot: Euler | Matrix | None = None,
    mat_idx: int = 0,
) -> None:
    rot_m = rot.to_matrix() if isinstance(rot, Euler) else (rot.to_3x3() if isinstance(rot, Matrix) else Matrix.Identity(3))
    add_box(bm, center + rot_m @ Vector((0, 0, (height - bar) * 0.5)), (width, depth, bar), rot_m, mat_idx)
    add_box(bm, center + rot_m @ Vector((0, 0, -(height - bar) * 0.5)), (width, depth, bar), rot_m, mat_idx)
    add_box(bm, center + rot_m @ Vector((-(width - bar) * 0.5, 0, 0)), (bar, depth, height - 2 * bar), rot_m, mat_idx)
    add_box(bm, center + rot_m @ Vector(((width - bar) * 0.5, 0, 0)), (bar, depth, height - 2 * bar), rot_m, mat_idx)
    add_box(bm, center + rot_m @ Vector((0, -depth * 0.25, 0)), (width * 0.45, bar * 0.65, bar * 0.7), rot_m, mat_idx)


def superellipse_pt(th: float, rx: float, ry: float, p: float) -> tuple[float, float]:
    ct, st = math.cos(th), math.sin(th)
    exp = 2.0 / p
    return math.copysign(abs(ct) ** exp, ct) * rx, math.copysign(abs(st) ** exp, st) * ry


# ---------------------------------------------------------------------------
# Shared anatomical profile constants (keeps head/face/torso/straps flush!)
# ---------------------------------------------------------------------------

ARM_Z = 1.555
ARM_Y = 0.015

# Head profile rings: (z, rx, ry_front, ry_back, cy, p_front, p_back)
HEAD_PROFILE = [
    (1.560, 0.158, 0.120, 0.120,  0.006, 2.1, 2.0),  # traps base inside collar
    (1.622, 0.122, 0.104, 0.106,  0.003, 2.1, 2.0),  # thick muscular lower neck
    (1.685, 0.106, 0.096, 0.098,  0.002, 2.1, 2.0),  # bull-neck under jaw (matches head-front!)
    (1.706, 0.082, 0.112, 0.094, -0.015, 2.6, 2.0),  # underside of strong chin
    (1.720, 0.078, 0.128, 0.096, -0.024, 2.9, 2.0),  # bold square-rounded chin tip
    (1.744, 0.096, 0.128, 0.100, -0.019, 3.1, 2.0),  # broad square lower jaw
    (1.772, 0.105, 0.123, 0.104, -0.014, 3.0, 2.0),  # wide jaw corners
    (1.802, 0.106, 0.119, 0.108, -0.010, 2.6, 2.0),  # cheeks / jaw angle
    (1.830, 0.105, 0.116, 0.114, -0.008, 2.4, 2.0),  # cheekbones
    (1.856, 0.100, 0.111, 0.118, -0.005, 2.3, 2.0),  # eye level
    (1.884, 0.100, 0.115, 0.119, -0.005, 2.4, 2.0),  # prominent brow ridge
    (1.912, 0.097, 0.109, 0.116, -0.003, 2.25, 2.0), # forehead
    (1.940, 0.088, 0.096, 0.106, -0.001, 2.15, 2.0), # upper cranium
    (1.964, 0.066, 0.072, 0.080,  0.001, 2.05, 2.0), # top dome
    (1.982, 0.034, 0.038, 0.042,  0.002, 2.0, 2.0),  # crown cap
]


def interp_head_ring(z: float) -> tuple[float, float, float, float, float, float]:
    """Interpolate (rx, ry_f, ry_b, cy, pf, pb) at height z from HEAD_PROFILE."""
    if z <= HEAD_PROFILE[0][0]:
        return HEAD_PROFILE[0][1:]
    if z >= HEAD_PROFILE[-1][0]:
        return HEAD_PROFILE[-1][1:]
    for i in range(len(HEAD_PROFILE) - 1):
        z0 = HEAD_PROFILE[i][0]
        z1 = HEAD_PROFILE[i + 1][0]
        if z0 <= z <= z1:
            t = (z - z0) / max(1e-6, z1 - z0)
            return tuple(HEAD_PROFILE[i][k] * (1.0 - t) + HEAD_PROFILE[i + 1][k] * t for k in range(1, 7))
    return HEAD_PROFILE[-1][1:]


def head_front_y(x: float, z: float) -> float:
    """Exact front (-Y) surface Y coordinate of the sculpted head at (x, z)."""
    rx, ry_f, _, cy, pf, _ = interp_head_ring(z)
    u = min(0.99, abs(x) / max(1e-4, rx))
    # Solve superellipse |u|^pf + |v|^pf = 1 for v >= 0 (front is -v * ry_f + cy)
    v = (max(0.0, 1.0 - (u ** pf))) ** (1.0 / pf)
    return cy - v * ry_f


# Torso profile rings: (z, rx, ry_front, ry_back, cy, quilt_amp)
TORSO_PROFILE = [
    (0.935, 0.258, 0.174, 0.178,  0.004, 0.0095),
    (1.000, 0.244, 0.168, 0.172,  0.004, 0.0105),
    (1.075, 0.226, 0.158, 0.162,  0.004, 0.0105),
    (1.150, 0.214, 0.155, 0.158,  0.003, 0.0085),
    (1.230, 0.236, 0.170, 0.168,  0.002, 0.0115),
    (1.325, 0.266, 0.186, 0.180,  0.000, 0.0125),
    (1.425, 0.292, 0.198, 0.186, -0.002, 0.0125),
    (1.525, 0.298, 0.194, 0.184, -0.002, 0.0110),
    (1.592, 0.264, 0.164, 0.164,  0.002, 0.0070),
    (1.635, 0.158, 0.128, 0.130,  0.004, 0.0030),
]


def torso_surface_pt(z: float, th: float, extra_r: float = 0.0) -> Vector:
    """Exact torso surface point at (z, angle th) for placing clasps & straps flush."""
    if z <= TORSO_PROFILE[0][0]:
        _, rx, ry_f, ry_b, cy, qa = TORSO_PROFILE[0]
    elif z >= TORSO_PROFILE[-1][0]:
        _, rx, ry_f, ry_b, cy, qa = TORSO_PROFILE[-1]
    else:
        rx = ry_f = ry_b = cy = qa = 0.0
        for i in range(len(TORSO_PROFILE) - 1):
            z0, z1 = TORSO_PROFILE[i][0], TORSO_PROFILE[i + 1][0]
            if z0 <= z <= z1:
                t = (z - z0) / max(1e-6, z1 - z0)
                _, rx0, rf0, rb0, cy0, q0 = TORSO_PROFILE[i]
                _, rx1, rf1, rb1, cy1, q1 = TORSO_PROFILE[i + 1]
                rx = rx0 * (1 - t) + rx1 * t
                ry_f = rf0 * (1 - t) + rf1 * t
                ry_b = rb0 * (1 - t) + rb1 * t
                cy = cy0 * (1 - t) + cy1 * t
                qa = q0 * (1 - t) + q1 * t
                break
    ry = ry_f if math.sin(th) < 0 else ry_b
    x, y = superellipse_pt(th, rx + qa + extra_r, ry + qa + extra_r, 2.35)
    return Vector((x, y + cy, z))


# ---------------------------------------------------------------------------
# 1. Mixamo Skeleton (T-pose, metres, Z-up, facing -Y)
# ---------------------------------------------------------------------------

def build_armature() -> bpy.types.Object:
    arm_data = bpy.data.armatures.new("RockArmature")
    arm_obj = bpy.data.objects.new("RockArmature", arm_data)
    bpy.context.scene.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    arm_obj.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    eb = arm_data.edit_bones

    def make_bone(name: str, head: tuple[float, float, float], tail: tuple[float, float, float], parent: str | None):
        b = eb.new(f"mixamorig:{name}")
        b.head = Vector(head)
        b.tail = Vector(tail)
        b.roll = 0.0
        if parent is not None:
            b.parent = eb[f"mixamorig:{parent}"]
        return b

    make_bone("Hips", (0.0, 0.0, 1.00), (0.0, 0.0, 1.12), None)
    make_bone("Spine", (0.0, 0.0, 1.12), (0.0, 0.0, 1.26), "Hips")
    make_bone("Spine1", (0.0, 0.0, 1.26), (0.0, 0.0, 1.42), "Spine")
    make_bone("Spine2", (0.0, 0.0, 1.42), (0.0, 0.0, 1.62), "Spine1")
    make_bone("Neck", (0.0, 0.0, 1.62), (0.0, -0.008, 1.72), "Spine2")
    make_bone("Head", (0.0, -0.008, 1.72), (0.0, -0.008, 1.98), "Neck")

    # T-pose arms: UpperArm = 0.33m, ForeArm = 0.29m, Hand = 0.11m (palm center at x=0.955 -> Z=0.885 in A-rest!)
    for side, s in (("Left", 1.0), ("Right", -1.0)):
        make_bone(f"{side}Shoulder", (s * 0.07, ARM_Y, ARM_Z), (s * 0.285, ARM_Y, ARM_Z), "Spine2")
        make_bone(f"{side}Arm", (s * 0.285, ARM_Y, ARM_Z), (s * 0.615, ARM_Y, ARM_Z), f"{side}Shoulder")
        make_bone(f"{side}ForeArm", (s * 0.615, ARM_Y, ARM_Z), (s * 0.905, ARM_Y, ARM_Z), f"{side}Arm")
        make_bone(f"{side}Hand", (s * 0.905, ARM_Y, ARM_Z), (s * 1.020, ARM_Y, ARM_Z), f"{side}ForeArm")
        finger_specs = [
            ("Index", -0.040, 0.050, 0.042),
            ("Middle", -0.012, 0.054, 0.046),
            ("Ring", 0.016, 0.050, 0.042),
            ("Pinky", 0.042, 0.042, 0.035),
        ]
        for fname, fy_off, l1, l2 in finger_specs:
            x0 = s * 1.020
            x1 = s * (1.020 + l1)
            x2 = s * (1.020 + l1 + l2)
            make_bone(f"{side}Hand{fname}1", (x0, ARM_Y + fy_off, ARM_Z), (x1, ARM_Y + fy_off, ARM_Z), f"{side}Hand")
            make_bone(f"{side}Hand{fname}2", (x1, ARM_Y + fy_off, ARM_Z), (x2, ARM_Y + fy_off, ARM_Z), f"{side}Hand{fname}1")
        make_bone(f"{side}HandThumb1", (s * 0.945, ARM_Y - 0.048, ARM_Z - 0.010), (s * 1.005, ARM_Y - 0.082, ARM_Z - 0.014), f"{side}Hand")
        make_bone(f"{side}HandThumb2", (s * 1.005, ARM_Y - 0.082, ARM_Z - 0.014), (s * 1.052, ARM_Y - 0.100, ARM_Z - 0.018), f"{side}HandThumb1")

    # Wide sturdy legs
    for side, s in (("Left", 1.0), ("Right", -1.0)):
        lx = s * 0.150
        make_bone(f"{side}UpLeg", (lx, 0.0, 0.96), (lx, 0.0, 0.52), "Hips")
        make_bone(f"{side}Leg", (lx, 0.0, 0.52), (lx, 0.018, 0.115), f"{side}UpLeg")
        make_bone(f"{side}Foot", (lx, 0.018, 0.115), (lx, -0.145, 0.032), f"{side}Leg")
        make_bone(f"{side}ToeBase", (lx, -0.145, 0.032), (lx, -0.245, 0.032), f"{side}Foot")

    bpy.ops.object.mode_set(mode="OBJECT")
    return arm_obj


# ---------------------------------------------------------------------------
# 2. Head, Neck, Smooth Ears, Rounded Curly Hair, Expressive Gap-Toothed Face
# ---------------------------------------------------------------------------

def build_head_and_neck() -> bpy.types.Object:
    bm = bmesh.new()
    n_u = 32
    rings = []
    for z, rx, ry_f, ry_b, cy, pf, pb in HEAD_PROFILE:
        ring = []
        for iu in range(n_u):
            th = 2.0 * math.pi * iu / n_u
            st = math.sin(th)
            is_front = st < 0.0
            ry = ry_f if is_front else ry_b
            p = pf if is_front else pb
            x, y = superellipse_pt(th, rx, ry, p)
            y += cy
            if is_front:
                # Gentle orbital socket indentation around eyes (z = 1.856, x = +-0.036)
                eye_dz = (z - 1.856) / 0.022
                for ex in (-0.036, 0.036):
                    eye_dx = (x - ex) / 0.024
                    d2 = eye_dx * eye_dx + eye_dz * eye_dz
                    if d2 < 1.3:
                        y += 0.010 * math.exp(-2.3 * d2)
                # Prominent brow ridge at z = 1.884
                if abs(x) < 0.072:
                    brow_dz = (z - 1.884) / 0.014
                    y -= 0.006 * math.exp(-brow_dz * brow_dz) * math.cos(x / 0.072 * 0.5 * math.pi)
                # Warm smiling cheek apples under outer eyes
                if 1.790 <= z <= 1.842 and 0.042 <= abs(x) <= 0.095:
                    ch_dz = (z - 1.816) / 0.022
                    y -= 0.006 * math.exp(-ch_dz * ch_dz)
                # Clean recessed mouth pocket so white teeth + dark central gap sit crisply inside lips!
                m_dx = x / 0.052
                m_dz = (z - (1.770 + 0.010 * min(1.0, m_dx * m_dx))) / 0.016
                md2 = m_dx * m_dx + m_dz * m_dz
                if md2 < 1.0:
                    y += 0.014 * ((1.0 - md2) ** 1.2)
            ring.append(Vector((x, y, z)))
        rings.append(ring)

    add_loft(bm, rings, closed_u=True, cap_start=True, cap_end=True, mat_idx=0)

    # Smooth sculpted sturdy ears (clean overlapping ellipsoids, zero pinched tubes!)
    for s in (-1.0, 1.0):
        # Main ear outer pinna
        add_ellipsoid(
            bm,
            Vector((s * 0.111, 0.008, 1.838)),
            (0.019, 0.022, 0.036),
            Euler((0.10, s * -0.18, s * 0.20)),
            u_seg=12, v_seg=8, mat_idx=0,
        )
        # Rounded earlobe at bottom
        add_ellipsoid(
            bm,
            Vector((s * 0.109, 0.004, 1.810)),
            (0.015, 0.016, 0.016),
            Euler((0.0, s * -0.10, 0.0)),
            u_seg=10, v_seg=6, mat_idx=0,
        )

    return finalize_mesh(bm, "Rock_Head", "skin", smooth=True)


def build_hair() -> bpy.types.Object:
    """Short dark curly crop with naturally rounded crown peaking smoothly at Z=2.000 m."""
    bm = bmesh.new()
    n_u = 36
    n_v = 14
    rings = []
    for iv in range(n_v):
        v = iv / (n_v - 1)  # 0 = hairline, 1 = high dome ring (near crown)
        ring = []
        for iu in range(n_u):
            th = 2.0 * math.pi * iu / n_u
            st = math.sin(th)
            # Natural hairline around forehead, temples/sideburns, over ears, and back nape
            if st < -0.52:
                u_f = th + 0.5 * math.pi
                while u_f > math.pi:
                    u_f -= 2.0 * math.pi
                while u_f < -math.pi:
                    u_f += 2.0 * math.pi
                bang_dip = 0.013 * math.exp(-((u_f / 0.18) ** 2))
                z_base = 1.914 - bang_dip
            elif st < 0.16:
                if st < -0.18:
                    t_sb = (st + 0.52) / 0.34
                    z_base = 1.910 - 0.072 * math.sin(t_sb * math.pi)
                else:
                    t_ear = (st + 0.18) / 0.34
                    z_base = 1.868 - 0.056 * (t_ear ** 1.4)
            else:
                t_bk = (st - 0.16) / 0.84
                z_base = 1.812 - 0.052 * (t_bk ** 0.75)

            # Smooth spherical dome rise toward exact crown at 2.000m (no flat roof!)
            # Parameterize polar angle from hairline up to 80 deg so dome tapers naturally round
            phi_v = v * math.radians(78.0)
            t_dome = math.sin(phi_v) / math.sin(math.radians(78.0))
            z = z_base + (1.992 - z_base) * (t_dome ** 1.05)

            rx_h, ry_fh, ry_bh, cy_h, _, _ = interp_head_ring(min(z, 1.982))
            if z > 1.918:
                u_cap = min(0.992, (z - 1.908) / 0.092)
                dome_k = math.sqrt(max(0.015, 1.0 - (u_cap ** 1.85)))
                rx_base = 0.107 * dome_k
                ry_f_base = 0.118 * dome_k
                ry_b_base = 0.120 * dome_k
            else:
                rx_base = rx_h + 0.004
                ry_f_base = ry_fh + 0.004
                ry_b_base = ry_bh + 0.004

            # Bushy short curly texture around crown & sides
            curl_env = math.sin(min(1.0, v * 2.2) * 0.5 * math.pi) * (1.0 - 0.55 * (v ** 3))
            thick = 0.003 + 0.015 * math.sin(min(1.0, v * 1.6) * 0.5 * math.pi) * (1.0 - 0.45 * (v ** 2))
            if st < -0.45:
                thick *= 0.80
            curl = (
                0.0060 * math.sin(13.0 * th + 10.0 * v)
                + 0.0045 * math.cos(19.0 * th - 15.0 * v + 0.9)
                + 0.0030 * math.sin(7.0 * th + 21.0 * v)
            ) * curl_env

            rx = max(0.010, rx_base + thick + curl)
            ry = max(0.010, (ry_f_base if st < 0 else ry_b_base) + thick + curl)
            x, y = superellipse_pt(th, rx, ry, 2.0)
            y += cy_h * (1.0 - v * 0.65)
            z_out = z + 0.0050 * curl_env * math.sin(15.0 * th + 9.0 * v)
            ring.append(Vector((x, y, min(1.995, z_out))))
        rings.append(ring)

    bm_rings = add_loft(bm, rings, closed_u=True, cap_start=False, cap_end=False, mat_idx=0)
    cv_top = bm.verts.new(Vector((0.0, 0.002, 1.997)))
    for iu in range(n_u):
        ju = (iu + 1) % n_u
        bm.faces.new((bm_rings[-1][iu], bm_rings[-1][ju], cv_top))
    inner_bot = [bm.verts.new(Vector((v.co.x * 0.85, v.co.y * 0.85, v.co.z))) for v in bm_rings[0]]
    for iu in range(n_u):
        ju = (iu + 1) % n_u
        bm.faces.new((inner_bot[iu], inner_bot[ju], bm_rings[0][ju], bm_rings[0][iu]))

    # Sculpted curly crown & bang tufts (22 low-poly organic curl clusters for crisp curly silhouette!)
    # Deterministic Fibonacci-like placement on upper crown (z = 1.930 .. 1.990, peak <= 2.000!)
    golden = math.pi * (3.0 - math.sqrt(5.0))
    for k in range(22):
        t = (k + 0.5) / 22.0
        # Polar angle from crown pole (0 .. 68 deg)
        phi = math.acos(1.0 - t * 0.62)
        th = k * golden
        sp, cp = math.sin(phi), math.cos(phi)
        cx = 0.104 * sp * math.cos(th)
        cy = -0.002 + 0.114 * sp * math.sin(th)
        cz = 1.908 + 0.080 * cp
        rad = 0.015 + 0.004 * math.sin(k * 2.3)
        # Keep crown strictly <= 2.000 m!
        cz = min(2.000 - rad * 0.85, cz)
        add_ellipsoid(bm, Vector((cx, cy, cz)), (rad, rad * 1.05, rad * 0.85), Euler((0.2 * math.sin(k), 0.2 * math.cos(k), th)), u_seg=6, v_seg=4, mat_idx=0)
    # Central forehead curl tuft (matching head-front.png!)
    add_ellipsoid(bm, Vector((0.0, -0.114, 1.918)), (0.018, 0.014, 0.013), Euler((0.2, 0.0, 0.0)), u_seg=6, v_seg=4, mat_idx=0)

    return finalize_mesh(bm, "Rock_Hair", "hair", smooth=True)


def build_face_features() -> bpy.types.Object:
    """Thick heavy eyebrows, expressive brown eyes, smooth broad flat nose WITH bridge bump,
    and Rock's signature wide smug grin WITH conspicuous central gap between front teeth!"""
    bm = bmesh.new()
    mats = ["skin", "brow", "sclera", "iris", "pupil", "lash", "lips", "mouth_dark", "teeth"]

    # 1. Heavy, thick, bold dark eyebrows seated cleanly on the brow ridge (mat 1)
    for s in (-1.0, 1.0):
        brow_xs = [0.011, 0.032, 0.056, 0.075]
        brow_zs = [1.878, 1.883, 1.883, 1.875]
        brow_pts = [Vector((s * bx, head_front_y(s * bx, bz) - 0.006, bz)) for bx, bz in zip(brow_xs, brow_zs)]
        brow_rad = [(0.0092, 0.0076), (0.0098, 0.0082), (0.0086, 0.0072), (0.0052, 0.0050)]
        add_tube(bm, brow_pts, brow_rad, n_seg=8, cap_start=True, cap_end=True, mat_idx=1)

    # 2. Large expressive eyes seated right at orbital socket surface (mats 2, 3, 4, 5, 0)
    for s in (-1.0, 1.0):
        ex = s * 0.037
        ez = 1.856
        ey_surf = head_front_y(ex, ez) + 0.009
        add_ellipsoid(bm, Vector((ex, ey_surf, ez)), (0.0200, 0.0165, 0.0160), u_seg=14, v_seg=10, mat_idx=2)
        add_ellipsoid(bm, Vector((ex * 0.96, ey_surf - 0.0120, ez)), (0.0114, 0.0072, 0.0116), u_seg=12, v_seg=8, mat_idx=3)
        add_ellipsoid(bm, Vector((ex * 0.96, ey_surf - 0.0170, ez)), (0.0058, 0.0036, 0.0060), u_seg=10, v_seg=6, mat_idx=4)
        lid_pts = [
            Vector((ex - s * 0.019, ey_surf - 0.004, ez - 0.001)),
            Vector((ex - s * 0.009, ey_surf - 0.014, ez + 0.010)),
            Vector((ex + s * 0.008, ey_surf - 0.014, ez + 0.011)),
            Vector((ex + s * 0.021, ey_surf - 0.003, ez + 0.001)),
        ]
        add_tube(bm, lid_pts, [0.0026, 0.0040, 0.0040, 0.0026], n_seg=6, cap_start=True, cap_end=True, mat_idx=5)
        low_pts = [
            Vector((ex - s * 0.017, ey_surf - 0.006, ez - 0.007)),
            Vector((ex, ey_surf - 0.013, ez - 0.011)),
            Vector((ex + s * 0.018, ey_surf - 0.005, ez - 0.006)),
        ]
        add_tube(bm, low_pts, [0.0026, 0.0034, 0.0026], n_seg=6, cap_start=True, cap_end=True, mat_idx=0)

    # 3. Smooth broad flat nose WITH INTEGRATED BRIDGE BUMP (no separate pimple sphere!)
    nose_specs = [
        (1.868, 0.002, 0.012, 0.012),  # root at glabella
        (1.855, 0.011, 0.013, 0.014),  # upper bridge
        (1.844, 0.023, 0.014, 0.017),  # INTEGRATED BRIDGE BUMP (smooth profile!)
        (1.832, 0.019, 0.017, 0.016),  # gentle dip below bump
        (1.818, 0.031, 0.024, 0.022),  # broad rounded bulbous tip
        (1.808, 0.024, 0.026, 0.018),  # wide blended nostril wing level
        (1.801, 0.006, 0.016, 0.012),  # columella base
    ]
    nose_rings = []
    for nz, protrude, wx, dy in nose_specs:
        y_face = head_front_y(0.0, nz)
        y_tip = y_face - protrude
        ring = []
        for iu in range(14):
            a = 2.0 * math.pi * iu / 14
            x = wx * math.cos(a)
            y = y_tip + dy * (0.5 + 0.5 * math.sin(a))
            ring.append(Vector((x, y, nz)))
        nose_rings.append(ring)
    add_loft(bm, nose_rings, closed_u=True, cap_start=True, cap_end=True, mat_idx=0)
    # Soft blended alae & tucked dark nostril undersides
    yn_wing = head_front_y(0.020, 1.812) - 0.013
    for s in (-1.0, 1.0):
        add_ellipsoid(bm, Vector((s * 0.021, yn_wing, 1.812)), (0.012, 0.012, 0.0095), u_seg=10, v_seg=6, mat_idx=0)
        add_ellipsoid(bm, Vector((s * 0.013, yn_wing - 0.001, 1.8035)), (0.0046, 0.0052, 0.0024), u_seg=8, v_seg=6, mat_idx=7)

    # 4. ICONIC WIDE SMUG GRIN WITH BRIGHT WHITE TEETH & CENTRAL GAP (clean thin masculine lips!)
    def smile_z(t: float) -> float:
        return 1.768 + 0.015 * (t * t)

    # Dark recessed mouth interior backing (mat 7)
    m_rows = []
    for dz_rel, w_scale in [(-0.010, 0.82), (0.0, 1.0), (0.010, 0.94)]:
        row = []
        for k in range(11):
            t = -1.0 + 2.0 * k / 10.0
            x = t * 0.054 * w_scale
            z = smile_z(t) + dz_rel * (1.0 - 0.72 * t * t)
            y = head_front_y(x, z) + 0.004
            row.append(Vector((x, y, z)))
        m_rows.append(row)
    for r in range(len(m_rows) - 1):
        for k in range(len(m_rows[0]) - 1):
            bm.faces.new((
                bm.verts.new(m_rows[r][k]),
                bm.verts.new(m_rows[r][k + 1]),
                bm.verts.new(m_rows[r + 1][k + 1]),
                bm.verts.new(m_rows[r + 1][k]),
            )).material_index = 7

    # Bright white upper teeth with CLEAR 9mm CENTRAL GAP! (mat 8)
    for s in (-1.0, 1.0):
        f_top, f_bot, b_top, b_bot = [], [], [], []
        for k in range(6):
            u = k / 5.0
            ax = 0.0045 + u * 0.041
            x = s * ax
            t = ax / 0.054
            z_mid = smile_z(t)
            z_up = z_mid + 0.0085 * (1.0 - 0.45 * t * t)
            z_lo = z_mid - 0.0068 * (1.0 - 0.55 * t * t)
            y_f = head_front_y(x, z_mid) - 0.0020
            y_b = y_f + 0.007
            f_top.append(bm.verts.new(Vector((x, y_f, z_up))))
            f_bot.append(bm.verts.new(Vector((x, y_f, z_lo))))
            b_top.append(bm.verts.new(Vector((x, y_b, z_up))))
            b_bot.append(bm.verts.new(Vector((x, y_b, z_lo))))
        for k in range(5):
            vf = (f_bot[k], f_bot[k + 1], f_top[k + 1], f_top[k]) if s > 0 else (f_bot[k + 1], f_bot[k], f_top[k], f_top[k + 1])
            bm.faces.new(vf).material_index = 8
            vb = (b_bot[k], b_bot[k + 1], f_bot[k + 1], f_bot[k]) if s > 0 else (b_bot[k + 1], b_bot[k], f_bot[k], f_bot[k + 1])
            bm.faces.new(vb).material_index = 8
        vg = (b_bot[0], f_bot[0], f_top[0], b_top[0]) if s > 0 else (f_bot[0], b_bot[0], b_top[0], f_top[0])
        bm.faces.new(vg).material_index = 8

    # Subtle natural masculine lips framing the wide grin (thin, close to skin tone!)
    up_pts, lo_pts = [], []
    up_r, lo_r = [], []
    for k in range(13):
        t = -1.0 + 2.0 * k / 12.0
        x = t * 0.056
        zc = smile_z(t)
        zu = zc + 0.0082 * (1.0 - 0.85 * t * t)
        zl = zc - 0.0098 * (1.0 - 0.88 * t * t)
        yu = head_front_y(x, zu) - 0.0032
        yl = head_front_y(x, zl) - 0.0028
        up_pts.append(Vector((x, yu, zu)))
        lo_pts.append(Vector((x, yl, zl)))
        env = max(0.0, 1.0 - abs(t))
        up_r.append(0.0018 + 0.0018 * env)
        lo_r.append(0.0018 + 0.0026 * env)
    add_tube(bm, up_pts, up_r, n_seg=6, cap_start=True, cap_end=True, mat_idx=6)
    add_tube(bm, lo_pts, lo_r, n_seg=6, cap_start=True, cap_end=True, mat_idx=6)

    return finalize_mesh(bm, "Rock_Face", mats, smooth=True)


# ---------------------------------------------------------------------------
# 3. Quilted Dark-Green Gambeson, Collar, 4 Chest Clasps, 3/4 Quilted Sleeves
# ---------------------------------------------------------------------------

def build_gambeson() -> bpy.types.Object:
    bm = bmesh.new()
    mats = ["gambeson", "gambeson_trim", "leather_dark", "brass"]

    # A. Torso + flared skirt with 12 CRISP vertical quilted channels (48 angular verts: valley-peak-peak-valley!)
    n_channels = 12
    n_u = n_channels * 4  # 48 verts around: crisp vertical stitch valleys!
    rings = []
    for z, rx, ry_f, ry_b, cy, q_amp in TORSO_PROFILE:
        ring = []
        for iu in range(n_u):
            th = 2.0 * math.pi * iu / n_u
            st = math.sin(th)
            # Sharp valley at iu%4==0, puffy crest at iu%4 in (1,2,3) -> super readable vertical quilting!
            sub = iu % 4
            quilt = -0.35 * q_amp if sub == 0 else (q_amp if sub == 2 else 0.72 * q_amp)
            ry = ry_f if st < 0 else ry_b
            x, y = superellipse_pt(th, rx + quilt, ry + quilt, 2.35)
            y += cy
            z_v = z
            if z < 1.11 and st < -0.92:
                split_w = max(0.0, 1.0 - abs(x) / 0.068)
                if z < 0.96:
                    z_v += 0.072 * split_w
                elif z < 1.02:
                    z_v += 0.044 * split_w
            ring.append(Vector((x, y, z_v)))
        rings.append(ring)
    bm_torso = add_loft(bm, rings, closed_u=True, cap_start=True, cap_end=False, mat_idx=0)

    # Bottom hem light tan trim piping (mat 1) — closed ring with 1 extra wrap segment so ZERO seam notch!
    hem_pts = [v.co.copy() for v in bm_torso[0]]
    hem_pts.append(hem_pts[0].copy())
    hem_pts.append(hem_pts[1].copy())
    add_tube(bm, hem_pts, [0.0095] * len(hem_pts), n_seg=5, cap_start=False, cap_end=False, mat_idx=1)

    # B. Standing padded collar with soft rounded V-notch & light tan top/V trim (z = 1.62 .. 1.702)
    n_col = 20
    col_rings = []
    for z_c, dr in [(1.622, 0.017), (1.662, 0.015), (1.698, 0.011)]:
        ring = []
        for iu in range(n_col):
            gap = 0.28 if z_c > 1.68 else (0.19 if z_c > 1.65 else 0.10)
            t = iu / (n_col - 1)
            th = (-0.5 * math.pi + gap) + t * (2.0 * math.pi - 2.0 * gap)
            x, y = superellipse_pt(th, 0.132 + dr, 0.118 + dr, 2.15)
            z_mod = z_c - 0.025 * max(0.0, -math.sin(th))
            ring.append(Vector((x, y + 0.004, z_mod)))
        col_rings.append(ring)
    inner_r = [[Vector((p.x * 0.87, p.y * 0.87, p.z)) for p in r] for r in col_rings]
    add_loft(bm, col_rings, closed_u=False, cap_start=False, cap_end=False, mat_idx=0)
    add_loft(bm, list(reversed(inner_r)), closed_u=False, cap_start=False, cap_end=False, mat_idx=0)
    trim_pts = [col_rings[0][0], col_rings[1][0]] + col_rings[2] + [col_rings[1][-1], col_rings[0][-1]]
    add_tube(bm, trim_pts, [0.0095] * len(trim_pts), n_seg=5, cap_start=True, cap_end=True, mat_idx=1)

    # C. 3/4 Horizontally Quilted Sleeves (sharp horizontal stitch valleys between 6 puffed bands!)
    for s in (-1.0, 1.0):
        sl_rings = []
        n_arm_u = 14
        # 19 stations along x=0.205..0.720: alternating valley / puff crest!
        n_bands = 6
        stations = []
        for b in range(n_bands):
            t0 = b / n_bands
            tm = (b + 0.5) / n_bands
            stations.append((t0, -0.0055))
            stations.append((tm, +0.0085))
        stations.append((1.0, -0.0030))
        for t, puff in stations:
            ax = s * (0.210 + t * 0.505)
            r_base = 0.124 * (1.0 - t) + 0.088 * t
            r = r_base + (puff if 0.04 < t < 0.98 else 0.0)
            ring = []
            for iu in range(n_arm_u):
                a = 2.0 * math.pi * iu / n_arm_u
                ry = r * (0.95 if t < 0.3 else 1.0)
                rz = r * (1.04 if t < 0.25 else 0.98)
                ring.append(Vector((ax, ARM_Y + ry * math.cos(a), ARM_Z + rz * math.sin(a))))
            sl_rings.append(ring)
        add_loft(bm, sl_rings, closed_u=True, cap_start=True, cap_end=True, mat_idx=0)

        # Light tan trim cuff band at end of 3/4 sleeve (mat 1)
        cuff_x = s * 0.715
        cuff_pts = [
            Vector((cuff_x, ARM_Y + 0.090 * math.cos(2 * math.pi * iu / 14), ARM_Z + 0.088 * math.sin(2 * math.pi * iu / 14)))
            for iu in range(15)
        ]
        add_tube(bm, cuff_pts, [0.0105] * len(cuff_pts), n_seg=5, cap_start=False, cap_end=False, mat_idx=1)

    # D. Four horizontal brown leather clasp straps + brass buckles seated FLUSH on center chest!
    for cz in (1.535, 1.445, 1.355, 1.268):
        p_mid = torso_surface_pt(cz, -0.5 * math.pi, extra_r=0.004)
        for sx in (-1.0, 1.0):
            add_box(bm, Vector((sx * 0.044, p_mid.y - 0.002, cz)), (0.064, 0.012, 0.024), Euler((0.0, 0.0, sx * -0.10)), mat_idx=2)
        add_box(bm, Vector((0.0, p_mid.y - 0.006, cz)), (0.046, 0.009, 0.018), None, mat_idx=2)
        add_buckle_frame(bm, Vector((0.0, p_mid.y - 0.010, cz)), 0.030, 0.030, 0.009, 0.0055, None, mat_idx=3)

    return finalize_mesh(bm, "Rock_Gambeson", mats, smooth=True)


# ---------------------------------------------------------------------------
# 4. Layered Brown Leather Pauldrons & Flush Underarm Straps (Zero Z-Fighting!)
# ---------------------------------------------------------------------------

def build_pauldrons() -> bpy.types.Object:
    bm = bmesh.new()
    mats = ["pauldron", "leather_dark", "brass"]

    for s in (-1.0, 1.0):
        # 3 cleanly stepped lames: each outer lame is distinctly wider radially so ZERO Z-fighting & ZERO sleeve poke!
        # (x0, x1, r0, r1, thick, a0_deg, a1_deg)
        lames = [
            (0.150, 0.340, 0.165, 0.159, 0.013, -104, 104),  # Top broad curved shoulder cap
            (0.285, 0.425, 0.148, 0.143, 0.012,  -92,  92),  # Middle stepped lame
            (0.375, 0.492, 0.133, 0.129, 0.011,  -82,  82),  # Lower lame
        ]
        for l_idx, (x0, x1, r0, r1, thick, a0_d, a1_d) in enumerate(lames):
            a0, a1 = math.radians(a0_d), math.radians(a1_d)
            nu, nv = 10, 4
            outer_grid, inner_grid = [], []
            for iv in range(nv):
                tv = iv / (nv - 1)
                ax = s * (x0 + (x1 - x0) * tv)
                # Gently round the inner neck edge of Lame 0 downward onto trapezius (no boxy vertical step!)
                taper_in = (1.0 - 0.14 * ((1.0 - tv) ** 2)) if l_idx == 0 else 1.0
                r = (r0 * (1.0 - tv) + r1 * tv + 0.007 * math.sin(tv * math.pi)) * taper_in
                z_bias = (0.010 * (1.0 - tv) - 0.014 * ((1.0 - tv) ** 3)) if l_idx == 0 else 0.0
                row_o, row_i = [], []
                for iu in range(nu):
                    tu = iu / (nu - 1)
                    ang = a0 + (a1 - a0) * tu
                    # Taper angular span slightly at inner edge of Lame 0 so it curves neatly onto collarbone!
                    if l_idx == 0:
                        ang *= (0.76 + 0.24 * math.sqrt(tv))
                    py = ARM_Y + r * math.sin(ang)
                    pz = ARM_Z + z_bias + r * math.cos(ang)
                    row_o.append(bm.verts.new(Vector((ax, py, pz))))
                    row_i.append(bm.verts.new(Vector((ax, ARM_Y + (r - thick) * math.sin(ang), ARM_Z + z_bias + (r - thick) * math.cos(ang)))))
                outer_grid.append(row_o)
                inner_grid.append(row_i)

            for iv in range(nv - 1):
                for iu in range(nu - 1):
                    bm.faces.new((outer_grid[iv][iu], outer_grid[iv][iu + 1], outer_grid[iv + 1][iu + 1], outer_grid[iv + 1][iu])).material_index = 0
                    bm.faces.new((inner_grid[iv][iu + 1], inner_grid[iv][iu], inner_grid[iv + 1][iu], inner_grid[iv + 1][iu + 1])).material_index = 0
            for iu in range(nu - 1):
                bm.faces.new((outer_grid[0][iu + 1], outer_grid[0][iu], inner_grid[0][iu], inner_grid[0][iu + 1])).material_index = 0
                bm.faces.new((outer_grid[-1][iu], outer_grid[-1][iu + 1], inner_grid[-1][iu + 1], inner_grid[-1][iu])).material_index = 0
            for iv in range(nv - 1):
                bm.faces.new((outer_grid[iv][0], outer_grid[iv + 1][0], inner_grid[iv + 1][0], inner_grid[iv][0])).material_index = 0
                bm.faces.new((outer_grid[iv + 1][-1], outer_grid[iv][-1], inner_grid[iv][-1], inner_grid[iv + 1][-1])).material_index = 0

            # Brass rivets on front & back of each lame
            r_x = s * (x0 + (x1 - x0) * 0.72)
            r_r = (r0 * 0.28 + r1 * 0.72) + 0.006
            for r_ang in (a0 * 0.76, a1 * 0.76):
                rp = Vector((r_x, ARM_Y + r_r * math.sin(r_ang), ARM_Z + r_r * math.cos(r_ang)))
                add_ellipsoid(bm, rp, (0.0085, 0.0085, 0.0085), u_seg=6, v_seg=4, mat_idx=2)
            if l_idx == 0:
                r_x2 = s * (x0 + (x1 - x0) * 0.34)
                r_r2 = (r0 * 0.66 + r1 * 0.34) * 0.94 + 0.007
                for r_ang in (a0 * 0.58, a1 * 0.58):
                    rp = Vector((r_x2, ARM_Y + r_r2 * math.sin(r_ang), ARM_Z + 0.006 + r_r2 * math.cos(r_ang)))
                    add_ellipsoid(bm, rp, (0.0085, 0.0085, 0.0085), u_seg=6, v_seg=4, mat_idx=2)

        # Flush underarm leather retention straps hugging the exact torso surface!
        # Front strap: curves from upper front shoulder down around outer pectoral into armpit
        f_angles = [(-0.5 * math.pi + s * a) for a in (0.62, 0.85, 1.15, 1.48)]
        f_zs = [1.545, 1.475, 1.400, 1.350]
        strap_f = [torso_surface_pt(zf, af, extra_r=0.006) for zf, af in zip(f_zs, f_angles)]
        add_tube(bm, strap_f, [(0.007, 0.014)] * len(strap_f), n_seg=6, cap_start=True, cap_end=True, mat_idx=1)
        # Small brass buckle seated flush on front strap
        pb_pos = torso_surface_pt(1.495, -0.5 * math.pi + s * 0.78, extra_r=0.011)
        add_buckle_frame(bm, pb_pos, 0.024, 0.024, 0.008, 0.0045, Euler((0.12, s * 0.25, s * -0.55)), mat_idx=2)

        # Back strap: curves smoothly across upper back into armpit
        b_angles = [(0.5 * math.pi - s * a) for a in (0.62, 0.85, 1.15, 1.48)]
        strap_b = [torso_surface_pt(zb, ab, extra_r=0.006) for zb, ab in zip(f_zs, b_angles)]
        add_tube(bm, strap_b, [(0.007, 0.014)] * len(strap_b), n_seg=6, cap_start=True, cap_end=True, mat_idx=1)

    return finalize_mesh(bm, "Rock_Pauldrons", mats, smooth=True)


# ---------------------------------------------------------------------------
# 5. Waist Belt & Chunky Brass Buckle
# ---------------------------------------------------------------------------

def build_belt() -> bpy.types.Object:
    bm = bmesh.new()
    mats = ["leather_dark", "brass"]
    n_u = 32
    z0, z1 = 1.118, 1.198
    rx_in, ry_in = 0.218, 0.159
    thick = 0.017
    outer_bot, outer_top, inner_bot, inner_top = [], [], [], []
    for iu in range(n_u):
        th = 2.0 * math.pi * iu / n_u
        xo, yo = superellipse_pt(th, rx_in + thick, ry_in + thick, 2.35)
        xi, yi = superellipse_pt(th, rx_in - 0.006, ry_in - 0.006, 2.35)
        outer_bot.append(Vector((xo, yo + 0.003, z0)))
        outer_top.append(Vector((xo, yo + 0.003, z1)))
        inner_bot.append(Vector((xi, yi + 0.003, z0)))
        inner_top.append(Vector((xi, yi + 0.003, z1)))
    add_loft(bm, [outer_bot, outer_top, inner_top, inner_bot, outer_bot], closed_u=True, cap_start=False, cap_end=False, mat_idx=0)

    for th_deg in (-112, -68, -20, 20, 160, 200):
        th = math.radians(th_deg)
        xk, yk = superellipse_pt(th, rx_in + thick + 0.005, ry_in + thick + 0.005, 2.35)
        add_box(bm, Vector((xk, yk + 0.003, (z0 + z1) * 0.5)), (0.020, 0.016, (z1 - z0) + 0.010), Euler((0.0, 0.0, th + 0.5 * math.pi)), mat_idx=0)

    add_buckle_frame(bm, Vector((0.0, -(ry_in + thick + 0.006), (z0 + z1) * 0.5)), 0.090, 0.094, 0.016, 0.013, None, mat_idx=1)
    return finalize_mesh(bm, "Rock_Belt", mats, smooth=False)


# ---------------------------------------------------------------------------
# 6. Seamless Muscular Bare Forearms & Huge Stylized Hands
# ---------------------------------------------------------------------------

def build_arms_and_hands() -> bpy.types.Object:
    bm = bmesh.new()

    for s in (-1.0, 1.0):
        # ONE continuous seamless loft from inside sleeve (x=0.64) through wrist (0.905) to knuckles (1.025)!
        # (ax, ry, rz, yoff, p_super)
        arm_hand_specs = [
            (0.640, 0.078, 0.076,  0.000, 2.0),  # inside 3/4 sleeve
            (0.715, 0.084, 0.080,  0.000, 2.05), # thick muscular upper forearm
            (0.790, 0.076, 0.072,  0.000, 2.05), # mid forearm
            (0.855, 0.064, 0.058,  0.000, 2.15), # lower forearm
            (0.905, 0.056, 0.044, -0.002, 2.30), # wrist (smooth transition, NO seam!)
            (0.945, 0.066, 0.038, -0.004, 2.50), # heel of huge palm
            (0.990, 0.068, 0.034, -0.002, 2.60), # mid palm
            (1.024, 0.062, 0.028,  0.000, 2.60), # knuckle ridge
        ]
        rings = []
        for ax, ry, rz, yoff, p in arm_hand_specs:
            ring = []
            for iu in range(14):
                a = 2.0 * math.pi * iu / 14
                yl, zl = superellipse_pt(a, ry, rz, p)
                ring.append(Vector((s * ax, ARM_Y + yoff + yl, ARM_Z + zl)))
            rings.append(ring)
        add_loft(bm, rings, closed_u=True, cap_start=True, cap_end=True, mat_idx=0)

        # 4 thick sturdy Pixar-style fingers (Index, Middle, Ring, Pinky)
        finger_specs = [
            (-0.040, 0.050, 0.042, 0.0165),
            (-0.012, 0.054, 0.046, 0.0170),
            ( 0.016, 0.050, 0.042, 0.0162),
            ( 0.042, 0.042, 0.035, 0.0145),
        ]
        for fy, l1, l2, rad in finger_specs:
            pts = [
                Vector((s * 1.012, ARM_Y + fy, ARM_Z)),
                Vector((s * (1.020 + l1 * 0.5), ARM_Y + fy, ARM_Z)),
                Vector((s * (1.020 + l1), ARM_Y + fy, ARM_Z)),
                Vector((s * (1.020 + l1 + l2 * 0.6), ARM_Y + fy, ARM_Z)),
                Vector((s * (1.020 + l1 + l2), ARM_Y + fy, ARM_Z)),
            ]
            rads = [rad, rad * 0.96, rad * 0.92, rad * 0.85, rad * 0.68]
            add_tube(bm, pts, rads, n_seg=8, cap_start=True, cap_end=True, mat_idx=0)

        # Thick muscular thumb
        th_pts = [
            Vector((s * 0.935, ARM_Y - 0.038, ARM_Z - 0.008)),
            Vector((s * 0.975, ARM_Y - 0.066, ARM_Z - 0.012)),
            Vector((s * 1.015, ARM_Y - 0.088, ARM_Z - 0.015)),
            Vector((s * 1.052, ARM_Y - 0.100, ARM_Z - 0.018)),
        ]
        add_tube(bm, th_pts, [0.024, 0.020, 0.0175, 0.0145], n_seg=8, cap_start=True, cap_end=True, mat_idx=0)

    return finalize_mesh(bm, "Rock_ArmsHands", "skin", smooth=True)


# ---------------------------------------------------------------------------
# 7. Seamless Manifold Tan Trousers (Zero Crotch/Pelvis Seam During Walk!)
# ---------------------------------------------------------------------------

def build_trousers() -> bpy.types.Object:
    """Single continuous watertight manifold pants mesh: two 16-vert legs merge via a smooth
    curved crotch bridge into a 32-vert pelvis/waist loft rising smoothly up inside the belt."""
    bm = bmesh.new()

    # Leg rings from tucked-in boot cuff (z=0.43) up to crotch split (z=0.855)
    # (z, rx, ry, cy, x_center)
    leg_specs = [
        (0.430, 0.088, 0.088,  0.008, 0.148),  # tucked cleanly inside boot shaft
        (0.505, 0.112, 0.112,  0.002, 0.148),  # bloused trouser fold above wide boot cuff
        (0.555, 0.108, 0.110, -0.003, 0.148),  # knee
        (0.650, 0.120, 0.122,  0.000, 0.146),  # mid-thigh
        (0.755, 0.134, 0.135,  0.002, 0.140),  # muscular upper thigh
        (0.818, 0.135, 0.138,  0.004, 0.136),  # upper thigh approaching crotch
        (0.855, 0.130, 0.140,  0.004, 0.134),  # crotch split ring
    ]
    n_leg = 16
    left_rings: list[list[bmesh.types.BMVert]] = []
    right_rings: list[list[bmesh.types.BMVert]] = []

    for z, rx, ry, cy, xc in leg_specs:
        lr = []
        rr = []
        for k in range(n_leg):
            # Left leg: k=0 is inner (-X), k=4 is front (-Y), k=8 is outer (+X), k=12 is back (+Y)
            th_l = math.pi + 2.0 * math.pi * k / n_leg
            xl, yl = superellipse_pt(th_l, rx, ry, 2.1)
            # Keep inner crotch vertices cleanly near midline without crossing x=0
            px_l = max(0.010, xc + xl) if z >= 0.80 else (xc + xl)
            lr.append(bm.verts.new(Vector((px_l, cy + yl, z))))

            # Right leg: k=0 is inner (+X), k=4 is back (+Y), k=8 is outer (-X), k=12 is front (-Y)
            th_r = 2.0 * math.pi * k / n_leg
            xr, yr = superellipse_pt(th_r, rx, ry, 2.1)
            px_r = min(-0.010, -xc + xr) if z >= 0.80 else (-xc + xr)
            rr.append(bm.verts.new(Vector((px_r, cy + yr, z))))
        left_rings.append(lr)
        right_rings.append(rr)

    # Stitch leg tubes up to crotch split (open top, capped bottom inside boot)
    for leg_r in (left_rings, right_rings):
        for r in range(len(leg_r) - 1):
            r0, r1 = leg_r[r], leg_r[r + 1]
            for k in range(n_leg):
                kn = (k + 1) % n_leg
                bm.faces.new((r0[k], r0[kn], r1[kn], r1[k])).material_index = 0
        # Cap bottom inside boot
        c_bot = sum((v.co for v in leg_r[0]), Vector()) / n_leg
        cv_bot = bm.verts.new(c_bot)
        for k in range(n_leg):
            kn = (k + 1) % n_leg
            bm.faces.new((leg_r[0][kn], leg_r[0][k], cv_bot)).material_index = 0

    # Smooth curved crotch bridge along midline x = 0 connecting L_top & R_top seamlessly!
    L_top = left_rings[-1]
    R_top = right_rings[-1]
    c_front = bm.verts.new(Vector((0.0, -0.095, 0.862)))
    c_mid = bm.verts.new(Vector((0.0,  0.004, 0.844)))
    c_back = bm.verts.new(Vector((0.0,  0.105, 0.862)))

    # 4 smooth crotch saddle quads bridging inner thigh edges to x=0 centerline
    bm.faces.new((L_top[0], L_top[1], c_front, c_mid)).material_index = 0
    bm.faces.new((L_top[15], L_top[0], c_mid, c_back)).material_index = 0
    bm.faces.new((c_mid, c_front, R_top[15], R_top[0])).material_index = 0
    bm.faces.new((c_back, c_mid, R_top[0], R_top[1])).material_index = 0

    # Single continuous 32-vertex closed pelvis perimeter ring:
    # idx 0 = c_front (-pi/2), 1..15 = L_top[1..15] (left hip), 16 = c_back (+pi/2), 17..31 = R_top[1..15] (right hip)!
    pelv_base = [c_front] + [L_top[k] for k in range(1, 16)] + [c_back] + [R_top[k] for k in range(1, 16)]

    # Loft continuous waist/hips rings from pelvis boundary smoothly up to z=1.13 inside belt!
    pelv_specs = [
        (0.892, 0.252, 0.156, 0.164, 0.004),
        (0.938, 0.246, 0.160, 0.168, 0.004),
        (0.995, 0.236, 0.156, 0.162, 0.004),
        (1.060, 0.220, 0.150, 0.154, 0.003),
        (1.130, 0.205, 0.145, 0.148, 0.003),
    ]
    pelv_rings = [pelv_base]
    for z, rx, ry_f, ry_b, cy in pelv_specs:
        ring = []
        for idx in range(32):
            # idx 0 = -pi/2 (front), 8 = 0 (+X left), 16 = +pi/2 (back), 24 = pi (-X right)
            th = -0.5 * math.pi + 2.0 * math.pi * idx / 32.0
            ry = ry_f if math.sin(th) < 0 else ry_b
            x, y = superellipse_pt(th, rx, ry, 2.2)
            ring.append(bm.verts.new(Vector((x, cy + y, z))))
        pelv_rings.append(ring)

    for r in range(len(pelv_rings) - 1):
        r0, r1 = pelv_rings[r], pelv_rings[r + 1]
        for idx in range(32):
            idxn = (idx + 1) % 32
            bm.faces.new((r0[idx], r0[idxn], r1[idxn], r1[idx])).material_index = 0

    # Cap top cleanly inside waist belt
    c_top = sum((v.co for v in pelv_rings[-1]), Vector()) / 32.0
    cv_top = bm.verts.new(c_top)
    for idx in range(32):
        idxn = (idx + 1) % 32
        bm.faces.new((pelv_rings[-1][idx], pelv_rings[-1][idxn], cv_top)).material_index = 0

    return finalize_mesh(bm, "Rock_Trousers", "trousers", smooth=True)


# ---------------------------------------------------------------------------
# 8. Chunky Brown Leather Cuffed Boots (Flush Soles & Flush Instep Straps!)
# ---------------------------------------------------------------------------

def build_boots() -> bpy.types.Object:
    bm = bmesh.new()
    mats = ["boot_leather", "boot_cuff", "boot_sole", "brass"]

    for s in (-1.0, 1.0):
        lx = s * 0.150

        # A. Sturdy boot shaft (z = 0.105 .. 0.475)
        sh_specs = [
            (0.105, 0.072, 0.076, 0.010),
            (0.180, 0.074, 0.078, 0.014),
            (0.290, 0.082, 0.086, 0.014),
            (0.400, 0.094, 0.096, 0.010),
            (0.475, 0.102, 0.102, 0.006),
        ]
        sh_rings = []
        for z, rx, ry, cy in sh_specs:
            sh_rings.append([Vector((lx + rx * math.cos(2 * math.pi * iu / 14), cy + ry * math.sin(2 * math.pi * iu / 14), z)) for iu in range(14)])
        add_loft(bm, sh_rings, closed_u=True, cap_start=False, cap_end=True, mat_idx=0)

        # B. Thick wide folded-over leather cuff (z = 0.400 .. 0.515, mat 1)
        cuff_specs = [
            (0.400, 0.094, 0.096, 0.010),
            (0.404, 0.114, 0.116, 0.010),
            (0.460, 0.120, 0.122, 0.008),
            (0.514, 0.125, 0.125, 0.006),
            (0.518, 0.100, 0.102, 0.006),
        ]
        cf_rings = []
        for z, rx, ry, cy in cuff_specs:
            cf_rings.append([Vector((lx + superellipse_pt(2 * math.pi * iu / 16, rx, ry, 2.2)[0], cy + superellipse_pt(2 * math.pi * iu / 16, rx, ry, 2.2)[1], z)) for iu in range(16)])
        add_loft(bm, cf_rings, closed_u=True, cap_start=False, cap_end=False, mat_idx=1)
        for dy in (-0.015, 0.015):
            add_ellipsoid(bm, Vector((lx + s * 0.122, 0.008 + dy, 0.448)), (0.0065, 0.0065, 0.0065), u_seg=6, v_seg=4, mat_idx=3)

        # C. Sculpted boot vamp seated DEEP into the sole (z_lo = 0.020 so ZERO gap with sole top 0.032!)
        foot_specs = [
            ( 0.090, 0.062, 0.024, 0.110),
            ( 0.035, 0.072, 0.024, 0.130),
            (-0.035, 0.076, 0.020, 0.132),
            (-0.115, 0.082, 0.018, 0.112),
            (-0.192, 0.080, 0.018, 0.092),
            (-0.244, 0.062, 0.020, 0.072),
            (-0.262, 0.034, 0.022, 0.054),
        ]
        f_rings = []
        for fy, wx, z_lo, z_hi in foot_specs:
            zm, hz = 0.5 * (z_lo + z_hi), 0.5 * (z_hi - z_lo)
            ring = []
            for iu in range(12):
                a = 2.0 * math.pi * iu / 12
                x, z_off = superellipse_pt(a, wx, hz, 2.4)
                ring.append(Vector((lx + x, fy, max(z_lo, zm + z_off))))
            f_rings.append(ring)
        add_loft(bm, f_rings, closed_u=True, cap_start=True, cap_end=True, mat_idx=0)

        # D. Sturdy boot sole + distinct heel flat on EXACT Z = 0.000 (mat 2)
        sole_specs = [
            ( 0.096, 0.066, 0.000, 0.038),
            (-0.005, 0.074, 0.000, 0.038),
            (-0.025, 0.072, 0.012, 0.034),
            (-0.065, 0.076, 0.010, 0.032),
            (-0.098, 0.086, 0.000, 0.032),
            (-0.198, 0.085, 0.000, 0.032),
            (-0.252, 0.066, 0.000, 0.032),
            (-0.268, 0.038, 0.004, 0.032),
        ]
        s_rings = []
        for fy, wx, z_lo, z_hi in sole_specs:
            zm, hz = 0.5 * (z_lo + z_hi), 0.5 * (z_hi - z_lo)
            ring = []
            for iu in range(12):
                a = 2.0 * math.pi * iu / 12
                x, z_off = superellipse_pt(a, wx, hz, 3.6)
                ring.append(Vector((lx + x, fy, max(z_lo, min(z_hi, zm + z_off)))))
            s_rings.append(ring)
        add_loft(bm, s_rings, closed_u=True, cap_start=True, cap_end=True, mat_idx=2)

        # E. Flush diagonal ankle/instep strap + outer brass buckle (hugging the shaft/vamp cleanly!)
        strap_pts = []
        for iu in range(15):
            th = 2.0 * math.pi * iu / 14
            # Front (-pi/2) sits at y=-0.068, z=0.132; back (+pi/2) hugs heel shaft at y=+0.082, z=0.092
            sx = 0.078 * math.cos(th)
            sy = 0.008 + 0.076 * math.sin(th)
            sz = 0.114 - 0.022 * math.sin(th)
            strap_pts.append(Vector((lx + sx, sy, sz)))
        add_tube(bm, strap_pts, [(0.007, 0.013)] * len(strap_pts), n_seg=6, cap_start=False, cap_end=False, mat_idx=1)
        add_buckle_frame(
            bm,
            Vector((lx + s * 0.082, -0.008, 0.118)),
            0.032, 0.028, 0.008, 0.0045,
            Euler((0.0, 0.25 * s, math.radians(90))),
            mat_idx=3,
        )

    return finalize_mesh(bm, "Rock_Boots", mats, smooth=True)


# ---------------------------------------------------------------------------
# 9. Standalone Pointed Oak Kite Shield (held-props.md convention!)
# ---------------------------------------------------------------------------

def kite_half_width(v: float, H: float = 1.60, W_max: float = 0.315) -> float:
    """Smooth iconic Gothic-arched pointed kite shield half-width at v in [0, H].
    Matches the exact super-elliptical top arch of the iron perimeter rim so the wood
    planks sit deep inside the rim channel all the way around with zero gaps."""
    t = max(0.0, min(1.0, v / H))
    t_sh = 0.75
    if t <= t_sh:
        u = t / t_sh
        return max(0.006, W_max * (0.16 * u + 0.84 * (u ** 0.72)))
    else:
        t_arch = min(1.0, (t - t_sh) / (1.0 - t_sh))
        sa = t_arch ** (1.0 / 0.85)
        ca = math.sqrt(max(0.0, 1.0 - sa * sa))
        return max(0.004, W_max * (ca ** 0.85))


def shield_curve_w(u: float, W_max: float = 0.315) -> float:
    r = u / W_max
    return -0.064 * (r * r)


def build_kite_shield() -> tuple[bpy.types.Object, dict]:
    """Build standalone static Rock kite shield in held-props.md model frame:
    - Origin (0,0,0) at ground plane under pointed iron foot (min_z = 0 in Blender -> min_y = 0 in glTF)
    - Arched top at +Z in Blender (+Y in glTF), height = 1.60 m, radius = 0.315 m
    - Outer aquamarine boss & oak planks facing +Y in Blender (-Z in glTF)
    - Inner back with grip handle & lower forearm strap facing -Y in Blender (+Z in glTF)
    Returns (shield_obj, prop_meta_dict) with exact glTF metres for grip, tip, height, radius.
    """
    bm = bmesh.new()
    # 0=shield_oak, 1=shield_oak_back, 2=shield_iron, 3=shield_rivet, 4=shield_aqua, 5=shield_handle, 6=brass
    mats = ["shield_oak", "shield_oak_back", "shield_iron", "shield_rivet", "shield_aqua", "shield_handle", "brass"]

    H = 1.60
    W_max = 0.315
    thick = 0.032

    # A. Curved Oak Plank Body with 5 STRAIGHT VERTICAL plank V-grooves (6 vertical oak boards)
    # Denser arch sampling above shoulder (v >= 1.20) keeps plank boundary tucked deep inside iron rim!
    v_samples = [
        0.04, 0.14, 0.25, 0.36, 0.48, 0.60, 0.72, 0.84, 0.96, 1.08, 1.20,
        1.27, 1.34, 1.40, 1.46, 1.51, 1.55, 1.58,
    ]
    u_fixed = [
        -0.310, -0.212, -0.200, -0.188,
        -0.112, -0.100, -0.088,
        -0.012,  0.000,  0.012,
         0.088,  0.100,  0.112,
         0.188,  0.200,  0.212,  0.310,
    ]
    seam_u = {-0.200, -0.100, 0.000, 0.100, 0.200}

    front_grid, back_grid = [], []
    for v in v_samples:
        hw = kite_half_width(v, H, W_max)
        hw_wood = max(0.004, hw - 0.010)
        f_row, b_row = [], []
        for uf in u_fixed:
            u = max(-hw_wood, min(hw_wood, uf))
            w0 = shield_curve_w(u, W_max)
            in_bounds = abs(uf) < (hw_wood - 0.010)
            groove = -0.0058 if (uf in seam_u and in_bounds) else 0.0
            f_row.append(bm.verts.new(Vector((u, v, w0 + thick * 0.5 + groove))))
            b_row.append(bm.verts.new(Vector((u, v, w0 - thick * 0.5 - groove * 0.8))))
        front_grid.append(f_row)
        back_grid.append(b_row)

    for iv in range(len(v_samples) - 1):
        for iu in range(len(u_fixed) - 1):
            bm.faces.new((front_grid[iv][iu], front_grid[iv][iu + 1], front_grid[iv + 1][iu + 1], front_grid[iv + 1][iu])).material_index = 0
            bm.faces.new((back_grid[iv][iu + 1], back_grid[iv][iu], back_grid[iv + 1][iu], back_grid[iv + 1][iu + 1])).material_index = 1

    # B. Smooth Curved Weathered Iron Perimeter Rim
    v_sh = H * 0.75
    perim_uv = [(0.0, 0.0)]
    for k in range(1, 13):
        v = 0.08 + (v_sh - 0.08) * (k / 12.0)
        perim_uv.append((kite_half_width(v, H, W_max), v))
    for k in range(1, 12):
        ang = (k / 12.0) * math.pi
        ca, sa = math.cos(ang), math.sin(ang)
        v_arch = v_sh + (H - v_sh) * (sa ** 0.85)
        u_arch = math.copysign(abs(ca) ** 0.85, ca) * W_max
        perim_uv.append((u_arch, v_arch))
    for k in range(12, 0, -1):
        v = 0.08 + (v_sh - 0.08) * (k / 12.0)
        perim_uv.append((-kite_half_width(v, H, W_max), v))

    rim_w_in = 0.050
    rim_d = 0.027
    n_p = len(perim_uv)
    rim_rings = []
    for idx in range(n_p):
        u, v = perim_uv[idx]
        u_prev, v_prev = perim_uv[(idx - 1) % n_p]
        u_next, v_next = perim_uv[(idx + 1) % n_p]
        tu, tv = u_next - u_prev, v_next - v_prev
        tl = math.hypot(tu, tv) or 1.0
        nu_in, nv_in = -tv / tl, tu / tl
        in_scale = rim_w_in * (1.25 if v < 0.14 else 1.0)
        u_in = u + nu_in * in_scale
        v_in = max(0.085, min(H - 0.050, v + nv_in * in_scale))
        if idx == 0:
            u_in, v_in = 0.0, 0.115
        wo = shield_curve_w(u, W_max)
        wi = shield_curve_w(u_in, W_max)
        rim_rings.append([
            Vector((u, v, wo + rim_d)),
            Vector((u_in, v_in, wi + rim_d * 0.90)),
            Vector((u_in, v_in, wi - rim_d * 0.90)),
            Vector((u, v, wo - rim_d)),
        ])
    bm_rim = [[bm.verts.new(p) for p in r] for r in rim_rings]
    for idx in range(n_p):
        r0 = bm_rim[idx]
        r1 = bm_rim[(idx + 1) % n_p]
        for k in range(4):
            kn = (k + 1) % 4
            bm.faces.new((r0[k], r0[kn], r1[kn], r1[k])).material_index = 2

    # Top crown bracket (kept strictly <= H so exact height == 1.600m) & pointed bottom iron shoe at v = 0.000
    add_box(bm, Vector((0.0, H - 0.028, shield_curve_w(0.0, W_max))), (0.056, 0.054, rim_d * 2.22), None, mat_idx=2)
    tip_cone = [
        [Vector((0.0, 0.000, 0.004)), Vector((0.007, 0.000, 0.000)), Vector((0.0, 0.000, -0.004)), Vector((-0.007, 0.000, 0.000))],
        [Vector((0.0, 0.115, rim_d * 1.04)), Vector((0.046, 0.115, 0.000)), Vector((0.0, 0.115, -rim_d * 1.04)), Vector((-0.046, 0.115, 0.000))],
    ]
    add_loft(bm, tip_cone, closed_u=True, cap_start=True, cap_end=True, mat_idx=2)

    # 18 domed iron rivets along rim & arch
    rivet_uvs = [(0.0, H - 0.028), (0.0, 0.068)]
    for v_riv in (0.21, 0.40, 0.60, 0.79, 0.98, 1.18):
        hw_r = kite_half_width(v_riv, H, W_max) - 0.025
        rivet_uvs.append((hw_r, v_riv))
        rivet_uvs.append((-hw_r, v_riv))
    for ang_deg in (28, 60):
        ang = math.radians(ang_deg)
        vr = v_sh + (H - v_sh) * (math.sin(ang) ** 0.85) - 0.024 * math.sin(ang)
        ur = (math.cos(ang) ** 0.85) * W_max - 0.024 * math.cos(ang)
        rivet_uvs.append((ur, vr))
        rivet_uvs.append((-ur, vr))
    for ru, rv in rivet_uvs:
        rw = shield_curve_w(ru, W_max) + rim_d + 0.003
        add_ellipsoid(bm, Vector((ru, rv, rw)), (0.0135, 0.0135, 0.0095), u_seg=6, v_seg=4, mat_idx=3)

    # C. Centerpiece Pale Aquamarine Boss Gem + Raised Iron Bezel + 4 Pyramidal Studs!
    boss_v = 1.00
    boss_w = shield_curve_w(0.0, W_max) + thick * 0.5
    bez_pts = []
    for k in range(17):
        a = 2.0 * math.pi * k / 16
        bu = 0.102 * math.cos(a)
        bv = boss_v + 0.128 * math.sin(a)
        bw = shield_curve_w(bu, W_max) + thick * 0.5 + 0.014
        bez_pts.append(Vector((bu, bv, bw)))
    add_tube(bm, bez_pts, [(0.020, 0.017)] * len(bez_pts), n_seg=6, cap_start=False, cap_end=False, mat_idx=2)

    gem_base, gem_mid, gem_table = [], [], []
    gem_apex_w = boss_w + 0.046
    for k in range(8):
        a = 2.0 * math.pi * k / 8 + math.pi / 8.0
        ca, sa = math.cos(a), math.sin(a)
        gem_base.append(Vector((0.092 * ca, boss_v + 0.116 * sa, boss_w + 0.005)))
        gem_mid.append(Vector((0.080 * ca, boss_v + 0.100 * sa, boss_w + 0.030)))
        gem_table.append(Vector((0.044 * ca, boss_v + 0.056 * sa, gem_apex_w)))
    add_loft(bm, [gem_base, gem_mid, gem_table], closed_u=True, cap_start=False, cap_end=True, mat_idx=4)

    for su, sv, sw_x, sw_y in [
        (0.0, boss_v + 0.150, 0.038, 0.046),
        (0.0, boss_v - 0.150, 0.038, 0.046),
        (0.124, boss_v, 0.044, 0.038),
        (-0.124, boss_v, 0.044, 0.038),
    ]:
        sw_z = shield_curve_w(su, W_max) + thick * 0.5 + 0.010
        b0 = bm.verts.new(Vector((su - sw_x, sv, sw_z)))
        b1 = bm.verts.new(Vector((su, sv - sw_y, sw_z)))
        b2 = bm.verts.new(Vector((su + sw_x, sv, sw_z)))
        b3 = bm.verts.new(Vector((su, sv + sw_y, sw_z)))
        apex = bm.verts.new(Vector((su, sv, sw_z + 0.034)))
        for p1, p2 in ((b0, b1), (b1, b2), (b2, b3), (b3, b0)):
            bm.faces.new((p1, p2, apex)).material_index = 3

    # D. Inner Back Hardware: Grip Handle (behind boss), Forearm Strap (below grip), Lower Iron Brace!
    # 1) Lower horizontal iron brace bar (v = 0.42 m)
    hw_bar = kite_half_width(0.42, H, W_max) - 0.040
    bar_pts = [Vector((hw_bar * (-1.0 + 2.0 * k / 6.0), 0.42, shield_curve_w(hw_bar * (-1.0 + 2.0 * k / 6.0), W_max) - thick * 0.5 - 0.008)) for k in range(7)]
    add_tube(bm, bar_pts, [(0.012, 0.022)] * len(bar_pts), n_seg=6, cap_start=True, cap_end=True, mat_idx=2)
    for ru in (-hw_bar * 0.65, 0.0, hw_bar * 0.65):
        add_ellipsoid(bm, Vector((ru, 0.42, shield_curve_w(ru, W_max) - thick * 0.5 - 0.020)), (0.010, 0.010, 0.007), u_seg=6, v_seg=4, mat_idx=3)

    # 2) Vertical leather grip handle behind the boss (centered at v_grip = 0.94 m)
    v_grip = 0.940
    h_v0, h_v1 = v_grip - 0.130, v_grip + 0.130
    h_w_back = -thick * 0.5 - 0.006
    for hv in (h_v0, h_v1):
        add_box(bm, Vector((0.0, hv, h_w_back - 0.005)), (0.140, 0.048, 0.014), None, mat_idx=2)
        for rx in (-0.050, 0.050):
            add_ellipsoid(bm, Vector((rx, hv, h_w_back - 0.014)), (0.0085, 0.0085, 0.0065), u_seg=6, v_seg=4, mat_idx=3)
        add_box(bm, Vector((0.0, hv, h_w_back - 0.028)), (0.026, 0.024, 0.044), None, mat_idx=2)
    grip_w = h_w_back - 0.046  # -0.068m from wood midplane -> glTF gripZ = +0.068m (snug fist wrap!)
    grip_pts = [Vector((0.0, h_v0 + (h_v1 - h_v0) * k / 6.0, grip_w)) for k in range(7)]
    add_tube(bm, grip_pts, [0.019, 0.021, 0.023, 0.024, 0.023, 0.021, 0.019], n_seg=8, cap_start=True, cap_end=True, mat_idx=5)

    # 3) Forearm leather strap (enarme) BELOW the grip at v_strap = 0.68 m (toward the elbow!)
    # Flat wide leather band (40 mm tall along V, 11 mm thick along W) arching snugly 5.5 cm behind back
    v_strap = 0.680
    strap_arch = []
    for k in range(9):
        t = -1.0 + 2.0 * k / 8.0
        su = t * 0.090
        sw = shield_curve_w(su, W_max) - thick * 0.5 - 0.006 - 0.055 * math.cos(t * 0.5 * math.pi)
        strap_arch.append(Vector((su, v_strap, sw)))
    add_tube(bm, strap_arch, [(0.020, 0.0055)] * len(strap_arch), n_seg=6, cap_start=True, cap_end=True, mat_idx=5)
    # Iron anchor brackets & flush brass strap buckle on forearm loop
    for sx in (-0.090, 0.090):
        sw_a = shield_curve_w(sx, W_max) - thick * 0.5 - 0.008
        add_box(bm, Vector((sx, v_strap, sw_a)), (0.028, 0.048, 0.012), None, mat_idx=2)
        add_ellipsoid(bm, Vector((sx, v_strap, sw_a - 0.008)), (0.0075, 0.0075, 0.0055), u_seg=6, v_seg=4, mat_idx=3)
    # Brass strap buckle wrapped flush on the 40 mm forearm leather band
    bk_rot = Matrix((
        (0.76, 0.65, 0.0),
        (0.0,  0.0,  1.0),
        (0.65, -0.76, 0.0),
    ))
    add_buckle_frame(bm, Vector((0.061, v_strap, shield_curve_w(0.061, W_max) - thick * 0.5 - 0.036)), 0.022, 0.044, 0.010, 0.0045, bk_rot, mat_idx=6)

    # E. Map shield-local (u, v, w) -> Blender standalone held-prop frame (held-props.md):
    #   +u -> -X (width along +-X; symmetric)
    #   +v -> +Z (arched top UP -> +Y in glTF, pointed metal foot at Z=0 -> y=0 in glTF!)
    #   +w -> +Y (outer aquamarine boss -> -Z in glTF; inner handle/forearm strap at -Y -> +Z in glTF!)
    # Check det: (-1,0,0) x (0,0,1) = (0,+1,0)! det = +1 (proper rotation, normals intact!)
    rot_m = Matrix((
        (-1.0, 0.0, 0.0),
        ( 0.0, 0.0, 1.0),
        ( 0.0, 1.0, 0.0),
    ))
    for vert in bm.verts:
        vert.co = rot_m @ vert.co

    shield_obj = finalize_mesh(bm, "Rock_KiteShield", mats, smooth=False)

    # Exact glTF coordinates (Blender (x, y, z) -> glTF (x, z, -y)):
    #   grip in Blender: (0, grip_w, v_grip)  -> glTF: [0.0, v_grip, -grip_w]
    #   tip  in Blender: (0, gem_apex_w, boss_v) -> glTF: [0.0, boss_v, -gem_apex_w]
    prop_meta = {
        "grip": [0.0, round(v_grip, 4), round(-grip_w, 4)],
        "tip": [0.0, round(boss_v, 4), round(-gem_apex_w, 4)],
        "height": round(H, 4),
        "radius": round(W_max, 4),
        "grip_blender": [0.0, round(grip_w, 4), round(v_grip, 4)],
        "forearm_strap_y_gltf": round(v_strap, 4),
    }
    return shield_obj, prop_meta


# ---------------------------------------------------------------------------
# 10. Clean Skin Weights (Mixamo bone weights, <=4 per vertex, normalized)
# ---------------------------------------------------------------------------

def smoothstep(edge0: float, edge1: float, x: float) -> float:
    if edge1 == edge0:
        return 1.0 if x >= edge1 else 0.0
    t = max(0.0, min(1.0, (x - edge0) / (edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)


def add_armature_mod(obj: bpy.types.Object, arm: bpy.types.Object) -> None:
    obj.parent = arm
    obj.matrix_parent_inverse = Matrix.Identity(4)
    mod = obj.modifiers.new(name="Armature", type="ARMATURE")
    mod.object = arm


def assign_weights_rigid(obj: bpy.types.Object, bone_name: str) -> None:
    vg = obj.vertex_groups.new(name=f"mixamorig:{bone_name}")
    vg.add([v.index for v in obj.data.vertices], 1.0, "REPLACE")


def set_vweights(obj: bpy.types.Object, vgroups: dict[str, bpy.types.VertexGroup], idx: int, weights: dict[str, float]) -> None:
    items = [(k, w) for k, w in weights.items() if w > 1e-5]
    items.sort(key=lambda kv: kv[1], reverse=True)
    items = items[:4]
    total = sum(w for _, w in items)
    if total <= 1e-6:
        items = [("Hips", 1.0)]
        total = 1.0
    for name, w in items:
        if name not in vgroups:
            vgroups[name] = obj.vertex_groups.new(name=f"mixamorig:{name}")
        vgroups[name].add([idx], w / total, "REPLACE")


def skin_all_meshes(arm: bpy.types.Object, meshes: dict[str, bpy.types.Object]) -> None:
    for obj in meshes.values():
        add_armature_mod(obj, arm)

    assign_weights_rigid(meshes["hair"], "Head")
    assign_weights_rigid(meshes["face"], "Head")

    head_obj = meshes["head"]
    vg_h: dict[str, bpy.types.VertexGroup] = {}
    for v in head_obj.data.vertices:
        z = v.co.z
        if z >= 1.710:
            w = {"Head": 1.0}
        elif z >= 1.635:
            t = smoothstep(1.635, 1.710, z)
            w = {"Head": t, "Neck": 1.0 - t}
        else:
            t = smoothstep(1.560, 1.635, z)
            w = {"Neck": t, "Spine2": 1.0 - t}
        set_vweights(head_obj, vg_h, v.index, w)

    belt_obj = meshes["belt"]
    vg_b: dict[str, bpy.types.VertexGroup] = {}
    for v in belt_obj.data.vertices:
        t = smoothstep(1.10, 1.21, v.co.z)
        set_vweights(belt_obj, vg_b, v.index, {"Spine": t, "Hips": 1.0 - t})

    gamb_obj = meshes["gambeson"]
    vg_g: dict[str, bpy.types.VertexGroup] = {}
    for v in gamb_obj.data.vertices:
        x, z = v.co.x, v.co.z
        ax = abs(x)
        side = "Left" if x >= 0 else "Right"
        if ax > 0.255 and z > 1.38:
            if ax >= 0.340:
                t_el = smoothstep(0.575, 0.655, ax)
                w = {f"{side}ForeArm": t_el, f"{side}Arm": 1.0 - t_el}
            else:
                t_arm = smoothstep(0.255, 0.345, ax)
                w = {f"{side}Arm": t_arm, f"{side}Shoulder": (1.0 - t_arm) * 0.6, "Spine2": (1.0 - t_arm) * 0.4}
        else:
            if z < 1.08:
                t_s = smoothstep(0.95, 1.12, z)
                w = {"Hips": 1.0 - t_s * 0.4, "Spine": t_s * 0.4}
            elif z < 1.24:
                t = smoothstep(1.08, 1.24, z)
                w = {"Spine": t, "Hips": 1.0 - t}
            elif z < 1.40:
                t = smoothstep(1.24, 1.40, z)
                w = {"Spine1": t, "Spine": 1.0 - t}
            elif z < 1.63:
                t = smoothstep(1.40, 1.56, z)
                w = {"Spine2": t, "Spine1": 1.0 - t}
            else:
                t = smoothstep(1.63, 1.70, z)
                w = {"Neck": t * 0.45, "Spine2": 1.0 - t * 0.45}
        set_vweights(gamb_obj, vg_g, v.index, w)

    paul_obj = meshes["pauldrons"]
    vg_p: dict[str, bpy.types.VertexGroup] = {}
    # Identify torso-hugging underarm strap & buckle vertices by material/location (never tear pauldron plates!)
    strap_vidxs: set[int] = set()
    for poly in paul_obj.data.polygons:
        if poly.material_index == 1 or (poly.material_index == 2 and poly.center.z < 1.52 and abs(poly.center.x) < 0.28):
            strap_vidxs.update(poly.vertices)
    for v in paul_obj.data.vertices:
        x = v.co.x
        ax = abs(x)
        side = "Left" if x >= 0 else "Right"
        if v.index in strap_vidxs:
            w = {"Spine2": 0.90, f"{side}Shoulder": 0.10}
        else:
            # Smoothly transition from Shoulder/Spine2 -> Arm so layered plates drape without tearing or sleeve poke
            t = smoothstep(0.22, 0.41, ax)
            w = {f"{side}Arm": t * 0.92, f"{side}Shoulder": (1.0 - t) * 0.55 + t * 0.08, "Spine2": (1.0 - t) * 0.45}
        set_vweights(paul_obj, vg_p, v.index, w)

    arm_obj = meshes["arms"]
    vg_a: dict[str, bpy.types.VertexGroup] = {}
    for v in arm_obj.data.vertices:
        x, y = v.co.x, v.co.y
        ax = abs(x)
        side = "Left" if x >= 0 else "Right"
        if ax < 0.875:
            w = {f"{side}ForeArm": 1.0}
        elif ax < 0.925:
            t = smoothstep(0.875, 0.925, ax)
            w = {f"{side}Hand": t, f"{side}ForeArm": 1.0 - t}
        elif y < ARM_Y - 0.056 and ax < 1.060:
            t2 = smoothstep(0.995, 1.018, ax)
            w = {f"{side}HandThumb2": t2, f"{side}HandThumb1": 1.0 - t2}
        elif ax < 1.018:
            w = {f"{side}Hand": 1.0}
        else:
            dy = y - ARM_Y
            if dy < -0.026:
                fn, split = "Index", 1.070
            elif dy < 0.002:
                fn, split = "Middle", 1.074
            elif dy < 0.029:
                fn, split = "Ring", 1.070
            else:
                fn, split = "Pinky", 1.062
            t1 = smoothstep(1.014, 1.032, ax)
            t2 = smoothstep(split - 0.010, split + 0.010, ax)
            w = {f"{side}Hand": 1.0 - t1, f"{side}Hand{fn}1": t1 * (1.0 - t2), f"{side}Hand{fn}2": t1 * t2}
        set_vweights(arm_obj, vg_a, v.index, w)

    tr_obj = meshes["trousers"]
    vg_t: dict[str, bpy.types.VertexGroup] = {}
    for v in tr_obj.data.vertices:
        x, z = v.co.x, v.co.z
        side = "Left" if x >= 0 else "Right"
        if z >= 1.00:
            w = {"Hips": 1.0}
        elif z >= 0.78:
            # Smooth organic hip-to-thigh blend across the crotch & pelvis (zero hard pinch during walk!)
            t_hip = smoothstep(0.78, 0.99, z)
            # Center groin midline stays smoothly anchored to Hips
            t_mid = smoothstep(0.00, 0.075, abs(x))
            leg_w = (1.0 - t_hip) * t_mid
            w = {"Hips": 1.0 - leg_w, f"{side}UpLeg": leg_w}
        elif z >= 0.56:
            w = {f"{side}UpLeg": 1.0}
        else:
            t = smoothstep(0.48, 0.56, z)
            w = {f"{side}UpLeg": t, f"{side}Leg": 1.0 - t}
        set_vweights(tr_obj, vg_t, v.index, w)

    bt_obj = meshes["boots"]
    vg_bt: dict[str, bpy.types.VertexGroup] = {}
    for v in bt_obj.data.vertices:
        x, y, z = v.co.x, v.co.y, v.co.z
        side = "Left" if x >= 0 else "Right"
        if z >= 0.145:
            w = {f"{side}Leg": 1.0}
        elif z >= 0.085:
            t = smoothstep(0.085, 0.145, z)
            w = {f"{side}Leg": t, f"{side}Foot": 1.0 - t}
        else:
            t_toe = smoothstep(-0.12, -0.17, y)
            w = {f"{side}ToeBase": t_toe, f"{side}Foot": 1.0 - t_toe}
        set_vweights(bt_obj, vg_bt, v.index, w)


# ---------------------------------------------------------------------------
# 11. Standing Guard Pose (Zero Clipping, Natural Guard Hands & Shield!)
# ---------------------------------------------------------------------------

def set_pose_bone_world_delta(arm: bpy.types.Object, bone_name: str, world_rot: Quaternion) -> None:
    pb = arm.pose.bones[f"mixamorig:{bone_name}"]
    pb.rotation_mode = "QUATERNION"
    pb.rotation_quaternion = Quaternion((1, 0, 0, 0))
    bpy.context.view_layer.update()
    basis_q = pb.matrix.to_quaternion()
    pb.rotation_quaternion = basis_q.inverted() @ world_rot @ basis_q
    bpy.context.view_layer.update()


def set_pose_bone_world_target(arm: bpy.types.Object, bone_name: str, world_delta_from_rest: Quaternion) -> None:
    """Set bone so its total world rotation equals world_delta_from_rest @ rest_world_rot."""
    pb = arm.pose.bones[f"mixamorig:{bone_name}"]
    pb.rotation_mode = "QUATERNION"
    pb.rotation_quaternion = Quaternion((1, 0, 0, 0))
    bpy.context.view_layer.update()
    cur_q = pb.matrix.to_quaternion()
    rest_q = arm.data.bones[f"mixamorig:{bone_name}"].matrix_local.to_quaternion()
    pb.rotation_quaternion = cur_q.inverted() @ world_delta_from_rest @ rest_q
    bpy.context.view_layer.update()


def apply_standing_guard_pose(arm: bpy.types.Object, shield_obj: bpy.types.Object, prop_meta: dict) -> None:
    """Pose Rock into his iconic standing guard stance and place the standalone kite shield
    in his posed left hand for the 6 studio approval renders:
    - Right arm relaxed down beside hip, slight elbow bend, massive bare hand with palm
      facing INWARD toward thigh, thumb pointing forward, fingers gently curled inward.
    - Left arm lowered & angled slightly forward/outward so LeftHand grips the vertical
      handle at his left side (leaving all 4 chest clasps & belt buckle unobstructed!)
      and the standalone kite shield stands vertical, in front of his body, aquamarine boss
      facing forward/14 deg outward, sharp metal foot planted cleanly at Z = 0.000.
    """
    arm.data.pose_position = "POSE"
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="POSE")
    for pb in arm.pose.bones:
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = Quaternion((1, 0, 0, 0))
        pb.location = Vector((0, 0, 0))
    bpy.context.view_layer.update()

    # 1. RIGHT ARM (character's right = -X):
    set_pose_bone_world_delta(arm, "RightShoulder", Quaternion(Vector((0, 1, 0)), math.radians(-4.0)))
    set_pose_bone_world_delta(arm, "RightArm", Quaternion(Vector((1, 0, 0)), math.radians(-5.0)) @ Quaternion(Vector((0, 1, 0)), math.radians(-75.0)))
    set_pose_bone_world_delta(arm, "RightForeArm", Quaternion(Vector((1, 0, 0)), math.radians(-16.0)) @ Quaternion(Vector((0, 1, 0)), math.radians(-3.0)))
    set_pose_bone_world_delta(arm, "RightHand", Quaternion(Vector((0, 1, 0)), math.radians(4.0)))
    for fn, c1, c2 in (("Index", -24, -32), ("Middle", -28, -36), ("Ring", -32, -40), ("Pinky", -36, -44)):
        set_pose_bone_world_delta(arm, f"RightHand{fn}1", Quaternion(Vector((0, 1, 0)), math.radians(c1)))
        set_pose_bone_world_delta(arm, f"RightHand{fn}2", Quaternion(Vector((0, 1, 0)), math.radians(c2)))
    set_pose_bone_world_delta(arm, "RightHandThumb1", Quaternion(Vector((0, 0, 1)), math.radians(-16.0)) @ Quaternion(Vector((0, 1, 0)), math.radians(-16.0)))
    set_pose_bone_world_delta(arm, "RightHandThumb2", Quaternion(Vector((0, 1, 0)), math.radians(-14.0)))

    # 2. LEFT ARM (natural forward-bent guard hold reaching out to the shield handle at Z = grip_z!):
    grip_local = Vector(prop_meta["grip_blender"])  # (0.0, -0.078, 0.940) in Blender shield-local space
    ang_out = math.radians(14.0)
    # Shield standalone has +Y = outer aquamarine boss; rotate 180+14 deg around Z so +Y faces (+sin14, -cos14, 0) (FORWARD + 14 deg outward-left!)
    shield_rot_z = math.pi + ang_out
    q_shield = Quaternion(Vector((0, 0, 1)), shield_rot_z)
    des_u = Vector((math.cos(ang_out), math.sin(ang_out), 0.0))
    des_v = Vector((0.0, 0.0, 1.0))
    des_w = Vector((math.sin(ang_out), -math.cos(ang_out), 0.0))

    # Align LeftHand with thumb UP (+Z), knuckles forward (+des_w), palm inward (-des_u) to wrap the vertical handle!
    M_hand_des = Matrix((des_u, des_v, des_w)).transposed()
    M_hand_t = Matrix((Vector((0.0, 0.0, 1.0)), Vector((0.0, -1.0, 0.0)), Vector((1.0, 0.0, 0.0)))).transposed()
    q_hand_world = (M_hand_des @ M_hand_t.inverted()).to_quaternion()

    set_pose_bone_world_delta(arm, "LeftShoulder", Quaternion(Vector((0, 0, 1)), math.radians(-6.0)) @ Quaternion(Vector((0, 1, 0)), math.radians(5.0)))
    set_pose_bone_world_delta(
        arm,
        "LeftArm",
        Quaternion(Vector((1, 0, 0)), math.radians(-6.0)) @ Quaternion(Vector((0, 1, 0)), math.radians(76.5)),
    )

    # Bisect LeftForeArm forward bend so LeftHand grip center lands at exact Z = grip_local.z (0.940m) -> shield tip at EXACT Z = 0.000!
    def pose_left_forearm(fwd_deg: float) -> Vector:
        set_pose_bone_world_delta(
            arm,
            "LeftForeArm",
            Quaternion(Vector((1, 0, 0)), math.radians(-fwd_deg)) @ Quaternion(Vector((0, 1, 0)), math.radians(6.0)),
        )
        set_pose_bone_world_target(arm, "LeftHand", q_hand_world)
        pb_lh = arm.pose.bones["mixamorig:LeftHand"]
        # Curled-fist grip pocket sits +0.095m forward from wrist along palm & -0.015m inward toward fingers
        return (arm.matrix_world @ pb_lh.head) + des_w * 0.095 - des_u * 0.015

    lo_f, hi_f = 5.0, 75.0
    for _ in range(16):
        mid_f = 0.5 * (lo_f + hi_f)
        p_mid = pose_left_forearm(mid_f)
        if p_mid.z < grip_local.z:
            lo_f = mid_f
        else:
            hi_f = mid_f
    palm_world = pose_left_forearm(0.5 * (lo_f + hi_f))
    if abs(palm_world.z - grip_local.z) > 0.010:
        raise RuntimeError(f"LeftHand grip Z ({palm_world.z:.4f}) missed target {grip_local.z:.4f}")

    # Curl left fingers tightly around the vertical handle!
    for fn in ("Index", "Middle", "Ring", "Pinky"):
        set_pose_bone_world_delta(arm, f"LeftHand{fn}1", Quaternion(des_v, math.radians(-72.0)))
        set_pose_bone_world_delta(arm, f"LeftHand{fn}2", Quaternion(des_v, math.radians(-80.0)))
    set_pose_bone_world_delta(arm, "LeftHandThumb1", Quaternion(des_v, math.radians(-30.0)))
    set_pose_bone_world_delta(arm, "LeftHandThumb2", Quaternion(des_v, math.radians(-28.0)))

    # 3. Natural heroic stance on feet
    set_pose_bone_world_delta(arm, "LeftUpLeg", Quaternion(Vector((0, 0, 1)), math.radians(-6.0)))
    set_pose_bone_world_delta(arm, "RightUpLeg", Quaternion(Vector((0, 0, 1)), math.radians(6.0)))

    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.context.view_layer.update()

    # Place standalone shield so its handle grip sits right in Rock's posed left palm and pointed foot touches EXACT Z = 0.000!
    shield_obj.rotation_mode = "XYZ"
    shield_obj.rotation_euler = Euler((0.0, 0.0, shield_rot_z), "XYZ")
    grip_rot = q_shield @ grip_local
    shield_obj.location = Vector((palm_world.x - grip_rot.x, palm_world.y - grip_rot.y, 0.0))
    bpy.context.view_layer.update()
    sh_min_z = evaluated_stats([shield_obj])["bbox_min"][2]
    print(f"[pose] LeftPalm at ({palm_world.x:.3f}, {palm_world.y:.3f}, {palm_world.z:.3f}), shield loc=({shield_obj.location.x:.3f}, {shield_obj.location.y:.3f}, {shield_obj.location.z:.3f}), minZ={sh_min_z:.4f}", flush=True)


# ---------------------------------------------------------------------------
# 12. Validation & Metrics
# ---------------------------------------------------------------------------

def evaluated_stats(objs: list[bpy.types.Object]) -> dict:
    deps = bpy.context.evaluated_depsgraph_get()
    total_tris = 0
    per_obj = {}
    lo = Vector((float("inf"), float("inf"), float("inf")))
    hi = Vector((float("-inf"), float("-inf"), float("-inf")))
    for o in objs:
        if o.type != "MESH":
            continue
        eo = o.evaluated_get(deps)
        me = eo.to_mesh()
        me.calc_loop_triangles()
        per_obj[o.name] = len(me.loop_triangles)
        total_tris += len(me.loop_triangles)
        for v in me.vertices:
            p = eo.matrix_world @ v.co
            lo.x, lo.y, lo.z = min(lo.x, p.x), min(lo.y, p.y), min(lo.z, p.z)
            hi.x, hi.y, hi.z = max(hi.x, p.x), max(hi.y, p.y), max(hi.z, p.z)
        eo.to_mesh_clear()
    return {
        "total_tris": total_tris,
        "per_obj": per_obj,
        "bbox_min": [round(lo.x, 4), round(lo.y, 4), round(lo.z, 4)],
        "bbox_max": [round(hi.x, 4), round(hi.y, 4), round(hi.z, 4)],
        "height": round(hi.z - lo.z, 4),
    }


def verify_mixamo_rig(arm: bpy.types.Object) -> None:
    required = [
        "Hips", "Spine", "Spine1", "Spine2", "Neck", "Head",
        "LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand", "LeftHandMiddle1",
        "RightShoulder", "RightArm", "RightForeArm", "RightHand", "RightHandMiddle1",
        "LeftUpLeg", "LeftLeg", "LeftFoot", "LeftToeBase",
        "RightUpLeg", "RightLeg", "RightFoot", "RightToeBase",
    ]
    by_name = {b.name.replace("mixamorig:", ""): b for b in arm.data.bones}
    missing = [n for n in required if n not in by_name]
    if missing:
        raise RuntimeError(f"Missing required Mixamo bones: {missing}")
    if by_name["Hips"].parent is not None:
        raise RuntimeError("Hips must have no parent")
    if by_name["LeftArm"].head_local.x <= by_name["RightArm"].head_local.x:
        raise RuntimeError("Expected LeftArm at +X and RightArm at -X in Blender (facing -Y)")


# ---------------------------------------------------------------------------
# 13. Studio Lighting & Required Renders
# ---------------------------------------------------------------------------

def setup_render_studio() -> bpy.types.Object:
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 48
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 4
    scene.cycles.diffuse_bounces = 2
    scene.cycles.glossy_bounces = 2
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"

    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0.0
    scene.view_settings.gamma = 1.0

    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    n_out = nt.nodes.new("ShaderNodeOutputWorld")
    n_mix = nt.nodes.new("ShaderNodeMixShader")
    n_lp = nt.nodes.new("ShaderNodeLightPath")
    n_bg_cam = nt.nodes.new("ShaderNodeBackground")
    n_bg_cam.inputs["Color"].default_value = hex_to_linear("#6b7280")
    n_bg_cam.inputs["Strength"].default_value = 1.0
    n_bg_fill = nt.nodes.new("ShaderNodeBackground")
    n_bg_fill.inputs["Color"].default_value = (0.78, 0.80, 0.84, 1.0)
    n_bg_fill.inputs["Strength"].default_value = 0.44
    nt.links.new(n_lp.outputs["Is Camera Ray"], n_mix.inputs["Fac"])
    nt.links.new(n_bg_fill.outputs["Background"], n_mix.inputs[1])
    nt.links.new(n_bg_cam.outputs["Background"], n_mix.inputs[2])
    nt.links.new(n_mix.outputs["Shader"], n_out.inputs["Surface"])

    # Sun from front-left at 45 degrees + soft fill
    key_dir = Vector((1.0, 1.0, -1.35)).normalized()
    key_data = bpy.data.lights.new("KeySun", type="SUN")
    key_data.energy = 2.65
    key_data.angle = math.radians(6.0)
    key_data.color = (1.0, 0.985, 0.96)
    key_obj = bpy.data.objects.new("KeySun", key_data)
    key_obj.rotation_euler = key_dir.to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(key_obj)

    fill_dir = Vector((-1.0, 0.65, -0.75)).normalized()
    fill_data = bpy.data.lights.new("SoftFillSun", type="SUN")
    fill_data.energy = 0.68
    fill_data.angle = math.radians(35.0)
    fill_data.color = (0.94, 0.97, 1.0)
    fill_obj = bpy.data.objects.new("SoftFillSun", fill_data)
    fill_obj.rotation_euler = fill_dir.to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(fill_obj)

    cam_data = bpy.data.cameras.new("StudioCam")
    cam_obj = bpy.data.objects.new("StudioCam", cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj
    return cam_obj


def point_camera(cam: bpy.types.Object, loc: Vector, target: Vector) -> None:
    cam.location = loc
    cam.rotation_euler = (target - loc).to_track_quat("-Z", "Y").to_euler()


def render_all_views(cam: bpy.types.Object, out_dir: Path, samples: int = 48) -> None:
    scene = bpy.context.scene
    scene.cycles.samples = samples
    out_dir.mkdir(parents=True, exist_ok=True)

    # Full-body ortho: 1024x1536, ortho_scale = 2.3 m, consistent ground Z=0 line across all views
    scene.render.resolution_x = 1024
    scene.render.resolution_y = 1536
    cam.data.type = "ORTHO"
    cam.data.sensor_fit = "VERTICAL"
    cam.data.ortho_scale = 2.30
    cam.data.clip_start = 0.1
    cam.data.clip_end = 100.0

    dist = 6.0
    tz = 1.02
    body_views = [
        ("front", Vector((0.15, -dist, tz)), Vector((0.15, 0.0, tz))),
        ("threequarter", Vector((-dist * math.sin(math.radians(32.0)) + 0.16, -dist * math.cos(math.radians(32.0)) - 0.10, tz)), Vector((0.16, -0.10, tz))),
        ("side", Vector((-dist, -0.12, tz)), Vector((0.0, -0.12, tz))),
        ("back", Vector((0.15, dist, tz)), Vector((0.15, 0.0, tz))),
    ]
    for name, loc, tgt in body_views:
        point_camera(cam, loc, tgt)
        scene.render.filepath = str(out_dir / f"{name}.png")
        bpy.ops.render.render(write_still=True)
        print(f"[render] wrote {name}.png", flush=True)

    # Head close-up: 1024x1024 matching head-front.png framing (hair top down to top clasps & upper shield rim)
    scene.render.resolution_x = 1024
    scene.render.resolution_y = 1024
    cam.data.type = "ORTHO"
    cam.data.sensor_fit = "VERTICAL"
    cam.data.ortho_scale = 0.58
    point_camera(cam, Vector((0.04, -dist, 1.76)), Vector((0.04, 0.0, 1.76)))
    scene.render.filepath = str(out_dir / "head.png")
    bpy.ops.render.render(write_still=True)
    print("[render] wrote head.png", flush=True)

    # Far shot: 1280x720, whole 2.00m figure = 90 px tall!
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    cam.data.type = "ORTHO"
    cam.data.sensor_fit = "VERTICAL"
    cam.data.ortho_scale = 16.0
    point_camera(cam, Vector((0.10, -10.0, 1.00)), Vector((0.10, 0.0, 1.00)))
    scene.render.filepath = str(out_dir / "far.png")
    bpy.ops.render.render(write_still=True)
    print("[render] wrote far.png", flush=True)


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main() -> None:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else sys.argv[1:]
    ap = argparse.ArgumentParser()
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--samples", type=int, default=48)
    ap.add_argument("--skip-renders", action="store_true", help="Export GLB and blend only, skip Cycles PNG renders")
    args = ap.parse_args(argv)

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    build_materials()

    arm = build_armature()
    char_meshes = {
        "head": build_head_and_neck(),
        "hair": build_hair(),
        "face": build_face_features(),
        "gambeson": build_gambeson(),
        "pauldrons": build_pauldrons(),
        "belt": build_belt(),
        "arms": build_arms_and_hands(),
        "trousers": build_trousers(),
        "boots": build_boots(),
    }
    skin_all_meshes(arm, char_meshes)
    verify_mixamo_rig(arm)

    # 1. Verify bare-handed character T-pose stats & export bare-handed `rock.glb`!
    arm.data.pose_position = "REST"
    bpy.context.view_layer.update()
    char_list = list(char_meshes.values())
    tpose_stats = evaluated_stats(char_list)
    print(f"[build] Bare-handed Rock T-pose stats: {json.dumps(tpose_stats)}", flush=True)
    if tpose_stats["total_tris"] > 20000:
        raise RuntimeError(f"Character triangle budget exceeded: {tpose_stats['total_tris']} > 20000")

    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    for m in char_list:
        m.select_set(True)
    bpy.context.view_layer.objects.active = arm
    glb_path = out_dir / "rock.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(glb_path),
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_normals=True,
        export_materials="EXPORT",
        export_skins=True,
        export_all_influences=False,
        export_def_bones=False,
        export_animations=False,
    )
    print(f"[export] wrote bare-handed {glb_path} ({glb_path.stat().st_size / 1024:.1f} KB)", flush=True)

    # 2. Build & export standalone static `rock-kite-shield.glb` (held-props.md convention)!
    shield_obj, prop_meta = build_kite_shield()
    bpy.ops.object.select_all(action="DESELECT")
    shield_obj.select_set(True)
    bpy.context.view_layer.objects.active = shield_obj
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    shield_stats = evaluated_stats([shield_obj])
    print(f"[build] Standalone Kite Shield stats: {json.dumps(shield_stats)}", flush=True)
    print(f"[prop] rock-kite-shield.glb metadata (glTF metres): {json.dumps(prop_meta)}", flush=True)
    if tpose_stats["total_tris"] + shield_stats["total_tris"] > 20000:
        raise RuntimeError(f"Combined triangle budget exceeded: {tpose_stats['total_tris'] + shield_stats['total_tris']} > 20000")

    shield_glb_path = out_dir / "rock-kite-shield.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(shield_glb_path),
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_normals=True,
        export_materials="EXPORT",
        export_skins=False,
        export_animations=False,
    )
    print(f"[export] wrote standalone {shield_glb_path} ({shield_glb_path.stat().st_size / 1024:.1f} KB)", flush=True)

    # 3. Pose Rock and place the standalone shield in his posed left hand for studio renders & .blend!
    apply_standing_guard_pose(arm, shield_obj, prop_meta)
    posed_stats = evaluated_stats(char_list + [shield_obj])
    print(f"[pose] Standing guard stats (with shield): {json.dumps(posed_stats)}", flush=True)

    cam = setup_render_studio()
    blend_path = out_dir / "rock.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))
    print(f"[save] wrote {blend_path}", flush=True)

    if not args.skip_renders:
        render_all_views(cam, out_dir, samples=args.samples)

    summary = {
        "tpose_bare": tpose_stats,
        "shield": shield_stats,
        "shield_prop_meta": prop_meta,
        "posed_with_shield": posed_stats,
        "bones": len(arm.data.bones),
        "glb_bytes": glb_path.stat().st_size,
        "shield_glb_bytes": shield_glb_path.stat().st_size,
    }
    (out_dir / "report.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print("[done] Rock bare-handed GLB + standalone kite shield GLB + renders complete.", flush=True)


if __name__ == "__main__":
    main()
