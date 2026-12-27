#!/usr/bin/env python3
"""Procedural Blender mannequin builder for Agatha (TLP Scene 5 · practice_braid).

Builds Agatha at 1.75 m in T-pose around a Mixamo-compatible skeleton
(`mixamorig:*`), exports `agatha.blend` and `agatha.glb` (metres, origin on
ground, Y-up glTF facing +Z — `-Y` in Blender, LeftArm at `+X` — so Blockout's
mocap loader `fileToEntity` flips her to -Z; see src/renderer/mocap/extract.ts
and scripts/verify_mixamo_glb.py), and renders the six comparison views in a
relaxed standing pose (`front.png`, `threequarter.png`, `side.png`, `back.png`,
`head.png`, `far.png`).

Run via Blender Python (`bpy` pip package or `blender --background --python`):
    python build_agatha.py --out-dir /path/to/out [--samples 48] [--skip-renders]
"""

from __future__ import annotations

import argparse
import math
import sys
from pathlib import Path
from typing import Callable, Sequence

import bpy
import bmesh
from mathutils import Euler, Matrix, Vector


# =============================================================================
# Flat colour palette sampled from Agatha's `practice_braid` reference sheets
# (sRGB hex converted to linear RGB for Blender Principled BSDF).
# =============================================================================

def srgb_to_linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_rgba(h: str) -> tuple[float, float, float, float]:
    h = h.lstrip("#")
    r = int(h[0:2], 16) / 255.0
    g = int(h[2:4], 16) / 255.0
    b = int(h[4:6], 16) / 255.0
    return (srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b), 1.0)


# Material definitions: (hex_color, roughness, metallic, specular_ior_level)
# Roughness >= 0.45 and metallic <= 0.25 align with Blockout's cloneCharacterMaterial.
MATERIALS_SPEC: dict[str, tuple[str, float, float, float]] = {
    "Skin":           ("#F0B493", 0.58, 0.00, 0.25),
    "Lips":           ("#C27061", 0.48, 0.00, 0.34),
    "MouthLine":      ("#7A3F37", 0.65, 0.00, 0.15),
    "Sclera":         ("#F0ECE9", 0.30, 0.00, 0.45),
    "IrisSilver":     ("#9FAAB3", 0.28, 0.05, 0.50),
    "IrisRim":        ("#363F47", 0.35, 0.00, 0.40),
    "Pupil":          ("#0C0E11", 0.18, 0.00, 0.55),
    "Catchlight":     ("#F9FCFF", 0.10, 0.00, 0.80),
    "Lash":           ("#1D110A", 0.52, 0.00, 0.22),
    "Brow":           ("#542B16", 0.60, 0.00, 0.22),
    "Hair":           ("#572D17", 0.48, 0.00, 0.38),
    "HairHighlight":  ("#64351C", 0.46, 0.00, 0.40),
    "HairTie":        ("#743F22", 0.56, 0.00, 0.30),
    "Tunic":          ("#E3C3A3", 0.80, 0.00, 0.16),
    "VestLeather":    ("#5F3621", 0.60, 0.00, 0.30),
    "VestTrim":       ("#472616", 0.64, 0.00, 0.25),
    "VestClasp":      ("#392317", 0.48, 0.20, 0.42),
    "Trousers":       ("#66402B", 0.65, 0.00, 0.26),
    "TrouserSeam":    ("#87573C", 0.62, 0.00, 0.28),
    "Glove":          ("#794B31", 0.56, 0.00, 0.32),
    "SteelPlate":     ("#584B42", 0.46, 0.24, 0.46),
    "SteelRim":       ("#BDB5AD", 0.45, 0.25, 0.52),
    "StrapLeather":   ("#6F442B", 0.58, 0.00, 0.30),
    "BuckleBrass":    ("#AD783F", 0.45, 0.25, 0.52),
    "BootLeather":    ("#744A34", 0.56, 0.00, 0.32),
    "BootSole":       ("#3D261C", 0.72, 0.00, 0.20),
}

MATS: dict[str, bpy.types.Material] = {}


def init_materials() -> None:
    MATS.clear()
    for name, (hex_col, rough, metal, spec) in MATERIALS_SPEC.items():
        mat = bpy.data.materials.new(name=name)
        mat.use_nodes = True
        bsdf = mat.node_tree.nodes.get("Principled BSDF")
        bsdf.inputs["Base Color"].default_value = hex_rgba(hex_col)
        bsdf.inputs["Roughness"].default_value = rough
        bsdf.inputs["Metallic"].default_value = metal
        if "Specular IOR Level" in bsdf.inputs:
            bsdf.inputs["Specular IOR Level"].default_value = spec
        MATS[name] = mat


# =============================================================================
# Skeleton blueprint (Blender Z-up, facing -Y, Left = +X, Right = -X, metres)
# Matches Blockout MOCAP_BONES + LeftHandMiddle1/RightHandMiddle1 exactly.
# =============================================================================

BONE_DEFS: list[tuple[str, str | None, tuple[float, float, float], tuple[float, float, float]]] = [
    ("Hips",            None,           (0.000,  0.008, 0.935), (0.000,  0.008, 1.025)),
    ("Spine",           "Hips",         (0.000,  0.008, 1.025), (0.000,  0.010, 1.135)),
    ("Spine1",          "Spine",        (0.000,  0.010, 1.135), (0.000,  0.014, 1.255)),
    ("Spine2",          "Spine1",       (0.000,  0.014, 1.255), (0.000,  0.014, 1.385)),
    ("Neck",            "Spine2",       (0.000,  0.012, 1.385), (0.000,  0.008, 1.465)),
    ("Head",            "Neck",         (0.000,  0.006, 1.465), (0.000,  0.006, 1.690)),
    ("HeadTop_End",     "Head",         (0.000,  0.006, 1.690), (0.000,  0.006, 1.745)),
    # Left arm (+X) — narrower sleek feminine athletic shoulder width (0.152 m)
    ("LeftShoulder",    "Spine2",       (0.052,  0.012, 1.364), (0.152,  0.012, 1.358)),
    ("LeftArm",         "LeftShoulder", (0.152,  0.012, 1.358), (0.412,  0.018, 1.358)),
    ("LeftForeArm",     "LeftArm",      (0.412,  0.018, 1.358), (0.648,  0.012, 1.358)),
    ("LeftHand",        "LeftForeArm",  (0.648,  0.012, 1.358), (0.726,  0.010, 1.358)),
    ("LeftHandMiddle1", "LeftHand",     (0.726,  0.010, 1.358), (0.802,  0.010, 1.358)),
    # Right arm (-X)
    ("RightShoulder",    "Spine2",       (-0.052, 0.012, 1.364), (-0.152, 0.012, 1.358)),
    ("RightArm",         "RightShoulder",(-0.152, 0.012, 1.358), (-0.412, 0.018, 1.358)),
    ("RightForeArm",     "RightArm",     (-0.412, 0.018, 1.358), (-0.648, 0.012, 1.358)),
    ("RightHand",        "RightForeArm", (-0.648, 0.012, 1.358), (-0.726, 0.010, 1.358)),
    ("RightHandMiddle1", "RightHand",    (-0.726, 0.010, 1.358), (-0.802, 0.010, 1.358)),
    # Left leg (+X)
    ("LeftUpLeg",       "Hips",         (0.088,  0.006, 0.885), (0.096, -0.002, 0.490)),
    ("LeftLeg",         "LeftUpLeg",    (0.096, -0.002, 0.490), (0.100,  0.016, 0.088)),
    ("LeftFoot",        "LeftLeg",      (0.100,  0.016, 0.088), (0.100, -0.100, 0.025)),
    ("LeftToeBase",     "LeftFoot",     (0.100, -0.100, 0.025), (0.100, -0.170, 0.020)),
    # Right leg (-X)
    ("RightUpLeg",      "Hips",         (-0.088, 0.006, 0.885), (-0.096,-0.002, 0.490)),
    ("RightLeg",        "RightUpLeg",   (-0.096,-0.002, 0.490), (-0.100, 0.016, 0.088)),
    ("RightFoot",       "RightLeg",     (-0.100, 0.016, 0.088), (-0.100,-0.100, 0.025)),
    ("RightToeBase",    "RightFoot",    (-0.100,-0.100, 0.025), (-0.100,-0.170, 0.020)),
]


def build_armature() -> bpy.types.Object:
    arm_data = bpy.data.armatures.new("AgathaArmature")
    arm_obj = bpy.data.objects.new("Armature", arm_data)
    bpy.context.scene.collection.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")

    ebones = arm_data.edit_bones
    created: dict[str, bpy.types.EditBone] = {}
    for clean, parent, head, tail in BONE_DEFS:
        eb = ebones.new(f"mixamorig:{clean}")
        eb.head = Vector(head)
        eb.tail = Vector(tail)
        if parent is not None:
            eb.parent = created[parent]
            eb.use_connect = (eb.head - created[parent].tail).length < 1e-4
        created[clean] = eb

    bpy.ops.object.mode_set(mode="OBJECT")
    return arm_obj


# =============================================================================
# Mesh building helpers (bmesh lofting, sweeps, tubes, primitives + weights)
# =============================================================================

WeightSpec = list[tuple[str, float]] | Callable[[Vector], list[tuple[str, float]]]


def merge_bm(dst: bmesh.types.BMesh, src: bmesh.types.BMesh) -> None:
    """Safely copy all vertices and faces from `src` into `dst` and free `src`."""
    src.verts.ensure_lookup_table()
    src.verts.index_update()
    vmap = [dst.verts.new(v.co) for v in src.verts]
    for f in src.faces:
        fverts = [vmap[v.index] for v in f.verts]
        if len(set(fverts)) == len(fverts):
            try:
                dst.faces.new(fverts)
            except ValueError:
                pass
    src.free()


def create_mesh_object(
    name: str,
    bm: bmesh.types.BMesh,
    mat_name: str,
    arm_obj: bpy.types.Object,
    weights: WeightSpec,
    smooth: bool = True,
) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    if smooth:
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.materials.append(MATS[mat_name])

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.parent = arm_obj

    vg_cache: dict[str, bpy.types.VertexGroup] = {}

    def get_vg(clean_bone: str) -> bpy.types.VertexGroup:
        full = f"mixamorig:{clean_bone}"
        vg = vg_cache.get(full)
        if vg is None:
            vg = obj.vertex_groups.new(name=full)
            vg_cache[full] = vg
        return vg

    if callable(weights):
        for v in mesh.vertices:
            wl = [(b, w) for b, w in weights(v.co) if w > 1e-5]
            wl.sort(key=lambda pair: -pair[1])
            wl = wl[:4]
            total = sum(w for _, w in wl)
            if total <= 1e-6:
                get_vg("Hips").add([v.index], 1.0, "REPLACE")
            else:
                for b, w in wl:
                    get_vg(b).add([v.index], w / total, "REPLACE")
    else:
        total = sum(w for _, w in weights)
        idxs = [v.index for v in mesh.vertices]
        for b, w in weights:
            if w > 1e-5:
                get_vg(b).add(idxs, w / total, "REPLACE")

    mod = obj.modifiers.new(name="Armature", type="ARMATURE")
    mod.object = arm_obj
    return obj


def super_xy(theta: float, rx: float, ry: float, n: float = 2.0) -> tuple[float, float]:
    e = 2.0 / n
    c = math.cos(theta)
    s = math.sin(theta)
    x = rx * math.copysign(abs(c) ** e, c)
    y = ry * math.copysign(abs(s) ** e, s)
    return x, y


