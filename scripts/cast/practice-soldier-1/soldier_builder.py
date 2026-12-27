#!/usr/bin/env python3
"""Procedural Blender mannequin builder for The Lost Princess practice soldiers.

Builds a smooth, stylized character mannequin around a Mixamo T-pose skeleton
(`mixamorig:*`), exports a bare-handed Blockout-ready GLB (metres, Y-up, soles
at y=0, +Z glTF forward -> -Z entity forward via Blockout's mocap loader),
optionally exports the shared standalone static `wooden-sword.glb` prop
following `held-props.md`, renders the 6 standard approval views in Cycles CPU
with the wooden practice sword held in the posed right hand, and saves `.blend`.
"""

from __future__ import annotations

import json
import math
import struct
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

import bpy
import bmesh
from mathutils import Euler, Matrix, Vector


MOCAP_BONES = [
    "Hips",
    "Spine",
    "Spine1",
    "Spine2",
    "Neck",
    "Head",
    "LeftShoulder",
    "LeftArm",
    "LeftForeArm",
    "LeftHand",
    "RightShoulder",
    "RightArm",
    "RightForeArm",
    "RightHand",
    "LeftUpLeg",
    "LeftLeg",
    "LeftFoot",
    "LeftToeBase",
    "RightUpLeg",
    "RightLeg",
    "RightFoot",
    "RightToeBase",
]

REQUIRED_PARENT = {
    "Hips": None,
    "Spine": "Hips",
    "Spine1": "Spine",
    "Spine2": "Spine1",
    "Neck": "Spine2",
    "Head": "Neck",
    "LeftShoulder": "Spine2",
    "LeftArm": "LeftShoulder",
    "LeftForeArm": "LeftArm",
    "LeftHand": "LeftForeArm",
    "RightShoulder": "Spine2",
    "RightArm": "RightShoulder",
    "RightForeArm": "RightArm",
    "RightHand": "RightForeArm",
    "LeftUpLeg": "Hips",
    "LeftLeg": "LeftUpLeg",
    "LeftFoot": "LeftLeg",
    "LeftToeBase": "LeftFoot",
    "RightUpLeg": "Hips",
    "RightLeg": "RightUpLeg",
    "RightFoot": "RightLeg",
    "RightToeBase": "RightFoot",
}


@dataclass
class SoldierColors:
    skin: str
    skin_lip: str
    hair: str
    brow: str
    iris: str
    tunic: str
    tunic_trim: str
    sleeve: str
    leather_strap: str
    leather_belt: str
    leather_glove: str
    leather_boot: str
    boot_sole: str
    trousers: str
    steel: str
    steel_band: str
    brass: str
    wood_blade: str
    wood_guard: str
    sword_wrap: str
    beard: str = "#1b1613"
    freckle: str = "#c0784e"


@dataclass
class SoldierSpec:
    id: str
    name: str
    height: float  # target total height in metres (to top of helmet)
    colors: SoldierColors

    # Proportions
    hips_z_frac: float = 0.515
    shoulder_z_frac: float = 0.795
    neck_z_frac: float = 0.835
    head_base_z_frac: float = 0.872
    shoulder_x: float = 0.205
    hip_x: float = 0.102
    chest_rx: float = 0.212
    chest_ry: float = 0.140
    waist_rx: float = 0.168
    waist_ry: float = 0.118
    pelvis_rx: float = 0.185
    pelvis_ry: float = 0.130
    neck_r: float = 0.064
    upper_arm_len: float = 0.270
    forearm_len: float = 0.250
    hand_len: float = 0.155
    arm_scale: float = 1.0
    leg_scale: float = 1.0

    # Head / face shape
    head_rx: float = 0.088
    head_ry: float = 0.100
    head_rz: float = 0.114
    jaw_width: float = 0.88
    chin_width: float = 0.72
    chin_jut: float = 0.015
    nose_len: float = 0.038
    nose_width: float = 0.028
    nose_tip_up: float = 0.004
    brow_thickness: float = 0.012
    brow_style: str = "cocked"    # "cocked", "strong", "arched"
    smile_asymmetry: float = 0.005
    has_beard: bool = False
    has_freckles: bool = False

    # Hair & gear variants
    hair_style: str = "wavy_chestnut"  # "wavy_chestnut", "tight_curls", "tousled_auburn"
    strap_from_right: bool = True      # True: Right shoulder -> Left hip; False: Left -> Right
    strap_back_buckle: bool = False
    helmet_center_rivets: int = 3
    helmet_brass_trim: bool = False
    shoulder_cap_stud: bool = True
    boot_ankle_buckle: bool = True
    sword_scroll_guard: bool = False
    sword_len: float = 0.96


def smoothstep(t: float) -> float:
    t = max(0.0, min(1.0, t))
    return t * t * (3.0 - 2.0 * t)


# ---------------------------------------------------------------------------
# Color & Material helpers
# ---------------------------------------------------------------------------

def srgb_to_linear_channel(c: float) -> float:
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear(hex_str: str) -> tuple[float, float, float, float]:
    h = hex_str.lstrip("#")
    r = int(h[0:2], 16) / 255.0
    g = int(h[2:4], 16) / 255.0
    b = int(h[4:6], 16) / 255.0
    return (
        srgb_to_linear_channel(r),
        srgb_to_linear_channel(g),
        srgb_to_linear_channel(b),
        1.0,
    )


def make_material(
    name: str,
    hex_color: str,
    roughness: float = 0.65,
    metallic: float = 0.0,
    specular: float = 0.35,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    if hasattr(mat, "use_nodes") and not mat.use_nodes:
        mat.use_nodes = True
    nt = mat.node_tree
    bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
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


def build_materials(c: SoldierColors) -> dict[str, bpy.types.Material]:
    return {
        "skin": make_material("Mat_Skin", c.skin, roughness=0.58, specular=0.32),
        "lip": make_material("Mat_Lip", c.skin_lip, roughness=0.55, specular=0.30),
        "lash": make_material("Mat_Lash", "#221915", roughness=0.65, specular=0.20),
        "hair": make_material("Mat_Hair", c.hair, roughness=0.62, specular=0.28),
        "brow": make_material("Mat_Brow", c.brow, roughness=0.68, specular=0.20),
        "beard": make_material("Mat_Beard", c.beard, roughness=0.72, specular=0.18),
        "sclera": make_material("Mat_Sclera", "#f4f2ee", roughness=0.24, specular=0.55),
        "iris": make_material("Mat_Iris", c.iris, roughness=0.24, specular=0.55),
        "pupil": make_material("Mat_Pupil", "#141110", roughness=0.20, specular=0.60),
        "catchlight": make_material("Mat_Catchlight", "#ffffff", roughness=0.10, specular=0.80),
        "freckle": make_material("Mat_Freckle", c.freckle, roughness=0.65, specular=0.18),
        "tunic": make_material("Mat_Tunic", c.tunic, roughness=0.82, specular=0.18),
        "trim": make_material("Mat_Trim", c.tunic_trim, roughness=0.72, specular=0.25),
        "sleeve": make_material("Mat_Sleeve", c.sleeve, roughness=0.86, specular=0.16),
        "strap": make_material("Mat_Strap", c.leather_strap, roughness=0.56, specular=0.36),
        "belt": make_material("Mat_Belt", c.leather_belt, roughness=0.56, specular=0.36),
        "glove": make_material("Mat_Glove", c.leather_glove, roughness=0.58, specular=0.34),
        "trousers": make_material("Mat_Trousers", c.trousers, roughness=0.84, specular=0.16),
        "boot": make_material("Mat_Boot", c.leather_boot, roughness=0.54, specular=0.38),
        "sole": make_material("Mat_Sole", c.boot_sole, roughness=0.72, specular=0.24),
        # Keep metallic <= 0.25 & roughness >= 0.45 so Blockout (no IBL) matches Cycles closely.
        "steel": make_material("Mat_Steel", c.steel, roughness=0.45, metallic=0.25, specular=0.60),
        "steel_band": make_material("Mat_SteelBand", c.steel_band, roughness=0.46, metallic=0.25, specular=0.58),
        "brass": make_material("Mat_Brass", c.brass, roughness=0.45, metallic=0.25, specular=0.65),
        "wood_blade": make_material("Mat_WoodBlade", c.wood_blade, roughness=0.62, specular=0.30),
        "wood_guard": make_material("Mat_WoodGuard", c.wood_guard, roughness=0.64, specular=0.28),
        "sword_wrap": make_material("Mat_SwordWrap", c.sword_wrap, roughness=0.64, specular=0.30),
    }


# ---------------------------------------------------------------------------
# BMesh procedural geometry helpers
# ---------------------------------------------------------------------------

def smooth_mesh(obj: bpy.types.Object) -> None:
    me = obj.data
    if len(me.polygons) > 0:
        me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    me.update()


def new_mesh_obj(name: str, bm: bmesh.types.BMesh, mat: bpy.types.Material, col: bpy.types.Collection) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    col.objects.link(obj)
    obj.data.materials.append(mat)
    smooth_mesh(obj)
    return obj


def add_loft(
    bm: bmesh.types.BMesh,
    rings: list[list[Vector]],
    cap_start: bool = True,
    cap_end: bool = True,
    closed_u: bool = True,
) -> None:
    """Connect a sequence of equal-length vertex rings into a clean quad loft."""
    n = len(rings[0])
    bm_rings = [[bm.verts.new(p) for p in ring] for ring in rings]

    for i in range(len(bm_rings) - 1):
        r0 = bm_rings[i]
        r1 = bm_rings[i + 1]
        count = n if closed_u else n - 1
        for j in range(count):
            jn = (j + 1) % n
            try:
                bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
            except ValueError:
                pass

    if cap_start and closed_u:
        c0 = sum((p for p in rings[0]), Vector()) / n
        cv0 = bm.verts.new(c0)
        r0 = bm_rings[0]
        for j in range(n):
            jn = (j + 1) % n
            try:
                bm.faces.new((r0[jn], r0[j], cv0))
            except ValueError:
                pass

    if cap_end and closed_u:
        c1 = sum((p for p in rings[-1]), Vector()) / n
        cv1 = bm.verts.new(c1)
        r1 = bm_rings[-1]
        for j in range(n):
            jn = (j + 1) % n
            try:
                bm.faces.new((r1[j], r1[jn], cv1))
            except ValueError:
                pass


def ellipse_ring(
    center: Vector,
    rx: float,
    ry: float,
    segs: int = 20,
    axis_u: Vector = Vector((1, 0, 0)),
    axis_v: Vector = Vector((0, 1, 0)),
    mod_fn: Callable[[float], tuple[float, float]] | None = None,
) -> list[Vector]:
    pts = []
    for k in range(segs):
        ang = (2.0 * math.pi * k) / segs
        ca, sa = math.cos(ang), math.sin(ang)
        sx, sy = (1.0, 1.0) if mod_fn is None else mod_fn(ang)
        pts.append(center + axis_u * (rx * sx * ca) + axis_v * (ry * sy * sa))
    return pts


def catmull_rom(pts: list[Vector], samples_per_seg: int = 3) -> list[Vector]:
    """Smoothly subdivide a polyline with Catmull-Rom interpolation."""
    if len(pts) < 3:
        return list(pts)
    ext = [pts[0] + (pts[0] - pts[1])] + list(pts) + [pts[-1] + (pts[-1] - pts[-2])]
    out: list[Vector] = []
    for i in range(1, len(ext) - 2):
        p0, p1, p2, p3 = ext[i - 1], ext[i], ext[i + 1], ext[i + 2]
        for s in range(samples_per_seg):
            t = s / samples_per_seg
            t2 = t * t
            t3 = t2 * t
            q = 0.5 * (
                (2.0 * p1)
                + (-p0 + p2) * t
                + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2
                + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3
            )
            out.append(q)
    out.append(pts[-1].copy())
    return out


def add_tube(
    bm: bmesh.types.BMesh,
    pts: list[Vector],
    radii: list[float] | list[tuple[float, float]],
    segs: int = 10,
    cap_start: bool = True,
    cap_end: bool = True,
    up_hint: Vector = Vector((0, 0, 1)),
) -> None:
    """Sweep a circular or elliptical cross-section along a 3D polyline."""
    rings = []
    n_pts = len(pts)
    prev_n = None
    for i, p in enumerate(pts):
        if i == 0:
            t = (pts[1] - pts[0]).normalized()
        elif i == n_pts - 1:
            t = (pts[-1] - pts[-2]).normalized()
        else:
            t = (pts[i + 1] - pts[i - 1]).normalized()
        if t.length < 1e-6:
            t = Vector((0, 0, 1))
        if prev_n is None:
            ref = up_hint if abs(t.dot(up_hint)) < 0.92 else Vector((1, 0, 0))
            u = t.cross(ref).normalized()
        else:
            u = prev_n - t * prev_n.dot(t)
            u = u.normalized() if u.length > 1e-6 else t.cross(Vector((1, 0, 0))).normalized()
        v = t.cross(u).normalized()
        prev_n = u

        r = radii[i]
        rx, ry = (r, r) if isinstance(r, (int, float)) else r
        ring = []
        for k in range(segs):
            ang = 2.0 * math.pi * k / segs
            ring.append(p + u * (rx * math.cos(ang)) + v * (ry * math.sin(ang)))
        rings.append(ring)
    add_loft(bm, rings, cap_start=cap_start, cap_end=cap_end, closed_u=True)


def add_hair_lock(
    bm: bmesh.types.BMesh,
    ctrl_pts: list[Vector],
    r_base: float,
    r_mid: float,
    r_tip: float,
    segs: int = 8,
    flatness: float = 0.78,
) -> None:
    """Create a smooth sculpted Pixar-style wavy lock with rounded tapered tip."""
    pts = catmull_rom(ctrl_pts, samples_per_seg=2)
    n = len(pts)
    rads: list[tuple[float, float]] = []
    for i in range(n):
        t = i / max(n - 1, 1)
        if t < 0.45:
            u = t / 0.45
            r = r_base + (r_mid - r_base) * math.sin(u * math.pi * 0.5)
        else:
            u = (t - 0.45) / 0.55
            r = r_mid * (1.0 - u * u) + r_tip * (u * u)
        rads.append((r, r * flatness))
    add_tube(bm, pts, rads, segs=segs, cap_start=True, cap_end=True)


def add_ellipsoid(
    bm: bmesh.types.BMesh,
    center: Vector,
    radii: tuple[float, float, float],
    rot: Euler = Euler((0, 0, 0)),
    u_segs: int = 12,
    v_segs: int = 8,
) -> None:
    mat = Matrix.Translation(center) @ rot.to_matrix().to_4x4() @ Matrix.Diagonal((radii[0], radii[1], radii[2], 1.0))
    bmesh.ops.create_uvsphere(bm, u_segments=u_segs, v_segments=v_segs, radius=1.0, matrix=mat)


def add_box(
    bm: bmesh.types.BMesh,
    center: Vector,
    size: tuple[float, float, float],
    rot: Euler = Euler((0, 0, 0)),
    bevel: float = 0.0,
) -> None:
    mat = Matrix.Translation(center) @ rot.to_matrix().to_4x4() @ Matrix.Diagonal((size[0], size[1], size[2], 1.0))
    res = bmesh.ops.create_cube(bm, size=1.0, matrix=mat)
    if bevel > 0.0:
        verts = res["verts"]
        edges = list({e for v in verts for e in v.link_edges})
        bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=2, affect="EDGES", clamp_overlap=True)


# ---------------------------------------------------------------------------
# Skeleton construction (Mixamo T-pose)
# ---------------------------------------------------------------------------

def compute_joints(spec: SoldierSpec) -> dict[str, Vector]:
    """Compute anatomical joint coordinates in Blender Z-up, facing -Y, soles at Z=0."""
    h = spec.height
    hips_z = h * spec.hips_z_frac
    sh_z = h * spec.shoulder_z_frac
    neck_z = h * spec.neck_z_frac
    head_z = h * spec.head_base_z_frac
    crown_z = h - 0.036

    spine_z = hips_z + (sh_z - hips_z) * 0.22
    spine1_z = hips_z + (sh_z - hips_z) * 0.54
    spine2_z = hips_z + (sh_z - hips_z) * 0.82

    sh_x = spec.shoulder_x
    ua = spec.upper_arm_len
    fa = spec.forearm_len
    hl = spec.hand_len

    hip_x = spec.hip_x
    up_leg_z = hips_z - 0.055
    knee_z = up_leg_z * 0.545
    ankle_z = 0.088
    toe_z = 0.026

    # In Blender facing -Y: Left is +X, Right is -X.
    j = {
        "Hips": Vector((0.0, 0.005, hips_z)),
        "Spine": Vector((0.0, 0.008, spine_z)),
        "Spine1": Vector((0.0, 0.012, spine1_z)),
        "Spine2": Vector((0.0, 0.015, spine2_z)),
        "Neck": Vector((0.0, 0.010, neck_z)),
        "Head": Vector((0.0, 0.000, head_z)),
        "HeadTop_End": Vector((0.0, -0.005, crown_z)),
    }

    for side, sgn in (("Left", 1.0), ("Right", -1.0)):
        j[f"{side}Shoulder"] = Vector((sgn * (sh_x * 0.34), 0.015, sh_z))
        j[f"{side}Arm"] = Vector((sgn * sh_x, 0.018, sh_z))
        j[f"{side}ForeArm"] = Vector((sgn * (sh_x + ua), 0.022, sh_z))
        j[f"{side}Hand"] = Vector((sgn * (sh_x + ua + fa), 0.022, sh_z))
        j[f"{side}HandMiddle1"] = Vector((sgn * (sh_x + ua + fa + hl * 0.55), 0.022, sh_z))
        j[f"{side}HandMiddleEnd"] = Vector((sgn * (sh_x + ua + fa + hl), 0.022, sh_z))
        j[f"{side}HandIndex1"] = Vector((sgn * (sh_x + ua + fa + hl * 0.52), -0.002, sh_z))
        j[f"{side}HandIndexEnd"] = Vector((sgn * (sh_x + ua + fa + hl * 0.94), -0.002, sh_z))
        j[f"{side}HandThumb1"] = Vector((sgn * (sh_x + ua + fa + hl * 0.24), -0.025, sh_z - 0.005))
        j[f"{side}HandThumbEnd"] = Vector((sgn * (sh_x + ua + fa + hl * 0.58), -0.048, sh_z - 0.010))

        j[f"{side}UpLeg"] = Vector((sgn * hip_x, 0.005, up_leg_z))
        j[f"{side}Leg"] = Vector((sgn * hip_x, -0.002, knee_z))
        j[f"{side}Foot"] = Vector((sgn * hip_x, 0.015, ankle_z))
        j[f"{side}ToeBase"] = Vector((sgn * hip_x, -0.105, toe_z))
        j[f"{side}Toe_End"] = Vector((sgn * hip_x, -0.175, toe_z))

    return j


def build_armature(spec: SoldierSpec, joints: dict[str, Vector], col: bpy.types.Collection) -> bpy.types.Object:
    arm_data = bpy.data.armatures.new(f"{spec.id}_Armature")
    arm_obj = bpy.data.objects.new(f"{spec.id}_Armature", arm_data)
    col.objects.link(arm_obj)

    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")
    eb = arm_data.edit_bones

    specs: list[tuple[str, str | None, Vector, Vector]] = [
        ("Hips", None, joints["Hips"], joints["Spine"]),
        ("Spine", "Hips", joints["Spine"], joints["Spine1"]),
        ("Spine1", "Spine", joints["Spine1"], joints["Spine2"]),
        ("Spine2", "Spine1", joints["Spine2"], joints["Neck"]),
        ("Neck", "Spine2", joints["Neck"], joints["Head"]),
        ("Head", "Neck", joints["Head"], joints["HeadTop_End"]),
    ]
    for side in ("Left", "Right"):
        specs.extend([
            (f"{side}Shoulder", "Spine2", joints[f"{side}Shoulder"], joints[f"{side}Arm"]),
            (f"{side}Arm", f"{side}Shoulder", joints[f"{side}Arm"], joints[f"{side}ForeArm"]),
            (f"{side}ForeArm", f"{side}Arm", joints[f"{side}ForeArm"], joints[f"{side}Hand"]),
            (f"{side}Hand", f"{side}ForeArm", joints[f"{side}Hand"], joints[f"{side}HandMiddle1"]),
            (f"{side}HandMiddle1", f"{side}Hand", joints[f"{side}HandMiddle1"], joints[f"{side}HandMiddleEnd"]),
            (f"{side}HandIndex1", f"{side}Hand", joints[f"{side}HandIndex1"], joints[f"{side}HandIndexEnd"]),
            (f"{side}HandThumb1", f"{side}Hand", joints[f"{side}HandThumb1"], joints[f"{side}HandThumbEnd"]),
            (f"{side}UpLeg", "Hips", joints[f"{side}UpLeg"], joints[f"{side}Leg"]),
            (f"{side}Leg", f"{side}UpLeg", joints[f"{side}Leg"], joints[f"{side}Foot"]),
            (f"{side}Foot", f"{side}Leg", joints[f"{side}Foot"], joints[f"{side}ToeBase"]),
            (f"{side}ToeBase", f"{side}Foot", joints[f"{side}ToeBase"], joints[f"{side}Toe_End"]),
        ])

    created: dict[str, bpy.types.EditBone] = {}
    for name, parent_name, head, tail in specs:
        b = eb.new(f"mixamorig:{name}")
        b.head = head.copy()
        b.tail = tail.copy()
        b.use_deform = True
        if parent_name is not None:
            b.parent = created[parent_name]
            b.use_connect = False
        created[name] = b

    bpy.ops.object.mode_set(mode="OBJECT")
    return arm_obj


# ---------------------------------------------------------------------------
# Tunic parametric surface (shared by tunic, trim, diagonal strap, belt)
# ---------------------------------------------------------------------------

def tunic_profile(spec: SoldierSpec, joints: dict[str, Vector], z: float) -> tuple[float, float, float]:
    """Return (rx, ry, y_center) of the torso/tunic shell at height z."""
    z_hem = joints["Hips"].z - 0.175
    z_belt = joints["Spine"].z + 0.015
    z_chest = joints["Spine2"].z + 0.020
    z_sh = joints["LeftArm"].z + 0.025
    z_col = joints["Neck"].z + 0.005

    def lerp(a: float, b: float, t: float) -> float:
        s = smoothstep(t)
        return a + (b - a) * s

    if z <= z_belt:
        t = (z - z_hem) / max(z_belt - z_hem, 1e-4)
        # Generous A-line skirt flare clears bloused thighs even during deep fight lunges!
        rx = lerp(spec.pelvis_rx * 1.28, spec.waist_rx, t)
        ry = lerp(spec.pelvis_ry * 1.24, spec.waist_ry, t)
        yc = lerp(0.005, 0.010, t)
    elif z <= z_chest:
        t = (z - z_belt) / max(z_chest - z_belt, 1e-4)
        rx = lerp(spec.waist_rx, spec.chest_rx, t)
        ry = lerp(spec.waist_ry, spec.chest_ry, t)
        yc = lerp(0.010, 0.010, t)
    elif z <= z_sh:
        t = (z - z_chest) / max(z_sh - z_chest, 1e-4)
        rx = lerp(spec.chest_rx, spec.shoulder_x * 0.96, t)
        ry = lerp(spec.chest_ry, spec.chest_ry * 0.80, t)
        yc = lerp(0.010, 0.014, t)
    else:
        t = (z - z_sh) / max(z_col - z_sh, 1e-4)
        rx = lerp(spec.shoulder_x * 0.96, spec.neck_r + 0.018, t)
        ry = lerp(spec.chest_ry * 0.80, spec.neck_r + 0.016, t)
        yc = lerp(0.014, 0.010, t)
    return rx, ry, yc


def tunic_point(
    spec: SoldierSpec,
    joints: dict[str, Vector],
    z: float,
    ang: float,
    offset: float = 0.0,
    quilt_amp: float = 0.0090,
) -> Vector:
    """Point on tunic surface at height z and angle ang (0=+X, -pi/2=-Y front, pi/2=+Y back)."""
    rx, ry, yc = tunic_profile(spec, joints, z)
    q = quilt_amp * (abs(math.sin(6.0 * (ang + math.pi * 0.5))) ** 0.45) if quilt_amp > 0.0 else 0.0
    z_chest = joints["Spine2"].z + 0.015
    chest_bump = 0.0
    if math.sin(ang) < 0:
        f = max(0.0, 1.0 - abs(z - z_chest) / 0.14)
        chest_bump = 0.012 * f * ((-math.sin(ang)) ** 1.5)
    x = (rx + offset + q) * math.cos(ang)
    y = yc + (ry + offset + q + chest_bump) * math.sin(ang)
    return Vector((x, y, z))


# ---------------------------------------------------------------------------
# Body & Outfit Builders
# ---------------------------------------------------------------------------

def build_head_and_face(
    spec: SoldierSpec,
    joints: dict[str, Vector],
    mats: dict[str, bpy.types.Material],
    col: bpy.types.Collection,
) -> list[tuple[bpy.types.Object, str]]:
    """Build neck, stylized head, ears, soft nose, hooded expressive eyes, brows, smile, beard/freckles."""
    out: list[tuple[bpy.types.Object, str]] = []
    hc = Vector((0.0, -0.004, joints["Head"].z + spec.head_rz * 0.80))
    rx, ry, rz = spec.head_rx, spec.head_ry, spec.head_rz

    # 1. Neck (skin)
    bm_neck = bmesh.new()
    z0 = joints["Neck"].z - 0.045
    z1 = joints["Head"].z + 0.036
    rings = []
    for k in range(7):
        t = k / 6.0
        z = z0 + (z1 - z0) * t
        r_mult = 1.15 - 0.20 * math.sin(t * math.pi * 0.85)
        r = spec.neck_r * r_mult
        yc = 0.010 * (1.0 - t)
        rings.append(ellipse_ring(Vector((0.0, yc, z)), r * 1.02, r * 0.98, segs=16))
    add_loft(bm_neck, rings, cap_start=True, cap_end=True)
    out.append((new_mesh_obj("Neck", bm_neck, mats["skin"], col), "NECK_HEAD"))

    # 2. Stylized Head Shell
    bm_head = bmesh.new()
    n_lat = 18
    n_lon = 24
    head_rings = []
    for i in range(1, n_lat):
        u = i / n_lat
        lat = -math.pi * 0.5 + u * math.pi
        z_local = rz * math.sin(lat)
        base_r = math.cos(lat)
        ring = []
        for j in range(n_lon):
            ang = 2.0 * math.pi * j / n_lon
            ca, sa = math.cos(ang), math.sin(ang)
            is_front = max(0.0, -sa)
            is_back = max(0.0, sa)

            wx = rx * base_r
            wy = ry * base_r

            if u < 0.46:
                jf = 1.0 - (u / 0.46)
                jaw_x_factor = 1.0 - jf * (1.0 - spec.jaw_width)
                jaw_bell = math.exp(-((u - 0.24) / 0.13) ** 2)
                corner = (abs(ca) * (0.45 + 0.55 * is_front)) ** 1.1
                wx *= jaw_x_factor + 0.22 * max(0.0, spec.jaw_width - 0.55) * corner * jaw_bell
                if u < 0.22:
                    cf = 1.0 - (u / 0.22)
                    wx *= 1.0 - cf * (1.0 - spec.chin_width) * 0.55
                chin_bump = spec.chin_jut * (is_front ** 2.0) * math.exp(-((u - 0.16) / 0.11) ** 2)
                wy += chin_bump
                wy *= 1.0 - 0.16 * is_back * jf

            cheek = 0.008 * (abs(ca) * is_front) * math.exp(-((u - 0.46) / 0.11) ** 2)
            wx += cheek
            brow_p = 0.006 * (is_front ** 2.2) * math.exp(-((u - 0.64) / 0.07) ** 2)
            wy += brow_p

            eye_side = math.exp(-((abs(ca) - 0.42) / 0.20) ** 2)
            socket = 0.009 * (is_front ** 2.0) * eye_side * math.exp(-((u - 0.54) / 0.07) ** 2)
            wy -= socket

            if u > 0.55:
                occ = 0.010 * is_back * math.sin((u - 0.55) / 0.45 * math.pi)
                wy += occ

            ring.append(Vector((hc.x + wx * ca, hc.y + wy * sa, hc.z + z_local)))
        head_rings.append(ring)

    add_loft(bm_head, head_rings, cap_start=True, cap_end=True)

    # Ears
    for sgn in (-1.0, 1.0):
        ear_c = Vector((hc.x + sgn * (rx * 0.96), hc.y + 0.008, hc.z - 0.005))
        add_ellipsoid(
            bm_head,
            ear_c,
            (0.012, 0.019, 0.028),
            Euler((math.radians(8), math.radians(-sgn * 14), math.radians(sgn * 12))),
            u_segs=10,
            v_segs=8,
        )

    # Stylized nose
    nw = spec.nose_width
    nl = spec.nose_len
    n_z_top = hc.z + 0.012
    n_z_tip = hc.z - nl * 0.65 + spec.nose_tip_up
    bridge_pts = [
        Vector((hc.x, hc.y - ry * 0.87, n_z_top)),
        Vector((hc.x, hc.y - ry * 1.03, hc.z - nl * 0.30)),
        Vector((hc.x, hc.y - ry * 1.15, n_z_tip)),
        Vector((hc.x, hc.y - ry * 0.93, hc.z - nl * 0.84)),
    ]
    add_tube(
        bm_head,
        bridge_pts,
        [(nw * 0.28, nw * 0.26), (nw * 0.31, nw * 0.28), (nw * 0.40, nw * 0.34), (nw * 0.26, nw * 0.20)],
        segs=10,
    )
    add_ellipsoid(
        bm_head,
        Vector((hc.x, hc.y - ry * 1.13, n_z_tip - 0.002)),
        (nw * 0.44, nw * 0.38, nw * 0.34),
        u_segs=10,
        v_segs=8,
    )
    for sgn in (-1.0, 1.0):
        add_ellipsoid(
            bm_head,
            Vector((hc.x + sgn * nw * 0.38, hc.y - ry * 1.03, n_z_tip - 0.006)),
            (nw * 0.27, nw * 0.25, nw * 0.20),
            u_segs=8,
            v_segs=6,
        )

    # 3. Expressive Hooded Eyes
    eye_x = rx * 0.39
    eye_z = hc.z + 0.006
    eye_y = hc.y - ry * 0.84
    eye_r = 0.0165

    bm_scl = bmesh.new()
    bm_iri = bmesh.new()
    bm_pup = bmesh.new()
    bm_cat = bmesh.new()
    bm_lsh = bmesh.new()

    for sgn in (-1.0, 1.0):
        ec = Vector((hc.x + sgn * eye_x, eye_y, eye_z))
        rot_e = Euler((0.0, 0.0, math.radians(-sgn * 9.0)))
        add_ellipsoid(bm_scl, ec, (eye_r * 1.06, eye_r * 0.68, eye_r * 0.86), rot_e, u_segs=14, v_segs=10)
        ic = ec + Vector((sgn * 0.001, -eye_r * 0.52, -0.0005))
        add_ellipsoid(bm_iri, ic, (eye_r * 0.62, eye_r * 0.28, eye_r * 0.60), rot_e, u_segs=12, v_segs=8)
        pc = ec + Vector((sgn * 0.0015, -eye_r * 0.70, -0.0005))
        add_ellipsoid(bm_pup, pc, (eye_r * 0.32, eye_r * 0.18, eye_r * 0.32), rot_e, u_segs=10, v_segs=6)
        cc = ec + Vector((sgn * 0.0015 - 0.0036, -eye_r * 0.83, 0.0036))
        add_ellipsoid(bm_cat, cc, (0.0024, 0.0014, 0.0024), u_segs=6, v_segs=4)

        lid_pts_up = [
            ec + Vector((-sgn * eye_r * 1.08, -eye_r * 0.25, eye_r * 0.12)),
            ec + Vector((-sgn * eye_r * 0.45, -eye_r * 0.68, eye_r * 0.66)),
            ec + Vector((sgn * eye_r * 0.35, -eye_r * 0.68, eye_r * 0.64)),
            ec + Vector((sgn * eye_r * 1.05, -eye_r * 0.22, eye_r * 0.14)),
        ]
        add_tube(bm_head, lid_pts_up, [(0.0035, 0.003), (0.0060, 0.005), (0.0058, 0.005), (0.0035, 0.003)], segs=7)

        lid_pts_dn = [
            ec + Vector((-sgn * eye_r * 0.98, -eye_r * 0.24, -eye_r * 0.36)),
            ec + Vector((0.0, -eye_r * 0.64, -eye_r * 0.64)),
            ec + Vector((sgn * eye_r * 0.98, -eye_r * 0.22, -eye_r * 0.34)),
        ]
        add_tube(bm_head, lid_pts_dn, [0.0032, 0.0042, 0.0032], segs=6)

        lash_pts = [
            ec + Vector((-sgn * eye_r * 1.02, -eye_r * 0.36, eye_r * 0.10)),
            ec + Vector((-sgn * eye_r * 0.35, -eye_r * 0.72, eye_r * 0.54)),
            ec + Vector((sgn * eye_r * 0.35, -eye_r * 0.72, eye_r * 0.52)),
            ec + Vector((sgn * eye_r * 1.00, -eye_r * 0.32, eye_r * 0.12)),
        ]
        add_tube(bm_lsh, lash_pts, [0.0018, 0.0028, 0.0028, 0.0018], segs=6)

    out.append((new_mesh_obj("Head", bm_head, mats["skin"], col), "HEAD"))
    out.append((new_mesh_obj("Eyes_Sclera", bm_scl, mats["sclera"], col), "HEAD"))
    out.append((new_mesh_obj("Eyes_Iris", bm_iri, mats["iris"], col), "HEAD"))
    out.append((new_mesh_obj("Eyes_Pupil", bm_pup, mats["pupil"], col), "HEAD"))
    out.append((new_mesh_obj("Eyes_Catchlight", bm_cat, mats["catchlight"], col), "HEAD"))
    out.append((new_mesh_obj("Eyes_Lashes", bm_lsh, mats["lash"], col), "HEAD"))

    # 4. Eyebrows
    bm_brow = bmesh.new()
    bt = spec.brow_thickness
    for sgn in (-1.0, 1.0):
        raise_l = 0.005 if (spec.brow_style == "cocked" and sgn > 0) else 0.0
        inner_up = 0.005 if spec.brow_style == "arched" else -0.001
        mid_arch = 0.008 if spec.brow_style == "arched" else (0.005 + raise_l)
        outer_drop = -0.001 if spec.brow_style == "arched" else (-0.002 + raise_l * 0.4)
        bz = eye_z + 0.022
        pts = [
            Vector((hc.x + sgn * (eye_x * 0.30), hc.y - ry * 0.96, bz + inner_up)),
            Vector((hc.x + sgn * (eye_x * 0.72), hc.y - ry * 0.96, bz + mid_arch)),
            Vector((hc.x + sgn * (eye_x * 1.18), hc.y - ry * 0.90, bz + mid_arch * 0.85)),
            Vector((hc.x + sgn * (eye_x * 1.54), hc.y - ry * 0.78, bz + outer_drop)),
        ]
        rads = [
            (bt * 0.52, bt * 0.36),
            (bt * 0.68, bt * 0.44),
            (bt * 0.58, bt * 0.40),
            (bt * 0.28, bt * 0.22),
        ]
        add_tube(bm_brow, pts, rads, segs=8)
    out.append((new_mesh_obj("Eyebrows", bm_brow, mats["brow"], col), "HEAD"))

    # 5. Mouth / Warm Smile
    bm_mouth = bmesh.new()
    mz = hc.z - nl - 0.018
    my = hc.y - ry * 0.92
    mw = rx * 0.44
    asym = spec.smile_asymmetry
    m_pts = [
        Vector((hc.x - mw, my + 0.015, mz + 0.006 - asym * 0.2)),
        Vector((hc.x - mw * 0.45, my + 0.003, mz - 0.001)),
        Vector((hc.x, my - 0.001, mz - 0.002)),
        Vector((hc.x + mw * 0.45, my + 0.003, mz + 0.000 + asym * 0.4)),
        Vector((hc.x + mw, my + 0.015, mz + 0.007 + asym)),
    ]
    add_tube(bm_mouth, m_pts, [0.0016, 0.0026, 0.0030, 0.0026, 0.0016], segs=7)
    out.append((new_mesh_obj("Mouth", bm_mouth, mats["lip"], col), "HEAD"))

    # 6. Seamless Sculpted Full Black Beard & Curled Moustache (Soldier 2!)
    if spec.has_beard:
        bm_beard = bmesh.new()
        n_ang = 21
        beard_levels = [
            (-rz * 1.07, 0.52, 0.48, -0.012, 0.000),
            (-rz * 0.96, 0.84, 0.86, -0.014, 0.000),
            (-rz * 0.78, 1.02, 1.05, -0.012, 0.000),
            (-rz * 0.56, 1.08, 1.08, -0.006, 0.006),
            (-rz * 0.34, 1.08, 1.04, 0.000, 0.022),
            (-rz * 0.14, 1.04, 0.98, 0.006, 0.044),
        ]
        outer_rows = []
        inner_rows = []
        for z_off, sx, sy, yb, mdrop in beard_levels:
            row_o = []
            row_i = []
            for k in range(n_ang):
                t = k / (n_ang - 1)
                ang = 0.06 - (math.pi + 0.12) * t
                ca, sa = math.cos(ang), math.sin(ang)
                front = max(0.0, -sa)
                z_cur = hc.z + z_off - mdrop * (front ** 2.2)
                px_o = hc.x + (rx * sx + 0.006) * ca
                py_o = hc.y + yb + (ry * sy + 0.008) * sa
                px_i = hc.x + (rx * sx * 0.78) * ca
                py_i = hc.y + yb + (ry * sy * 0.78) * sa
                row_o.append(Vector((px_o, py_o, z_cur)))
                row_i.append(Vector((px_i, py_i, z_cur)))
            outer_rows.append([bm_beard.verts.new(p) for p in row_o])
            inner_rows.append([bm_beard.verts.new(p) for p in row_i])

        n_lev = len(beard_levels)
        for il in range(n_lev - 1):
            for k in range(n_ang - 1):
                bm_beard.faces.new((outer_rows[il][k], outer_rows[il][k + 1], outer_rows[il + 1][k + 1], outer_rows[il + 1][k]))
                bm_beard.faces.new((inner_rows[il][k + 1], inner_rows[il][k], inner_rows[il + 1][k], inner_rows[il + 1][k + 1]))
            bm_beard.faces.new((inner_rows[il][0], outer_rows[il][0], outer_rows[il + 1][0], inner_rows[il + 1][0]))
            bm_beard.faces.new((outer_rows[il][-1], inner_rows[il][-1], inner_rows[il + 1][-1], outer_rows[il + 1][-1]))
        for k in range(n_ang - 1):
            bm_beard.faces.new((outer_rows[-1][k], outer_rows[-1][k + 1], inner_rows[-1][k + 1], inner_rows[-1][k]))
            bm_beard.faces.new((inner_rows[0][k], inner_rows[0][k + 1], outer_rows[0][k + 1], outer_rows[0][k]))

        bm_s2lip = bmesh.new()
        sm_pts = [
            Vector((hc.x - rx * 0.36, hc.y - ry * 0.90, mz + 0.006)),
            Vector((hc.x, hc.y - ry * 1.03, mz - 0.002)),
            Vector((hc.x + rx * 0.36, hc.y - ry * 0.90, mz + 0.006)),
        ]
        add_tube(bm_s2lip, sm_pts, [0.0045, 0.0065, 0.0045], segs=8)
        out.append((new_mesh_obj("Beard_SmileLip", bm_s2lip, mats["skin"], col), "HEAD"))

        add_ellipsoid(
            bm_beard,
            Vector((hc.x, hc.y - ry * 1.00, mz - 0.015)),
            (0.013, 0.010, 0.011),
            u_segs=8,
            v_segs=6,
        )

        mst_z = mz + 0.010
        mst_y = hc.y - ry * 1.04
        for sgn in (-1.0, 1.0):
            m_curve = catmull_rom([
                Vector((hc.x, mst_y - 0.004, mst_z + 0.002)),
                Vector((hc.x + sgn * 0.020, mst_y - 0.002, mst_z + 0.001)),
                Vector((hc.x + sgn * 0.042, mst_y + 0.012, mst_z + 0.000)),
                Vector((hc.x + sgn * 0.056, mst_y + 0.026, mst_z + 0.010)),
            ], samples_per_seg=2)
            m_rads = [0.0078 - 0.0038 * (i / max(len(m_curve) - 1, 1)) ** 1.5 for i in range(len(m_curve))]
            add_tube(bm_beard, m_curve, m_rads, segs=8)

        out.append((new_mesh_obj("Beard", bm_beard, mats["beard"], col), "HEAD"))

    # 7. Delicate freckle dots (Soldier 3!)
    if spec.has_freckles:
        bm_fr = bmesh.new()
        freckle_coords = [
            (0.0, -ry * 1.07, -0.009),
            (0.012, -ry * 0.99, -0.011),
            (-0.012, -ry * 0.99, -0.011),
            (0.024, -ry * 0.94, -0.012),
            (-0.024, -ry * 0.94, -0.012),
            (0.034, -ry * 0.89, -0.010),
            (-0.034, -ry * 0.89, -0.010),
            (0.028, -ry * 0.92, -0.019),
            (-0.028, -ry * 0.92, -0.019),
            (0.040, -ry * 0.84, -0.016),
            (-0.040, -ry * 0.84, -0.016),
        ]
        for fx, fy, fz in freckle_coords:
            add_ellipsoid(bm_fr, Vector((hc.x + fx, hc.y + fy, hc.z + fz)), (0.0018, 0.0008, 0.0017), u_segs=6, v_segs=4)
        out.append((new_mesh_obj("Freckles", bm_fr, mats["freckle"], col), "HEAD"))

    return out