def add_loft_to_bm(
    bm: bmesh.types.BMesh,
    rings: list[list[Vector]],
    closed_u: bool = True,
    cap_bottom: bool = True,
    cap_top: bool = True,
) -> None:
    if len(rings) < 2:
        return
    n_u = len(rings[0])
    v_rings = [[bm.verts.new(p) for p in ring] for ring in rings]
    for i in range(len(v_rings) - 1):
        r0 = v_rings[i]
        r1 = v_rings[i + 1]
        u_end = n_u if closed_u else n_u - 1
        for k in range(u_end):
            k1 = (k + 1) % n_u
            try:
                bm.faces.new((r0[k], r0[k1], r1[k1], r1[k]))
            except ValueError:
                pass
    if cap_bottom and closed_u and n_u >= 3:
        center = sum(rings[0], Vector()) / n_u
        vc = bm.verts.new(center)
        r0 = v_rings[0]
        for k in range(n_u):
            k1 = (k + 1) % n_u
            try:
                bm.faces.new((vc, r0[k1], r0[k]))
            except ValueError:
                pass
    if cap_top and closed_u and n_u >= 3:
        center = sum(rings[-1], Vector()) / n_u
        vc = bm.verts.new(center)
        r1 = v_rings[-1]
        for k in range(n_u):
            k1 = (k + 1) % n_u
            try:
                bm.faces.new((vc, r1[k], r1[k1]))
            except ValueError:
                pass


def eval_vertical_ring_point(sec: tuple, theta: float, super_n: float) -> Vector:
    z = sec[0]
    rx = sec[1]
    ry = sec[2]
    cx = sec[3] if len(sec) > 3 else 0.0
    cy = sec[4] if len(sec) > 4 else 0.0
    bust = sec[5] if len(sec) > 5 else 0.0
    back = sec[6] if len(sec) > 6 else 0.0
    lx, ly = super_xy(theta, rx, ry, super_n)
    if bust:
        lobe = (
            max(0.0, math.cos(theta - math.radians(244))) ** 10
            + max(0.0, math.cos(theta - math.radians(296))) ** 10
        )
        ly -= bust * lobe
    if back:
        lobe_b = (
            max(0.0, math.cos(theta - math.radians(68))) ** 5
            + max(0.0, math.cos(theta - math.radians(112))) ** 5
        )
        ly += back * lobe_b
    return Vector((cx + lx, cy + ly, z))


def make_vertical_loft(
    sections: Sequence[tuple],
    radial: int = 24,
    super_n: float = 2.0,
    cap_bottom: bool = True,
    cap_top: bool = True,
    deform: Callable[[float, float, Vector], Vector] | None = None,
) -> bmesh.types.BMesh:
    bm = bmesh.new()
    rings: list[list[Vector]] = []
    for sec in sections:
        z = sec[0]
        ring: list[Vector] = []
        for k in range(radial):
            theta = (k / radial) * 2.0 * math.pi
            p = eval_vertical_ring_point(sec, theta, super_n)
            if deform is not None:
                p = deform(z, theta, p)
            ring.append(p)
        rings.append(ring)
    add_loft_to_bm(bm, rings, closed_u=True, cap_bottom=cap_bottom, cap_top=cap_top)
    return bm


def make_x_loft(
    side: int,
    sections: Sequence[tuple],
    radial: int = 18,
    super_n: float = 2.0,
    cap_start: bool = True,
    cap_end: bool = True,
    deform: Callable[[float, float, Vector], Vector] | None = None,
) -> bmesh.types.BMesh:
    bm = bmesh.new()
    rings: list[list[Vector]] = []
    for sec in sections:
        x = side * sec[0]
        ry = sec[1]
        rz = sec[2]
        cy = sec[3] if len(sec) > 3 else 0.012
        cz = sec[4] if len(sec) > 4 else 1.358
        ring: list[Vector] = []
        for k in range(radial):
            theta = (k / radial) * 2.0 * math.pi
            ly, lz = super_xy(theta, ry, rz, super_n)
            p = Vector((x, cy + ly, cz + lz))
            if deform is not None:
                p = deform(sec[0], theta, p)
            ring.append(p)
        if side < 0:
            ring.reverse()
        rings.append(ring)
    add_loft_to_bm(bm, rings, closed_u=True, cap_bottom=cap_start, cap_top=cap_end)
    return bm


def make_tube_along_points(
    pts: list[Vector],
    radii: list[float] | float,
    radial: int = 8,
    cap_ends: bool = True,
    scale_y: float = 1.0,
    closed_loop: bool = False,
    up_hint: Vector | None = None,
) -> bmesh.types.BMesh:
    bm = bmesh.new()
    n = len(pts)
    if n < 2:
        return bm
    r_list = [radii] * n if isinstance(radii, (int, float)) else radii
    rings: list[list[Vector]] = []
    prev_nrm = None
    for i, p in enumerate(pts):
        if closed_loop:
            t = (pts[(i + 1) % n] - pts[(i - 1) % n]).normalized()
        elif i == 0:
            t = (pts[1] - pts[0]).normalized()
        elif i == n - 1:
            t = (pts[-1] - pts[-2]).normalized()
        else:
            t = (pts[i + 1] - pts[i - 1]).normalized()
        if up_hint is not None:
            nrm = (up_hint - t * up_hint.dot(t))
            if nrm.length < 1e-6:
                nrm = t.cross(Vector((0, 0, 1))).normalized()
            else:
                nrm.normalize()
        elif prev_nrm is None:
            up = Vector((0, 0, 1)) if abs(t.z) < 0.9 else Vector((1, 0, 0))
            nrm = t.cross(up).normalized()
        else:
            nrm = prev_nrm - t * prev_nrm.dot(t)
            if nrm.length < 1e-6:
                nrm = t.cross(Vector((0, 0, 1))).normalized()
            else:
                nrm.normalize()
        prev_nrm = nrm
        binrm = t.cross(nrm).normalized()
        r = r_list[i]
        ring = []
        for k in range(radial):
            a = (k / radial) * 2.0 * math.pi
            ring.append(p + nrm * (math.cos(a) * r) + binrm * (math.sin(a) * r * scale_y))
        rings.append(ring)
    if closed_loop:
        rings.append(rings[0])
        add_loft_to_bm(bm, rings, closed_u=True, cap_bottom=False, cap_top=False)
    else:
        add_loft_to_bm(bm, rings, closed_u=True, cap_bottom=cap_ends, cap_top=cap_ends)
    return bm


def make_ribbon_tube(
    pts: list[Vector],
    widths: list[float],
    thicknesses: list[float],
    out_hint: Vector,
    radial: int = 6,
) -> bmesh.types.BMesh:
    """Flat elliptical-section ribbon following `pts`, with thickness along `out_hint` and width perpendicular."""
    bm = bmesh.new()
    n = len(pts)
    if n < 2:
        return bm
    rings: list[list[Vector]] = []
    for i, p in enumerate(pts):
        if i == 0:
            t = (pts[1] - pts[0]).normalized()
        elif i == n - 1:
            t = (pts[-1] - pts[-2]).normalized()
        else:
            t = (pts[i + 1] - pts[i - 1]).normalized()
        out = out_hint - t * out_hint.dot(t)
        if out.length < 1e-5:
            out = t.cross(Vector((0, 0, 1))).normalized()
        else:
            out.normalize()
        wide = t.cross(out).normalized()
        w = widths[i]
        th = thicknesses[i]
        ring = []
        for k in range(radial):
            a = (k / radial) * 2.0 * math.pi
            ring.append(p + wide * (math.cos(a) * w) + out * (math.sin(a) * th))
        rings.append(ring)
    add_loft_to_bm(bm, rings, closed_u=True, cap_bottom=True, cap_top=True)
    return bm


def catmull_rom(ctrl: list[Vector], samples_per_seg: int = 5) -> list[Vector]:
    out: list[Vector] = []
    pts = [ctrl[0]] + list(ctrl) + [ctrl[-1]]
    for i in range(1, len(pts) - 2):
        p0, p1, p2, p3 = pts[i - 1], pts[i], pts[i + 1], pts[i + 2]
        for s in range(samples_per_seg):
            t = s / samples_per_seg
            t2 = t * t
            t3 = t2 * t
            v = 0.5 * (
                (2.0 * p1)
                + (-p0 + p2) * t
                + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2
                + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3
            )
            out.append(v)
    out.append(ctrl[-1].copy())
    return out


def add_ellipsoid_to_bm(
    bm: bmesh.types.BMesh,
    center: Vector,
    radii: tuple[float, float, float],
    rot_mat: Matrix | None = None,
    u_seg: int = 12,
    v_seg: int = 8,
) -> None:
    tmp = bmesh.new()
    bmesh.ops.create_uvsphere(tmp, u_segments=u_seg, v_segments=v_seg, radius=1.0)
    scale_m = Matrix.Diagonal((radii[0], radii[1], radii[2], 1.0))
    xf = Matrix.Translation(center) @ (rot_mat.to_4x4() if rot_mat else Matrix.Identity(4)) @ scale_m
    bmesh.ops.transform(tmp, matrix=xf, verts=tmp.verts)
    merge_bm(bm, tmp)


def add_disc_cap_to_bm(
    bm: bmesh.types.BMesh,
    center: Vector,
    radius: float,
    depth: float,
    rot_mat: Matrix,
    segs: int = 18,
) -> None:
    """Crisp circular domed disc facing local -Y (zero polar spoke artifacts)."""
    tmp = bmesh.new()
    v_apex = tmp.verts.new(Vector((0.0, -depth, 0.0)))
    r_mid = [
        tmp.verts.new(Vector((
            math.cos(k / segs * 2.0 * math.pi) * radius * 0.65,
            -depth * 0.65,
            math.sin(k / segs * 2.0 * math.pi) * radius * 0.65,
        )))
        for k in range(segs)
    ]
    r_out = [
        tmp.verts.new(Vector((
            math.cos(k / segs * 2.0 * math.pi) * radius,
            0.0,
            math.sin(k / segs * 2.0 * math.pi) * radius,
        )))
        for k in range(segs)
    ]
    for k in range(segs):
        k1 = (k + 1) % segs
        tmp.faces.new((v_apex, r_mid[k1], r_mid[k]))
        tmp.faces.new((r_mid[k], r_mid[k1], r_out[k1], r_out[k]))
    xf = Matrix.Translation(center) @ rot_mat.to_4x4()
    bmesh.ops.transform(tmp, matrix=xf, verts=tmp.verts)
    merge_bm(bm, tmp)