def build_hair_and_helmet(
    spec: SoldierSpec,
    joints: dict[str, Vector],
    mats: dict[str, bpy.types.Material],
    col: bpy.types.Collection,
) -> list[tuple[bpy.types.Object, str]]:
    """Build sculpted hair strictly tucked beneath the riveted steel helmet (zero rim poke-through!)."""
    out: list[tuple[bpy.types.Object, str]] = []
    hc = Vector((0.0, -0.004, joints["Head"].z + spec.head_rz * 0.80))
    rx, ry, rz = spec.head_rx, spec.head_ry, spec.head_rz

    helm_pitch = math.radians(-11.0)
    helm_rx = rx * 1.21
    helm_ry = ry * 1.19
    helm_dome_h = rz * 0.78
    helm_center_z = spec.height - helm_dome_h - 0.008
    helm_center = Vector((hc.x, hc.y + 0.006, helm_center_z))
    helm_rot = Euler((helm_pitch, 0.0, 0.0)).to_matrix()

    def h_pt(local: Vector) -> Vector:
        return helm_center + helm_rot @ local

    def rim_z_at(x: float, y: float) -> float:
        p = helm_pitch
        z_loc = -0.03 * helm_dome_h
        return helm_center.z + (z_loc + (y - helm_center.y) * math.sin(p)) / math.cos(p)

    # 1. Hair
    bm_hair = bmesh.new()
    add_ellipsoid(
        bm_hair,
        Vector((hc.x, hc.y + 0.016, hc.z - 0.008)),
        (rx * 1.03, ry * 1.02, rz * 0.72),
        u_segs=14,
        v_segs=10,
    )

    if spec.hair_style == "tight_curls":
        # Soldier 2: smooth tight curls strictly below helmet rim (6x5 segs keeps total tris comfortably <=20k!)
        for row_idx, (z_drop, ang_start, ang_end, count, r_curl, rad_mult) in enumerate([
            (0.014, 18, 162, 11, 0.017, 1.06),
            (0.038, 22, 158, 10, 0.018, 1.07),
            (0.062, 32, 148, 8, 0.018, 1.04),
            (0.084, 46, 134, 6, 0.017, 0.98),
            (0.102, 60, 120, 4, 0.015, 0.91),
        ]):
            for k in range(count):
                t = k / max(count - 1, 1)
                ang = math.radians(ang_start + (ang_end - ang_start) * t)
                px = hc.x + rx * rad_mult * math.cos(ang)
                py = hc.y + 0.006 + ry * rad_mult * math.sin(ang)
                pz = rim_z_at(px, py) - z_drop + ((k + row_idx) % 2 - 0.5) * 0.005
                add_ellipsoid(bm_hair, Vector((px, py, pz)), (r_curl, r_curl * 0.92, r_curl * 0.88), u_segs=6, v_segs=5)
        for sgn in (-1.0, 1.0):
            for fx, fy, dz_drop, rr in [
                (0.76, -0.60, 0.016, 0.015),
                (0.88, -0.36, 0.022, 0.016),
                (0.92, -0.14, 0.028, 0.015),
            ]:
                px = hc.x + sgn * rx * fx
                py = hc.y + ry * fy
                pz = rim_z_at(px, py) - dz_drop
                add_ellipsoid(bm_hair, Vector((px, py, pz)), (rr, rr * 0.9, rr * 0.88), u_segs=6, v_segs=5)

    else:
        flare = 1.30 if spec.hair_style == "tousled_auburn" else 1.12
        r_mid = 0.020 if spec.hair_style == "tousled_auburn" else 0.018

        for sgn in (-1.0, 1.0):
            def lock_pt(fx: float, fy: float, dz_below_rim: float) -> Vector:
                px = hc.x + sgn * rx * fx
                py = hc.y + ry * fy
                return Vector((px, py, rim_z_at(px, py) - dz_below_rim))

            side_locks = [
                [
                    lock_pt(0.84, -0.35, 0.008),
                    lock_pt(1.06 * flare, -0.22, 0.024),
                    lock_pt(1.18 * flare, -0.02, 0.018),
                ],
                [
                    lock_pt(0.88, -0.08, 0.014),
                    lock_pt(1.14 * flare, 0.14, 0.042),
                    lock_pt(1.22 * flare, 0.34, 0.036),
                ],
                [
                    lock_pt(0.84, 0.18, 0.028),
                    lock_pt(1.12 * flare, 0.42, 0.068),
                    lock_pt(1.08 * flare, 0.62, 0.074),
                ],
                [
                    lock_pt(0.72, 0.46, 0.044),
                    lock_pt(0.98 * flare, 0.72, 0.094),
                    lock_pt(0.88 * flare, 0.86, 0.106),
                ],
            ]
            for ctrl in side_locks:
                add_hair_lock(bm_hair, ctrl, r_mid * 0.78, r_mid * 1.02, r_mid * 0.42, segs=7)

        back_flare = 1.12 if spec.hair_style == "tousled_auburn" else 1.04
        for row_idx, (d_top, d_bot, count, r_out) in enumerate([
            (0.010, 0.058, 7, 1.12 * back_flare),
            (0.038, 0.092, 6, 1.10 * back_flare),
            (0.068, 0.118, 5, 1.00 * back_flare),
        ]):
            for k in range(count):
                t = k / max(count - 1, 1)
                ang = math.radians(30 + 120 * t)
                ca, sa = math.cos(ang), math.sin(ang)
                swirl = 0.014 * (1 if (k + row_idx) % 2 == 0 else -1)
                x0, y0 = hc.x + rx * 0.94 * ca, hc.y + ry * 0.94 * sa
                x1, y1 = hc.x + rx * r_out * ca + swirl, hc.y + ry * r_out * sa
                x2, y2 = hc.x + rx * (r_out * 0.92) * ca - swirl * 0.4, hc.y + ry * (r_out * 1.00) * sa
                p0 = Vector((x0, y0, rim_z_at(x0, y0) - d_top))
                p1 = Vector((x1, y1, rim_z_at(x1, y1) - (d_top + d_bot) * 0.5))
                p2 = Vector((x2, y2, rim_z_at(x2, y2) - d_bot))
                add_hair_lock(bm_hair, [p0, p1, p2], r_mid * 0.75, r_mid * 0.96, r_mid * 0.44, segs=6)

        def fh_pt(fx: float, fy: float, dz_below_rim: float) -> Vector:
            px = hc.x + rx * fx
            py = hc.y + ry * fy
            return Vector((px, py, rim_z_at(px, py) - dz_below_rim))

        forehead_locks = [
            [
                fh_pt(-0.72, -0.62, 0.004),
                fh_pt(-0.42, -0.88, 0.011),
                fh_pt(-0.08, -0.96, 0.005),
            ],
            [
                fh_pt(0.46, -0.82, 0.004),
                fh_pt(0.72, -0.62, 0.012),
                fh_pt(0.84, -0.38, 0.014),
            ],
        ]
        for ctrl in forehead_locks:
            add_hair_lock(bm_hair, ctrl, 0.009, 0.010, 0.004, segs=6)

    out.append((new_mesh_obj("Hair", bm_hair, mats["hair"], col), "HEAD"))

    # 2. Open-Faced Riveted Steel Helmet
    bm_helm = bmesh.new()
    segs_u = 24
    dome_rings = []
    lat_steps = [
        (-0.06, 1.06),
        (0.00, 1.02),
        (0.16, 1.00),
        (0.36, 0.95),
        (0.56, 0.84),
        (0.74, 0.66),
        (0.88, 0.42),
        (0.97, 0.16),
    ]
    for zf, rf in lat_steps:
        ring = []
        for k in range(segs_u):
            ang = 2.0 * math.pi * k / segs_u
            ring.append(h_pt(Vector((helm_rx * rf * math.cos(ang), helm_ry * rf * math.sin(ang), helm_dome_h * zf))))
        dome_rings.append(ring)
    add_loft(bm_helm, dome_rings, cap_start=True, cap_end=True)
    out.append((new_mesh_obj("Helmet_Dome", bm_helm, mats["steel"], col), "HEAD"))

    bm_band = bmesh.new()
    rim_rings = []
    for zf, rf in [(-0.04, 1.065), (0.00, 1.065), (0.14, 1.048), (0.17, 1.00)]:
        ring = []
        for k in range(segs_u):
            ang = 2.0 * math.pi * k / segs_u
            ring.append(h_pt(Vector((helm_rx * rf * math.cos(ang), helm_ry * rf * math.sin(ang), helm_dome_h * zf))))
        rim_rings.append(ring)
    add_loft(bm_band, rim_rings, cap_start=False, cap_end=False)

    band_half_w = 0.0155
    band_thick = 0.0075
    crest_rings = []
    n_arc = 15
    for i in range(n_arc):
        phi = -0.02 * math.pi + (1.04 * math.pi) * (i / (n_arc - 1))
        cy = -helm_ry * 1.02 * math.cos(phi)
        cz = helm_dome_h * math.sin(phi)
        nrm = Vector((0.0, -math.cos(phi), math.sin(phi))).normalized()
        p_in = Vector((0.0, cy, cz))
        p_out = p_in + nrm * band_thick
        crest_rings.append([
            h_pt(p_in + Vector((-band_half_w, 0, 0))),
            h_pt(p_out + Vector((-band_half_w * 0.88, 0, 0))),
            h_pt(p_out + Vector((band_half_w * 0.88, 0, 0))),
            h_pt(p_in + Vector((band_half_w, 0, 0))),
        ])
    add_loft(bm_band, crest_rings, cap_start=True, cap_end=True)
    band_mat = mats["brass"] if spec.helmet_brass_trim else mats["steel_band"]
    out.append((new_mesh_obj("Helmet_Bands", bm_band, band_mat, col), "HEAD"))

    bm_riv = bmesh.new()
    for deg in [0, 35, 75, 115, 150, 180, 210, 245, 285, 325]:
        ang = math.radians(deg)
        p_riv = h_pt(Vector((helm_rx * 1.072 * math.cos(ang), helm_ry * 1.072 * math.sin(ang), helm_dome_h * 0.07)))
        add_ellipsoid(bm_riv, p_riv, (0.0055, 0.0055, 0.0055), u_segs=6, v_segs=5)
    n_cr = spec.helmet_center_rivets
    for i in range(n_cr):
        t = i / max(n_cr - 1, 1)
        phi = math.radians(8.0 + 164.0 * t)
        cy = -helm_ry * 1.02 * math.cos(phi)
        cz = helm_dome_h * math.sin(phi)
        nrm = Vector((0.0, -math.cos(phi), math.sin(phi))).normalized()
        p_riv = h_pt(Vector((0.0, cy, cz)) + nrm * (band_thick + 0.0015))
        r_riv = 0.0068 if (i == 0 or i == n_cr - 1) else 0.0058
        add_ellipsoid(bm_riv, p_riv, (r_riv, r_riv, r_riv), u_segs=6, v_segs=5)
    out.append((new_mesh_obj("Helmet_Rivets", bm_riv, mats["brass"], col), "HEAD"))

    return out


def build_tunic_and_straps(
    spec: SoldierSpec,
    joints: dict[str, Vector],
    mats: dict[str, bpy.types.Material],
    col: bpy.types.Collection,
) -> list[tuple[bpy.types.Object, str]]:
    """Build vertically quilted tunic, dense thigh-weighted split skirt, collar, trim, shoulder caps, strap & belt."""
    out: list[tuple[bpy.types.Object, str]] = []

    z_hem = joints["Hips"].z - 0.175
    z_belt = joints["Spine"].z + 0.015
    z_sh = joints["LeftArm"].z + 0.025
    z_col_base = joints["Neck"].z + 0.005
    z_col_top = z_col_base + 0.042

    # 1. Vertically Quilted Tunic
    bm_tunic = bmesh.new()
    segs = 48
    upper_zs = [
        z_belt,
        z_belt + (z_sh - z_belt) * 0.25,
        z_belt + (z_sh - z_belt) * 0.55,
        z_belt + (z_sh - z_belt) * 0.80,
        z_sh,
        z_sh + (z_col_base - z_sh) * 0.55,
        z_col_base,
    ]
    upper_rings = []
    for iz, z in enumerate(upper_zs):
        q_amp = 0.0090 if iz < 5 else 0.0020
        ring = []
        for k in range(segs):
            ang = -math.pi * 0.5 + (2.0 * math.pi * k) / segs
            ring.append(tunic_point(spec, joints, z, ang, offset=0.0, quilt_amp=q_amp))
        upper_rings.append(ring)

    bm_tunic_upper = [[bm_tunic.verts.new(p) for p in r] for r in upper_rings]
    for iz in range(len(upper_rings) - 1):
        r0 = bm_tunic_upper[iz]
        r1 = bm_tunic_upper[iz + 1]
        for k in range(segs):
            kn = (k + 1) % segs
            bm_tunic.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
    c_bot = sum(upper_rings[0], Vector()) / segs
    cv_bot = bm_tunic.verts.new(c_bot)
    c_top = sum(upper_rings[-1], Vector()) / segs
    cv_top = bm_tunic.verts.new(c_top)
    for k in range(segs):
        kn = (k + 1) % segs
        bm_tunic.faces.new((bm_tunic_upper[0][kn], bm_tunic_upper[0][k], cv_bot))
        bm_tunic.faces.new((bm_tunic_upper[-1][k], bm_tunic_upper[-1][kn], cv_top))
    for iz in range(len(upper_rings) - 2):
        for k in range(0, segs, 4):
            e = bm_tunic.edges.get((bm_tunic_upper[iz][k], bm_tunic_upper[iz + 1][k]))
            if e is not None:
                e.smooth = False

    # Lower tunic skirt: 8 smooth vertical rings + generous front inverted-V slit so skirt
    # bends smoothly with LeftUpLeg / RightUpLeg during walks and deep 55-deg fight lunges!
    n_sk_z = 8
    skirt_zs = [z_belt - (z_belt - z_hem) * (i / (n_sk_z - 1)) for i in range(n_sk_z)]
    skirt_outer_rings = []
    skirt_inner_rings = []
    n_sk = 45
    for z in skirt_zs:
        t_down = (z_belt - z) / max(z_belt - z_hem, 1e-4)
        slit_half = math.radians(2.2 + 12.8 * (t_down ** 1.25))
        ring_out = []
        ring_in = []
        for k in range(n_sk):
            u = k / (n_sk - 1)
            ang = (-math.pi * 0.5 + slit_half) + u * (2.0 * math.pi - 2.0 * slit_half)
            ring_out.append(tunic_point(spec, joints, z, ang, offset=0.0, quilt_amp=0.0090))
            ring_in.append(tunic_point(spec, joints, z, ang, offset=-0.009, quilt_amp=0.0))
        skirt_outer_rings.append(ring_out)
        skirt_inner_rings.append(ring_in)

    bm_sk_out = [[bm_tunic.verts.new(p) for p in r] for r in skirt_outer_rings]
    bm_sk_in = [[bm_tunic.verts.new(p) for p in r] for r in skirt_inner_rings]
    for iz in range(len(skirt_zs) - 1):
        for k in range(n_sk - 1):
            bm_tunic.faces.new((bm_sk_out[iz][k], bm_sk_out[iz][k + 1], bm_sk_out[iz + 1][k + 1], bm_sk_out[iz + 1][k]))
            bm_tunic.faces.new((bm_sk_in[iz][k + 1], bm_sk_in[iz][k], bm_sk_in[iz + 1][k], bm_sk_in[iz + 1][k + 1]))
        bm_tunic.faces.new((bm_sk_in[iz][0], bm_sk_out[iz][0], bm_sk_out[iz + 1][0], bm_sk_in[iz + 1][0]))
        bm_tunic.faces.new((bm_sk_out[iz][-1], bm_sk_in[iz][-1], bm_sk_in[iz + 1][-1], bm_sk_out[iz + 1][-1]))
    for k in range(n_sk - 1):
        bm_tunic.faces.new((bm_sk_out[-1][k], bm_sk_out[-1][k + 1], bm_sk_in[-1][k + 1], bm_sk_in[-1][k]))
    for iz in range(len(skirt_zs) - 1):
        for k in range(4, n_sk - 4, 4):
            e = bm_tunic.edges.get((bm_sk_out[iz][k], bm_sk_out[iz + 1][k]))
            if e is not None:
                e.smooth = False

    # Stand-up V-notch collar
    n_col = 22
    col_out = []
    col_in = []
    for z, notch_deg in [
        (z_col_base - 0.010, 6.0),
        (z_col_base + 0.015, 11.0),
        (z_col_top, 18.0),
    ]:
        nh = math.radians(notch_deg)
        r_out = []
        r_in = []
        cr = spec.neck_r + 0.020
        for k in range(n_col):
            u = k / (n_col - 1)
            ang = (-math.pi * 0.5 + nh) + u * (2.0 * math.pi - 2.0 * nh)
            r_out.append(Vector((cr * math.cos(ang), 0.008 + cr * math.sin(ang), z)))
            r_in.append(Vector(((cr - 0.009) * math.cos(ang), 0.008 + (cr - 0.009) * math.sin(ang), z)))
        col_out.append([bm_tunic.verts.new(p) for p in r_out])
        col_in.append([bm_tunic.verts.new(p) for p in r_in])
    for iz in range(2):
        for k in range(n_col - 1):
            bm_tunic.faces.new((col_out[iz][k], col_out[iz][k + 1], col_out[iz + 1][k + 1], col_out[iz + 1][k]))
            bm_tunic.faces.new((col_in[iz][k + 1], col_in[iz][k], col_in[iz + 1][k], col_in[iz + 1][k + 1]))
        bm_tunic.faces.new((col_in[iz][0], col_out[iz][0], col_out[iz + 1][0], col_in[iz + 1][0]))
        bm_tunic.faces.new((col_out[iz][-1], col_in[iz][-1], col_in[iz + 1][-1], col_out[iz + 1][-1]))
    for k in range(n_col - 1):
        bm_tunic.faces.new((col_out[-1][k], col_out[-1][k + 1], col_in[-1][k + 1], col_in[-1][k]))

    out.append((new_mesh_obj("Tunic", bm_tunic, mats["tunic"], col), "TUNIC_SKIRT"))

    # Cream undershirt V-collar inside throat notch
    bm_us = bmesh.new()
    cr_u = spec.neck_r + 0.011
    us_pts = [
        Vector((-0.026, 0.008 - cr_u * 0.94, z_col_top - 0.008)),
        Vector((-0.014, 0.008 - cr_u * 0.99, z_col_base - 0.022)),
        Vector((0.0, 0.008 - cr_u * 1.02, z_col_base - 0.050)),
        Vector((0.014, 0.008 - cr_u * 0.99, z_col_base - 0.022)),
        Vector((0.026, 0.008 - cr_u * 0.94, z_col_top - 0.008)),
    ]
    add_tube(bm_us, us_pts, [0.006, 0.007, 0.008, 0.007, 0.006], segs=6)
    out.append((new_mesh_obj("Undershirt_V", bm_us, mats["sleeve"], col), "TORSO"))

    # 2. Ochre Trim Piping along hem, front slit (same TUNIC_SKIRT weights so it stays glued!), and collar
    bm_trim = bmesh.new()
    trim_pts: list[Vector] = []
    for z in skirt_zs:
        t_down = (z_belt - z) / max(z_belt - z_hem, 1e-4)
        sh = math.radians(2.2 + 12.8 * (t_down ** 1.25))
        trim_pts.append(tunic_point(spec, joints, z, -math.pi * 0.5 + sh, offset=0.004, quilt_amp=0.0))
    slit_end = math.radians(15.0)
    for k in range(1, n_sk):
        u = k / (n_sk - 1)
        ang = (-math.pi * 0.5 + slit_end) + u * (2.0 * math.pi - 2.0 * slit_end)
        trim_pts.append(tunic_point(spec, joints, z_hem, ang, offset=0.004, quilt_amp=0.0))
    for iz in range(len(skirt_zs) - 2, -1, -1):
        z = skirt_zs[iz]
        t_down = (z_belt - z) / max(z_belt - z_hem, 1e-4)
        sh = math.radians(2.2 + 12.8 * (t_down ** 1.25))
        trim_pts.append(tunic_point(spec, joints, z, 1.5 * math.pi - sh, offset=0.004, quilt_amp=0.0))
    add_tube(bm_trim, trim_pts, [0.0055] * len(trim_pts), segs=6)

    cr = spec.neck_r + 0.019
    c_pts = [Vector((0.0, 0.008 - cr * 1.05, z_col_base - 0.044))]
    for k in range(n_col):
        u = k / (n_col - 1)
        nh = math.radians(18.0)
        ang = (-math.pi * 0.5 + nh) + u * (2.0 * math.pi - 2.0 * nh)
        c_pts.append(Vector((cr * math.cos(ang), 0.008 + cr * math.sin(ang), z_col_top + 0.001)))
    c_pts.append(Vector((0.0, 0.008 - cr * 1.05, z_col_base - 0.044)))
    add_tube(bm_trim, c_pts, [0.0044] * len(c_pts), segs=6)
    out.append((new_mesh_obj("Tunic_Trim", bm_trim, mats["trim"], col), "TUNIC_SKIRT"))

    # 3. Flush Curved Padded Shoulder Caps + Ochre Piping
    for side, sgn in (("Left", 1.0), ("Right", -1.0)):
        bm_cap = bmesh.new()
        bm_ctrim = bmesh.new()
        bm_cstud = bmesh.new()

        sh = joints[f"{side}Arm"]
        cap_len = 0.130 * (0.90 + 0.14 * spec.arm_scale)
        cap_w = 0.092 * (0.90 + 0.12 * spec.arm_scale)
        x_inner = sgn * (spec.shoulder_x - 0.036)
        n_u = 7
        n_v = 11
        outer_grid = []
        inner_grid = []
        for iu in range(n_u):
            tu = iu / (n_u - 1)
            x = x_inner + sgn * (cap_len * tu)
            tuck_in = -0.018 * ((1.0 - tu) ** 2.2)
            z_base = sh.z + 0.018 + tuck_in - 0.014 * (tu ** 1.4)
            w_rad = cap_w * (0.88 + 0.14 * math.sin(tu * math.pi * 0.85))
            h_rad = (0.056 * spec.arm_scale) * (0.78 + 0.24 * math.sin(tu * math.pi * 0.65))
            o_row = []
            i_row = []
            for iv in range(n_v):
                tv = iv / (n_v - 1)
                ang = math.radians(-10.0 + 200.0 * tv)
                y_off = -w_rad * math.cos(ang)
                z_off = h_rad * math.sin(ang)
                pad = 0.008
                p_o = Vector((x, sh.y + y_off, z_base + z_off))
                n_dir = Vector((0.0, -math.cos(ang), math.sin(ang))).normalized()
                p_i = p_o - n_dir * pad
                o_row.append(p_o)
                i_row.append(p_i)
            outer_grid.append(o_row)
            inner_grid.append(i_row)

        vo = [[bm_cap.verts.new(p) for p in row] for row in outer_grid]
        vi = [[bm_cap.verts.new(p) for p in row] for row in inner_grid]
        for iu in range(n_u - 1):
            for iv in range(n_v - 1):
                bm_cap.faces.new((vo[iu][iv], vo[iu + 1][iv], vo[iu + 1][iv + 1], vo[iu][iv + 1]))
                bm_cap.faces.new((vi[iu][iv + 1], vi[iu + 1][iv + 1], vi[iu + 1][iv], vi[iu][iv]))
        for iv in range(n_v - 1):
            bm_cap.faces.new((vo[0][iv], vi[0][iv], vi[0][iv + 1], vo[0][iv + 1]))
            bm_cap.faces.new((vo[-1][iv + 1], vi[-1][iv + 1], vi[-1][iv], vo[-1][iv]))
        for iu in range(n_u - 1):
            bm_cap.faces.new((vo[iu][0], vo[iu + 1][0], vi[iu + 1][0], vi[iu][0]))
            bm_cap.faces.new((vi[iu][-1], vi[iu + 1][-1], vo[iu + 1][-1], vo[iu][-1]))

        out.append((new_mesh_obj(f"ShoulderCap_{side}", bm_cap, mats["tunic"], col), f"CAP_{side.upper()}"))

        border_pts = (
            [outer_grid[iu][0] for iu in range(n_u)]
            + [outer_grid[-1][iv] for iv in range(1, n_v)]
            + [outer_grid[iu][-1] for iu in range(n_u - 2, -1, -1)]
            + [outer_grid[0][iv] for iv in range(n_v - 2, -1, -1)]
        )
        add_tube(bm_ctrim, border_pts, [0.0048] * len(border_pts), segs=6)
        out.append((new_mesh_obj(f"ShoulderCapTrim_{side}", bm_ctrim, mats["trim"], col), f"CAP_{side.upper()}"))

        if spec.shoulder_cap_stud:
            for iv_pick in (1, n_v - 2):
                sp = outer_grid[n_u - 2][iv_pick] + Vector((0.0, -0.004 if iv_pick == 1 else 0.004, 0.002))
                add_ellipsoid(bm_cstud, sp, (0.0052, 0.0052, 0.0052), u_segs=7, v_segs=5)
            out.append((new_mesh_obj(f"ShoulderCapStud_{side}", bm_cstud, mats["brass"], col), f"CAP_{side.upper()}"))

    # 4. Smooth Flush Diagonal Leather Strap (Baldric) + Brass Buckle(s)
    bm_strap = bmesh.new()
    bm_sbuck = bmesh.new()
    sh_sgn = -1.0 if spec.strap_from_right else 1.0

    n_seg = 16
    strap_w = 0.036
    strap_t = 0.0085
    z_top = z_sh + 0.022
    z_bot = z_belt + 0.004

    front_pts: list[Vector] = []
    front_nrms: list[Vector] = []
    for i in range(n_seg + 1):
        t = i / n_seg
        zf = z_top + (z_bot - z_top) * t
        ang_sh_f = -math.pi * 0.5 + sh_sgn * 0.58
        ang_hip_f = -math.pi * 0.5 - sh_sgn * 1.44
        ang_f = ang_sh_f + (ang_hip_f - ang_sh_f) * t
        top_lift = 0.010 * (max(0.0, (0.28 - t) / 0.28) ** 1.5)
        p = tunic_point(spec, joints, zf, ang_f, offset=0.013 + top_lift, quilt_amp=0.005)
        up_blend = max(0.0, (0.25 - t) / 0.25) ** 1.4
        nrm = Vector((p.x, p.y - 0.010, 0.0)).normalized() * (1.0 - 0.62 * up_blend) + Vector((0.0, 0.0, 0.62 * up_blend))
        front_pts.append(p)
        front_nrms.append(nrm.normalized())

    back_pts: list[Vector] = []
    back_nrms: list[Vector] = []
    for i in range(1, n_seg + 1):
        t = i / n_seg
        zb = z_bot + (z_top - z_bot) * t
        ang_hip_b = math.pi * 0.5 + sh_sgn * 1.44
        ang_sh_b = math.pi * 0.5 - sh_sgn * 0.58
        ang_b = ang_hip_b + (ang_sh_b - ang_hip_b) * t
        top_lift = 0.010 * (max(0.0, (t - 0.72) / 0.28) ** 1.5)
        p = tunic_point(spec, joints, zb, ang_b, offset=0.013 + top_lift, quilt_amp=0.005)
        up_blend = max(0.0, (t - 0.75) / 0.25) ** 1.4
        nrm = Vector((p.x, p.y - 0.010, 0.0)).normalized() * (1.0 - 0.62 * up_blend) + Vector((0.0, 0.0, 0.62 * up_blend))
        back_pts.append(p)
        back_nrms.append(nrm.normalized())

    p_b_end = back_pts[-1]
    p_f_start = front_pts[0]
    p_mid_x = 0.5 * (p_b_end.x + p_f_start.x)
    p_mid_z = max(p_b_end.z, p_f_start.z) + 0.030
    bridge_pts = [
        Vector((p_mid_x, p_b_end.y * 0.68 + 0.008, p_mid_z - 0.005)),
        Vector((p_mid_x, 0.012, p_mid_z)),
        Vector((p_mid_x, p_f_start.y * 0.68 + 0.008, p_mid_z - 0.005)),
    ]
    bridge_nrms = [
        Vector((sh_sgn * 0.12, 0.35, 0.92)).normalized(),
        Vector((sh_sgn * 0.12, 0.0, 0.99)).normalized(),
        Vector((sh_sgn * 0.12, -0.35, 0.92)).normalized(),
    ]

    strap_loop = front_pts + back_pts + bridge_pts
    nrm_loop = front_nrms + back_nrms + bridge_nrms
    n_l = len(strap_loop)

    for _ in range(2):
        smoothed_p = list(strap_loop)
        smoothed_n = list(nrm_loop)
        for i in range(n_l):
            if i <= 3 or i >= n_l - 6:
                smoothed_p[i] = 0.25 * strap_loop[(i - 1) % n_l] + 0.50 * strap_loop[i] + 0.25 * strap_loop[(i + 1) % n_l]
                smoothed_n[i] = (0.25 * nrm_loop[(i - 1) % n_l] + 0.50 * nrm_loop[i] + 0.25 * nrm_loop[(i + 1) % n_l]).normalized()
        strap_loop = smoothed_p
        nrm_loop = smoothed_n

    s_rings = []
    for i in range(n_l):
        p = strap_loop[i]
        tang = (strap_loop[(i + 1) % n_l] - strap_loop[(i - 1) % n_l]).normalized()
        nrm = nrm_loop[i]
        nrm = (nrm - tang * nrm.dot(tang)).normalized()
        side_v = tang.cross(nrm).normalized()
        hw = strap_w * 0.5
        ht = strap_t * 0.5
        s_rings.append([
            p - side_v * hw - nrm * ht,
            p + side_v * hw - nrm * ht,
            p + side_v * hw + nrm * ht,
            p - side_v * hw + nrm * ht,
        ])
    v_rings = [[bm_strap.verts.new(pt) for pt in r] for r in s_rings]
    for i in range(n_l):
        r0 = v_rings[i]
        r1 = v_rings[(i + 1) % n_l]
        for k in range(4):
            kn = (k + 1) % 4
            bm_strap.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
    out.append((new_mesh_obj("Diagonal_Strap", bm_strap, mats["strap"], col), "TORSO"))

    def add_strap_buckle(idx: int) -> None:
        p = strap_loop[idx]
        tang = (strap_loop[(idx + 1) % n_l] - strap_loop[(idx - 1) % n_l]).normalized()
        nrm = nrm_loop[idx]
        nrm = (nrm - tang * nrm.dot(tang)).normalized()
        side_v = tang.cross(nrm).normalized()
        rot_m = Matrix((
            (side_v.x, tang.x, nrm.x, 0.0),
            (side_v.y, tang.y, nrm.y, 0.0),
            (side_v.z, tang.z, nrm.z, 0.0),
            (0.0, 0.0, 0.0, 1.0),
        ))
        rot_e = rot_m.to_euler()
        bc = p + nrm * 0.0055
        bw, bh, bt = 0.048, 0.042, 0.009
        bar = 0.008
        for dx, dy, sx, sy in [
            (0.0, bh * 0.5 - bar * 0.5, bw, bar),
            (0.0, -bh * 0.5 + bar * 0.5, bw, bar),
            (-bw * 0.5 + bar * 0.5, 0.0, bar, bh),
            (bw * 0.5 - bar * 0.5, 0.0, bar, bh),
            (0.0, 0.0, bw * 0.85, bar * 0.55),
        ]:
            add_box(bm_sbuck, bc + side_v * dx + tang * dy, (sx, sy, bt), rot_e, bevel=0.0018)

    add_strap_buckle(5)
    if spec.strap_back_buckle:
        add_strap_buckle(len(front_pts) + 7)
    out.append((new_mesh_obj("Strap_Buckle", bm_sbuck, mats["brass"], col), "TORSO"))

    # 5. Waist Belt + Prominent Square Brass Buckle
    bm_belt = bmesh.new()
    belt_h = 0.056
    belt_rings = []
    n_bl = 28
    for dz, off in [(-belt_h * 0.5, 0.006), (-belt_h * 0.44, 0.017), (belt_h * 0.44, 0.017), (belt_h * 0.5, 0.006)]:
        ring = []
        for k in range(n_bl):
            ang = -math.pi * 0.5 + (2.0 * math.pi * k) / n_bl
            ring.append(tunic_point(spec, joints, z_belt + dz, ang, offset=off, quilt_amp=0.0))
        belt_rings.append(ring)
    add_loft(bm_belt, belt_rings, cap_start=False, cap_end=False, closed_u=True)
    out.append((new_mesh_obj("Waist_Belt", bm_belt, mats["belt"], col), "WAIST"))

    bm_bb = bmesh.new()
    p_front = tunic_point(spec, joints, z_belt, -math.pi * 0.5, offset=0.021, quilt_amp=0.0)
    bw, bh, bd = 0.072, 0.068, 0.012
    bar = 0.011
    for dx, dz, sx, sz in [
        (0.0, bh * 0.5 - bar * 0.5, bw, bar),
        (0.0, -bh * 0.5 + bar * 0.5, bw, bar),
        (-bw * 0.5 + bar * 0.5, 0.0, bar, bh),
        (bw * 0.5 - bar * 0.5, 0.0, bar, bh),
        (0.0, 0.0, bar * 0.65, bh * 0.86),
    ]:
        add_box(bm_bb, p_front + Vector((dx, 0.0, dz)), (sx, bd, sz), bevel=0.0022)
    out.append((new_mesh_obj("Belt_Buckle", bm_bb, mats["brass"], col), "WAIST"))

    return out