def add_box_to_bm(
    bm: bmesh.types.BMesh,
    center: Vector,
    size: tuple[float, float, float],
    rot_euler: tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> None:
    tmp = bmesh.new()
    bmesh.ops.create_cube(tmp, size=1.0)
    xf = (
        Matrix.Translation(center)
        @ Euler(rot_euler, "XYZ").to_matrix().to_4x4()
        @ Matrix.Diagonal((size[0], size[1], size[2], 1.0))
    )
    bmesh.ops.transform(tmp, matrix=xf, verts=tmp.verts)
    merge_bm(bm, tmp)


# =============================================================================
# Smooth weighting helpers
# =============================================================================

def smoothstep(edge0: float, edge1: float, x: float) -> float:
    if edge1 == edge0:
        return 1.0 if x >= edge1 else 0.0
    t = max(0.0, min(1.0, (x - edge0) / (edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)


def spine_weight(z: float) -> list[tuple[str, float]]:
    stops = [
        (0.935, "Hips"),
        (1.035, "Spine"),
        (1.155, "Spine1"),
        (1.295, "Spine2"),
        (1.410, "Neck"),
    ]
    if z <= stops[0][0]:
        return [(stops[0][1], 1.0)]
    if z >= stops[-1][0]:
        return [(stops[-1][1], 1.0)]
    for i in range(len(stops) - 1):
        z0, b0 = stops[i]
        z1, b1 = stops[i + 1]
        if z0 <= z <= z1:
            t = smoothstep(z0, z1, z)
            return [(b0, 1.0 - t), (b1, t)]
    return [("Spine1", 1.0)]


def arm_weight_fn(side: int) -> Callable[[Vector], list[tuple[str, float]]]:
    sd = "Left" if side > 0 else "Right"
    el_x = 0.412
    wr_x = 0.648
    kn_x = 0.726

    def fn(p: Vector) -> list[tuple[str, float]]:
        ax = p.x * side
        if ax < 0.122:
            t = smoothstep(0.088, 0.135, ax)
            return [("Spine2", 1.0 - t), (f"{sd}Shoulder", t)]
        if ax < 0.205:
            dz = p.z - 1.358
            shift = -0.015 if dz > 0.02 else 0.010
            t = smoothstep(0.126 + shift, 0.192 + shift, ax)
            return [(f"{sd}Shoulder", 1.0 - t), (f"{sd}Arm", t)]
        if ax < 0.378:
            return [(f"{sd}Arm", 1.0)]
        if ax < 0.446:
            t = smoothstep(el_x - 0.032, el_x + 0.032, ax)
            return [(f"{sd}Arm", 1.0 - t), (f"{sd}ForeArm", t)]
        if ax < 0.620:
            return [(f"{sd}ForeArm", 1.0)]
        if ax < 0.676:
            t = smoothstep(wr_x - 0.024, wr_x + 0.024, ax)
            return [(f"{sd}ForeArm", 1.0 - t), (f"{sd}Hand", t)]
        if ax < 0.718:
            return [(f"{sd}Hand", 1.0)]
        t = smoothstep(kn_x - 0.012, kn_x + 0.015, ax)
        return [(f"{sd}Hand", 1.0 - t), (f"{sd}HandMiddle1", t)]

    return fn


def leg_weight_fn(side: int) -> Callable[[Vector], list[tuple[str, float]]]:
    sd = "Left" if side > 0 else "Right"

    def fn(p: Vector) -> list[tuple[str, float]]:
        z = p.z
        if z > 0.895:
            t = smoothstep(0.865, 0.935, z)
            return [(f"{sd}UpLeg", 1.0 - t), ("Hips", t)]
        if z > 0.530:
            return [(f"{sd}UpLeg", 1.0)]
        if z > 0.450:
            t = smoothstep(0.450, 0.530, z)
            return [(f"{sd}Leg", 1.0 - t), (f"{sd}UpLeg", t)]
        if z > 0.125:
            return [(f"{sd}Leg", 1.0)]
        if z > 0.068:
            t = smoothstep(0.068, 0.125, z)
            return [(f"{sd}Foot", 1.0 - t), (f"{sd}Leg", t)]
        if p.y < -0.095:
            t = smoothstep(-0.085, -0.115, p.y)
            return [(f"{sd}Foot", 1.0 - t), (f"{sd}ToeBase", t)]
        return [(f"{sd}Foot", 1.0)]

    return fn


def pelvis_trouser_weight(p: Vector) -> list[tuple[str, float]]:
    if p.z >= 0.945:
        return spine_weight(p.z)
    if p.z >= 0.865:
        t_hip = smoothstep(0.865, 0.940, p.z)
        sd = "Left" if p.x >= 0 else "Right"
        if abs(p.x) < 0.035:
            return [("Hips", 0.75 + 0.25 * t_hip), (f"{sd}UpLeg", 0.25 * (1.0 - t_hip))]
        return [("Hips", t_hip), (f"{sd}UpLeg", 1.0 - t_hip)]
    return leg_weight_fn(1 if p.x >= 0 else -1)(p)


# =============================================================================
# Part 1: Head, Slender Neck, Ears & Likeness-Tuned Stylized Agatha Face
# =============================================================================

def build_head_and_face(arm_obj: bpy.types.Object) -> None:
    # --- Graceful slender neck + upper collarbone skin base ---
    neck_sections = [
        (1.290, 0.114, 0.080, 0.0,  0.008),
        (1.345, 0.102, 0.070, 0.0,  0.009),
        (1.376, 0.072, 0.056, 0.0,  0.010),
        (1.404, 0.044, 0.045, 0.0,  0.011),
        (1.448, 0.041, 0.043, 0.0,  0.010),
        (1.482, 0.043, 0.045, 0.0,  0.008),
        (1.506, 0.047, 0.049, 0.0,  0.006),
    ]

    def neck_w(p: Vector) -> list[tuple[str, float]]:
        if p.z < 1.385:
            t = smoothstep(1.345, 1.395, p.z)
            return [("Spine2", 1.0 - t), ("Neck", t)]
        if p.z < 1.465:
            t = smoothstep(1.435, 1.485, p.z)
            return [("Neck", 1.0 - t), ("Head", t)]
        return [("Head", 1.0)]

    bm_neck = make_vertical_loft(neck_sections, radial=20, super_n=2.0)
    create_mesh_object("Neck", bm_neck, "Skin", arm_obj, neck_w)

    # --- Sculpted Youthful Heart-Oval Head (matching head-front.png) ---
    head_sections = [
        (1.456, 0.008, 0.008, 0.0, -0.056),  # Delicate pointed-oval chin apex
        (1.464, 0.024, 0.025, 0.0, -0.050),  # Chin curve
        (1.478, 0.044, 0.045, 0.0, -0.038),  # Soft lower jawline
        (1.498, 0.062, 0.064, 0.0, -0.024),  # Mouth / mid-jaw
        (1.522, 0.076, 0.082, 0.0, -0.010),  # Youthful lower cheeks
        (1.545, 0.085, 0.095, 0.0, -0.001),  # High cheekbones
        (1.566, 0.087, 0.100, 0.0,  0.004),  # Eye level
        (1.590, 0.088, 0.102, 0.0,  0.007),  # Brow / temples
        (1.618, 0.086, 0.103, 0.0,  0.011),  # Forehead
        (1.648, 0.078, 0.097, 0.0,  0.014),  # Upper forehead
        (1.674, 0.062, 0.079, 0.0,  0.016),  # Upper cranium
        (1.691, 0.036, 0.048, 0.0,  0.016),  # Crown
        (1.698, 0.010, 0.014, 0.0,  0.016),  # Apex
    ]

    def head_deform(z: float, theta: float, p: Vector) -> Vector:
        d_front = math.atan2(math.sin(theta + math.pi / 2), math.cos(theta + math.pi / 2))
        # Soft orbital eye sockets
        if 1.542 <= z <= 1.588:
            z_bell = math.sin((z - 1.542) / (1.588 - 1.542) * math.pi)
            for sgn in (-1.0, 1.0):
                d_eye = abs(d_front - sgn * 0.44)
                if d_eye < 0.36:
                    e_bell = math.cos(d_eye / 0.36 * math.pi * 0.5) ** 2
                    p.y += 0.0095 * z_bell * e_bell
        # Youthful high cheek fullness
        if 1.515 <= z <= 1.554:
            z_bell = math.sin((z - 1.515) / (1.554 - 1.515) * math.pi)
            for sgn in (-1.0, 1.0):
                d_ch = abs(d_front - sgn * 0.60)
                if d_ch < 0.40:
                    c_bell = math.cos(d_ch / 0.40 * math.pi * 0.5) ** 2
                    p.y -= 0.0062 * z_bell * c_bell
                    p.x += sgn * 0.0042 * z_bell * c_bell
        # Subtle integrated nose bridge swelling directly in the face mesh (prevents wedge look!)
        if 1.530 <= z <= 1.576 and abs(d_front) < 0.16:
            nb = math.cos(abs(d_front) / 0.16 * math.pi * 0.5) ** 2
            nz = math.sin((z - 1.530) / (1.576 - 1.530) * math.pi)
            p.y -= 0.0055 * nb * nz
        # Soft graceful chin point
        if 1.458 <= z <= 1.488 and abs(d_front) < 0.45:
            c_bell = math.cos(abs(d_front) / 0.45 * math.pi * 0.5) ** 2
            z_bell = math.sin((z - 1.458) / (1.488 - 1.458) * math.pi)
            p.y -= 0.0045 * c_bell * z_bell
        # Delicate V-taper jawline
        if 1.464 <= z <= 1.532 and 0.65 < abs(d_front) < 1.65:
            t_j = (1.532 - z) / 0.068
            p.x *= 1.0 - 0.075 * t_j
        return p

    bm_head = make_vertical_loft(head_sections, radial=32, super_n=2.08, deform=head_deform)
    create_mesh_object("Head", bm_head, "Skin", arm_obj, [("Head", 1.0)])

    # --- Subtle, Dainty, Flush-Integrated Feminine Nose (matching head-front.png) ---
    nose_sections = [
        (1.520, 0.0065, 0.004, 0.0, -0.091),  # Columella
        (1.525, 0.0108, 0.010, 0.0, -0.097),  # Subtle nostrils & under-tip
        (1.531, 0.0072, 0.011, 0.0, -0.100),  # Dainty slightly upturned tip
        (1.544, 0.0048, 0.007, 0.0, -0.094),  # Slender subtle bridge
        (1.558, 0.0045, 0.005, 0.0, -0.088),  # Flush upper bridge
        (1.570, 0.0060, 0.003, 0.0, -0.083),  # Hidden inside face surface
    ]
    bm_nose = make_vertical_loft(nose_sections, radial=12, super_n=2.0)
    for sgn in (-1.0, 1.0):
        add_ellipsoid_to_bm(bm_nose, Vector((sgn * 0.0085, -0.093, 1.525)), (0.0048, 0.0046, 0.0038), u_seg=8, v_seg=5)
    create_mesh_object("Nose", bm_nose, "Skin", arm_obj, [("Head", 1.0)])

    # --- Sleek Contoured Ears (smoothly rounded top & lobe, clear of pulled-back hair) ---
    bm_ears = bmesh.new()
    for sgn in (-1.0, 1.0):
        ear_sections = [
            (1.524, 0.0015, 0.0030, sgn * 0.083, 0.002),
            (1.530, 0.0050, 0.0085, sgn * 0.086, 0.004),
            (1.542, 0.0068, 0.0130, sgn * 0.089, 0.007),
            (1.555, 0.0074, 0.0155, sgn * 0.091, 0.009),
            (1.568, 0.0068, 0.0145, sgn * 0.090, 0.011),
            (1.576, 0.0045, 0.0098, sgn * 0.087, 0.011),
            (1.581, 0.0015, 0.0035, sgn * 0.084, 0.009),
        ]
        merge_bm(bm_ears, make_vertical_loft(ear_sections, radial=10, super_n=2.0))
    create_mesh_object("Ears", bm_ears, "Skin", arm_obj, [("Head", 1.0)])

    # --- Expressive Large Almond Moon-Silver Eyes (poised determined upper lid, NOT startled!) ---
    bm_sclera = bmesh.new()
    bm_iris_rim = bmesh.new()
    bm_iris = bmesh.new()
    bm_pupil = bmesh.new()
    bm_catch = bmesh.new()
    bm_lids = bmesh.new()
    bm_lash = bmesh.new()

    eye_x = 0.0365
    eye_y = -0.0805
    eye_z = 1.561
    for sgn in (-1.0, 1.0):
        yaw = sgn * math.radians(13.0)
        erot = Euler((0.0, 0.0, yaw), "XYZ").to_matrix()
        c_eye = Vector((sgn * eye_x, eye_y, eye_z))
        # Wide sleek almond eyeball seated neatly inside socket
        sphere_rot = erot @ Euler((math.radians(90), 0.0, 0.0), "XYZ").to_matrix()
        add_ellipsoid_to_bm(bm_sclera, c_eye, (0.0215, 0.0145, 0.0116), sphere_rot, u_seg=14, v_seg=8)
        fwd = erot @ Vector((0.0, -1.0, 0.0))

        # Large luminous pale silver-grey iris (shifted +0.8mm up so upper lid overlaps top ~18% -> poised Agatha gaze!)
        iris_c = c_eye + Vector((0.0, 0.0, 0.0010))
        add_disc_cap_to_bm(bm_iris_rim, iris_c + fwd * 0.0132, radius=0.0112, depth=0.0019, rot_mat=erot, segs=18)
        add_disc_cap_to_bm(bm_iris,     iris_c + fwd * 0.0139, radius=0.0095, depth=0.0018, rot_mat=erot, segs=18)
        add_disc_cap_to_bm(bm_pupil,    iris_c + fwd * 0.0148, radius=0.0046, depth=0.0012, rot_mat=erot, segs=14)
        add_disc_cap_to_bm(
            bm_catch,
            iris_c + fwd * 0.0158 + erot @ Vector((-0.0035, 0.0, 0.0030)),
            radius=0.0018,
            depth=0.0005,
            rot_mat=erot,
            segs=8,
        )

        # Sleek cat-almond upper eyelid & lash line (flatter determined arch covering top of iris!)
        u_lid_pts, l_lid_pts, u_lash_pts, l_lash_pts = [], [], [], []
        for i in range(9):
            t = i / 8.0
            u = (t - 0.5) * 2.0  # -1 = inner corner, +1 = outer corner
            local_x = sgn * (u * 0.0222)
            # Lower, sleeker almond arch (not high round circle!) with slight outer cat-eye lift
            arch_up = (1.0 - u * u) * 0.0086 + 0.0022 * u
            arch_dn = -(1.0 - u * u) * 0.0078 + 0.0018 * u
            local_y = -0.0138 + (u * u) * 0.0076
            p_up = c_eye + erot @ Vector((local_x, local_y, arch_up))
            p_dn = c_eye + erot @ Vector((local_x, local_y + 0.0008, arch_dn))
            u_lid_pts.append(p_up + Vector((0.0, 0.0006, 0.0036)))
            l_lid_pts.append(p_dn + Vector((0.0, 0.0010, -0.0018)))
            u_lash_pts.append(p_up + Vector((0.0, -0.0016, 0.0004)))
            l_lash_pts.append(p_dn + Vector((0.0, -0.0008, -0.0002)))
        # Crisp winged outer eyelash flick (signature Agatha eye in head-front.png)
        u_lash_pts.append(u_lash_pts[-1] + erot @ Vector((sgn * 0.0056, 0.0020, 0.0034)))

        merge_bm(bm_lids, make_tube_along_points(
            u_lid_pts, [0.0022, 0.0038, 0.0046, 0.0048, 0.0048, 0.0046, 0.0040, 0.0032, 0.0020], radial=5
        ))
        merge_bm(bm_lids, make_tube_along_points(
            l_lid_pts, [0.0011, 0.0017, 0.0020, 0.0021, 0.0021, 0.0020, 0.0017, 0.0014, 0.0010], radial=4
        ))
        merge_bm(bm_lash, make_tube_along_points(
            u_lash_pts, [0.0012, 0.0020, 0.0027, 0.0030, 0.0031, 0.0030, 0.0028, 0.0026, 0.0022, 0.0009], radial=5
        ))
        merge_bm(bm_lash, make_tube_along_points(
            l_lash_pts, [0.0006, 0.0009, 0.0011, 0.0011, 0.0011, 0.0011, 0.0010, 0.0008, 0.0005], radial=4
        ))

    create_mesh_object("EyeSclera", bm_sclera, "Sclera", arm_obj, [("Head", 1.0)])
    create_mesh_object("EyeIrisRim", bm_iris_rim, "IrisRim", arm_obj, [("Head", 1.0)])
    create_mesh_object("EyeIris", bm_iris, "IrisSilver", arm_obj, [("Head", 1.0)])
    create_mesh_object("EyePupil", bm_pupil, "Pupil", arm_obj, [("Head", 1.0)])
    create_mesh_object("EyeCatchlight", bm_catch, "Catchlight", arm_obj, [("Head", 1.0)])
    create_mesh_object("Eyelids", bm_lids, "Skin", arm_obj, [("Head", 1.0)])
    create_mesh_object("Eyelashes", bm_lash, "Lash", arm_obj, [("Head", 1.0)])

    # --- Full, Lush, Determined Arched Chestnut Eyebrows (rounded inner taper, matching head-front.png!) ---
    bm_brows = bmesh.new()
    for sgn in (-1.0, 1.0):
        brow_ctrl = [
            Vector((sgn * 0.0115, -0.0950, 1.5812)),  # Confident softly-lifted inner brow (not stern)
            Vector((sgn * 0.0285, -0.0930, 1.5846)),  # Straight rising mid brow
            Vector((sgn * 0.0505, -0.0835, 1.5886)),  # Crisp sleek outer arch peak
            Vector((sgn * 0.0665, -0.0700, 1.5838)),  # Fine tapered outer tail
        ]
        bpts = catmull_rom(brow_ctrl, samples_per_seg=3)
        n_b = len(bpts)
        b_widths = []
        b_thicks = []
        for i in range(n_b):
            u = i / max(1, n_b - 1)
            # Soft rounded inner taper -> full 4.5mm lush arch -> fine 1.0mm tail
            head_taper = 0.62 + 0.38 * smoothstep(0.0, 0.16, u)
            w = 0.0046 * head_taper * (1.0 - 0.78 * (u ** 1.45)) + 0.0008 * math.sin(u * math.pi)
            th = 0.0020 * head_taper * (1.0 - 0.55 * u)
            b_widths.append(max(0.0009, w))
            b_thicks.append(max(0.0008, th))
        out_dir = Vector((sgn * 0.25, -1.0, 0.0)).normalized()
        merge_bm(bm_brows, make_ribbon_tube(bpts, b_widths, b_thicks, out_hint=out_dir, radial=6))
    create_mesh_object("Eyebrows", bm_brows, "Brow", arm_obj, [("Head", 1.0)])

    # --- Calm, Confident Wider Feminine Lips (flush along face curve, zero corner clip!) ---
    bm_lips = bmesh.new()
    bm_mline = bmesh.new()
    u_lip = [
        Vector((-0.0245, -0.0778, 1.4998)),  # Smoothly seated mouth corner with subtle confident lift
        Vector((-0.0155, -0.0838, 1.4998)),
        Vector((-0.0062, -0.0872, 1.5018)),  # Soft Cupid's bow peak
        Vector(( 0.0000, -0.0872, 1.5006)),  # Center dip
        Vector(( 0.0062, -0.0872, 1.5018)),
        Vector(( 0.0155, -0.0838, 1.4998)),
        Vector(( 0.0245, -0.0778, 1.4998)),
    ]
    u_rads = [0.0012, 0.0028, 0.0038, 0.0035, 0.0038, 0.0028, 0.0012]
    l_lip = [
        Vector((-0.0240, -0.0780, 1.4992)),
        Vector((-0.0145, -0.0840, 1.4956)),
        Vector(( 0.0000, -0.0872, 1.4940)),  # Soft rounded full lower lip
        Vector(( 0.0145, -0.0840, 1.4956)),
        Vector(( 0.0240, -0.0780, 1.4992)),
    ]
    l_rads = [0.0012, 0.0038, 0.0048, 0.0038, 0.0012]
    m_line = [
        Vector((-0.0252, -0.0788, 1.4998)),
        Vector((-0.0138, -0.0860, 1.4982)),
        Vector(( 0.0000, -0.0894, 1.4978)),
        Vector(( 0.0138, -0.0860, 1.4982)),
        Vector(( 0.0252, -0.0788, 1.4998)),
    ]
    m_rads = [0.0006, 0.0009, 0.0010, 0.0009, 0.0006]

    merge_bm(bm_lips, make_tube_along_points(u_lip, u_rads, radial=7))
    merge_bm(bm_lips, make_tube_along_points(l_lip, l_rads, radial=7))
    merge_bm(bm_mline, make_tube_along_points(m_line, m_rads, radial=5))
    create_mesh_object("Lips", bm_lips, "Lips", arm_obj, [("Head", 1.0)])
    create_mesh_object("MouthLine", bm_mline, "MouthLine", arm_obj, [("Head", 1.0)])


# =============================================================================
# Part 2: Lush Swept-Back Chestnut Hair Volume & Bold High Military Braid
# =============================================================================

def build_hair_and_braid(arm_obj: bpy.types.Object) -> None:
    # --- Smooth Lush Pulled-Back Hair Dome (organic volume & subtle swept waves, zero chunky ribbons!) ---
    bm_cap = bmesh.new()
    rings: list[list[Vector]] = []
    n_u = 52
    # 10 smooth vertical rings from clean arched hairline up to silky rounded crown dome
    cap_levels = [
        (1.608, 1.584, 1.505, 0.090, 0.089, 0.099, 0.012, 0.0000),  # Clean smooth hairline
        (1.622, 1.602, 1.530, 0.096, 0.097, 0.109, 0.014, 0.0004),  # Soft lifted hairline sweep
        (1.640, 1.622, 1.560, 0.100, 0.102, 0.118, 0.016, 0.0010),  # Lush temple volume
        (1.658, 1.644, 1.592, 0.100, 0.103, 0.123, 0.018, 0.0015),  # Full sculpted upper sides
        (1.676, 1.664, 1.626, 0.095, 0.098, 0.122, 0.020, 0.0016),  # Sweeping crown waves
        (1.693, 1.684, 1.658, 0.085, 0.088, 0.114, 0.023, 0.0014),  # Upper crown dome
        (1.707, 1.701, 1.684, 0.070, 0.073, 0.098, 0.025, 0.0010),  # Sweeping toward high tie
        (1.717, 1.714, 1.703, 0.050, 0.053, 0.072, 0.027, 0.0006),  # Smooth top curve
        (1.723, 1.721, 1.715, 0.028, 0.030, 0.042, 0.029, 0.0002),  # Crown top
        (1.726, 1.725, 1.721, 0.010, 0.012, 0.018, 0.030, 0.0000),  # Silky crown apex
    ]
    for lvl_idx, (z_f, z_s, z_b, rx, ry_f, ry_b, cy, wave) in enumerate(cap_levels):
        ring: list[Vector] = []
        for k in range(n_u):
            theta = (k / n_u) * 2.0 * math.pi
            c = math.cos(theta)
            s = math.sin(theta)
            if s < 0:
                zf = -s
                z = z_s * (1.0 - zf) + z_f * zf
                # Gentle natural off-center feminine hairline curve (slightly swept right of center!)
                z += 0.007 * math.cos((c - 0.18) * 1.45) * zf
                ry = ry_f
            else:
                zb = s
                z = z_s * (1.0 - zb) + z_b * zb
                ry = ry_b
            # Clean ear clearance arch above both ears
            if abs(c) > 0.70 and -0.22 < s < 0.48 and lvl_idx <= 1:
                ear_lift = smoothstep(0.70, 1.0, abs(c))
                z += 0.015 * ear_lift * (1.0 - 0.55 * lvl_idx)
            # Subtle brushed-back hair strand fluting + gentle fuller crest on left-of-part side
            part_lift = 0.0045 * smoothstep(0.0, 0.7, -c) * smoothstep(0.0, 0.5, -s) if (2 <= lvl_idx <= 6) else 0.0
            flute = wave * math.cos(theta * 20.0 + lvl_idx * 0.12)
            px = (rx + flute + part_lift * 0.5) * c
            py = cy + (ry + flute + part_lift * 0.4) * s
            ring.append(Vector((px, py, z + part_lift)))
        rings.append(ring)

    inner_ring = [Vector((p.x * 0.87, p.y * 0.87 + 0.004, p.z)) for p in rings[0]]
    add_loft_to_bm(bm_cap, [inner_ring] + rings, closed_u=True, cap_bottom=False, cap_top=True)

    # Gathered high ponytail root slightly right-of-center (image right in head-front.png!)
    knot_rot = Euler((math.radians(-40), 0.0, math.radians(-10)), "XYZ").to_matrix()
    add_ellipsoid_to_bm(bm_cap, Vector((0.016, 0.072, 1.710)), (0.041, 0.041, 0.036), knot_rot, u_seg=12, v_seg=8)
    create_mesh_object("HairCap", bm_cap, "Hair", arm_obj, [("Head", 1.0)])

    # --- Prominent High Leather Hair Tie Band (clearly peeking at upper-right in head.png!) ---
    tie_center = Vector((0.020, 0.086, 1.720))
    tie_axis = Vector((0.12, 0.74, 0.66)).normalized()
    tie_u = tie_axis.cross(Vector((0, 0, 1))).normalized()
    tie_v = tie_axis.cross(tie_u).normalized()
    tie_pts = [
        tie_center + (tie_u * math.cos(k / 16.0 * 2.0 * math.pi) + tie_v * math.sin(k / 16.0 * 2.0 * math.pi)) * 0.035
        for k in range(16)
    ]
    bm_tie_top = make_tube_along_points(tie_pts, 0.0105, radial=7, closed_loop=True)
    create_mesh_object("HairTieTop", bm_tie_top, "HairTie", arm_obj, [("Head", 1.0)])

    # --- Signature LUSH CONTINUOUS WOVEN MILITARY BRAID (anatomical LEFT = +X!) ---
    braid_ctrl = [
        Vector((0.020,  0.090, 1.722)),  # Emerges from high crown leather tie
        Vector((0.028,  0.120, 1.730)),  # Iconic high arched crest (top of 1.75m!)
        Vector((0.038,  0.130, 1.676)),  # Upper back of skull
        Vector((0.054,  0.116, 1.602)),  # Mid occiput angling toward anatomical LEFT (+X)
        Vector((0.074,  0.084, 1.522)),  # Snugly right behind left ear (visible in head.png!)
        Vector((0.088,  0.042, 1.448)),  # Sweeping forward along left side of neck
        Vector((0.098, -0.024, 1.385)),  # Sweeping cleanly over front of left shoulder
        Vector((0.094, -0.084, 1.322)),  # Upper left chest
        Vector((0.088, -0.106, 1.242)),  # Resting over front-left of bust/vest
        Vector((0.086, -0.098, 1.170)),  # Lower chest/waist
        Vector((0.087, -0.089, 1.110)),  # Lower leather tie
    ]
    braid_pts = catmull_rom(braid_ctrl, samples_per_seg=3)

    arc = [0.0]
    for i in range(1, len(braid_pts)):
        arc.append(arc[-1] + (braid_pts[i] - braid_pts[i - 1]).length)
    total_len = arc[-1]

    def sample_braid(s_frac: float) -> tuple[Vector, Vector]:
        target = max(0.0, min(total_len, s_frac * total_len))
        for i in range(len(arc) - 1):
            if arc[i] <= target <= arc[i + 1]:
                u = (target - arc[i]) / max(1e-6, arc[i + 1] - arc[i])
                pos = braid_pts[i].lerp(braid_pts[i + 1], u)
                tan = (braid_pts[i + 1] - braid_pts[i]).normalized()
                return pos, tan
        return braid_pts[-1], (braid_pts[-1] - braid_pts[-2]).normalized()

    bm_braid = bmesh.new()
    # Continuous solid inner spine guarantees 100% seamless silhouette (zero bead gaps!)
    core_rads = [0.0225 * (1.0 - 0.30 * (a / total_len)) for a in arc]
    merge_bm(bm_braid, make_tube_along_points(braid_pts, core_rads, radial=7, cap_ends=True))

    # 30 lush densely-overlapping sleek chevron braid plaits!
    n_links = 30
    for idx in range(n_links):
        frac = (idx + 0.30) / n_links
        pos, tan = sample_braid(frac)
        ref_out = Vector((pos.x, pos.y, 0.0))
        if ref_out.length < 1e-4:
            ref_out = Vector((0.0, 1.0, 0.0))
        ref_out.normalize()
        side_vec = tan.cross(ref_out)
        if side_vec.length < 1e-4:
            side_vec = Vector((1.0, 0.0, 0.0))
        side_vec.normalize()
        out_vec = side_vec.cross(tan).normalized()

        taper = 1.0 - 0.28 * frac
        sgn = 1.0 if (idx % 2 == 0) else -1.0
        lobe_center = pos + side_vec * (sgn * 0.0160 * taper) + out_vec * (0.0045 * taper)
        plait_dir = (tan * 0.78 - side_vec * (sgn * 0.62)).normalized()
        plait_side = out_vec.cross(plait_dir).normalized()
        plait_out = plait_dir.cross(plait_side).normalized()
        rot_m = Matrix((
            (plait_side.x, plait_out.x, plait_dir.x),
            (plait_side.y, plait_out.y, plait_dir.y),
            (plait_side.z, plait_out.z, plait_dir.z),
        ))
        add_ellipsoid_to_bm(
            bm_braid,
            lobe_center,
            (0.0205 * taper, 0.0220 * taper, 0.0365 * taper),
            rot_m,
            u_seg=7,
            v_seg=5,
        )

    # Plump sculpted teardrop hair tassel hanging below lower tie
    tassel_sections = [
        (1.008, 0.0025, 0.0025, 0.087, -0.088),
        (1.026, 0.0120, 0.0115, 0.087, -0.088),
        (1.052, 0.0230, 0.0210, 0.087, -0.089),
        (1.078, 0.0255, 0.0225, 0.087, -0.089),
        (1.098, 0.0195, 0.0180, 0.087, -0.089),
        (1.114, 0.0155, 0.0150, 0.087, -0.089),
    ]
    merge_bm(bm_braid, make_vertical_loft(tassel_sections, radial=12, super_n=2.0))

    def braid_weight(p: Vector) -> list[tuple[str, float]]:
        if p.z > 1.485:
            return [("Head", 1.0)]
        if p.z > 1.400:
            t = smoothstep(1.400, 1.485, p.z)
            return [("Neck", 1.0 - t), ("Head", t)]
        if p.z > 1.320:
            t = smoothstep(1.320, 1.400, p.z)
            return [("Spine2", 1.0 - t), ("Neck", t)]
        if p.z > 1.160:
            return [("Spine2", 1.0)]
        t = smoothstep(1.050, 1.160, p.z)
        return [("Spine1", 1.0 - t), ("Spine2", t)]

    create_mesh_object("HairBraid", bm_braid, "Hair", arm_obj, braid_weight)

    bm_tie_bot = make_vertical_loft(
        [
            (1.100, 0.0210, 0.0205, 0.087, -0.089),
            (1.110, 0.0235, 0.0225, 0.087, -0.089),
            (1.120, 0.0210, 0.0205, 0.087, -0.089),
        ],
        radial=12,
    )
    create_mesh_object("HairTieBottom", bm_tie_bot, "HairTie", arm_obj, [("Spine1", 0.5), ("Spine2", 0.5)])


# =============================================================================
# Part 3: Oatmeal Linen Tunic (Crisp V-Collar, Tailored Split Skirt, Sleeves)
# =============================================================================

def build_tunic(arm_obj: bpy.types.Object) -> None:
    # --- Upper tunic chest & crisp tapered V-slit collar (matching body-front.png!) ---
    tunic_upper_sections = [
        (1.240, 0.128, 0.088, 0.0, 0.008),
        (1.298, 0.140, 0.092, 0.0, 0.009),
        (1.345, 0.144, 0.086, 0.0, 0.010),
        (1.372, 0.122, 0.075, 0.0, 0.011),
        (1.392, 0.074, 0.062, 0.0, 0.011),
    ]

    def collar_deform(z: float, theta: float, p: Vector) -> Vector:
        d_front = abs(math.atan2(math.sin(theta + math.pi / 2), math.cos(theta + math.pi / 2)))
        if z > 1.322 and d_front < 0.42:
            # Smooth pointed V-neckline (replaces boxy notch!)
            u = max(0.0, 1.0 - d_front / 0.42)
            v_factor = u ** 1.65
            p.z -= 0.066 * v_factor * smoothstep(1.322, 1.392, z)
        return p

    bm_tunic_top = make_vertical_loft(tunic_upper_sections, radial=32, super_n=2.2, deform=collar_deform)
    create_mesh_object("TunicCollar", bm_tunic_top, "Tunic", arm_obj, lambda p: spine_weight(p.z))

    # --- 4-Panel Tailored Split-Hem Oatmeal Linen Tunic Skirt (sleeker A-line matching body-front.png!) ---
    bm_skirt = bmesh.new()
    panels = [
        (270.8, 358.2),  # Front-Left
        (181.8, 269.2),  # Front-Right
        (  1.8,  89.2),  # Back-Left
        ( 90.8, 178.2),  # Back-Right
    ]
    # Tailored sleek A-line: stays strictly inside vest hem at top, clears hips/glutes/thighs cleanly!
    skirt_levels = [
        (1.015, 0.110, 0.078, 0.082, 0.009, 0.0),
        (0.958, 0.128, 0.088, 0.096, 0.011, 0.4),
        (0.920, 0.168, 0.114, 0.130, 0.016, 1.6),
        (0.872, 0.186, 0.124, 0.140, 0.017, 3.2),
        (0.822, 0.194, 0.130, 0.145, 0.016, 5.2),
    ]
    thick = 0.0068
    n_seg = 7

    for a0_base, a1_base in panels:
        outer_rings: list[list[Vector]] = []
        inner_rings: list[list[Vector]] = []
        for z, rx, ry_f, ry_b, cy, gap in skirt_levels:
            a0 = a0_base + gap
            a1 = a1_base - gap
            o_row: list[Vector] = []
            i_row: list[Vector] = []
            for j in range(n_seg):
                u = j / (n_seg - 1)
                ang = math.radians(a0 + (a1 - a0) * u)
                ry = ry_b if math.sin(ang) >= 0 else ry_f
                lx, ly = super_xy(ang, rx, ry, 2.25)
                ripple = 0.0022 * math.sin(u * math.pi) * smoothstep(0.96, 0.82, z)
                out_dir = Vector((lx, ly, 0.0)).normalized()
                po = Vector((lx, cy + ly, z)) + out_dir * ripple
                pi = po - out_dir * thick
                o_row.append(po)
                i_row.append(pi)
            outer_rings.append(o_row)
            inner_rings.append(i_row)

        vo = [[bm_skirt.verts.new(p) for p in row] for row in outer_rings]
        vi = [[bm_skirt.verts.new(p) for p in row] for row in inner_rings]
        nl = len(skirt_levels)
        for i in range(nl - 1):
            for j in range(n_seg - 1):
                bm_skirt.faces.new((vo[i][j], vo[i][j + 1], vo[i + 1][j + 1], vo[i + 1][j]))
                bm_skirt.faces.new((vi[i][j], vi[i + 1][j], vi[i + 1][j + 1], vi[i][j + 1]))
            bm_skirt.faces.new((vo[i][0], vo[i + 1][0], vi[i + 1][0], vi[i][0]))
            bm_skirt.faces.new((vo[i][-1], vi[i][-1], vi[i + 1][-1], vo[i + 1][-1]))
        for j in range(n_seg - 1):
            bm_skirt.faces.new((vo[-1][j], vo[-1][j + 1], vi[-1][j + 1], vi[-1][j]))
            bm_skirt.faces.new((vo[0][j], vi[0][j], vi[0][j + 1], vo[0][j + 1]))

    def skirt_weight(p: Vector) -> list[tuple[str, float]]:
        if p.z > 0.955:
            return [("Hips", 0.75), ("Spine", 0.25)]
        t = smoothstep(0.822, 0.955, p.z)
        sd = "Left" if p.x >= 0 else "Right"
        return [("Hips", 0.65 + 0.35 * t), (f"{sd}UpLeg", 0.35 * (1.0 - t))]

    create_mesh_object("TunicSkirt", bm_skirt, "Tunic", arm_obj, skirt_weight)

    # --- Sleek Oatmeal Linen Sleeves (rounded feminine deltoid cap + soft elbow gathers!) ---
    for side in (1, -1):
        sd = "Left" if side > 0 else "Right"
        sleeve_sections = [
            (0.112, 0.026, 0.026, 0.012, 1.352),  # Rounded anchor deep inside vest armhole
            (0.132, 0.044, 0.045, 0.012, 1.355),  # Smooth sloped shoulder inside armhole
            (0.156, 0.052, 0.053, 0.012, 1.357),  # Sleek rounded deltoid ball (no bulky corner!)
            (0.192, 0.050, 0.051, 0.013, 1.358),  # Slim feminine upper arm
            (0.245, 0.046, 0.047, 0.014, 1.358),  # Mid bicep
            (0.315, 0.043, 0.044, 0.016, 1.358),  # Lower bicep
            (0.355, 0.048, 0.049, 0.017, 1.358),  # Gathered sleeve fold 1
            (0.378, 0.042, 0.043, 0.018, 1.358),  # Crease
            (0.402, 0.048, 0.049, 0.018, 1.358),  # Gathered sleeve fold 2 (elbow)
            (0.424, 0.042, 0.043, 0.017, 1.358),  # Crease
            (0.444, 0.047, 0.048, 0.016, 1.358),  # Gathered sleeve fold 3 above bracer!
            (0.456, 0.038, 0.039, 0.015, 1.358),  # Clean tuck inside bracer rim
            (0.476, 0.035, 0.036, 0.015, 1.358),
        ]
        bm_sl = make_x_loft(side, sleeve_sections, radial=18, super_n=2.0)
        create_mesh_object(f"Sleeve_{sd}", bm_sl, "Tunic", arm_obj, arm_weight_fn(side))


# =============================================================================
# Part 4: Fitted Chestnut Leather Vest (Sloped Feminine Straps, Piping & Clasps)
# =============================================================================

def build_vest(arm_obj: bpy.types.Object) -> None:
    vest_sections = [
        (0.975, 0.144, 0.100, 0.0,  0.010, 0.000, 0.004),  # Bottom vest hem
        (1.015, 0.125, 0.091, 0.0,  0.009, 0.000, 0.002),  # Lower waist flare
        (1.062, 0.109, 0.083, 0.0,  0.008, 0.000, 0.000),  # Cinched hourglass waist
        (1.108, 0.112, 0.084, 0.0,  0.008, 0.004, 0.000),  # Upper waist
        (1.158, 0.126, 0.090, 0.0,  0.007, 0.020, 0.004),  # Under-bust
        (1.202, 0.140, 0.095, 0.0,  0.006, 0.044, 0.007),  # Lower bust
        (1.240, 0.146, 0.096, 0.0,  0.006, 0.050, 0.009),  # Bust peak
        (1.278, 0.150, 0.095, 0.0,  0.007, 0.032, 0.009),  # Upper bust
        (1.318, 0.153, 0.091, 0.0,  0.009, 0.010, 0.007),  # Upper chest
        (1.354, 0.150, 0.085, 0.0,  0.011, 0.000, 0.004),  # Sloped tailored shoulder straps
        (1.386, 0.136, 0.075, 0.0,  0.012, 0.000, 0.000),  # Top of shoulders (natural feminine slope!)
    ]

    def vest_deform(z: float, theta: float, p: Vector) -> Vector:
        d_front = abs(math.atan2(math.sin(theta + math.pi / 2), math.cos(theta + math.pi / 2)))
        d_back = abs(math.atan2(math.sin(theta - math.pi / 2), math.cos(theta - math.pi / 2)))
        # Natural downward feminine shoulder slope at outer sides (+X/-X) -> zero square shoulder pads!
        if z > 1.335:
            t_sh = smoothstep(1.335, 1.386, z)
            outer_side = math.cos(theta) ** 2
            p.z -= 0.024 * outer_side * t_sh
        # Smooth tailored curved-V front neckline (matching body-front.png)
        if z > 1.272 and d_front < 0.54:
            neck_u = math.cos(d_front / 0.54 * math.pi * 0.5) ** 1.4
            t_top = smoothstep(1.272, 1.386, z)
            p.z -= 0.096 * neck_u * t_top
        # Clean high rear neckline
        if z > 1.345 and d_back < 0.50:
            back_u = math.cos(d_back / 0.50 * math.pi * 0.5) ** 1.5
            p.z -= 0.014 * back_u * smoothstep(1.345, 1.386, z)
        # C1-smooth twin-pointed front hem with crisp inverted-V notch
        if z < 1.045:
            t_bot = 1.0 - smoothstep(0.975, 1.045, z)
            side_rise = 0.014 * (math.cos(theta) ** 2)
            front_notch = 0.036 * math.exp(-((d_front / 0.18) ** 2))
            twin_pts = -0.016 * math.exp(-(((d_front - 0.55) / 0.32) ** 2))
            back_dip = -0.012 * math.exp(-((d_back / 0.45) ** 2))
            p.z += (side_rise + front_notch + twin_pts + back_dip) * t_bot
        return p

    # Add clean tucked inner bottom lip tucked UP inside vest (z=1.020, above center notch -> zero under-peek!)
    vest_with_tuck = [(1.020, 0.114, 0.080, 0.0, 0.009, 0.0, 0.0)] + vest_sections
    bm_vest = make_vertical_loft(vest_with_tuck, radial=36, super_n=2.25, cap_bottom=False, cap_top=True, deform=vest_deform)
    create_mesh_object("Vest", bm_vest, "VestLeather", arm_obj, lambda p: spine_weight(p.z))

    def vest_surface_pt(sec_idx: int, deg: float, push: float = 0.0025, z_off: float = 0.0) -> Vector:
        sec = vest_sections[sec_idx]
        th = math.radians(deg)
        p = eval_vertical_ring_point(sec, th, 2.25)
        p = vest_deform(sec[0], th, p)
        nrm = Vector((p.x, p.y - sec[4], 0.0))
        if nrm.length > 1e-5:
            p += nrm.normalized() * push
        p.z += z_off
        return p

    bm_placket = bmesh.new()
    bm_clasps = bmesh.new()

    center_curve = [vest_surface_pt(i, 270.0, push=0.0025) for i in range(0, 9)]
    center_smooth = catmull_rom(center_curve, samples_per_seg=2)
    center_valid = [p for p in center_smooth if 1.012 <= p.z <= 1.286]

    for sgn in (-1.0, 1.0):
        strip = [Vector((p.x + sgn * 0.011, p.y - 0.001, p.z)) for p in center_valid]
        merge_bm(bm_placket, make_tube_along_points(strip, 0.0036, radial=5, cap_ends=True))

    for k in range(8):
        idx = int(round((k + 0.5) / 8.0 * (len(center_valid) - 1)))
        cp = center_valid[idx]
        add_box_to_bm(bm_clasps, Vector((0.0, cp.y - 0.0025, cp.z)), (0.023, 0.0055, 0.0050))

    # Graceful curved hourglass princess seams on front & back
    for base_deg, spread in [(232.0, -14.0), (308.0, 14.0), (54.0, -16.0), (126.0, 16.0), (90.0, 0.0)]:
        spts = []
        for i in range(0, 10):
            u = max(0.0, (i - 2.5) / 6.5)
            d = base_deg + spread * (u * u)
            spts.append(vest_surface_pt(i, d, push=0.0022, z_off=0.004 if i == 0 else 0.0))
        merge_bm(bm_placket, make_tube_along_points(spts, 0.0024, radial=4))

    create_mesh_object("VestTrim", bm_placket, "VestTrim", arm_obj, lambda p: spine_weight(p.z))
    create_mesh_object("VestClasps", bm_clasps, "VestClasp", arm_obj, lambda p: spine_weight(p.z), smooth=False)


# =============================================================================
# Part 5: Dark Steel Forearm Bracers & Full-Fingered Brown Leather Gloves
# =============================================================================

def build_bracers_and_gloves(arm_obj: bpy.types.Object) -> None:
    for side in (1, -1):
        sd = "Left" if side > 0 else "Right"
        wfn = arm_weight_fn(side)

        bracer_sections = [
            (0.458, 0.045, 0.046, 0.015, 1.358),
            (0.502, 0.042, 0.043, 0.014, 1.358),
            (0.560, 0.036, 0.037, 0.013, 1.358),
            (0.610, 0.031, 0.033, 0.012, 1.358),
            (0.654, 0.029, 0.032, 0.012, 1.358),
        ]

        def bracer_deform(dist: float, theta: float, p: Vector) -> Vector:
            if dist < 0.474:
                outer = max(0.0, math.sin(theta))
                p.x -= side * 0.015 * outer
            return p

        bm_bracer = make_x_loft(side, bracer_sections, radial=18, super_n=2.1, deform=bracer_deform)
        create_mesh_object(f"Bracer_{sd}", bm_bracer, "SteelPlate", arm_obj, wfn)

        bm_rim = bmesh.new()
        for dist, ry, rz, cy in [(0.460, 0.0475, 0.0485, 0.015), (0.652, 0.0315, 0.0345, 0.012)]:
            merge_bm(
                bm_rim,
                make_x_loft(
                    side,
                    [(dist - 0.004, ry, rz, cy, 1.358), (dist + 0.004, ry, rz, cy, 1.358)],
                    radial=16,
                    super_n=2.1,
                    deform=bracer_deform if dist < 0.5 else None,
                ),
            )
        create_mesh_object(f"BracerRim_{sd}", bm_rim, "SteelRim", arm_obj, wfn)

        bm_strap = bmesh.new()
        bm_bbuckle = bmesh.new()
        merge_bm(
            bm_strap,
            make_x_loft(
                side,
                [(0.486, 0.0465, 0.0475, 0.0145, 1.358), (0.504, 0.0455, 0.0465, 0.0145, 1.358)],
                radial=16,
                super_n=2.1,
            ),
        )
        add_box_to_bm(bm_bbuckle, Vector((side * 0.495, 0.0145, 1.358 + 0.048)), (0.018, 0.016, 0.008))

        for tilt in (-0.018, 0.018):
            pts_c = [
                Vector((
                    side * (0.620 + tilt * math.cos(k / 14.0 * 2.0 * math.pi)),
                    0.012 + math.cos(k / 14.0 * 2.0 * math.pi) * 0.0345,
                    1.358 + math.sin(k / 14.0 * 2.0 * math.pi) * 0.0370,
                ))
                for k in range(14)
            ]
            merge_bm(bm_strap, make_tube_along_points(pts_c, 0.0045, radial=5, closed_loop=True))

        create_mesh_object(f"BracerStraps_{sd}", bm_strap, "StrapLeather", arm_obj, wfn)
        create_mesh_object(f"BracerBuckle_{sd}", bm_bbuckle, "BuckleBrass", arm_obj, wfn, smooth=False)

        # --- Full Brown Leather Gloves (sleek curved poised fingers + thumb!) ---
        palm_sections = [
            (0.648, 0.026, 0.020, 0.012, 1.358),
            (0.676, 0.033, 0.016, 0.011, 1.358),
            (0.712, 0.038, 0.014, 0.010, 1.358),
            (0.736, 0.036, 0.012, 0.010, 1.357),
        ]
        bm_glove = make_x_loft(side, palm_sections, radial=14, super_n=2.5)

        # Gently relaxed curved fingers (poised martial curve toward palm -Z!)
        fingers_spec = [
            (-0.024, 0.068, 0.0076),
            (-0.008, 0.075, 0.0078),
            ( 0.009, 0.070, 0.0074),
            ( 0.024, 0.056, 0.0064),
        ]
        for y_off, flen, frad in fingers_spec:
            fpts = [
                Vector((side * 0.730, 0.010 + y_off, 1.357)),
                Vector((side * (0.732 + flen * 0.44), 0.010 + y_off, 1.352)),
                Vector((side * (0.732 + flen * 0.76), 0.010 + y_off, 1.340)),
                Vector((side * (0.732 + flen * 0.94), 0.010 + y_off, 1.325)),
            ]
            merge_bm(bm_glove, make_tube_along_points(fpts, [frad, frad * 0.90, frad * 0.78, frad * 0.56], radial=6))

        tpts = [
            Vector((side * 0.678, -0.015, 1.354)),
            Vector((side * 0.702, -0.033, 1.346)),
            Vector((side * 0.728, -0.043, 1.335)),
            Vector((side * 0.744, -0.045, 1.326)),
        ]
        merge_bm(bm_glove, make_tube_along_points(tpts, [0.0112, 0.0095, 0.0082, 0.0060], radial=6))
        create_mesh_object(f"Glove_{sd}", bm_glove, "Glove", arm_obj, wfn)


# =============================================================================
# Part 6: Fitted Brown Leather Trousers, Dark Steel Greaves & Brown Boots
# =============================================================================

def build_trousers_greaves_boots(arm_obj: bpy.types.Object) -> None:
    pelvis_sections = [
        (0.812, 0.030, 0.042, 0.0,  0.010, 0.0, 0.004),
        (0.838, 0.126, 0.082, 0.0,  0.012, 0.0, 0.014),
        (0.875, 0.152, 0.096, 0.0,  0.013, 0.0, 0.018),
        (0.920, 0.150, 0.094, 0.0,  0.011, 0.0, 0.012),
        (0.962, 0.128, 0.086, 0.0,  0.009, 0.0, 0.004),
        (1.005, 0.110, 0.080, 0.0,  0.008, 0.0, 0.000),
    ]
    bm_pelvis = make_vertical_loft(pelvis_sections, radial=22, super_n=2.25)
    create_mesh_object("TrousersPelvis", bm_pelvis, "Trousers", arm_obj, pelvis_trouser_weight)

    for side in (1, -1):
        sd = "Left" if side > 0 else "Right"
        wfn = leg_weight_fn(side)

        # Athletic sculpted female thighs tapering gracefully to slim knees
        leg_sections = [
            (0.145, 0.035, 0.038, side * 0.100,  0.015),
            (0.240, 0.041, 0.045, side * 0.099,  0.016),
            (0.370, 0.053, 0.061, side * 0.098,  0.020),
            (0.468, 0.049, 0.053, side * 0.097,  0.006),
            (0.502, 0.051, 0.055, side * 0.096, -0.002),
            (0.535, 0.056, 0.058, side * 0.095, -0.004),
            (0.615, 0.066, 0.070, side * 0.093, -0.004),
            (0.715, 0.079, 0.084, side * 0.091, -0.001),
            (0.810, 0.088, 0.092, side * 0.089,  0.004),
            (0.878, 0.087, 0.091, side * 0.084,  0.008),
            (0.918, 0.066, 0.070, side * 0.070,  0.008),
        ]
        bm_leg = make_vertical_loft(leg_sections, radial=20, super_n=2.05)
        create_mesh_object(f"TrousersLeg_{sd}", bm_leg, "Trousers", arm_obj, wfn)

        def interp_leg(z: float) -> tuple[float, float, float, float]:
            for i in range(len(leg_sections) - 1):
                s0, s1 = leg_sections[i], leg_sections[i + 1]
                if s0[0] <= z <= s1[0]:
                    u = (z - s0[0]) / max(1e-6, s1[0] - s0[0])
                    return (
                        s0[1] + (s1[1] - s0[1]) * u,
                        s0[2] + (s1[2] - s0[2]) * u,
                        s0[3] + (s1[3] - s0[3]) * u,
                        s0[4] + (s1[4] - s0[4]) * u,
                    )
            return leg_sections[-1][1:5]

        seam_pts = []
        for i in range(18):
            u = i / 17.0
            ang = math.radians(0 if side > 0 else 180) - side * u * 2.0 * math.pi
            z = 0.700 + 0.115 * math.cos(u * 2.0 * math.pi)
            rx, ry, cx, cy = interp_leg(z)
            lx, ly = super_xy(ang, rx + 0.0020, ry + 0.0020, 2.05)
            seam_pts.append(Vector((cx + lx, cy + ly, z)))
        bm_tseam = make_tube_along_points(seam_pts, 0.0030, radial=4, closed_loop=True)
        create_mesh_object(f"TrouserSeam_{sd}", bm_tseam, "TrouserSeam", arm_obj, wfn)

        # --- Dark Steel Shin & Ankle Greaves ---
        greave_sections = [
            (0.192, 0.043, 0.048, side * 0.100,  0.011),
            (0.248, 0.048, 0.054, side * 0.099,  0.012),
            (0.325, 0.057, 0.065, side * 0.098,  0.015),
            (0.405, 0.060, 0.069, side * 0.098,  0.015),
            (0.468, 0.058, 0.064, side * 0.097,  0.008),
            (0.496, 0.060, 0.065, side * 0.096,  0.005),
        ]

        def greave_deform(z: float, theta: float, p: Vector) -> Vector:
            d_front = abs(math.atan2(math.sin(theta + math.pi / 2), math.cos(theta + math.pi / 2)))
            d_back = abs(math.atan2(math.sin(theta - math.pi / 2), math.cos(theta - math.pi / 2)))
            if d_front < 0.45:
                ridge = math.cos(d_front / 0.45 * math.pi * 0.5) ** 2
                p.y -= 0.0068 * ridge
            if z > 0.462:
                t_top = smoothstep(0.462, 0.496, z)
                if d_front < 0.65:
                    dip = math.cos(d_front / 0.65 * math.pi * 0.5)
                    p.z -= 0.025 * dip * t_top
                elif d_back < 0.65:
                    dip_b = math.cos(d_back / 0.65 * math.pi * 0.5)
                    p.z -= 0.020 * dip_b * t_top
                else:
                    p.z += 0.015 * t_top
            if z < 0.222:
                t_bot = 1.0 - smoothstep(0.192, 0.222, z)
                if d_front < 0.55:
                    chevron = math.cos(d_front / 0.55 * math.pi * 0.5)
                    p.z -= 0.026 * chevron * t_bot
                    p.y -= 0.005 * chevron * t_bot
                elif d_back < 0.55:
                    chevron_b = math.cos(d_back / 0.55 * math.pi * 0.5)
                    p.z -= 0.010 * chevron_b * t_bot
                else:
                    p.z += 0.008 * t_bot
            return p

        bm_greave = make_vertical_loft(greave_sections, radial=20, super_n=2.15, deform=greave_deform)
        create_mesh_object(f"Greave_{sd}", bm_greave, "SteelPlate", arm_obj, wfn)

        bm_grim = bmesh.new()
        for sec_pair in [
            [(0.487, 0.0625, 0.0675, side * 0.096, 0.005), (0.500, 0.0625, 0.0675, side * 0.096, 0.005)],
            [(0.187, 0.0455, 0.0505, side * 0.100, 0.011), (0.198, 0.0455, 0.0505, side * 0.100, 0.011)],
        ]:
            merge_bm(bm_grim, make_vertical_loft(sec_pair, radial=18, super_n=2.15, deform=greave_deform))
        create_mesh_object(f"GreaveRim_{sd}", bm_grim, "SteelRim", arm_obj, wfn)

        bm_gstraps = bmesh.new()
        bm_buckles = bmesh.new()
        for sz, rx, ry, cy in [
            (0.422, 0.0630, 0.0720, 0.014),
            (0.248, 0.0515, 0.0575, 0.012),
        ]:
            merge_bm(
                bm_gstraps,
                make_vertical_loft(
                    [(sz - 0.0085, rx, ry, side * 0.098, cy), (sz + 0.0085, rx, ry, side * 0.098, cy)],
                    radial=16,
                    super_n=2.15,
                ),
            )
            bx = side * (0.098 + rx + 0.003)
            add_box_to_bm(bm_buckles, Vector((bx, cy - 0.006, sz)), (0.009, 0.022, 0.024))
            add_box_to_bm(bm_gstraps, Vector((bx - side * 0.001, cy + 0.012, sz)), (0.008, 0.010, 0.020))

        create_mesh_object(f"GreaveStraps_{sd}", bm_gstraps, "StrapLeather", arm_obj, wfn)
        create_mesh_object(f"GreaveBuckles_{sd}", bm_buckles, "BuckleBrass", arm_obj, wfn, smooth=False)

        # --- Brown Leather Boots ---
        shaft_sections = [
            (0.062, 0.041, 0.049, side * 0.100,  0.014),
            (0.104, 0.040, 0.045, side * 0.100,  0.015),
            (0.128, 0.043, 0.048, side * 0.100,  0.015),
            (0.150, 0.039, 0.043, side * 0.100,  0.015),
            (0.172, 0.043, 0.047, side * 0.100,  0.014),
            (0.205, 0.041, 0.045, side * 0.100,  0.013),
        ]
        bm_boot = make_vertical_loft(shaft_sections, radial=16, super_n=2.1)

        foot_sections = [
            ( 0.064, 0.026, 0.025, 0.050),
            ( 0.044, 0.039, 0.035, 0.056),
            ( 0.005, 0.042, 0.043, 0.060),
            (-0.045, 0.043, 0.035, 0.050),
            (-0.095, 0.046, 0.025, 0.041),
            (-0.140, 0.044, 0.021, 0.036),
            (-0.170, 0.033, 0.015, 0.031),
            (-0.182, 0.015, 0.008, 0.025),
        ]
        foot_rings: list[list[Vector]] = []
        for yp, rx, rz, cz in foot_sections:
            ring = []
            for k in range(16):
                th = (k / 16.0) * 2.0 * math.pi
                lx, lz = super_xy(th, rx, rz, 2.35)
                z_val = max(0.014, cz + lz)
                ring.append(Vector((side * 0.100 + lx, yp, z_val)))
            foot_rings.append(ring)
        add_loft_to_bm(bm_boot, foot_rings, closed_u=True, cap_bottom=True, cap_top=True)

        add_ellipsoid_to_bm(bm_boot, Vector((side * 0.100, -0.098, 0.046)), (0.047, 0.011, 0.021), u_seg=10, v_seg=5)
        create_mesh_object(f"Boot_{sd}", bm_boot, "BootLeather", arm_obj, wfn)

        bm_sole = bmesh.new()

        def add_curved_sole_part(y_back: float, y_front: float, w_back: float, w_mid: float, w_front: float, z_bot: float, z_top: float) -> None:
            n_loop = 16
            ym = 0.5 * (y_back + y_front)
            hy = 0.5 * (y_back - y_front)
            bot_ring = []
            top_ring = []
            for k in range(n_loop):
                a = (k / n_loop) * 2.0 * math.pi
                sa = math.sin(a)
                ca = math.cos(a)
                yp = ym + hy * sa
                u = (yp - y_front) / max(1e-5, y_back - y_front)
                w = (w_front + (w_mid - w_front) * (u / 0.5)) if u < 0.5 else (w_mid + (w_back - w_mid) * ((u - 0.5) / 0.5))
                xp = side * 0.100 + ca * w
                bot_ring.append(Vector((xp, yp, z_bot)))
                top_ring.append(Vector((xp, yp, z_top)))
            add_loft_to_bm(bm_sole, [bot_ring, top_ring], closed_u=True, cap_bottom=True, cap_top=True)

        add_curved_sole_part(y_back=-0.005, y_front=-0.184, w_back=0.039, w_mid=0.045, w_front=0.031, z_bot=0.000, z_top=0.015)
        add_curved_sole_part(y_back=0.022,  y_front=-0.018, w_back=0.036, w_mid=0.036, w_front=0.038, z_bot=0.009, z_top=0.018)
        add_curved_sole_part(y_back=0.065,  y_front=0.008,  w_back=0.034, w_mid=0.039, w_front=0.037, z_bot=0.000, z_top=0.024)
        create_mesh_object(f"BootSole_{sd}", bm_sole, "BootSole", arm_obj, wfn, smooth=False)


# =============================================================================
# Normalization, Verification, Pose Control, Export & Rendering
# =============================================================================

def mesh_objects() -> list[bpy.types.Object]:
    return [o for o in bpy.data.objects if o.type == "MESH"]


def world_bbox(objs: list[bpy.types.Object]) -> tuple[Vector, Vector]:
    lo = Vector((float("inf"), float("inf"), float("inf")))
    hi = Vector((float("-inf"), float("-inf"), float("-inf")))
    depsgraph = bpy.context.evaluated_depsgraph_get()
    for o in objs:
        eo = o.evaluated_get(depsgraph)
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


def total_triangles(objs: list[bpy.types.Object]) -> int:
    depsgraph = bpy.context.evaluated_depsgraph_get()
    tris = 0
    for o in objs:
        eo = o.evaluated_get(depsgraph)
        me = eo.to_mesh()
        me.calc_loop_triangles()
        tris += len(me.loop_triangles)
        eo.to_mesh_clear()
    return tris


def normalize_height_and_ground(arm_obj: bpy.types.Object, target_height: float = 1.75) -> tuple[Vector, Vector]:
    objs = mesh_objects()
    bpy.context.view_layer.update()
    lo, hi = world_bbox(objs)
    cur_h = hi.z - lo.z
    scale = target_height / cur_h
    shift_z = -lo.z

    arm_obj.location.z += shift_z
    bpy.context.view_layer.update()
    arm_obj.scale *= scale
    arm_obj.location *= scale
    bpy.context.view_layer.update()

    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.select_set(True)
    for m in objs:
        m.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # Join all outfit/body pieces into one multi-material SkinnedMesh so GLB has 1 clean skin
    # (guarantees verify_mixamo_glb.py and Blockout extractMocap both see all vertex groups).
    bpy.ops.object.select_all(action="DESELECT")
    for m in objs:
        m.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = "Agatha"
    joined.data.name = "AgathaMesh"
    bpy.ops.object.vertex_group_limit_total(group_select_mode="ALL", limit=4)
    bpy.ops.object.vertex_group_normalize_all(group_select_mode="ALL", lock_active=False)
    bpy.context.view_layer.update()
    return world_bbox([joined])


def set_relaxed_standing_pose(arm_obj: bpy.types.Object) -> None:
    """Natural relaxed athletic stance matching body-front.png (rest pose remains T-pose)."""
    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="POSE")

    def rot_world_axis(bone_name: str, axis: Vector, angle_rad: float) -> None:
        pb = arm_obj.pose.bones[f"mixamorig:{bone_name}"]
        pb.rotation_mode = "QUATERNION"
        bone_rot_world = pb.matrix.to_3x3().normalized()
        local_axis = bone_rot_world.inverted() @ axis.normalized()
        dq = Matrix.Rotation(angle_rad, 3, local_axis).to_quaternion()
        pb.rotation_quaternion = dq @ pb.rotation_quaternion
        bpy.context.view_layer.update()

    # Smooth natural feminine arm drape (arms close to hips, slight elbow poise)
    rot_world_axis("LeftShoulder",  Vector((0, 1, 0)), math.radians(14))
    rot_world_axis("RightShoulder", Vector((0, 1, 0)), math.radians(-14))
    rot_world_axis("LeftArm",  Vector((0, 1, 0)), math.radians(65))
    rot_world_axis("RightArm", Vector((0, 1, 0)), math.radians(-65))
    rot_world_axis("LeftForeArm",  Vector((1, 0, 0)), math.radians(10))
    rot_world_axis("RightForeArm", Vector((1, 0, 0)), math.radians(10))
    rot_world_axis("LeftHand",  Vector((0, 1, 0)), math.radians(8))
    rot_world_axis("RightHand", Vector((0, 1, 0)), math.radians(-8))

    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.context.view_layer.update()


def reset_rest_pose(arm_obj: bpy.types.Object) -> None:
    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="POSE")
    for pb in arm_obj.pose.bones:
        pb.location = Vector((0, 0, 0))
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.rotation_euler = (0, 0, 0)
        pb.scale = (1, 1, 1)
    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.context.view_layer.update()


def setup_studio_lighting_and_render(samples: int = 48) -> bpy.types.Object:
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"

    # Standard view transform (required by brief: NOT Filmic or AgX)
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0.0
    scene.view_settings.gamma = 1.0

    # Exact flat #6b7280 backdrop for camera rays + soft neutral fill for diffuse/glossy rays
    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    n_out = nt.nodes.new("ShaderNodeOutputWorld")
    n_mix = nt.nodes.new("ShaderNodeMixShader")
    n_lp = nt.nodes.new("ShaderNodeLightPath")
    n_bg_cam = nt.nodes.new("ShaderNodeBackground")
    n_bg_cam.inputs["Color"].default_value = hex_rgba("#6b7280")
    n_bg_cam.inputs["Strength"].default_value = 1.0
    n_bg_env = nt.nodes.new("ShaderNodeBackground")
    n_bg_env.inputs["Color"].default_value = (0.80, 0.82, 0.86, 1.0)
    n_bg_env.inputs["Strength"].default_value = 0.55
    nt.links.new(n_lp.outputs["Is Camera Ray"], n_mix.inputs["Fac"])
    nt.links.new(n_bg_env.outputs["Background"], n_mix.inputs[1])
    nt.links.new(n_bg_cam.outputs["Background"], n_mix.inputs[2])
    nt.links.new(n_mix.outputs["Shader"], n_out.inputs["Surface"])

    def add_sun(name: str, from_dir: Vector, energy: float, angle_deg: float) -> None:
        ld = bpy.data.lights.new(name, type="SUN")
        ld.energy = energy
        ld.angle = math.radians(angle_deg)
        lo = bpy.data.objects.new(name, ld)
        lo.rotation_euler = (-from_dir).normalized().to_track_quat("-Z", "Y").to_euler()
        scene.collection.objects.link(lo)

    # Key sun from front-left at 45 degrees + soft fill
    add_sun("KeySun", Vector((-1.0, -1.0, 1.414)), energy=2.1, angle_deg=7.0)
    add_sun("SoftFill", Vector((1.2, -0.8, 0.55)), energy=0.55, angle_deg=35.0)
    add_sun("BackFill", Vector((0.3, 1.2, 0.75)), energy=0.45, angle_deg=35.0)

    cdata = bpy.data.cameras.new("RenderCam")
    cam = bpy.data.objects.new("RenderCam", cdata)
    scene.collection.objects.link(cam)
    scene.camera = cam
    return cam


def aim_camera(cam: bpy.types.Object, loc: Vector, target: Vector) -> None:
    cam.location = loc
    cam.rotation_euler = (target - loc).normalized().to_track_quat("-Z", "Y").to_euler()


def render_all_views(cam: bpy.types.Object, out_dir: Path) -> None:
    scene = bpy.context.scene
    cdata = cam.data

    # Full-body comparison views: 1024x1536, ortho_scale = 2.3 m, feet at z=0.0 baseline
    scene.render.resolution_x = 1024
    scene.render.resolution_y = 1536
    cdata.type = "ORTHO"
    cdata.ortho_scale = 2.3
    cdata.sensor_fit = "AUTO"

    z_mid = 1.00
    target = Vector((0.0, 0.0, z_mid))
    dist = 4.5
    ang_3q = math.radians(36.0)
    body_views = [
        ("front.png",        Vector((0.0, -dist, z_mid))),
        ("threequarter.png", Vector((dist * math.sin(ang_3q), -dist * math.cos(ang_3q), z_mid))),
        ("side.png",         Vector((dist, 0.0, z_mid))),
        ("back.png",         Vector((0.0, dist, z_mid))),
    ]
    for fname, loc in body_views:
        aim_camera(cam, loc, target)
        scene.render.filepath = str(out_dir / fname)
        bpy.ops.render.render(write_still=True)

    # head.png: 1024x1024 close-up
    scene.render.resolution_x = 1024
    scene.render.resolution_y = 1024
    cdata.type = "ORTHO"
    cdata.ortho_scale = 0.36
    cdata.sensor_fit = "AUTO"
    aim_camera(cam, Vector((0.0, -3.0, 1.575)), Vector((0.0, 0.0, 1.575)))
    scene.render.filepath = str(out_dir / "head.png")
    bpy.ops.render.render(write_still=True)

    # far.png: 1280x720, whole 1.75m figure ~90 px tall (1.75 * 720 / 90 = 14.0 m vertical span)
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    cdata.type = "ORTHO"
    cdata.sensor_fit = "VERTICAL"
    cdata.ortho_scale = 14.0
    ang_far = math.radians(18.0)
    aim_camera(cam, Vector((12.0 * math.sin(ang_far), -12.0 * math.cos(ang_far), 0.88)), Vector((0.0, 0.0, 0.88)))
    scene.render.filepath = str(out_dir / "far.png")
    bpy.ops.render.render(write_still=True)


def verify_and_export(arm_obj: bpy.types.Object, out_dir: Path, skip_renders: bool, samples: int) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    objs = mesh_objects()
    tris = total_triangles(objs)
    lo, hi = world_bbox(objs)
    height = hi.z - lo.z
    summary = (
        f"[verify] meshes={len(objs)} | tris={tris} (limit 20000) | bones={len(arm_obj.data.bones)} | "
        f"height={height:.4f}m | bbox=({lo.x:.3f}..{hi.x:.3f}, {lo.y:.3f}..{hi.y:.3f}, {lo.z:.4f}..{hi.z:.4f})"
    )
    if tris > 20000:
        raise RuntimeError(f"Triangle budget exceeded: {tris} > 20000")

    req = [
        "Hips", "Spine", "Spine1", "Spine2", "Neck", "Head",
        "LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand", "LeftHandMiddle1",
        "RightShoulder", "RightArm", "RightForeArm", "RightHand", "RightHandMiddle1",
        "LeftUpLeg", "LeftLeg", "LeftFoot", "LeftToeBase",
        "RightUpLeg", "RightLeg", "RightFoot", "RightToeBase",
    ]
    names = {b.name.replace("mixamorig:", "") for b in arm_obj.data.bones}
    missing = [b for b in req if b not in names]
    if missing:
        raise RuntimeError(f"Missing Mixamo bones: {missing}")

    # Export clean T-pose GLB
    bpy.ops.object.select_all(action="DESELECT")
    arm_obj.select_set(True)
    for m in objs:
        m.select_set(True)
    glb_path = out_dir / "agatha.glb"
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

    cam = setup_studio_lighting_and_render(samples=samples)
    blend_path = out_dir / "agatha.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))

    if not skip_renders:
        set_relaxed_standing_pose(arm_obj)
        render_all_views(cam, out_dir)
        reset_rest_pose(arm_obj)

    print(summary, flush=True)
    print(f"[export] agatha.glb={glb_path.stat().st_size / 1024:.1f} KB | agatha.blend={blend_path.stat().st_size / 1024:.1f} KB", flush=True)


def main() -> None:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else sys.argv[1:]
    ap = argparse.ArgumentParser()
    ap.add_argument("--out-dir", required=True, help="Output directory for renders, .blend, and .glb")
    ap.add_argument("--samples", type=int, default=48, help="Cycles CPU sample count")
    ap.add_argument("--skip-renders", action="store_true")
    args = ap.parse_args(argv)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    init_materials()
    arm_obj = build_armature()

    build_head_and_face(arm_obj)
    build_hair_and_braid(arm_obj)
    build_tunic(arm_obj)
    build_vest(arm_obj)
    build_bracers_and_gloves(arm_obj)
    build_trousers_greaves_boots(arm_obj)

    normalize_height_and_ground(arm_obj, target_height=1.75)
    verify_and_export(arm_obj, Path(args.out_dir), args.skip_renders, args.samples)
    print("[done] Agatha mannequin build complete.", flush=True)


if __name__ == "__main__":
    main()