def build_arms_and_hands(
    spec: SoldierSpec,
    joints: dict[str, Vector],
    mats: dict[str, bpy.types.Material],
    col: bpy.types.Collection,
) -> list[tuple[bpy.types.Object, str]]:
    """Build rolled cream linen sleeves, bare muscular forearms, leather bracers + studs, and gloves."""
    out: list[tuple[bpy.types.Object, str]] = []
    asc = spec.arm_scale

    for side, sgn in (("Left", 1.0), ("Right", -1.0)):
        sh = joints[f"{side}Arm"]
        el = joints[f"{side}ForeArm"]
        wr = joints[f"{side}Hand"]
        mid = joints[f"{side}HandMiddle1"]
        end = joints[f"{side}HandMiddleEnd"]
        u_dir = (el - sh).normalized()
        ua_len = (el - sh).length
        fa_len = (wr - el).length

        # 1. Rolled Linen Sleeve (tucked cleanly inside shoulder cap)
        bm_sl = bmesh.new()
        sl_pts = [
            sh + u_dir * 0.018,
            sh + u_dir * (ua_len * 0.30),
            sh + u_dir * (ua_len * 0.58),
            sh + u_dir * (ua_len * 0.88),
            el + u_dir * (fa_len * 0.06),
            el + u_dir * (fa_len * 0.14),
            el + u_dir * (fa_len * 0.24),
            el + u_dir * (fa_len * 0.31),
            el + u_dir * (fa_len * 0.34),
        ]
        sl_rads = [
            0.045 * asc,
            0.059 * asc,
            0.059 * asc,
            0.056 * asc,
            0.053 * asc,
            0.066 * asc,
            0.067 * asc,
            0.060 * asc,
            0.044 * asc,
        ]
        add_tube(bm_sl, sl_pts, sl_rads, segs=16, cap_start=True, cap_end=True)
        out.append((new_mesh_obj(f"Sleeve_{side}", bm_sl, mats["sleeve"], col), f"ARM_{side.upper()}"))

        # 2. Bare muscular forearm
        bm_fa = bmesh.new()
        fa_pts = [
            el + u_dir * (fa_len * 0.22),
            el + u_dir * (fa_len * 0.38),
            el + u_dir * (fa_len * 0.54),
            el + u_dir * (fa_len * 0.68),
        ]
        fa_rads = [0.044 * asc, 0.045 * asc, 0.042 * asc, 0.036 * asc]
        add_tube(bm_fa, fa_pts, fa_rads, segs=14, cap_start=True, cap_end=True)
        out.append((new_mesh_obj(f"ForearmSkin_{side}", bm_fa, mats["skin"], col), f"ARM_{side.upper()}"))

        # 3. Leather Bracer + Fitted Leather Glove
        bm_gl = bmesh.new()
        br_pts = [
            el + u_dir * (fa_len * 0.54),
            el + u_dir * (fa_len * 0.58),
            el + u_dir * (fa_len * 0.72),
            el + u_dir * (fa_len * 0.90),
            wr,
            wr + u_dir * 0.015,
        ]
        br_rads = [0.048 * asc, 0.050 * asc, 0.046 * asc, 0.041 * asc, 0.037 * asc, 0.036 * asc]
        add_tube(bm_gl, br_pts, br_rads, segs=14, cap_start=True, cap_end=True)

        palm_len = (mid - wr).length
        palm_c = wr + u_dir * (palm_len * 0.55)
        add_ellipsoid(
            bm_gl,
            palm_c,
            (palm_len * 0.62, 0.043 * (0.92 + 0.08 * asc), 0.022 * (0.92 + 0.08 * asc)),
            u_segs=12,
            v_segs=8,
        )

        fing_len = (end - mid).length
        curl = 0.028 if side == "Right" else 0.022
        for y_off, l_mul, r_mul in [
            (-0.027, 0.92, 0.0095),
            (-0.009, 1.00, 0.0098),
            (0.010, 0.94, 0.0094),
            (0.027, 0.78, 0.0084),
        ]:
            fl = fing_len * l_mul
            p0 = mid + Vector((0.0, y_off, 0.0))
            p1 = p0 + u_dir * (fl * 0.48) + Vector((0.0, 0.0, -curl * 0.35))
            p2 = p0 + u_dir * (fl * 0.88) + Vector((0.0, 0.0, -curl))
            add_tube(bm_gl, [p0, p1, p2], [r_mul, r_mul * 0.90, r_mul * 0.68], segs=7)

        th0 = wr + u_dir * (palm_len * 0.32) + Vector((0.0, -0.028, -0.004))
        th1 = th0 + u_dir * 0.024 + Vector((0.0, -0.016, -0.014))
        th2 = th1 + u_dir * 0.020 + Vector((0.0, -0.008, -0.018))
        add_tube(bm_gl, [th0, th1, th2], [0.012, 0.0105, 0.0082], segs=7)

        out.append((new_mesh_obj(f"GloveBracer_{side}", bm_gl, mats["glove"], col), f"HAND_{side.upper()}"))

        bm_bs = bmesh.new()
        for t_st in (0.60, 0.74, 0.88):
            p_st = el + u_dir * (fa_len * t_st) + Vector((0.0, 0.043 * asc, 0.010))
            add_ellipsoid(bm_bs, p_st, (0.0038, 0.0038, 0.0038), u_segs=6, v_segs=4)
        out.append((new_mesh_obj(f"BracerStuds_{side}", bm_bs, mats["brass"], col), f"ARM_{side.upper()}"))

    return out


def build_legs_and_boots(
    spec: SoldierSpec,
    joints: dict[str, Vector],
    mats: dict[str, bpy.types.Material],
    col: bpy.types.Collection,
) -> list[tuple[bpy.types.Object, str]]:
    """Build bloused trousers and seamless cuffed boots with gap-proof plantar-flexing ankles."""
    out: list[tuple[bpy.types.Object, str]] = []
    lsc = spec.leg_scale
    z_hem = joints["Hips"].z - 0.175

    # Pelvis trouser bridge tucked cleanly inside flared tunic skirt
    bm_pelv = bmesh.new()
    hp = joints["Hips"]
    add_ellipsoid(
        bm_pelv,
        Vector((0.0, 0.005, hp.z - 0.068)),
        (spec.pelvis_rx * 0.88, spec.pelvis_ry * 0.84, 0.105),
        u_segs=14,
        v_segs=10,
    )
    out.append((new_mesh_obj("Trousers_Pelvis", bm_pelv, mats["trousers"], col), "PELVIS"))

    for side, sgn in (("Left", 1.0), ("Right", -1.0)):
        hip = joints[f"{side}UpLeg"]
        knee = joints[f"{side}Leg"]
        ankle = joints[f"{side}Foot"]

        z_cuff_top = knee.z - 0.030
        z_cuff_bot = z_cuff_top - 0.088

        # 1. Bloused Trousers (tapered neatly inside tunic skirt; full bloused fold above boot cuff!)
        bm_tr = bmesh.new()
        top_r = min(0.080 * lsc, max(0.066, spec.pelvis_rx * 1.10 - abs(hip.x)))
        tr_pts = [
            Vector((hip.x * 0.94, hip.y, hip.z + 0.015)),
            Vector((hip.x * 0.98, hip.y, z_hem + 0.025)),
            Vector((hip.x, hip.y - 0.003, z_hem - 0.035)),
            Vector((hip.x, hip.y - 0.005, hip.z - (hip.z - knee.z) * 0.62)),
            Vector((knee.x, knee.y - 0.006, knee.z + 0.035)),
            Vector((knee.x, knee.y - 0.002, knee.z - 0.008)),
            Vector((knee.x, knee.y + 0.002, z_cuff_top + 0.010)),
            Vector((knee.x, knee.y + 0.004, z_cuff_top - 0.025)),
        ]
        tr_rads = [
            (top_r * 0.94, top_r * 0.96),
            (top_r, top_r * 1.02),
            (0.085 * lsc, 0.087 * lsc),
            (0.082 * lsc, 0.085 * lsc),
            (0.076 * lsc, 0.078 * lsc),
            (0.086 * lsc, 0.088 * lsc),
            (0.082 * lsc, 0.084 * lsc),
            (0.062 * lsc, 0.064 * lsc),
        ]
        add_tube(bm_tr, tr_pts, tr_rads, segs=16, cap_start=True, cap_end=True, up_hint=Vector((0, 1, 0)))
        out.append((new_mesh_obj(f"Trousers_{side}", bm_tr, mats["trousers"], col), f"LEG_{side.upper()}"))

        # 2. Seamless Cuffed Calf Leather Boot (dense ankle rings + solid ankle gusset = ZERO gap on deep lunges!)
        bm_boot = bmesh.new()

        cuff_rings = []
        for z_c, rx_c, ry_c in [
            (z_cuff_top + 0.004, 0.066 * lsc, 0.068 * lsc),
            (z_cuff_top, 0.078 * lsc, 0.080 * lsc),
            (z_cuff_top - 0.042, 0.077 * lsc, 0.079 * lsc),
            (z_cuff_bot, 0.073 * lsc, 0.075 * lsc),
            (z_cuff_bot - 0.004, 0.060 * lsc, 0.062 * lsc),
        ]:
            cuff_rings.append(ellipse_ring(Vector((knee.x, knee.y + 0.006, z_c)), rx_c, ry_c, segs=16))
        add_loft(bm_boot, cuff_rings, cap_start=True, cap_end=True)

        # Dense boot calf shaft extending all the way down to Z = 0.024 m inside the foot vamp!
        shaft_rings = []
        z_stops = [
            z_cuff_bot,
            z_cuff_bot * 0.72 + ankle.z * 0.28,
            z_cuff_bot * 0.42 + ankle.z * 0.58,
            ankle.z + 0.055,
            ankle.z + 0.028,
            ankle.z + 0.004,
            ankle.z - 0.020,
            ankle.z - 0.042,
            0.024,
        ]
        for z in z_stops:
            t = max(0.0, min(1.0, (z_cuff_bot - z) / max(z_cuff_bot - 0.024, 1e-4)))
            yc = (knee.y + 0.006) * (1.0 - t) + 0.004 * t
            r = (0.064 * (1.0 - t) + 0.054 * t) * lsc
            # Extra front-back fullness right around the ankle joint so bending never pinches open!
            ankle_bell = math.exp(-((z - ankle.z) / 0.040) ** 2)
            ry_ext = r * (1.06 + 0.14 * ankle_bell)
            shaft_rings.append(ellipse_ring(Vector((ankle.x, yc - 0.008 * ankle_bell, z)), r * 0.99, ry_ext, segs=14))
        add_loft(bm_boot, shaft_rings, cap_start=True, cap_end=True)

        # Internal rounded ankle-joint leather gusset bridging shin, heel, and instep seamlessly!
        sole_h = 0.022
        foot_w = 0.056 * (0.92 + 0.08 * lsc)
        add_ellipsoid(
            bm_boot,
            Vector((ankle.x, ankle.y - 0.014, ankle.z - 0.010)),
            (foot_w * 0.92, 0.062, 0.056),
            u_segs=10,
            v_segs=8,
        )

        # Boot foot vamp & rounded toe box
        foot_rings = []
        for yf, wf, hf, z_bot in [
            (0.070, foot_w * 0.80, 0.064, sole_h + 0.004),
            (0.038, foot_w * 0.96, 0.080, sole_h),
            (-0.012, foot_w * 0.98, 0.076, sole_h),
            (-0.072, foot_w * 1.00, 0.056, sole_h),
            (-0.135, foot_w * 0.98, 0.045, sole_h),
            (-0.175, foot_w * 0.74, 0.034, sole_h + 0.004),
            (-0.195, foot_w * 0.35, 0.018, sole_h + 0.010),
        ]:
            ring = []
            for k in range(14):
                ang = 2.0 * math.pi * k / 14
                s_val = math.sin(ang)
                z_local = z_bot + (hf * max(0.0, s_val) if s_val >= 0 else 0.0)
                ring.append(Vector((ankle.x + wf * math.cos(ang), yf, z_local)))
            foot_rings.append(ring)
        add_loft(bm_boot, foot_rings, cap_start=True, cap_end=True)

        # Snug leather ankle strap seated flush around the lower heel/instep
        strap_ring = [
            Vector((ankle.x + (foot_w * 0.99) * math.cos(2 * math.pi * k / 14),
                    -0.014 + 0.052 * math.sin(2 * math.pi * k / 14),
                    ankle.z - 0.024 - 0.014 * max(0.0, -math.sin(2 * math.pi * k / 14))))
            for k in range(14)
        ]
        add_tube(bm_boot, strap_ring + [strap_ring[0]], [0.0075] * (len(strap_ring) + 1), segs=6, cap_start=False, cap_end=False)

        out.append((new_mesh_obj(f"Boot_{side}", bm_boot, mats["boot"], col), f"BOOT_{side.upper()}"))

        # 3. Boot Sole & Low Heel (dead flat at Z=0.000, pure Foot/ToeBase skinning!)
        bm_sole = bmesh.new()
        sole_rings = []
        for yf, wf, z0, z1 in [
            (0.072, foot_w * 0.80, 0.000, sole_h + 0.004),
            (0.015, foot_w * 0.92, 0.000, sole_h + 0.002),
            (-0.005, foot_w * 0.88, 0.008, sole_h + 0.002),
            (-0.055, foot_w * 0.98, 0.000, sole_h + 0.002),
            (-0.140, foot_w * 1.02, 0.000, sole_h + 0.002),
            (-0.184, foot_w * 0.78, 0.002, sole_h + 0.005),
            (-0.200, foot_w * 0.36, 0.006, sole_h + 0.010),
        ]:
            sole_rings.append([
                Vector((ankle.x - wf, yf, z0)),
                Vector((ankle.x + wf, yf, z0)),
                Vector((ankle.x + wf * 1.03, yf, (z0 + z1) * 0.5)),
                Vector((ankle.x + wf, yf, z1)),
                Vector((ankle.x - wf, yf, z1)),
                Vector((ankle.x - wf * 1.03, yf, (z0 + z1) * 0.5)),
            ])
        add_loft(bm_sole, sole_rings, cap_start=True, cap_end=True)
        out.append((new_mesh_obj(f"BootSole_{side}", bm_sole, mats["sole"], col), f"BOOT_SOLE_{side.upper()}"))

        if spec.boot_ankle_buckle:
            bm_ab = bmesh.new()
            p_ab = Vector((ankle.x + sgn * (foot_w * 1.02), -0.020, ankle.z - 0.028))
            add_box(bm_ab, p_ab, (0.007, 0.024, 0.020), bevel=0.0018)
            out.append((new_mesh_obj(f"BootBuckle_{side}", bm_ab, mats["brass"], col), f"BOOT_BUCKLE_{side.upper()}"))

    return out


# ---------------------------------------------------------------------------
# Wooden Practice Sword (standalone prop GLB + studio-render held sword)
# ---------------------------------------------------------------------------

def build_sword_mesh_upright(
    name: str,
    mats: dict[str, bpy.types.Material],
    col: bpy.types.Collection,
    total_len: float = 0.96,
    scroll_guard: bool = False,
) -> tuple[bpy.types.Object, dict[str, object]]:
    """Build wooden practice sword upright in Blender Z-up following held-props.md:

    - Origin (0, 0, 0) on the ground plane at the base of the pommel (min_z = 0.000).
    - Handle and blade run straight along +Z in Blender (+Y in glTF) from pommel to tip.
    - Crossguard & blade cutting edge widen along ±X; flat blade faces ±Y in Blender (±Z in glTF).
    Returns (mesh_obj, prop_metrics_dict).
    """
    pommel_h = 0.036
    grip_len = 0.148
    guard_thick = 0.028

    z_pom_center = pommel_h * 0.50
    z_g0 = pommel_h - 0.005
    z_g1 = z_g0 + grip_len
    z_grip_center = 0.5 * (z_g0 + z_g1)  # ~0.105 -> tune so grip_y = 0.110 m cleanly!
    # Tune grip geometry so grip center is cleanly 0.110 m:
    z_g0 = 0.034
    z_g1 = 0.186
    z_grip_center = 0.110
    z_guard = z_g1 + guard_thick * 0.45  # 0.1986 m
    z_blade_start = z_guard + guard_thick * 0.45
    z_tip = total_len

    bm_blade = bmesh.new()
    bm_guard = bmesh.new()
    bm_wrap = bmesh.new()

    # 1. Honey-oak tapered beveled practice blade running UP along +Z to exact z_tip
    blade_rings = []
    for t, w, th in [
        (0.00, 0.026, 0.0100),
        (0.15, 0.025, 0.0094),
        (0.45, 0.022, 0.0085),
        (0.75, 0.019, 0.0074),
        (0.92, 0.014, 0.0058),
        (0.98, 0.008, 0.0040),
        (1.00, 0.002, 0.0018),
    ]:
        z = z_blade_start + (z_tip - z_blade_start) * t
        blade_rings.append([
            Vector((w, 0.0, z)),
            Vector((w * 0.72, th * 0.62, z)),
            Vector((0.0, th, z)),
            Vector((-w * 0.72, th * 0.62, z)),
            Vector((-w, 0.0, z)),
            Vector((-w * 0.72, -th * 0.62, z)),
            Vector((0.0, -th, z)),
            Vector((w * 0.72, -th * 0.62, z)),
        ])
    add_loft(bm_blade, blade_rings, cap_start=True, cap_end=True)

    # 2. Carved wooden crossguard (widening along ±X) & rounded pommel resting at Z = 0.000
    gw = 0.092
    if scroll_guard:
        g_pts = [
            Vector((-gw, 0.0, z_guard + 0.004)),
            Vector((-gw * 0.55, 0.0, z_guard - 0.002)),
            Vector((0.0, 0.0, z_guard)),
            Vector((gw * 0.55, 0.0, z_guard - 0.002)),
            Vector((gw, 0.0, z_guard + 0.004)),
        ]
        add_tube(bm_guard, g_pts, [(0.014, 0.016), (0.013, 0.014), (0.016, 0.018), (0.013, 0.014), (0.014, 0.016)], segs=10)
        for sgn in (-1.0, 1.0):
            add_ellipsoid(bm_guard, Vector((sgn * (gw + 0.006), 0.0, z_guard + 0.005)), (0.017, 0.014, 0.017), u_segs=10, v_segs=8)
    else:
        g_pts = [
            Vector((-gw, 0.0, z_guard + 0.003)),
            Vector((-gw * 0.55, 0.0, z_guard - 0.002)),
            Vector((0.0, 0.0, z_guard - 0.003)),
            Vector((gw * 0.55, 0.0, z_guard - 0.002)),
            Vector((gw, 0.0, z_guard + 0.003)),
        ]
        add_tube(bm_guard, g_pts, [(0.012, 0.013), (0.014, 0.015), (0.016, 0.017), (0.014, 0.015), (0.012, 0.013)], segs=10)

    add_ellipsoid(bm_guard, Vector((0.0, 0.0, z_pom_center)), (0.021, 0.019, z_pom_center), u_segs=10, v_segs=8)

    # 3. Dark brown leather-wrapped grip (Z = 0.034 .. 0.186, centered at 0.110 m)
    grip_rings = []
    n_wr = 11
    for i in range(n_wr):
        t = i / (n_wr - 1)
        z = z_g0 + (z_g1 - z_g0) * t
        rib = 1.0 + 0.07 * math.sin(t * math.pi * 10.0)
        grip_rings.append(ellipse_ring(Vector((0.0, 0.0, z)), 0.0165 * rib, 0.0145 * rib, segs=12))
    add_loft(bm_wrap, grip_rings, cap_start=True, cap_end=True)

    sword_me = bpy.data.meshes.new(name)
    sword_obj = bpy.data.objects.new(name, sword_me)
    col.objects.link(sword_obj)
    sword_obj.data.materials.append(mats["wood_blade"])
    sword_obj.data.materials.append(mats["wood_guard"])
    sword_obj.data.materials.append(mats["sword_wrap"])

    bm_all = bmesh.new()
    for mat_idx, part_bm in enumerate((bm_blade, bm_guard, bm_wrap)):
        bmesh.ops.recalc_face_normals(part_bm, faces=part_bm.faces)
        tmp_me = bpy.data.meshes.new("_tmp_sw")
        part_bm.to_mesh(tmp_me)
        part_bm.free()
        prev_n = len(bm_all.faces)
        bm_all.from_mesh(tmp_me)
        bpy.data.meshes.remove(tmp_me)
        bm_all.faces.ensure_lookup_table()
        for f in bm_all.faces[prev_n:]:
            f.material_index = mat_idx

    # Ensure exact min_z = 0.0000 and exact max_z = total_len
    min_z = min(v.co.z for v in bm_all.verts)
    max_z = max(v.co.z for v in bm_all.verts)
    scale_z = total_len / max(max_z - min_z, 1e-6)
    for v in bm_all.verts:
        v.co.z = (v.co.z - min_z) * scale_z
    grip_y_final = round((z_grip_center - min_z) * scale_z, 4)

    bm_all.to_mesh(sword_me)
    bm_all.free()
    smooth_mesh(sword_obj)

    lo, hi = world_bbox([sword_obj])
    radius = round(max(abs(lo.x), abs(hi.x)), 4)
    metrics = {
        "grip": [0.0, grip_y_final, 0.0],
        "tip": [0.0, round(hi.z, 4), 0.0],
        "height": round(hi.z - lo.z, 4),
        "radius": radius,
        "tris": count_triangles([sword_obj]),
        "bbox_blender": ([round(lo.x, 4), round(lo.y, 4), round(lo.z, 4)], [round(hi.x, 4), round(hi.y, 4), round(hi.z, 4)]),
    }
    return sword_obj, metrics


def export_standalone_wooden_sword(
    mats: dict[str, bpy.types.Material],
    col: bpy.types.Collection,
    out_path: Path,
    total_len: float = 0.96,
) -> dict[str, object]:
    """Export standalone static wooden-sword.glb following held-props.md, then remove temporary object."""
    prop_obj, metrics = build_sword_mesh_upright(
        "Wooden_Practice_Sword",
        mats,
        col,
        total_len=total_len,
        scroll_guard=False,
    )
    bpy.ops.object.select_all(action="DESELECT")
    prop_obj.select_set(True)
    bpy.context.view_layer.objects.active = prop_obj
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format="GLB",
        export_yup=True,
        export_texcoords=False,
        export_normals=True,
        export_materials="EXPORT",
        export_skins=False,
        export_animations=False,
        use_selection=True,
    )

    # Verify GLB header: static mesh, no skins, no textures, exact glTF Y-up bbox
    raw = out_path.read_bytes()
    clen, _ = struct.unpack_from("<II", raw, 12)
    gltf = json.loads(raw[20 : 20 + clen].decode("utf-8"))
    assert len(gltf.get("skins", [])) == 0, "Prop GLB must have no skin"
    assert len(gltf.get("images", [])) == 0 and len(gltf.get("textures", [])) == 0, "Prop GLB must have no image textures"
    # Read exact glTF POSITION min/max across primitives
    g_lo = [float("inf")] * 3
    g_hi = [float("-inf")] * 3
    for m in gltf["meshes"]:
        for pr in m["primitives"]:
            acc = gltf["accessors"][pr["attributes"]["POSITION"]]
            for k in range(3):
                g_lo[k] = min(g_lo[k], acc["min"][k])
                g_hi[k] = max(g_hi[k], acc["max"][k])
    metrics["gltf_bytes"] = len(raw)
    metrics["gltf_min"] = [round(v, 4) for v in g_lo]
    metrics["gltf_max"] = [round(v, 4) for v in g_hi]
    assert abs(g_lo[1]) < 1e-3, f"Prop min_y must be 0, got {g_lo[1]}"
    assert abs(g_hi[1] - total_len) < 1e-3, f"Prop max_y must be {total_len}, got {g_hi[1]}"

    # Clean up standalone prop object before character renders
    me = prop_obj.data
    bpy.data.objects.remove(prop_obj, do_unlink=True)
    bpy.data.meshes.remove(me)
    return metrics


def place_render_sword_in_right_hand(
    spec: SoldierSpec,
    arm_obj: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    col: bpy.types.Collection,
) -> bpy.types.Object:
    """Create a render-only practice sword positioned in the already-posed standing right hand!

    Called ONLY after exporting the bare-handed character GLB so the studio approval renders
    keep the soldier's sword clearly visible beside his right boot (matching the character sheets).
    """
    bpy.context.view_layer.update()
    # Find posed world palm position on Frame 2 (standing pose)
    pb_rh = arm_obj.pose.bones["mixamorig:RightHand"]
    pb_mid = arm_obj.pose.bones["mixamorig:RightHandMiddle1"]
    rh_pos = arm_obj.matrix_world @ pb_rh.head
    mid_pos = arm_obj.matrix_world @ pb_mid.head
    palm_w = rh_pos.lerp(mid_pos, 0.45)

    # Size render-only sword so grip sits dead center in palm_w, pommel sits cleanly at wrist edge
    # (never poking through the bracer!), and blade tip rests ~1 cm above ground!
    pommel_z = palm_w.z + 0.088
    render_len = min(spec.sword_len, max(0.76, pommel_z - 0.012))
    sword_obj, _ = build_sword_mesh_upright(
        "Practice_Sword_RenderOnly",
        mats,
        col,
        total_len=render_len,
        scroll_guard=spec.sword_scroll_guard,
    )
    # Flip upright sword (+Z tip -> -Z tip pointing straight down to ground beside right boot!),
    # keeping crossguard horizontal along ±X and grip centered right inside the gloved palm!
    sword_obj.rotation_euler = Euler((math.pi, 0.0, 0.0), "XYZ")
    sword_obj.location = Vector((palm_w.x - 0.014, palm_w.y - 0.018, pommel_z))
    bpy.context.view_layer.update()
    return sword_obj


# ---------------------------------------------------------------------------
# Skinning / Vertex Weight Assignment
# ---------------------------------------------------------------------------

def assign_weights(
    mesh_obj: bpy.types.Object,
    region: str,
    arm_obj: bpy.types.Object,
    joints: dict[str, Vector],
) -> None:
    """Assign smooth, normalized Mixamo vertex weights (<=4 per vertex) and add Armature modifier."""
    vg_map: dict[str, bpy.types.VertexGroup] = {}

    def get_vg(bone_short: str) -> bpy.types.VertexGroup:
        full = f"mixamorig:{bone_short}"
        vg = vg_map.get(full)
        if vg is None:
            vg = mesh_obj.vertex_groups.new(name=full)
            vg_map[full] = vg
        return vg

    def set_w(vi: int, pairs: list[tuple[str, float]]) -> None:
        clean = [(b, w) for b, w in pairs if w > 1e-4]
        clean.sort(key=lambda x: -x[1])
        clean = clean[:4]
        tot = sum(w for _, w in clean)
        if tot <= 1e-6:
            clean = [("Hips", 1.0)]
            tot = 1.0
        for b, w in clean:
            get_vg(b).add([vi], w / tot, "REPLACE")

    def blend_chain(val: float, stops: list[tuple[float, str]]) -> list[tuple[str, float]]:
        if val <= stops[0][0]:
            return [(stops[0][1], 1.0)]
        if val >= stops[-1][0]:
            return [(stops[-1][1], 1.0)]
        for i in range(len(stops) - 1):
            z0, b0 = stops[i]
            z1, b1 = stops[i + 1]
            if z0 <= val <= z1:
                t = (val - z0) / max(z1 - z0, 1e-5)
                return [(b0, 1.0 - t), (b1, t)]
        return [(stops[-1][1], 1.0)]

    verts = mesh_obj.data.vertices
    z_hips = joints["Hips"].z
    z_sp = joints["Spine"].z
    z_sp1 = joints["Spine1"].z
    z_sp2 = joints["Spine2"].z
    z_nk = joints["Neck"].z
    z_hd = joints["Head"].z
    z_belt = z_sp + 0.015
    z_hem = z_hips - 0.175

    # Precompute center of rigid boot buckle if needed
    buckle_center = Vector()
    if region in ("BOOT_BUCKLE_LEFT", "BOOT_BUCKLE_RIGHT") and len(verts) > 0:
        buckle_center = sum((v.co for v in verts), Vector()) / len(verts)

    for v in verts:
        p = v.co
        vi = v.index
        if region == "HEAD":
            set_w(vi, [("Head", 1.0)])
        elif region == "NECK_HEAD":
            set_w(vi, blend_chain(p.z, [(z_nk - 0.03, "Spine2"), (z_nk + 0.01, "Neck"), (z_hd + 0.01, "Head")]))
        elif region == "PELVIS":
            # Blend lower pelvis slightly onto Left/RightUpLeg so crotch stays tight under tunic!
            hz = joints["LeftUpLeg"].z
            if p.z < hz + 0.02:
                u = smoothstep((hz + 0.02 - p.z) / 0.09) * 0.55
                fl = smoothstep((p.x + 0.04) / 0.08)
                set_w(vi, [("Hips", 1.0 - u), ("LeftUpLeg", u * fl), ("RightUpLeg", u * (1.0 - fl))])
            else:
                set_w(vi, [("Hips", 1.0)])
        elif region == "WAIST":
            set_w(vi, blend_chain(p.z, [(z_hips, "Hips"), (z_sp + 0.04, "Spine")]))
        elif region == "TORSO":
            set_w(vi, blend_chain(p.z, [
                (z_hips - 0.05, "Hips"),
                (z_sp, "Spine"),
                (z_sp1, "Spine1"),
                (z_sp2, "Spine2"),
                (z_nk + 0.02, "Neck"),
            ]))
        elif region == "TUNIC_SKIRT":
            if p.z >= z_belt - 0.005:
                set_w(vi, blend_chain(p.z, [
                    (z_hips, "Hips"),
                    (z_sp, "Spine"),
                    (z_sp1, "Spine1"),
                    (z_sp2, "Spine2"),
                    (z_nk + 0.02, "Neck"),
                ]))
            else:
                # Below belt: blend skirt panels smoothly onto LeftUpLeg / RightUpLeg!
                # Reaches 94% leg follow by lower skirt so thighs stay 100% inside during walks & deep lunges!
                u_down = max(0.0, min(1.0, (z_belt - 0.005 - p.z) / max((z_belt - 0.005) - z_hem, 1e-4)))
                w_leg = 0.94 * smoothstep(min(1.0, u_down * 1.15))
                w_hips = 1.0 - w_leg
                if p.y < 0.015:
                    # Front skirt is physically split at x=0 by the inverted-V center slit:
                    # each flap follows its own thigh cleanly with zero cross-leg tug!
                    fl = 1.0 if p.x >= 0.0 else 0.0
                else:
                    # Continuous back panel blends smoothly across center spine x in [-0.06, +0.06]
                    fl = smoothstep((p.x + 0.06) / 0.12)
                set_w(vi, [
                    ("Hips", w_hips),
                    ("LeftUpLeg", w_leg * fl),
                    ("RightUpLeg", w_leg * (1.0 - fl)),
                ])
        elif region in ("CAP_LEFT", "CAP_RIGHT"):
            side = "Left" if region == "CAP_LEFT" else "Right"
            sh_x = abs(joints[f"{side}Arm"].x)
            ax = abs(p.x)
            t = max(0.0, min(1.0, (ax - (sh_x - 0.040)) / 0.130))
            w_arm = 0.18 + 0.50 * t
            w_sh = 1.0 - w_arm
            set_w(vi, [(f"{side}Shoulder", w_sh), (f"{side}Arm", w_arm)])
        elif region in ("ARM_LEFT", "ARM_RIGHT"):
            side = "Left" if region == "ARM_LEFT" else "Right"
            sh_x = abs(joints[f"{side}Arm"].x)
            el_x = abs(joints[f"{side}ForeArm"].x)
            wr_x = abs(joints[f"{side}Hand"].x)
            ax = abs(p.x)
            set_w(vi, blend_chain(ax, [
                (sh_x - 0.03, f"{side}Shoulder"),
                (sh_x + 0.03, f"{side}Arm"),
                (el_x - 0.035, f"{side}Arm"),
                (el_x + 0.035, f"{side}ForeArm"),
                (wr_x - 0.025, f"{side}ForeArm"),
                (wr_x + 0.01, f"{side}Hand"),
            ]))
        elif region in ("HAND_LEFT", "HAND_RIGHT"):
            side = "Left" if region == "HAND_LEFT" else "Right"
            wr_x = abs(joints[f"{side}Hand"].x)
            mid_x = abs(joints[f"{side}HandMiddle1"].x)
            ax = abs(p.x)
            if ax < wr_x + 0.005:
                t = max(0.0, min(1.0, (ax - (wr_x - 0.03)) / 0.035))
                set_w(vi, [(f"{side}ForeArm", 1.0 - t), (f"{side}Hand", t)])
            elif ax < mid_x - 0.005:
                set_w(vi, [(f"{side}Hand", 1.0)])
            else:
                if p.y < -0.030:
                    set_w(vi, [(f"{side}HandThumb1", 0.85), (f"{side}Hand", 0.15)])
                elif p.y < -0.015:
                    set_w(vi, [(f"{side}HandIndex1", 0.85), (f"{side}Hand", 0.15)])
                else:
                    set_w(vi, [(f"{side}HandMiddle1", 0.85), (f"{side}Hand", 0.15)])
        elif region in ("LEG_LEFT", "LEG_RIGHT"):
            side = "Left" if region == "LEG_LEFT" else "Right"
            hz = joints[f"{side}UpLeg"].z
            kz = joints[f"{side}Leg"].z
            set_w(vi, blend_chain(p.z, [
                (kz - 0.06, f"{side}Leg"),
                (kz + 0.05, f"{side}UpLeg"),
                (hz + 0.02, f"{side}UpLeg"),
                (hz + 0.09, "Hips"),
            ]))
        elif region in ("BOOT_LEFT", "BOOT_RIGHT"):
            # Wide, smooth 11cm Leg<->Foot ankle transition + smooth Foot<->ToeBase blend
            # eliminates any collar/ankle separation during deep plantar-flexion!
            side = "Left" if region == "BOOT_LEFT" else "Right"
            az = joints[f"{side}Foot"].z
            ty = joints[f"{side}ToeBase"].y
            # Vertical shin weight: 0 at az-0.045 -> 1 at az+0.065
            w_leg_z = smoothstep((p.z - (az - 0.045)) / 0.110)
            # Taper shin weight off forward along the foot vamp ONLY in the ankle/foot zone
            # (strictly never on the upper calf or knee boot cuff where p.z >= az + 0.065!)
            in_foot_zone = 1.0 - smoothstep((p.z - (az + 0.015)) / 0.050)
            vamp_mask = 1.0 - in_foot_zone * (1.0 - smoothstep((p.y - (-0.085)) / 0.060))
            w_leg = w_leg_z * vamp_mask
            w_rem = 1.0 - w_leg
            # Split remaining foot weight smoothly across ToeBase (y in [ty-0.035, ty+0.035])
            w_toe_frac = smoothstep((ty + 0.035 - p.y) / 0.070)
            set_w(vi, [
                (f"{side}Leg", w_leg),
                (f"{side}Foot", w_rem * (1.0 - w_toe_frac)),
                (f"{side}ToeBase", w_rem * w_toe_frac),
            ])
        elif region in ("BOOT_SOLE_LEFT", "BOOT_SOLE_RIGHT"):
            side = "Left" if region == "BOOT_SOLE_LEFT" else "Right"
            ty = joints[f"{side}ToeBase"].y
            w_toe = smoothstep((ty + 0.035 - p.y) / 0.070)
            set_w(vi, [(f"{side}Foot", 1.0 - w_toe), (f"{side}ToeBase", w_toe)])
        elif region in ("BOOT_BUCKLE_LEFT", "BOOT_BUCKLE_RIGHT"):
            # Rigid uniform weights sampled at buckle center so brass buckle never shears!
            side = "Left" if region == "BOOT_BUCKLE_LEFT" else "Right"
            az = joints[f"{side}Foot"].z
            in_foot_zone = 1.0 - smoothstep((buckle_center.z - (az + 0.015)) / 0.050)
            vamp_mask = 1.0 - in_foot_zone * (1.0 - smoothstep((buckle_center.y - (-0.085)) / 0.060))
            w_leg = smoothstep((buckle_center.z - (az - 0.045)) / 0.110) * vamp_mask
            set_w(vi, [(f"{side}Leg", w_leg), (f"{side}Foot", 1.0 - w_leg)])
        else:
            set_w(vi, [("Hips", 1.0)])

    mesh_obj.parent = arm_obj
    mod = mesh_obj.modifiers.new(name="Armature", type="ARMATURE")
    mod.object = arm_obj


# ---------------------------------------------------------------------------
# Posing helpers (T-pose, standing showcase pose, walk & fight stress tests)
# ---------------------------------------------------------------------------

def _rotate_bone_world(arm_obj: bpy.types.Object, bone_short: str, axis: Vector, deg: float) -> None:
    bpy.context.view_layer.update()
    pb = arm_obj.pose.bones[f"mixamorig:{bone_short}"]
    pb.rotation_mode = "QUATERNION"
    w_cur = arm_obj.matrix_world.to_3x3() @ pb.matrix.to_3x3()
    local_axis = (w_cur.inverted() @ axis.normalized()).normalized()
    q_delta = Matrix.Rotation(math.radians(deg), 3, local_axis).to_quaternion()
    pb.rotation_quaternion = pb.rotation_quaternion @ q_delta
    bpy.context.view_layer.update()


def set_armature_pose(arm_obj: bpy.types.Object, pose_mode: str, spec: SoldierSpec) -> None:
    """Set armature to 'tpose', 'standing', 'walk_test', or 'lunge_test'."""
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="POSE")

    for pb in arm_obj.pose.bones:
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)
        pb.rotation_euler = (0.0, 0.0, 0.0)
        pb.location = (0.0, 0.0, 0.0)

    if pose_mode == "standing":
        _rotate_bone_world(arm_obj, "LeftShoulder", Vector((0, 1, 0)), 7.0)
        _rotate_bone_world(arm_obj, "LeftArm", Vector((0, 1, 0)), 70.0)
        _rotate_bone_world(arm_obj, "LeftArm", Vector((0, 0, 1)), 4.0)
        _rotate_bone_world(arm_obj, "LeftForeArm", Vector((1, 0, 0)), -12.0)
        _rotate_bone_world(arm_obj, "LeftHand", Vector((0, 1, 0)), -6.0)

        _rotate_bone_world(arm_obj, "RightShoulder", Vector((0, 1, 0)), -5.0)
        _rotate_bone_world(arm_obj, "RightArm", Vector((0, 1, 0)), -62.0)
        _rotate_bone_world(arm_obj, "RightArm", Vector((1, 0, 0)), -16.0)
        _rotate_bone_world(arm_obj, "RightForeArm", Vector((0, 1, 0)), -12.0)
        _rotate_bone_world(arm_obj, "RightForeArm", Vector((1, 0, 0)), -10.0)
        # Relax wrist straight down
        bpy.context.view_layer.update()
        pb_rh = arm_obj.pose.bones["mixamorig:RightHand"]
        w_rh = arm_obj.matrix_world.to_3x3() @ pb_rh.matrix.to_3x3()
        cur_dir = (w_rh @ Vector((0, 1, 0))).normalized()
        q_align_w = cur_dir.rotation_difference(Vector((0.0, 0.0, -1.0)))
        r_local = (w_rh.inverted() @ q_align_w.to_matrix() @ w_rh).to_quaternion()
        pb_rh.rotation_quaternion = pb_rh.rotation_quaternion @ r_local
        bpy.context.view_layer.update()

        _rotate_bone_world(arm_obj, "LeftUpLeg", Vector((0, 1, 0)), -2.5)
        _rotate_bone_world(arm_obj, "LeftFoot", Vector((0, 1, 0)), 2.5)
        _rotate_bone_world(arm_obj, "LeftUpLeg", Vector((0, 0, 1)), -4.0)
        _rotate_bone_world(arm_obj, "RightUpLeg", Vector((0, 1, 0)), 2.5)
        _rotate_bone_world(arm_obj, "RightFoot", Vector((0, 1, 0)), -2.5)
        _rotate_bone_world(arm_obj, "RightUpLeg", Vector((0, 0, 1)), 4.0)

    elif pose_mode == "walk_test":
        # Stress-test walking stride (+35 deg right thigh forward, -28 deg left thigh back)
        _rotate_bone_world(arm_obj, "LeftArm", Vector((0, 1, 0)), 72.0)
        _rotate_bone_world(arm_obj, "LeftArm", Vector((1, 0, 0)), -22.0)
        _rotate_bone_world(arm_obj, "RightArm", Vector((0, 1, 0)), -72.0)
        _rotate_bone_world(arm_obj, "RightArm", Vector((1, 0, 0)), 18.0)
        # R_x(-deg) swings -Z toward -Y (thigh forward!)
        _rotate_bone_world(arm_obj, "RightUpLeg", Vector((1, 0, 0)), -36.0)
        _rotate_bone_world(arm_obj, "RightLeg", Vector((1, 0, 0)), 14.0)
        _rotate_bone_world(arm_obj, "LeftUpLeg", Vector((1, 0, 0)), 28.0)
        _rotate_bone_world(arm_obj, "LeftLeg", Vector((1, 0, 0)), 26.0)
        _rotate_bone_world(arm_obj, "LeftFoot", Vector((1, 0, 0)), 32.0)

    elif pose_mode == "lunge_test":
        # Stress-test deep fight lunge (matches Blockout sword-thrust lunge!)
        _rotate_bone_world(arm_obj, "LeftArm", Vector((0, 1, 0)), 58.0)
        _rotate_bone_world(arm_obj, "LeftArm", Vector((1, 0, 0)), -35.0)
        _rotate_bone_world(arm_obj, "RightArm", Vector((0, 1, 0)), -8.0)
        _rotate_bone_world(arm_obj, "RightArm", Vector((0, 0, 1)), -82.0)  # sword arm extended forward
        # Front leg (+52 deg flexion), rear leg (-36 deg extension + 46 deg ankle plantar-flexion!)
        _rotate_bone_world(arm_obj, "LeftUpLeg", Vector((1, 0, 0)), -52.0)
        _rotate_bone_world(arm_obj, "LeftLeg", Vector((1, 0, 0)), 54.0)
        _rotate_bone_world(arm_obj, "RightUpLeg", Vector((1, 0, 0)), 36.0)
        _rotate_bone_world(arm_obj, "RightLeg", Vector((1, 0, 0)), 8.0)
        _rotate_bone_world(arm_obj, "RightFoot", Vector((1, 0, 0)), 46.0)

    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.context.view_layer.update()


# ---------------------------------------------------------------------------
# Measurement helpers
# ---------------------------------------------------------------------------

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
            lo.x = min(lo.x, p.x)
            lo.y = min(lo.y, p.y)
            lo.z = min(lo.z, p.z)
            hi.x = max(hi.x, p.x)
            hi.y = max(hi.y, p.y)
            hi.z = max(hi.z, p.z)
        eo.to_mesh_clear()
    return lo, hi


def count_triangles(objs: list[bpy.types.Object]) -> int:
    deps = bpy.context.evaluated_depsgraph_get()
    total = 0
    for o in objs:
        if o.type != "MESH":
            continue
        eo = o.evaluated_get(deps)
        me = eo.to_mesh()
        me.calc_loop_triangles()
        total += len(me.loop_triangles)
        eo.to_mesh_clear()
    return total


# ---------------------------------------------------------------------------
# Rendering Setup (matches cast-mannequins.md verbatim!)
# ---------------------------------------------------------------------------

def setup_render_scene(scene: bpy.types.Scene) -> None:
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
    if hasattr(world, "use_nodes") and not world.use_nodes:
        world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()

    out_node = nt.nodes.new("ShaderNodeOutputWorld")
    mix_node = nt.nodes.new("ShaderNodeMixShader")
    lp_node = nt.nodes.new("ShaderNodeLightPath")
    bg_cam = nt.nodes.new("ShaderNodeBackground")
    bg_fill = nt.nodes.new("ShaderNodeBackground")

    bg_cam.inputs["Color"].default_value = hex_to_linear("#6b7280")
    bg_cam.inputs["Strength"].default_value = 1.0

    bg_fill.inputs["Color"].default_value = (0.78, 0.79, 0.82, 1.0)
    bg_fill.inputs["Strength"].default_value = 0.45

    nt.links.new(lp_node.outputs["Is Camera Ray"], mix_node.inputs["Fac"])
    nt.links.new(bg_fill.outputs["Background"], mix_node.inputs[1])
    nt.links.new(bg_cam.outputs["Background"], mix_node.inputs[2])
    nt.links.new(mix_node.outputs["Shader"], out_node.inputs["Surface"])

    sun_data = bpy.data.lights.new("KeySun", type="SUN")
    sun_data.energy = 2.4
    sun_data.angle = math.radians(8.0)
    sun_data.color = (1.0, 0.99, 0.97)
    sun_obj = bpy.data.objects.new("KeySun", sun_data)
    scene.collection.objects.link(sun_obj)
    sun_dir = Vector((1.0, 1.0, -1.2)).normalized()
    sun_obj.rotation_euler = sun_dir.to_track_quat("-Z", "Y").to_euler()

    fill_data = bpy.data.lights.new("SoftFill", type="SUN")
    fill_data.energy = 0.45
    fill_data.angle = math.radians(35.0)
    fill_data.color = (0.94, 0.96, 1.0)
    fill_obj = bpy.data.objects.new("SoftFill", fill_data)
    scene.collection.objects.link(fill_obj)
    fill_dir = Vector((-1.0, 0.7, -0.6)).normalized()
    fill_obj.rotation_euler = fill_dir.to_track_quat("-Z", "Y").to_euler()


def render_views(
    scene: bpy.types.Scene,
    spec: SoldierSpec,
    joints: dict[str, Vector],
    out_dir: Path,
) -> bpy.types.Object:
    cdata = bpy.data.cameras.new("RenderCam")
    cam = bpy.data.objects.new("RenderCam", cdata)
    scene.collection.objects.link(cam)
    scene.camera = cam

    def aim(loc: Vector, target: Vector) -> None:
        cam.location = loc
        cam.rotation_euler = (target - loc).to_track_quat("-Z", "Y").to_euler()

    scene.render.resolution_x = 1024
    scene.render.resolution_y = 1536
    cdata.type = "ORTHO"
    cdata.sensor_fit = "AUTO"
    cdata.ortho_scale = 2.3
    cdata.clip_start = 0.1
    cdata.clip_end = 100.0

    z_mid = 1.00
    dist = 4.2
    ang_3q = math.radians(35.0)
    body_views = {
        "front": Vector((0.0, -dist, z_mid)),
        "threequarter": Vector((dist * math.sin(ang_3q), -dist * math.cos(ang_3q), z_mid)),
        "side": Vector((-dist, 0.0, z_mid)),
        "back": Vector((0.0, dist, z_mid)),
    }
    target_mid = Vector((0.0, 0.0, z_mid))
    for name, loc in body_views.items():
        aim(loc, target_mid)
        scene.render.filepath = str(out_dir / f"{name}.png")
        bpy.ops.render.render(write_still=True)
        print(f"[{spec.id}] rendered {name}.png", flush=True)

    scene.render.resolution_x = 1024
    scene.render.resolution_y = 1024
    cdata.type = "ORTHO"
    cdata.sensor_fit = "AUTO"
    cdata.ortho_scale = 0.56
    head_target_z = joints["Head"].z + spec.head_rz * 0.45
    aim(Vector((0.0, -2.5, head_target_z)), Vector((0.0, 0.0, head_target_z)))
    scene.render.filepath = str(out_dir / "head.png")
    bpy.ops.render.render(write_still=True)
    print(f"[{spec.id}] rendered head.png", flush=True)

    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    cdata.type = "ORTHO"
    cdata.sensor_fit = "VERTICAL"
    cdata.ortho_scale = 14.4
    ang_far = math.radians(18.0)
    far_target = Vector((0.0, 0.0, spec.height * 0.5))
    aim(Vector((12.0 * math.sin(ang_far), -12.0 * math.cos(ang_far), spec.height * 0.5)), far_target)
    scene.render.filepath = str(out_dir / "far.png")
    bpy.ops.render.render(write_still=True)
    print(f"[{spec.id}] rendered far.png", flush=True)
    return cam


def render_stress_checks(
    scene: bpy.types.Scene,
    cam: bpy.types.Object,
    arm_obj: bpy.types.Object,
    spec: SoldierSpec,
    check_dir: Path,
) -> None:
    """Render fast diagnostic walk & deep-lunge frames (bare-handed) to verify zero thigh/ankle glitches."""
    check_dir.mkdir(parents=True, exist_ok=True)
    # Clear Frame 1/2 Action keyframes so bpy.ops.render.render() does not reset our manual test pose!
    # (.blend was already saved with Frame 1 T-pose and Frame 2 standing pose before calling this.)
    arm_obj.animation_data_clear()
    prev_samples = scene.cycles.samples
    scene.cycles.samples = 24
    scene.render.resolution_x = 800
    scene.render.resolution_y = 900
    cam.data.type = "ORTHO"
    cam.data.sensor_fit = "AUTO"
    cam.data.ortho_scale = 2.1

    def aim(loc: Vector, target: Vector) -> None:
        cam.location = loc
        cam.rotation_euler = (target - loc).to_track_quat("-Z", "Y").to_euler()

    # 1. Walk stride 3/4 check
    set_armature_pose(arm_obj, "walk_test", spec)
    aim(Vector((2.6, -3.2, 0.95)), Vector((0.0, 0.0, 0.90)))
    scene.render.filepath = str(check_dir / f"{spec.id}_walk_check.png")
    bpy.ops.render.render(write_still=True)

    # 2. Deep fight lunge side check (inspects BOTH front thigh/skirt AND rear boot/ankle collar!)
    set_armature_pose(arm_obj, "lunge_test", spec)
    aim(Vector((-3.8, -0.6, 0.80)), Vector((0.0, 0.0, 0.75)))
    scene.render.filepath = str(check_dir / f"{spec.id}_lunge_check.png")
    bpy.ops.render.render(write_still=True)

    # 3. Close-up skirt + front thigh & close-up rear plantar-flexed boot/ankle!
    cam.data.ortho_scale = 0.95
    aim(Vector((2.0, -3.2, 0.85)), Vector((0.0, -0.15, 0.80)))
    scene.render.filepath = str(check_dir / f"{spec.id}_lunge_skirt.png")
    bpy.ops.render.render(write_still=True)

    cam.data.ortho_scale = 0.65
    pb_rf = arm_obj.pose.bones["mixamorig:RightFoot"]
    rf_w = arm_obj.matrix_world @ pb_rf.head
    aim(Vector((-3.0, rf_w.y, rf_w.z + 0.05)), Vector((rf_w.x, rf_w.y, rf_w.z + 0.02)))
    scene.render.filepath = str(check_dir / f"{spec.id}_lunge_ankle.png")
    bpy.ops.render.render(write_still=True)

    scene.cycles.samples = prev_samples
    print(f"[{spec.id}] rendered stress checks to {check_dir}", flush=True)


# ---------------------------------------------------------------------------
# GLB Verification
# ---------------------------------------------------------------------------

def verify_glb(glb_path: Path) -> dict:
    data = glb_path.read_bytes()
    magic, version, length = struct.unpack_from("<4sII", data, 0)
    assert magic == b"glTF" and version == 2, f"Invalid GLB header: {magic} v{version}"
    chunk_len, chunk_type = struct.unpack_from("<II", data, 12)
    assert chunk_type == 0x4E4F534A, "First GLB chunk is not JSON"
    gltf = json.loads(data[20 : 20 + chunk_len].decode("utf-8"))

    nodes = gltf.get("nodes", [])
    skins = gltf.get("skins", [])
    assert len(skins) >= 1, "No skin in GLB!"
    joint_indices = set(skins[0]["joints"])

    parent_of: dict[int, int | None] = {i: None for i in range(len(nodes))}
    for i, nd in enumerate(nodes):
        for ch in nd.get("children", []):
            parent_of[ch] = i

    def strip_m(name: str) -> str:
        return name.replace("mixamorig:", "")

    by_clean: dict[str, int] = {}
    for idx in joint_indices:
        by_clean[strip_m(nodes[idx].get("name", ""))] = idx

    missing = [b for b in MOCAP_BONES + ["LeftHandMiddle1", "RightHandMiddle1"] if b not in by_clean]
    assert not missing, f"Missing required Mixamo bones in GLB: {missing}"

    for bone, req_par in REQUIRED_PARENT.items():
        idx = by_clean[bone]
        p_idx = parent_of[idx]
        if req_par is None:
            assert p_idx not in joint_indices, f"Hips has joint parent {nodes[p_idx].get('name')}"
        else:
            assert p_idx == by_clean[req_par], f"{bone} parent mismatch"

    mesh_names = [m.get("name", "") for m in gltf.get("meshes", [])]
    assert not any("sword" in n.lower() for n in mesh_names), f"Bare-handed GLB must not contain sword: {mesh_names}"

    return {
        "bytes": len(data),
        "joints": len(joint_indices),
        "meshes": len(mesh_names),
        "materials": len(gltf.get("materials", [])),
        "bare_handed": True,
    }


def build_and_render(
    spec: SoldierSpec,
    out_dir: Path,
    export_wooden_sword: bool = False,
    check_poses_dir: Path | None = None,
) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    col = scene.collection

    mats = build_materials(spec.colors)
    joints = compute_joints(spec)
    arm_obj = build_armature(spec, joints, col)

    parts: list[tuple[bpy.types.Object, str]] = []
    parts.extend(build_head_and_face(spec, joints, mats, col))
    parts.extend(build_hair_and_helmet(spec, joints, mats, col))
    parts.extend(build_tunic_and_straps(spec, joints, mats, col))
    parts.extend(build_arms_and_hands(spec, joints, mats, col))
    parts.extend(build_legs_and_boots(spec, joints, mats, col))

    body_meshes = [obj for obj, _ in parts]
    for obj, region in parts:
        assign_weights(obj, region, arm_obj, joints)

    # Exact grounding & height calibration in T-pose (bare-handed!)
    bpy.context.view_layer.update()
    lo, hi = world_bbox(body_meshes)
    cur_h = hi.z - lo.z
    scale_k = spec.height / cur_h
    dz = -lo.z

    arm_obj.location.z += dz
    bpy.context.view_layer.update()
    if abs(scale_k - 1.0) > 1e-4:
        arm_obj.scale *= scale_k
        arm_obj.location *= scale_k
        bpy.context.view_layer.update()

    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.select_set(True)
    for m in body_meshes:
        m.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    joints_cal = {
        b.name.replace("mixamorig:", ""): (arm_obj.matrix_world @ b.head_local).copy()
        for b in arm_obj.data.bones
    }

    lo2, hi2 = world_bbox(body_meshes)
    tris = count_triangles(body_meshes)
    print(
        f"[{spec.id}] built bare-handed | tris={tris} (<=20000) | height={hi2.z - lo2.z:.4f}m "
        f"(target {spec.height:.2f}m) | soles_z={lo2.z:.4f}m",
        flush=True,
    )
    assert tris <= 20000, f"{spec.id} exceeds 20,000 tris: {tris}"

    # 1. Export BARE-HANDED character GLB in clean T-pose (metres, Y-up, +Z glTF forward -> -Z Blockout)
    set_armature_pose(arm_obj, "tpose", spec)
    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.select_set(True)
    for m in body_meshes:
        m.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj

    glb_path = out_dir / f"{spec.id}.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(glb_path),
        export_format="GLB",
        export_yup=True,
        export_texcoords=False,
        export_normals=True,
        export_materials="EXPORT",
        export_skins=True,
        export_all_influences=False,
        export_def_bones=False,
        export_animations=False,
        use_selection=True,
    )
    info = verify_glb(glb_path)
    print(f"[{spec.id}] bare-handed GLB verified: {info}", flush=True)

    # 2. Optionally export standalone static wooden-sword.glb following held-props.md!
    if export_wooden_sword:
        sword_glb = out_dir / "wooden-sword.glb"
        prop_metrics = export_standalone_wooden_sword(mats, col, sword_glb, total_len=0.96)
        print(f"[{spec.id}] standalone wooden-sword.glb verified: {json.dumps(prop_metrics)}", flush=True)

    # 3. Setup studio lighting & save clean T-pose (Frame 1) + standing showcase pose (Frame 2)
    setup_render_scene(scene)
    scene.frame_set(1)
    set_armature_pose(arm_obj, "tpose", spec)
    for pb in arm_obj.pose.bones:
        pb.keyframe_insert(data_path="rotation_quaternion", frame=1)

    scene.frame_set(2)
    set_armature_pose(arm_obj, "standing", spec)
    for pb in arm_obj.pose.bones:
        pb.keyframe_insert(data_path="rotation_quaternion", frame=2)

    # Place render-only sword cleanly in posed right hand for the 6 studio approval renders!
    render_sword = place_render_sword_in_right_hand(spec, arm_obj, mats, col)

    lo_st, hi_st = world_bbox(body_meshes)
    lo_sw, hi_sw = world_bbox([render_sword])
    print(
        f"[{spec.id}] standing bbox body z=[{lo_st.z:.4f}, {hi_st.z:.4f}] | "
        f"render_sword z=[{lo_sw.z:.4f}, {hi_sw.z:.4f}] y=[{lo_sw.y:.3f}, {hi_sw.y:.3f}]",
        flush=True,
    )

    cam = render_views(scene, spec, joints_cal, out_dir)

    # 4. Save bare-handed .blend cleanly on Frame 1 (removing temporary render-only sword first!)
    sw_me = render_sword.data
    bpy.data.objects.remove(render_sword, do_unlink=True)
    bpy.data.meshes.remove(sw_me)
    scene.frame_set(1)
    blend_path = out_dir / f"{spec.id}.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))
    print(f"[{spec.id}] saved bare-handed {blend_path}", flush=True)

    # 5. Optional diagnostic walk & deep-lunge stress-test renders (to check_poses_dir only!)
    if check_poses_dir is not None:
        render_stress_checks(scene, cam, arm_obj, spec, check_poses_dir)
