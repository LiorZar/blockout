#!/usr/bin/env python3
"""Procedural Blender (bpy) generator for Hawk's animated pose GLBs and moving previews.

Shares the exact approved v7 Hawk palette, plumage layering, face, irregular chest streaks,
white-tipped tail, and gold(left)/silver(right) leg rings from build_hawk.py.

Outputs into --out-dir (default D:/Git/ebook/.maestro/work/cast-mannequins/hawk/poses):
  Pose GLBs (all <= 20,000 tris, Y-up, facing -Z, gold ring left -X, silver ring right +X):
    - bow1.glb .. bow5.glb          (Scene 5 shot 5.5 regal bow, feet & rings locked at Y=0)
    - hawk_spread.glb               (Perched wide 2.30 m open-wing spread, feet at Y=0)
    - takeoff1.glb .. takeoff6.glb  (Shot 6.10 crouch/push-off/launch into climb)
    - flap1.glb .. flap8.glb        (8-pose looping heavy eagle wingbeat: power downstroke + wrist-fold upstroke)
    - land1.glb, land2.glb          (Shot 6.10 braking flare & touchdown wing-fold onto high pole)
  Source & moving previews:
    - hawk_poses.blend              (all pose scenes organized cleanly)
    - preview_bow.mp4               (24 fps moving preview of Scene 5 bow on perch)
    - preview_flap.mp4              (24 fps moving preview of 4 looping heavy wingbeat cycles)
    - preview_takeoff_610.mp4       (24 fps 84-frame moving preview of shot 6.10 takeoff -> climb -> landing)
    - preview_sheet.png             (labeled multi-pose overview sheet)

Usage:
  /path/to/python build_hawk_poses.py --out-dir /path/to/out [--samples 24] [--skip-previews]
"""

import argparse
import dataclasses
import math
import random
import shutil
import subprocess
from pathlib import Path

import bpy
import bmesh
from mathutils import Euler, Matrix, Vector


# ---------------------------------------------------------------------------
# Color & material helpers (exact v7 approved Hawk palette!)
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
    # Exact approved v7 Hawk palette (zero colour drift from approved hawk.glb!)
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
        "perch_wood":    make_material("Preview_PerchWood", "#75543c", roughness=0.82, specular=0.15),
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
    bm_rings = [[bm.verts.new(p) for p in ring] for ring in rings]
    n_r = len(bm_rings)
    n_s = len(bm_rings[0])
    for i in range(n_r - 1):
        r0, r1 = bm_rings[i], bm_rings[i + 1]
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
    u_dir = axis_len.normalized()
    w_dir = (axis_width - u_dir * axis_width.dot(u_dir)).normalized()
    n_dir = u_dir.cross(w_dir).normalized()
    if n_dir.dot(out_normal) < 0:
        n_dir = -n_dir
        w_dir = -w_dir

    hw0, hw1 = 0.34 * width, 0.50 * width
    ht0, ht1 = 0.45 * thickness, 0.50 * thickness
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
    for tri in ((r0[0], r0[3], r0[2]), (r0[0], r0[2], r0[1])):
        try:
            f = bm.faces.new(tri)
            f.material_index = mat_idx
        except ValueError:
            pass
    for j in range(4):
        jn = (j + 1) % 4
        try:
            f = bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
            f.material_index = mat_idx
        except ValueError:
            pass
    if rounded:
        c2 = root + u_dir * (0.88 * length) + n_dir * (arch * 0.55)
        hw2, ht2 = 0.30 * width, 0.28 * thickness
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
        rings.append([
            center - w_dir * hw,
            center + n_dir * ht,
            center + w_dir * hw,
            center - n_dir * (ht * 0.8),
        ])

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
        rings.append([
            p + side * (rx * math.cos(2.0 * math.pi * j / n_seg))
              + up * (ry * math.sin(2.0 * math.pi * j / n_seg))
            for j in range(n_seg)
        ])
    add_tube_loft(bm, rings, cap_start=cap_start, cap_end=cap_end, mat_fn=lambda *_: mat_idx)


# ---------------------------------------------------------------------------
# Parametric Torso Profile & Biomechanical Avian Spine Rig
# ---------------------------------------------------------------------------

TORSO_PROFILE = [
    (0.00, 0.240, 0.068,  0.028, -0.095, 2.00),
    (0.10, 0.305, 0.116,  0.078, -0.130, 2.00),
    (0.22, 0.390, 0.144,  0.125, -0.146, 2.05),
    (0.36, 0.490, 0.158,  0.154, -0.144, 2.12),
    (0.50, 0.580, 0.154,  0.158, -0.126, 2.12),
    (0.62, 0.655, 0.135,  0.133, -0.110, 2.08),
    (0.73, 0.725, 0.110,  0.100, -0.102, 2.05),
    (0.82, 0.785, 0.095,  0.092, -0.100, 2.05),
    (0.89, 0.830, 0.087,  0.106, -0.098, 2.08),
    (0.94, 0.864, 0.079,  0.114, -0.087, 2.15),
    (0.975, 0.888, 0.059, 0.086, -0.061, 2.10),
    (1.00, 0.902, 0.014,  0.044, -0.022, 2.00),
]


@dataclasses.dataclass
class HawkPose:
    name: str
    # Torso & head posture (+deg = lean/bow FORWARD toward +Y / horizontal flight!)
    torso_pitch: float = 0.0          # deg forward from vertical upright
    neck_pitch: float = 0.0           # incremental deg forward/down (+ = bow down, - = lift head level in flight)
    hip_shift_y: float = 0.0          # forward/back shift of hip pivot (m)
    hip_shift_z: float = 0.0          # vertical crouch/bob shift of hip pivot (m)
    # Legs: "grounded" keeps feet locked at Z=0; "pushoff" stretches off pole; "tucked" trails back in flight; "flare" thrusts forward to land
    leg_mode: str = "grounded"
    leg_pitch: float = 0.0            # deg backward (+ = trail back in flight, - = thrust forward in landing flare)
    # Tail
    tail_spread: float = 26.0         # half-angle deg
    tail_pitch_rel: float = 45.0      # deg back from torso -Z axis (larger = more horizontal/upward counterbalance)
    tail_len: float = 0.342
    # Wings: "folded" or "open"
    wing_mode: str = "folded"
    wing_mantle_lift: float = 0.0     # subtle deg lift on folded wings during bow
    # Open wing 3-joint world angles (deg): +elev = UP (+Z), +sweep = FORWARD (+Y)
    sh_elev: float = 10.0
    sh_sweep: float = 4.0
    el_elev: float = 22.0
    el_sweep: float = 8.0
    wr_elev: float = 30.0
    wr_sweep: float = 4.0
    # 0.0 = vertical display chord (perched spread), 1.0 = horizontal aerodynamic flight chord
    flight_chord: float = 0.0
    # Wing span factor (1.0 = full 2.30m; <1.0 during partial unfold/fold in takeoff1 & land2)
    wing_extend: float = 1.0
    # Primary aerodynamic tip curl (+ = tips flex UP under downstroke load, - = trail back/down in upstroke)
    primary_curl: float = 0.055
    # Grounding rule: if True, enforce exact min_Z = 0.000 (for perched/grounded poses);
    # if False, keep fixed hip reference so airborne pose swaps have ZERO vertical pop!
    ground_feet: bool = True
    # Calibrate exact 2.30 m wingspan (used on full-extension spread & mid-downstroke)
    target_wingspan: float | None = None


class SpineRig:
    """Two-stage kinematic avian spine: rigid torso pitch around hip + smooth arc neck bend + rigid skull."""

    HIP_PIVOT = Vector((0.0, 0.0, 0.31))
    NECK_Z0 = 0.625
    NECK_Z1 = 0.805

    def __init__(self, pose: HawkPose) -> None:
        self.pose = pose
        # Right-hand rule around +X: negative angle rotates +Z toward +Y (forward lean/bow!)
        self.m_torso = (
            Matrix.Translation(self.HIP_PIVOT + Vector((0.0, pose.hip_shift_y, pose.hip_shift_z)))
            @ Matrix.Rotation(-math.radians(pose.torso_pitch), 4, "X")
            @ Matrix.Translation(-self.HIP_PIVOT)
        )
        self.r_torso = self.m_torso.to_3x3()

        # Pre-integrate smooth Hermite neck arc from NECK_Z0 to NECK_Z1 so neck length never stretches/squashes!
        self.n_steps = 32
        self.neck_phi = -math.radians(pose.neck_pitch)
        self.arc_pts: list[Vector] = []
        self.arc_angs: list[float] = []
        cur = Vector((0.0, 0.004, self.NECK_Z0))
        dz = (self.NECK_Z1 - self.NECK_Z0) / self.n_steps
        for k in range(self.n_steps + 1):
            s = k / self.n_steps
            h = s * s * (3.0 - 2.0 * s)
            ang = self.neck_phi * h
            self.arc_pts.append(cur.copy())
            self.arc_angs.append(ang)
            if k < self.n_steps:
                s_mid = (k + 0.5) / self.n_steps
                ang_mid = self.neck_phi * (s_mid * s_mid * (3.0 - 2.0 * s_mid))
                # Step along rotated local +Z: (0, -sin(ang), cos(ang))
                cur += Vector((0.0, -math.sin(ang_mid) * dz, math.cos(ang_mid) * dz))

        # Exact rigid skull matrix at z >= NECK_Z1 (guarantees ZERO distortion on beak, eyes, brows!)
        base_top = Vector((0.0, 0.004, self.NECK_Z1))
        self.m_head_local = (
            Matrix.Translation(self.arc_pts[-1])
            @ Matrix.Rotation(self.neck_phi, 4, "X")
            @ Matrix.Translation(-base_top)
        )
        self.m_head_world = self.m_torso @ self.m_head_local
        self.r_head_world = self.m_head_world.to_3x3()

    def _neck_sample(self, z: float) -> tuple[Vector, float]:
        t = max(0.0, min(1.0, (z - self.NECK_Z0) / (self.NECK_Z1 - self.NECK_Z0)))
        f = t * self.n_steps
        i0 = min(self.n_steps - 1, int(f))
        a = f - i0
        pt = self.arc_pts[i0].lerp(self.arc_pts[i0 + 1], a)
        ang = self.arc_angs[i0] * (1.0 - a) + self.arc_angs[i0 + 1] * a
        return pt, ang

    def map_point(self, p: Vector) -> Vector:
        """Transform a canonical perched body/neck/head point into posed world coordinates."""
        if p.z <= self.NECK_Z0:
            p_loc = p
        elif p.z >= self.NECK_Z1:
            p_loc = self.m_head_local @ p
        else:
            c_arc, ang = self._neck_sample(p.z)
            rel = Vector((p.x, p.y - 0.004, 0.0))
            p_loc = c_arc + (Matrix.Rotation(ang, 3, "X") @ rel)
        return self.m_torso @ p_loc

    def map_normal(self, p: Vector, n: Vector) -> Vector:
        if p.z <= self.NECK_Z0:
            n_loc = n
        elif p.z >= self.NECK_Z1:
            n_loc = Matrix.Rotation(self.neck_phi, 3, "X") @ n
        else:
            _, ang = self._neck_sample(p.z)
            n_loc = Matrix.Rotation(ang, 3, "X") @ n
        return (self.r_torso @ n_loc).normalized()


def eval_torso_local(u: float, ang: float, extra_r: float = 0.0) -> tuple[Vector, Vector]:
    z, rx, yf, yb, sq = interp_catmull(TORSO_PROFILE, u)
    cy = 0.5 * (yf + yb)
    ry = 0.5 * (yf - yb)
    ca, sa = math.cos(ang), math.sin(ang)
    p = 2.0 / sq
    sx = math.copysign(abs(ca) ** p, ca)
    sy = math.copysign(abs(sa) ** p, sa)

    keel = 0.009 * math.sin((u - 0.20) / 0.45 * math.pi) * (sa ** 3) if (0.20 < u < 0.65 and sa > 0) else 0.0
    cheek = 0.007 * math.sin((u - 0.82) / 0.11 * math.pi) * (abs(ca) ** 1.5) if (0.82 < u < 0.93 and abs(ca) > 0.35 and sa > -0.2) else 0.0

    pt = Vector(((rx + extra_r + cheek) * sx, cy + (ry + extra_r + keel) * sy, z))
    nrm = Vector((ca / max(rx, 0.01), sa / max(ry, 0.01), 0.0)).normalized()
    return pt, nrm


def eval_torso_world(rig: SpineRig, u: float, ang: float, extra_r: float = 0.0) -> tuple[Vector, Vector]:
    pt, nrm = eval_torso_local(u, ang, extra_r=extra_r)
    return rig.map_point(pt), rig.map_normal(pt, nrm)


# ---------------------------------------------------------------------------
# Posed Component Builders (Exact Approved v7 Look!)
# ---------------------------------------------------------------------------

def build_body_core(col: bpy.types.Collection, pal: dict[str, bpy.types.Material], rig: SpineRig):
    bm = bmesh.new()
    n_u, n_seg = 24, 22
    us = [i / (n_u - 1) for i in range(n_u)]
    rings = [[eval_torso_world(rig, u, 2.0 * math.pi * j / n_seg)[0] for j in range(n_seg)] for u in us]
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
    return link_mesh_obj(f"Hawk_BodyCore_{rig.pose.name}", bm, col, mats, smooth=True)


def build_body_plumage_and_streaks(col: bpy.types.Collection, pal: dict[str, bpy.types.Material], rig: SpineRig):
    bm_plum = bmesh.new()
    plum_mats = [
        pal["body_brown"],
        pal["body_warm"],
        pal["wing_mid"],
        pal["wing_shoulder"],
        pal["nape_mid"],
        pal["nape_gold"],
    ]
    bm_streaks = bmesh.new()
    streak_mats = [pal["chest_white"], pal["chest_buff"]]

    # 1. Golden nape hood (blends flush into forehead crown so deep bows have zero crown seam!)
    hood_us = [0.992, 0.972, 0.942, 0.896, 0.836, 0.772, 0.706, 0.648]
    hood_half_spans = [76, 98, 112, 118, 120, 114, 102, 86]
    hood_extra = [0.0004, 0.0032, 0.0068, 0.0098, 0.0124, 0.0132, 0.0110, 0.0048]
    n_arc = 14
    hood_rings = []
    for u, hspan, ex in zip(hood_us, hood_half_spans, hood_extra):
        outer, inner = [], []
        for k in range(n_arc + 1):
            t = (k / n_arc) * 2.0 - 1.0
            ang = -math.pi * 0.5 + math.radians(t * hspan)
            edge_fade = math.cos(t * math.pi * 0.5) ** 1.2
            outer.append(eval_torso_world(rig, u, ang, extra_r=ex * edge_fade - 0.0015 * (1.0 - edge_fade))[0])
            inner.append(eval_torso_world(rig, u, ang, extra_r=-0.007)[0])
        hood_rings.append(outer + list(reversed(inner[1:-1])))
    add_tube_loft(bm_plum, hood_rings, cap_start=True, cap_end=True, mat_fn=lambda *_: 5)

    # 2. Crown dome & forehead shingled feathers (golden, rounded, flush with skull — clean from top view in bow!)
    for row_u, angs, flen, fw, midx in [
        (0.954, [-54, -27, 0, 27, 54], 0.044, 0.032, 5),
        (0.970, [-72, -44, -16, 16, 44, 72], 0.050, 0.034, 5),
        (0.985, [-52, -18, 18, 52], 0.048, 0.034, 5),
    ]:
        for deg in angs:
            ang = math.pi * 0.5 + math.radians(deg)
            pt_l, _ = eval_torso_local(row_u, ang, extra_r=0.0005)
            back_l = Vector((-math.sin(math.radians(deg)) * 0.20, -0.96, 0.14 if row_u < 0.965 else (-0.06 if row_u < 0.98 else -0.24))).normalized()
            lat_l = Vector((math.cos(math.radians(deg)), math.sin(math.radians(deg)) * 0.2, 0.0)).normalized()
            out_l = Vector((0, 0.18, 1.0)).normalized()
            add_shingle_feather(
                bm_plum,
                root=rig.m_head_world @ (pt_l - Vector((0, 0, 0.0045))),
                axis_len=(rig.r_head_world @ back_l).normalized(),
                axis_width=(rig.r_head_world @ lat_l).normalized(),
                out_normal=(rig.r_head_world @ out_l).normalized(),
                length=flen,
                width=fw,
                thickness=0.0042,
                arch=0.0028,
                mat_idx=midx,
                rounded=True,
            )

    # 3. 360-degree Layered Neck Hackles & Throat Collar
    neck_tiers = [
        (0.950, 10, 0.5, 0.058, 0.036, 0.010, 5, 5, -1),
        (0.910, 12, 0.0, 0.070, 0.038, 0.012, 5, 5, -1),
        (0.855, 14, 0.5, 0.082, 0.040, 0.012, 5, 5,  1),
        (0.790, 15, 0.0, 0.095, 0.044, 0.013, 5, 4,  1),
        (0.725, 16, 0.5, 0.106, 0.048, 0.012, 4, 4,  1),
        (0.660, 16, 0.0, 0.110, 0.054, 0.010, 3, 3,  1),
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
            pt_w, nrm_w = eval_torso_world(rig, u_j, ang, extra_r=ex_use)
            pt_dn_w, _ = eval_torso_world(rig, max(0.10, u_j - 0.11), ang, extra_r=ex_use)
            pt_lat_w, _ = eval_torso_world(rig, u_j, ang + 0.08, extra_r=ex_use)
            slope_w = (pt_dn_w - pt_w).normalized()
            tan_lat_w = (pt_lat_w - pt_w).normalized()
            flare = 0.12 if not is_front else 0.075
            axis_len = (slope_w + nrm_w * flare).normalized()

            if is_front:
                midx, l_use, thick, sink = m_front, flen * 0.80, 0.0055, 0.0045
            elif diff_front < math.radians(88):
                midx = m_side if (k % 2 == 0 or diff_front > math.radians(62)) else m_front
                l_use, thick, sink = flen * 0.92, 0.0062, 0.0055
            else:
                midx, l_use, thick, sink = m_back, flen, 0.0065, 0.0055

            add_shingle_feather(
                bm_plum,
                root=pt_w - nrm_w * sink,
                axis_len=axis_len,
                axis_width=tan_lat_w,
                out_normal=nrm_w,
                length=l_use,
                width=fw,
                thickness=thick,
                arch=0.0040,
                mat_idx=midx,
                rounded=False,
            )

    # 4. Layered Chest, Belly & Irregular White/Buff Streaks (exact seed=7331 so streaks stay identical across poses!)
    rng = random.Random(7331)
    chest_rows = [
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
        f_surf: Vector, u_dir: Vector, w_dir: Vector, n_dir: Vector,
        slen: float, swid: float, style: int, mat_idx: int,
    ) -> None:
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
                sl, sw = slen * 0.68 * l_fac, swid * 0.42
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
            pt_w, nrm_w = eval_torso_world(rig, u_j, ang, extra_r=0.0055)
            pt_dn_w, _ = eval_torso_world(rig, max(0.05, u_j - 0.11), ang, extra_r=0.0055)
            pt_lat_w, _ = eval_torso_world(rig, u_j, ang + 0.08, extra_r=0.0055)
            slope_w = (pt_dn_w - pt_w).normalized()
            tan_lat_w = (pt_lat_w - pt_w).normalized()
            axis_len = (slope_w + nrm_w * 0.072).normalized()

            midx = 1 if (u_j > 0.52 and rng.random() < 0.32) or rng.random() < 0.20 else 0
            f_len_k = flen * rng.uniform(0.92, 1.08)
            f_surf, f_u, f_w, f_n = add_shingle_feather(
                bm_plum,
                root=pt_w - nrm_w * 0.0045,
                axis_len=axis_len,
                axis_width=tan_lat_w,
                out_normal=nrm_w,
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
                add_irregular_streak_on_feather(
                    f_surf + f_u * shift_u + f_w * shift_w + f_n * 0.0006,
                    f_u, f_w, f_n, slen=slen, swid=swid, style=style, mat_idx=s_mat,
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

    # 5. Back Mantle Shingled Feathers
    back_rows = [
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
            pt_w, nrm_w = eval_torso_world(rig, u_row, ang, extra_r=0.005)
            pt_dn_w, _ = eval_torso_world(rig, max(0.04, u_row - 0.12), ang, extra_r=0.005)
            pt_lat_w, _ = eval_torso_world(rig, u_row, ang + 0.08, extra_r=0.005)
            slope_w = (pt_dn_w - pt_w).normalized()
            tan_lat_w = (pt_lat_w - pt_w).normalized()
            axis_len = (slope_w + nrm_w * 0.09).normalized()
            midx = mpair[0] if k % 2 == 0 else mpair[1]
            add_shingle_feather(
                bm_plum,
                root=pt_w - nrm_w * 0.007,
                axis_len=axis_len,
                axis_width=tan_lat_w,
                out_normal=nrm_w,
                length=flen,
                width=fw,
                thickness=0.007,
                arch=0.004,
                mat_idx=midx,
                rounded=False,
            )

    plum_obj = link_mesh_obj(f"Hawk_BodyPlumage_{rig.pose.name}", bm_plum, col, plum_mats, smooth=True)
    streak_obj = link_mesh_obj(f"Hawk_ChestStreaks_{rig.pose.name}", bm_streaks, col, streak_mats, smooth=True)
    if hasattr(streak_obj, "visible_shadow"):
        streak_obj.visible_shadow = False
    return [plum_obj, streak_obj]


def build_face(col: bpy.types.Collection, pal: dict[str, bpy.types.Material], rig: SpineRig):
    """Build exact v7 face rigidly transformed by rig.m_head_world (ZERO distortion in any pose!)."""
    objs = []
    mh = rig.m_head_world

    # 1. Hooked Golden Beak
    bm_beak = bmesh.new()
    beak_mats = [pal["beak_hook"], pal["beak_cere"], pal["beak_dark"]]
    beak_stations = [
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
            ring.append(mh @ (Vector((x_off, y, z)) + up * (rad_u * sa * ridge)))
        rings.append(ring)
        smats.append(mslot)
    add_tube_loft(
        bm_beak, rings, cap_start=True, cap_end=True,
        mat_fn=lambda i, _j, _nr, _ns: smats[min(i + 1, len(smats) - 1)],
    )

    lower_pts = [mh @ p for p in [
        Vector((0.0, 0.082, 0.827)),
        Vector((0.0, 0.114, 0.826)),
        Vector((0.0, 0.144, 0.823)),
        Vector((0.0, 0.168, 0.816)),
        Vector((0.0, 0.180, 0.806)),
    ]]
    lower_rad = [(0.030, 0.016), (0.026, 0.015), (0.020, 0.013), (0.012, 0.009), (0.004, 0.004)]
    add_curved_tube(bm_beak, lower_pts, lower_rad, n_seg=10, up_hint=(rig.r_head_world @ Vector((0, 0, 1))), mat_idx=0)

    for sgn in (-1, 1):
        gape_pts = [mh @ p for p in [
            Vector((sgn * 0.016, 0.130, 0.835)),
            Vector((sgn * 0.028, 0.119, 0.832)),
            Vector((sgn * 0.039, 0.107, 0.832)),
            Vector((sgn * 0.047, 0.095, 0.834)),
        ]]
        gape_rad = [(0.0052, 0.0042), (0.0038, 0.0032), (0.0028, 0.0024), (0.0014, 0.0014)]
        add_curved_tube(bm_beak, gape_pts, gape_rad, n_seg=6, up_hint=(rig.r_head_world @ Vector((0, 0, 1))), mat_idx=1)

        nostril_mat = (
            mh
            @ Matrix.Translation(Vector((sgn * 0.0235, 0.126, 0.854)))
            @ Euler((math.radians(-16), math.radians(sgn * 14), math.radians(sgn * -24))).to_matrix().to_4x4()
            @ Matrix.Diagonal((0.0045, 0.0075, 0.0048, 1.0))
        )
        res = bmesh.ops.create_icosphere(bm_beak, subdivisions=1, radius=1.0, matrix=nostril_mat)
        for v in res["verts"]:
            for f in v.link_faces:
                f.material_index = 2

    objs.append(link_mesh_obj(f"Hawk_Beak_{rig.pose.name}", bm_beak, col, beak_mats, smooth=True))

    # 2. Hooded Amber Eyes
    bm_eyes = bmesh.new()
    eye_mats = [pal["eye_sclera"], pal["eye_iris"], pal["eye_pupil"]]
    for sgn in (-1, 1):
        eye_center = Vector((sgn * 0.044, 0.090, 0.851))
        gaze = Vector((sgn * 0.42, 0.905, -0.04)).normalized()
        rot_q = gaze.to_track_quat("Z", "Y")
        base_m = mh @ Matrix.Translation(eye_center) @ rot_q.to_matrix().to_4x4()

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
        for k in range(12):
            ang = 2.0 * math.pi * k / 12
            lx = math.cos(ang) * 0.0192
            ly = math.sin(ang) * 0.0155
            if ly > 0:
                ly = min(ly, 0.0095 - 0.0045 * (sgn * lx / 0.0192))
            lid_pts.append(base_m @ Vector((lx, ly, 0.0055)))
        lid_pts.append(lid_pts[0])
        add_curved_tube(
            bm_eyes, lid_pts, [(0.0019, 0.0019)] * len(lid_pts), n_seg=5,
            up_hint=(rig.r_head_world @ gaze), cap_start=False, cap_end=False, mat_idx=2,
        )
    objs.append(link_mesh_obj(f"Hawk_Eyes_{rig.pose.name}", bm_eyes, col, eye_mats, smooth=True))

    # 3. Sculpted Brow Hoods & Cheek Cradles
    bm_brow = bmesh.new()
    brow_mats = [pal["brow_dark"], pal["brow_light"]]
    up_h = rig.r_head_world @ Vector((0, 0, 1))
    for sgn in (-1, 1):
        hood_pts = [mh @ p for p in [
            Vector((sgn * 0.006, 0.114, 0.858)),
            Vector((sgn * 0.026, 0.116, 0.861)),
            Vector((sgn * 0.048, 0.106, 0.866)),
            Vector((sgn * 0.066, 0.088, 0.869)),
            Vector((sgn * 0.074, 0.064, 0.865)),
            Vector((sgn * 0.070, 0.036, 0.856)),
        ]]
        hood_r = [(0.011, 0.009), (0.014, 0.011), (0.015, 0.011), (0.013, 0.010), (0.010, 0.009), (0.006, 0.006)]
        add_curved_tube(bm_brow, hood_pts, hood_r, n_seg=8, up_hint=up_h, mat_idx=0)

        light_pts = [mh @ p for p in [
            Vector((sgn * 0.018, 0.114, 0.866)),
            Vector((sgn * 0.036, 0.111, 0.870)),
            Vector((sgn * 0.054, 0.099, 0.874)),
            Vector((sgn * 0.064, 0.084, 0.873)),
        ]]
        light_r = [(0.0055, 0.0045), (0.0080, 0.0055), (0.0065, 0.0048), (0.0040, 0.0035)]
        add_curved_tube(bm_brow, light_pts, light_r, n_seg=6, up_hint=up_h, mat_idx=1)

        cheek_pts = [mh @ p for p in [
            Vector((sgn * 0.032, 0.100, 0.834)),
            Vector((sgn * 0.050, 0.092, 0.835)),
            Vector((sgn * 0.064, 0.075, 0.838)),
            Vector((sgn * 0.068, 0.052, 0.840)),
        ]]
        cheek_r = [(0.008, 0.007), (0.010, 0.008), (0.010, 0.009), (0.007, 0.007)]
        add_curved_tube(bm_brow, cheek_pts, cheek_r, n_seg=6, up_hint=up_h, mat_idx=0)
    objs.append(link_mesh_obj(f"Hawk_Brows_{rig.pose.name}", bm_brow, col, brow_mats, smooth=True))
    return objs


def build_legs_and_feet(col: bpy.types.Collection, pal: dict[str, bpy.types.Material], rig: SpineRig):
    """Build layered thighs, bare yellow tarsi, GOLD(left -X)/SILVER(right +X) rings, and curved talons.

    Modes:
      - grounded: feet & rings anchored firmly on perch Z=0; upper thigh tracks hip_shift cleanly (for bow, spread, takeoff1, land2)
      - pushoff / tucked / flare: full leg articulates cleanly around hip pivot while keeping gold & silver rings snugly on tarsi!
    """
    pose = rig.pose
    objs = []
    bm_thigh = bmesh.new()
    thigh_mats = [pal["body_brown"], pal["body_warm"], pal["wing_mid"]]
    bm_feet = bmesh.new()
    feet_mats = [pal["foot_yellow"], pal["talon"]]
    bm_rings = bmesh.new()
    # 0 = GOLD (anatomical LEFT = -X), 1 = SILVER (anatomical RIGHT = +X)
    ring_mats = [pal["ring_gold"], pal["ring_silver"]]

    for sgn in (-1, 1):
        hip_x = sgn * 0.094
        if pose.leg_mode == "grounded":
            # Feet & lower tarsi stay 100% locked on perch Z=0; hip end follows torso crouch/lean smoothly!
            hip_top = rig.m_torso @ Vector((hip_x * 0.72, 0.005, 0.452))
            hip_mid = rig.m_torso @ Vector((hip_x * 0.94, 0.010, 0.375))
            crouch_y = pose.hip_shift_y * 0.45
            crouch_z = pose.hip_shift_z * 0.55
            knee_pt = Vector((hip_x * 1.02, 0.008 + crouch_y, 0.305 + crouch_z))
            cuff_hi = Vector((hip_x * 1.01, 0.000 + crouch_y * 0.5, 0.245 + crouch_z * 0.6))
            cuff_lo = Vector((hip_x * 1.00, -0.004, 0.198 + crouch_z * 0.35))
            cuff_end = Vector((hip_x * 1.00, -0.005, 0.178 + crouch_z * 0.25))
            pts = [hip_top, hip_mid, knee_pt, cuff_hi, cuff_lo, cuff_end]
            rads = [(0.062, 0.076), (0.070, 0.084), (0.066, 0.076), (0.054, 0.062), (0.038, 0.042), (0.026, 0.028)]

            foot_x, foot_y = hip_x, -0.005
            ankle = Vector((foot_x, foot_y, 0.068))
            tarsus_pts = [
                Vector((foot_x, foot_y + crouch_y * 0.15, 0.198 + crouch_z * 0.35)),
                Vector((foot_x, foot_y - 0.002 + crouch_y * 0.10, 0.156 + crouch_z * 0.20)),
                Vector((foot_x, foot_y + 0.001, 0.112 + crouch_z * 0.08)),
                Vector((foot_x, foot_y + 0.003, 0.072)),
                Vector((foot_x, foot_y + 0.005, 0.048)),
                Vector((foot_x, foot_y + 0.005, 0.032)),
            ]
            tarsus_r = [(0.025, 0.027), (0.022, 0.024), (0.023, 0.025), (0.029, 0.032), (0.031, 0.034), (0.018, 0.020)]
            ring_center = Vector((foot_x, foot_y - 0.001 + crouch_y * 0.08, 0.140 + crouch_z * 0.12))
            ring_axis = (tarsus_pts[0] - tarsus_pts[3]).normalized()
            toe_mode = "grounded"
            m_foot = Matrix.Identity(4)
        else:
            # Articulated airborne / push-off / landing-flare leg rooted cleanly at torso hip socket!
            hip_world = rig.m_torso @ Vector((hip_x * 0.90, 0.005, 0.355))
            # Positive leg_pitch swings leg BACKWARD (-Y) for soaring tuck; negative thrusts FORWARD (+Y) for landing flare!
            # Around +X, POSITIVE angle rotates (0, 0, -1) -> (0, +sin, -cos) i.e. FORWARD!
            # So backward tuck (+leg_pitch) uses -radians(leg_pitch)!
            rot_leg = Matrix.Rotation(-math.radians(pose.leg_pitch), 4, "X")
            m_leg = Matrix.Translation(hip_world) @ rot_leg @ Matrix.Translation(-Vector((hip_x * 0.90, 0.005, 0.355)))

            pts_loc = [
                Vector((hip_x * 0.72,  0.005, 0.435)),
                Vector((hip_x * 0.92,  0.008, 0.375)),
                Vector((hip_x * 1.04,  0.010, 0.312)),
                Vector((hip_x * 1.04,  0.006, 0.250)),
                Vector((hip_x * 1.02,  0.000, 0.200)),
                Vector((hip_x * 1.02, -0.002, 0.180)),
            ]
            pts = [m_leg @ p for p in pts_loc]
            rads = [(0.062, 0.075), (0.068, 0.080), (0.063, 0.072), (0.052, 0.058), (0.037, 0.040), (0.026, 0.028)]

            foot_x = hip_x * 1.02
            tarsus_loc = [
                Vector((foot_x, -0.002, 0.198)),
                Vector((foot_x,  0.000, 0.156)),
                Vector((foot_x,  0.004, 0.116)),
                Vector((foot_x,  0.008, 0.082)),
                Vector((foot_x,  0.010, 0.062)),
            ]
            tarsus_pts = [m_leg @ p for p in tarsus_loc]
            tarsus_r = [(0.025, 0.026), (0.022, 0.024), (0.023, 0.025), (0.028, 0.030), (0.020, 0.022)]
            ring_center = m_leg @ Vector((foot_x, 0.001, 0.146))
            ring_axis = (tarsus_pts[0] - tarsus_pts[3]).normalized()
            ankle = Vector((foot_x, 0.008, 0.082))
            m_foot = m_leg
            toe_mode = pose.leg_mode

        # Build thigh tube + 4 overlapping feathered thigh tiers
        add_curved_tube(bm_thigh, pts, rads, n_seg=12, up_hint=Vector((0, 1, 0)), mat_idx=0)
        thigh_tiers = [
            (1, 8, 0.0, 0.080, 0.046, 0.96, 0.08),
            (2, 8, 0.5, 0.076, 0.043, 0.96, 0.06),
            (3, 8, 0.0, 0.066, 0.037, 0.95, 0.02),
            (4, 8, 0.5, 0.044, 0.028, 0.90, -0.08),
        ]
        for pidx, nf, phase, flen, fw, rsc, flare in thigh_tiers:
            c_pt = pts[pidx]
            rx, ry = rads[pidx]
            dn = (pts[min(len(pts) - 1, pidx + 1)] - c_pt).normalized()
            # Build local frame perpendicular to thigh axis dn
            f_fwd = Vector((0, 1, 0))
            f_fwd = (f_fwd - dn * f_fwd.dot(dn))
            if f_fwd.length < 1e-4:
                f_fwd = Vector((0, 0, 1))
            f_fwd.normalize()
            f_rt = f_fwd.cross(dn).normalized()
            if f_rt.x < 0:
                f_rt = -f_rt
            for k in range(nf):
                ang = 2.0 * math.pi * ((k + phase) / nf)
                ca, sa = math.cos(ang), math.sin(ang)
                if pidx == 1 and ca * sgn < -0.55:
                    continue
                rad_vec = f_rt * (rx * rsc * ca) + f_fwd * (ry * rsc * sa)
                out_dir = (f_rt * ca + f_fwd * sa).normalized()
                lat_dir = (-f_rt * sa + f_fwd * ca).normalized()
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

        # Build bare yellow tarsus
        add_curved_tube(bm_feet, tarsus_pts, tarsus_r, n_seg=12, up_hint=Vector((0, 1, 0)), mat_idx=0)

        # Build metallic leg ring aligned coaxially around the tarsus (GOLD left -X, SILVER right +X!)
        ring_mat_idx = 0 if sgn == -1 else 1
        ring_q = ring_axis.to_track_quat("Z", "Y")
        m_ring = Matrix.Translation(ring_center) @ ring_q.to_matrix().to_4x4()
        ring_h, r_in, r_out, bevel = 0.029, 0.021, 0.0325, 0.0038
        prof = [
            (r_in,          -0.5 * ring_h),
            (r_out - bevel, -0.5 * ring_h),
            (r_out,         -0.5 * ring_h + bevel),
            (r_out,          0.5 * ring_h - bevel),
            (r_out - bevel,  0.5 * ring_h),
            (r_in,           0.5 * ring_h),
        ]
        n_ring_seg = 20
        bm_r = []
        for k in range(n_ring_seg):
            ang = 2.0 * math.pi * k / n_ring_seg
            ca, sa = math.cos(ang), math.sin(ang)
            bm_r.append([bm_rings.verts.new(m_ring @ Vector((rr * ca, rr * sa, rz))) for rr, rz in prof])
        np_p = len(prof)
        for k in range(n_ring_seg):
            kn = (k + 1) % n_ring_seg
            for j in range(np_p):
                jn = (j + 1) % np_p
                f = bm_rings.faces.new((bm_r[k][j], bm_r[kn][j], bm_r[kn][jn], bm_r[k][jn]))
                f.material_index = ring_mat_idx

        # Build 4 toes + curved talons per foot
        toe_defs = [
            (-sgn * 36.0, 0.092, 0.0165, 0.052),
            ( sgn *  2.0, 0.118, 0.0180, 0.058),
            ( sgn * 42.0, 0.095, 0.0165, 0.052),
            (180.0 - sgn * 10.0, 0.072, 0.0170, 0.054),
        ]
        r_foot = m_foot.to_3x3()
        up_f = (r_foot @ Vector((0, 0, 1))).normalized()
        for yaw_deg, tlen, trad, clen in toe_defs:
            yr = math.radians(yaw_deg)
            fdir = Vector((math.sin(yr), math.cos(yr), 0.0)).normalized()
            if toe_mode == "grounded":
                t_loc = [
                    ankle + Vector((0, 0, -0.012)) + fdir * 0.006,
                    ankle + Vector((0, 0, -0.028)) + fdir * (tlen * 0.35),
                    ankle + Vector((0, 0, -0.039)) + fdir * (tlen * 0.72),
                    ankle + Vector((0, 0, -0.035)) + fdir * tlen,
                ]
                c_root = t_loc[-1]
                c_loc = [
                    c_root - fdir * 0.005,
                    c_root + fdir * (clen * 0.24) + Vector((0, 0,  0.004)),
                    c_root + fdir * (clen * 0.50) + Vector((0, 0,  0.001)),
                    c_root + fdir * (clen * 0.72) + Vector((0, 0, -0.009)),
                    c_root + fdir * (clen * 0.86) + Vector((0, 0, -0.022)),
                    c_root + fdir * (clen * 0.90) + Vector((0, 0, -0.034)),
                ]
            elif toe_mode == "tucked":
                # Semi-closed soaring talons streaming sleekly in flight
                t_loc = [
                    ankle + Vector((0, 0, -0.010)) + fdir * 0.005,
                    ankle + Vector((0, 0, -0.038)) + fdir * (tlen * 0.32),
                    ankle + Vector((0, 0, -0.068)) + fdir * (tlen * 0.54),
                    ankle + Vector((0, 0, -0.082)) + fdir * (tlen * 0.62),
                ]
                c_root = t_loc[-1]
                c_loc = [
                    c_root - fdir * 0.004,
                    c_root + fdir * (clen * 0.14) + Vector((0, 0, -0.008)),
                    c_root + fdir * (clen * 0.20) + Vector((0, 0, -0.022)),
                    c_root + fdir * (clen * 0.14) + Vector((0, 0, -0.036)),
                    c_root + fdir * (clen * 0.02) + Vector((0, 0, -0.044)),
                    c_root - fdir * (clen * 0.08) + Vector((0, 0, -0.044)),
                ]
            else:
                # Open grasping talons (push-off & landing flare reaching for pole!)
                t_loc = [
                    ankle + Vector((0, 0, -0.010)) + fdir * 0.006,
                    ankle + Vector((0, 0, -0.032)) + fdir * (tlen * 0.38),
                    ankle + Vector((0, 0, -0.052)) + fdir * (tlen * 0.74),
                    ankle + Vector((0, 0, -0.058)) + fdir * tlen,
                ]
                c_root = t_loc[-1]
                c_loc = [
                    c_root - fdir * 0.005,
                    c_root + fdir * (clen * 0.22) + Vector((0, 0, -0.002)),
                    c_root + fdir * (clen * 0.42) + Vector((0, 0, -0.011)),
                    c_root + fdir * (clen * 0.54) + Vector((0, 0, -0.025)),
                    c_root + fdir * (clen * 0.54) + Vector((0, 0, -0.041)),
                    c_root + fdir * (clen * 0.44) + Vector((0, 0, -0.054)),
                ]
            t_r = [(trad * 1.12, trad * 1.12), (trad * 0.95, trad * 0.94), (trad * 0.84, trad * 0.82), (trad * 0.70, trad * 0.72)]
            c_r = [(trad * 0.68, trad * 0.74), (trad * 0.60, trad * 0.66), (trad * 0.48, trad * 0.54),
                   (trad * 0.34, trad * 0.38), (trad * 0.18, trad * 0.20), (0.0018, 0.0018)]
            add_curved_tube(bm_feet, [m_foot @ p for p in t_loc], t_r, n_seg=6, up_hint=up_f, mat_idx=0)
            add_curved_tube(bm_feet, [m_foot @ p for p in c_loc], c_r, n_seg=6, up_hint=up_f, mat_idx=1)

    objs.append(link_mesh_obj(f"Hawk_Thighs_{pose.name}", bm_thigh, col, thigh_mats, smooth=True))
    objs.append(link_mesh_obj(f"Hawk_Feet_{pose.name}", bm_feet, col, feet_mats, smooth=True))
    objs.append(link_mesh_obj(f"Hawk_LegRings_{pose.name}", bm_rings, col, ring_mats, smooth=True))
    return objs


def build_tail(col: bpy.types.Collection, pal: dict[str, bpy.types.Material], rig: SpineRig):
    """Build articulated white-tipped eagle tail attached cleanly to the torso rump."""
    pose = rig.pose
    bm = bmesh.new()
    mats = [pal["tail_brown"], pal["tail_white"], pal["wing_mid"]]

    root_center_l = Vector((0.0, -0.108, 0.385 if pose.wing_mode == "folded" else 0.345))
    is_wide = pose.tail_spread >= 35.0
    n_main = 11 if is_wide else 9
    max_fan_deg = pose.tail_spread
    pitch_back_deg = pose.tail_pitch_rel

    for i in range(n_main):
        t = (i / (n_main - 1)) * 2.0 - 1.0
        fan_ang = math.radians(t * max_fan_deg)
        d_layer = (1.0 - abs(t)) * 0.012
        pitch = math.radians(pitch_back_deg - abs(t) * 4.0)
        axis_l = Vector((
            math.sin(fan_ang) * 0.88,
            -math.sin(pitch) * math.cos(fan_ang * 0.85),
            -math.cos(pitch) * math.cos(fan_ang * 0.35),
        )).normalized()

        twist_ang = math.radians(t * (16.0 if is_wide else 48.0))
        fan_nrm_l = Vector((
            math.sin(twist_ang) * 0.90,
            -math.cos(pitch) * math.cos(twist_ang),
            math.sin(pitch) * math.cos(twist_ang),
        )).normalized()
        axis_w_l = fan_nrm_l.cross(axis_l).normalized()

        length = pose.tail_len * (1.0 - (0.13 if is_wide else 0.19) * (abs(t) ** 1.48))
        width = 0.088 if is_wide else 0.070
        root_l = root_center_l + Vector((t * (0.048 if is_wide else 0.040), -d_layer, -0.004 * abs(t)))

        add_feather_blade(
            bm,
            root=rig.m_torso @ root_l,
            axis_len=(rig.r_torso @ axis_l).normalized(),
            axis_width=(rig.r_torso @ axis_w_l).normalized(),
            length=length,
            width=width,
            thickness=0.010,
            arch=0.009,
            tip_taper=0.34,
            split_u=0.48 if is_wide else 0.46,
            mat_base=0,
            mat_tip=1,
            n_len=4,
            pointed=False,
        )

    for i in range(7):
        t = (i / 6.0) * 2.0 - 1.0
        fan_ang = math.radians(t * (max_fan_deg * 0.82))
        pitch = math.radians(pitch_back_deg + 3.0)
        axis_l = Vector((
            math.sin(fan_ang) * 0.76,
            -math.sin(pitch) * math.cos(fan_ang * 0.8),
            -math.cos(pitch) * math.cos(fan_ang * 0.35),
        )).normalized()
        twist_ang = math.radians(t * (12.0 if is_wide else 32.0))
        fan_nrm_l = Vector((
            math.sin(twist_ang) * 0.85,
            -math.cos(pitch) * math.cos(twist_ang),
            math.sin(pitch) * math.cos(twist_ang),
        )).normalized()
        axis_w_l = fan_nrm_l.cross(axis_l).normalized()
        root_l = root_center_l + Vector((t * 0.046, -0.022 - (1.0 - abs(t)) * 0.008, 0.045))
        add_shingle_feather(
            bm,
            root=rig.m_torso @ root_l,
            axis_len=(rig.r_torso @ axis_l).normalized(),
            axis_width=(rig.r_torso @ axis_w_l).normalized(),
            out_normal=(rig.r_torso @ fan_nrm_l).normalized(),
            length=0.175 * (1.0 - 0.14 * abs(t)),
            width=0.068,
            thickness=0.009,
            arch=0.007,
            mat_idx=2,
            rounded=False,
        )

    return link_mesh_obj(f"Hawk_Tail_{pose.name}", bm, col, mats, smooth=True)


def build_folded_wings(col: bpy.types.Collection, pal: dict[str, bpy.types.Material], rig: SpineRig):
    """Build exact v7 shingled folded wings riding smoothly on the torso frame."""
    pose = rig.pose
    bm = bmesh.new()
    mats = [pal["wing_shoulder"], pal["wing_mid"], pal["body_warm"], pal["body_brown"], pal["wing_primary"]]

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

    for sgn in (-1, 1):
        # Optional subtle shoulder/mantle lift during bow
        sh_piv = Vector((sgn * 0.14, 0.0, 0.62))
        m_wing = (
            rig.m_torso
            @ Matrix.Translation(sh_piv)
            @ Matrix.Rotation(math.radians(sgn * pose.wing_mantle_lift), 4, "Y")
            @ Matrix.Translation(-sh_piv)
        )
        r_wing = m_wing.to_3x3()

        def eval_w(u: float, ang: float, extra_r: float = 0.0) -> tuple[Vector, Vector]:
            xc, yc, zc, rx, ryf, ryb = interp_catmull(wing_profile, u)
            ym = yc + 0.5 * (ryf - ryb)
            ry = 0.5 * (ryf + ryb)
            ca, sa = math.cos(ang), math.sin(ang)
            x_scale = 0.55 if ca < 0 else 1.0
            p_l = Vector((sgn * (xc + (rx * x_scale + extra_r) * ca), ym + (ry + extra_r) * sa, zc))
            n_l = Vector((sgn * ca / max(rx, 0.01), sa / max(ry, 0.01), 0.18 * (1.0 - u))).normalized()
            return m_wing @ p_l, (r_wing @ n_l).normalized()

        rings = []
        for i in range(12):
            u = i / 11.0
            rings.append([eval_w(u, 2.0 * math.pi * j / 12, extra_r=-0.004)[0] for j in range(12)])
        add_tube_loft(bm, rings, cap_start=True, cap_end=True, mat_fn=lambda *_: 2)

        wing_tiers = [
            (0.09, -82, 74, 6, 0.088, 0.054, True,  (0, 0)),
            (0.18, -88, 82, 7, 0.104, 0.056, True,  (0, 1)),
            (0.30, -90, 86, 8, 0.118, 0.056, True,  (1, 0)),
            (0.42, -92, 86, 8, 0.132, 0.058, True,  (1, 2)),
            (0.55, -90, 82, 8, 0.150, 0.058, False, (2, 1)),
            (0.68, -86, 72, 7, 0.182, 0.056, False, (2, 3)),
            (0.80, -80, 58, 6, 0.212, 0.054, False, (3, 4)),
        ]
        for ti, (u_b, a0, a1, nf, flen, fw, is_rnd, mpair) in enumerate(wing_tiers):
            for k in range(nf):
                frac = k / max(nf - 1, 1)
                ang = math.radians(a0 + frac * (a1 - a0))
                u_j = u_b + 0.015 * ((k + ti) % 2 - 0.5)
                pt, nrm = eval_w(u_j, ang, extra_r=0.002)
                pt_dn, _ = eval_w(min(1.0, u_j + 0.20), ang, extra_r=0.002)
                pt_l, _ = eval_w(u_j, ang - 0.12)
                pt_r, _ = eval_w(u_j, ang + 0.12)
                slope = (pt_dn - pt).normalized()
                w_dir = (pt_r - pt_l).normalized()
                axis_len = (slope + nrm * 0.08 + (r_wing @ Vector((0.0, -0.10 * u_b, 0.0)))).normalized()
                midx = mpair[0] if (k + ti) % 2 == 0 else mpair[1]
                add_shingle_feather(
                    bm, root=pt - nrm * 0.007, axis_len=axis_len, axis_width=w_dir, out_normal=nrm,
                    length=flen * (0.90 + 0.12 * math.sin(frac * math.pi)), width=fw,
                    thickness=0.007, arch=0.004, mat_idx=midx, rounded=is_rnd,
                )

        for k in range(5):
            frac = k / 4.0
            root_l = Vector((sgn * (0.140 + 0.036 * frac), -0.148 + 0.108 * frac, 0.365 + 0.032 * frac))
            axis_l = Vector((-sgn * (0.14 + 0.06 * frac), -0.39 - 0.04 * (1.0 - frac), -0.90)).normalized()
            w_l = Vector((sgn * 0.18, 0.92, -0.26)).normalized()
            add_feather_blade(
                bm, root=m_wing @ root_l, axis_len=(r_wing @ axis_l).normalized(),
                axis_width=(r_wing @ w_l).normalized(),
                length=0.242 + 0.026 * (1.0 - abs(frac - 0.45)), width=0.050,
                thickness=0.008, arch=0.005 * sgn, mat_base=4, mat_tip=4, n_len=3, pointed=True,
            )

    return link_mesh_obj(f"Hawk_FoldedWings_{pose.name}", bm, col, mats, smooth=True)


def build_articulated_open_wings(col: bpy.types.Collection, pal: dict[str, bpy.types.Material], rig: SpineRig):
    """Build 3-joint articulated open/flapping/unfolding eagle wings with exact v7 plumage & aerodynamics."""
    pose = rig.pose
    bm = bmesh.new()
    # 0=wing_shoulder, 1=wing_mid, 2=body_warm, 3=body_brown, 4=wing_primary
    mats = [pal["wing_shoulder"], pal["wing_mid"], pal["body_warm"], pal["body_brown"], pal["wing_primary"]]

    def seg_dir(sgn: float, elev_deg: float, sweep_deg: float) -> Vector:
        er = math.radians(elev_deg)
        sr = math.radians(sweep_deg)
        return Vector((
            sgn * math.cos(er) * math.cos(sr),
            math.cos(er) * math.sin(sr),
            math.sin(er),
        )).normalized()

    ext = pose.wing_extend
    fc = pose.flight_chord  # 0 = perched display spread, 1 = horizontal aerodynamic flight

    for sgn in (-1, 1):
        # Root shoulder anchored seamlessly inside the posed torso shoulder!
        p_sh = rig.m_torso @ Vector((sgn * 0.120, -0.005, 0.592))
        d1 = seg_dir(sgn, pose.sh_elev, pose.sh_sweep)
        d2 = seg_dir(sgn, pose.el_elev, pose.el_sweep)
        d3 = seg_dir(sgn, pose.wr_elev, pose.wr_sweep)

        # Segment lengths calibrated so at full extension + 9 primaries, wingspan == 2.30 m!
        l1 = 0.255 * ext
        l2 = 0.285 * ext
        l3 = 0.225 * ext

        p_el = p_sh + d1 * l1
        p_wr = p_el + d2 * l2
        p_hd = p_wr + d3 * l3

        spar_ctrl = [
            (0.00, p_sh.x, p_sh.y, p_sh.z),
            (0.18, (p_sh.lerp(p_el, 0.55)).x, (p_sh.lerp(p_el, 0.55)).y, (p_sh.lerp(p_el, 0.55)).z),
            (0.36, p_el.x, p_el.y, p_el.z),
            (0.55, (p_el.lerp(p_wr, 0.55)).x, (p_el.lerp(p_wr, 0.55)).y, (p_el.lerp(p_wr, 0.55)).z),
            (0.74, p_wr.x, p_wr.y, p_wr.z),
            (1.00, p_hd.x, p_hd.y, p_hd.z),
        ]

        def spar_at(s: float) -> Vector:
            x, y, z = interp_catmull(spar_ctrl, s)
            return Vector((x, y, z))

        def spar_tan(s: float) -> Vector:
            p0 = spar_at(max(0.0, s - 0.03))
            p1 = spar_at(min(1.0, s + 0.03))
            return (p1 - p0).normalized()

        # Trailing chord direction:
        #   - perched spread (fc=0): hangs steeply down & slightly back (0, -0.22, -0.97)
        #   - horizontal flight (fc=1): streams horizontally backward with ~12 deg angle of attack (0, -0.97, -0.22)
        trail_base = Vector((0.0, -0.20, -0.98)).lerp(Vector((0.0, -0.97, -0.24)), fc).normalized()

        def wing_frame(s: float) -> tuple[Vector, Vector, Vector]:
            """Return (span_dir, trail_dir, dorsal_normal) along the wing spar.

            Guarantees trail_dir always streams outward/backward (never turning inward across the chest/chin
            during steep wrist-fold upstrokes!).
            """
            tan = spar_tan(s)
            # Project trail_base perpendicular to span tangent
            tr = trail_base - tan * trail_base.dot(tan)
            if tr.length < 1e-4:
                tr = Vector((0, -1, 0))
            tr.normalize()
            # Never allow trailing chord to point inward toward body centerline (-sgn X)
            if tr.x * sgn < -0.10:
                tr = Vector((sgn * -0.10, tr.y, tr.z))
                tr = (tr - tan * tr.dot(tan)).normalized()
            # Dorsal normal points UP/BACK in flight (and forward/up on display spread)
            dorsal = (tr.cross(tan) if sgn > 0 else tan.cross(tr)).normalized()
            return tan, tr, dorsal

        # 1. Slim internal wing leading-edge patagium core (tucked completely inside shingled coverts!)
        n_s = 11
        rings = []
        for i in range(n_s):
            s = i / (n_s - 1)
            p = spar_at(s)
            _, tr, dors = wing_frame(s)
            thick = 0.022 * (1.0 - 0.72 * s)
            chord = 0.056 * (1.0 - 0.62 * s)
            rings.append([
                p + tr * (chord * (0.58 + 0.52 * math.cos(2.0 * math.pi * j / 8)))
                  + dors * (thick * math.sin(2.0 * math.pi * j / 8))
                for j in range(8)
            ])
        add_tube_loft(bm, rings, cap_start=True, cap_end=True, mat_fn=lambda *_: 1)

        # 1b. Scapular shoulder-bridge feathers seamlessly joining torso mantle to inner wing root!
        tan0, tr0, dors0 = wing_frame(0.05)
        for k in range(5):
            frac = k / 4.0
            sh_root = p_sh + rig.r_torso @ Vector((-sgn * 0.025, 0.032 - 0.056 * frac, 0.036 - 0.022 * frac))
            axis_sc = (tr0 * (0.68 + 0.14 * frac) + tan0 * (0.55 - 0.12 * frac) - dors0 * 0.06).normalized()
            w_sc = dors0.cross(axis_sc).normalized()
            add_shingle_feather(
                bm, root=sh_root, axis_len=axis_sc, axis_width=w_sc, out_normal=dors0,
                length=0.145 + 0.030 * frac, width=0.066, thickness=0.008, arch=0.006,
                mat_idx=0 if k < 2 else 1, rounded=True,
            )

        # 2. 4 Lush Overlapping Shingled Covert Rows wrapping completely over leading edge & dorsal wing
        #    plus 1 ventral leading-edge covert row so underside of leading edge is feathered too!
        covert_rows = [
            # (n_cov, s0, s1, dors_base, dors_taper, tr_off, flen, fw, mpair, ventral)
            (14, 0.00, 0.84,  0.021, 0.68, -0.010, 0.102, 0.064, (0, 0), False),  # Leading-edge marginal coverts!
            (14, 0.02, 0.86,  0.018, 0.66,  0.010, 0.145, 0.072, (0, 1), False),  # Upper lesser coverts
            (14, 0.03, 0.89,  0.010, 0.62,  0.032, 0.215, 0.076, (1, 2), False),  # Median coverts
            (14, 0.04, 0.92,  0.002, 0.58,  0.054, 0.282, 0.078, (2, 3), False),  # Greater coverts
            (11, 0.02, 0.82, -0.020, 0.68, -0.004, 0.120, 0.068, (1, 2), True),   # Ventral under-wing leading coverts
        ]
        # Reduce forward primary fan during feathered upstroke (curl < 0) so tips trail cleanly instead of poking forward!
        upstroke_damp = 1.0 if pose.primary_curl >= 0.0 else max(0.0, 1.0 + pose.primary_curl * 18.0)
        for ri, (n_cov, s0, s1, dors_b, dors_tp, tr_off, flen, fw, mpair, is_vent) in enumerate(covert_rows):
            for k in range(n_cov):
                u_k = k / (n_cov - 1)
                s = s0 + (s1 - s0) * u_k
                tan, tr, dors = wing_frame(s)
                d_off = dors_b * (1.0 - dors_tp * s)
                root = spar_at(s) + dors * d_off + tr * tr_off
                fan_rad = math.radians((38.0 if ri == 0 else 48.0) * (u_k ** 1.45))
                axis_len = (tr * math.cos(fan_rad) + tan * math.sin(fan_rad)).normalized()
                out_n = (-dors if is_vent else dors)
                w_dir = out_n.cross(axis_len).normalized()
                wrist_taper = 1.0 - 0.38 * max(0.0, (u_k - 0.66) / 0.34)
                flen_k = flen * (0.82 + 0.24 * math.sin(u_k * math.pi)) * wrist_taper * (0.76 + 0.24 * ext)
                fw_k = fw * (0.86 + 0.14 * math.sin(u_k * math.pi)) * (1.0 - 0.28 * max(0.0, (u_k - 0.70) / 0.30))
                m_k = mpair[0] if (k + ri) % 2 == 0 else mpair[1]
                if u_k > 0.84:
                    m_k = min(3, m_k + 1)
                add_shingle_feather(
                    bm, root=root, axis_len=axis_len, axis_width=w_dir, out_normal=out_n,
                    length=flen_k, width=fw_k, thickness=0.0075, arch=0.0055,
                    mat_idx=m_k, rounded=(u_k <= 0.80),
                )

        # 3. Seamless 19-Feather Flight Fan (10 broad secondaries -> 9 sweeping slotted primaries!)
        n_flight = 19
        max_prim_fan = 62.0 + 24.0 * upstroke_damp  # 86 deg on power downstroke, 62 deg trailing cleanly on upstroke!
        for k in range(n_flight):
            u_k = k / (n_flight - 1)
            s = (0.04 + 0.64 * (u_k / 0.55)) if u_k < 0.55 else (0.68 + 0.31 * ((u_k - 0.55) / 0.45))
            tan, tr, dors = wing_frame(s)
            root = spar_at(s) + tr * 0.045 - dors * 0.005

            if u_k < 0.52:
                fan_deg = 20.0 * ((u_k / 0.52) ** 1.3)
                flen = (0.340 + 0.060 * math.sin((u_k / 0.52) * math.pi * 0.85)) * (0.78 + 0.22 * ext)
                fw = 0.082
                is_pt = False
                curl = pose.primary_curl * 0.20
                midx = 3 if k % 2 == 0 else 2
            else:
                p_t = (u_k - 0.52) / 0.48  # 0..1 across 9 primaries
                fan_deg = 20.0 + max_prim_fan * (p_t ** 1.05)
                flen = (0.395 + 0.065 * math.sin(p_t * math.pi) - 0.110 * (p_t ** 2.2)) * (0.72 + 0.28 * ext)
                fw = 0.070 - 0.035 * (p_t ** 0.85)
                is_pt = p_t > 0.18
                curl = pose.primary_curl * (0.60 + 0.85 * p_t)
                midx = 4 if p_t > 0.22 else 3

            fr = math.radians(fan_deg)
            axis_len = (tr * math.cos(fr) + tan * math.sin(fr)).normalized()
            w_dir = dors.cross(axis_len).normalized()
            # Primary aero-flex curls along dorsal UP in flight (or world +Z in perched spread!)
            curl_vec = dors.lerp(Vector((0.0, 0.05, 1.0)), 1.0 - fc * 0.55).normalized()

            add_feather_blade(
                bm, root=root, axis_len=axis_len, axis_width=w_dir,
                length=flen, width=fw, thickness=0.008, arch=0.008,
                tip_curl=curl, curl_dir=curl_vec,
                tip_taper=0.22 if not is_pt else 0.12,
                mat_base=midx, mat_tip=4 if u_k > 0.55 else midx,
                n_len=4 if u_k >= 0.52 else 3, pointed=is_pt,
            )

    return link_mesh_obj(f"Hawk_OpenWings_{pose.name}", bm, col, mats, smooth=True)


# ---------------------------------------------------------------------------
# Pose Catalog (Bow, Spread, Take-Off, 8-Pose Wing-Flap Cycle, Landing Flare)
# ---------------------------------------------------------------------------

def build_pose_catalog() -> list[HawkPose]:
    poses: list[HawkPose] = []

    # 0. Reference perched pose (for previews & comparison — matches approved hawk.glb!)
    poses.append(HawkPose(name="perched", ground_feet=True))

    # 1. Regal Royal Bow (Scene 5 shot 5.5: bow1..bow5, feet & rings locked at Y=0!)
    for step in range(1, 6):
        s = step / 5.0
        e = s * s * (3.0 - 2.0 * s)  # smooth ease curve
        poses.append(HawkPose(
            name=f"bow{step}",
            torso_pitch=21.0 * e,
            neck_pitch=27.0 * e,
            hip_shift_y=0.018 * e,
            hip_shift_z=-0.018 * e,
            leg_mode="grounded",
            tail_spread=26.0 + 4.0 * e,
            tail_pitch_rel=45.0 + 16.0 * e,
            wing_mode="folded",
            wing_mantle_lift=3.0 * math.sin(s * math.pi),
            ground_feet=True,
        ))

    # 2. Perched Open-Wing Spread (full 2.30 m wingspan, grounded on perch!)
    poses.append(HawkPose(
        name="hawk_spread",
        torso_pitch=10.0,
        neck_pitch=-8.0,
        hip_shift_z=-0.010,
        leg_mode="grounded",
        tail_spread=50.0,
        tail_pitch_rel=26.0,
        tail_len=0.355,
        wing_mode="open",
        sh_elev=8.0, sh_sweep=4.0,
        el_elev=22.0, el_sweep=6.0,
        wr_elev=32.0, wr_sweep=2.0,
        flight_chord=0.10,
        wing_extend=1.0,
        primary_curl=0.065,
        ground_feet=True,
        target_wingspan=2.30,
    ))

    # 3. Take-Off Sequence (Shot 6.10: arched crouch on pole -> explosive push-off -> launch -> climb into flap1!)
    poses.extend([
        # takeoff1: Deep predatory crouch/coil on pole, wrists lifting high & arched off flanks ready to spring!
        HawkPose(
            name="takeoff1",
            torso_pitch=34.0,
            neck_pitch=-28.0,
            hip_shift_y=0.045,
            hip_shift_z=-0.062,
            leg_mode="grounded",
            tail_spread=40.0,
            tail_pitch_rel=56.0,
            wing_mode="open",
            sh_elev=32.0, sh_sweep=-10.0,
            el_elev=36.0, el_sweep=-22.0,
            wr_elev=-4.0, wr_sweep=-34.0,
            flight_chord=0.18,
            wing_extend=0.70,
            primary_curl=-0.010,
            ground_feet=True,
        ),
        # takeoff2: Explosive leg push-off from pole, giant high-V wing throw preparing first power stroke!
        HawkPose(
            name="takeoff2",
            torso_pitch=44.0,
            neck_pitch=-38.0,
            hip_shift_y=0.070,
            hip_shift_z=0.055,
            leg_mode="pushoff",
            leg_pitch=24.0,
            tail_spread=48.0,
            tail_pitch_rel=44.0,
            tail_len=0.360,
            wing_mode="open",
            sh_elev=42.0, sh_sweep=0.0,
            el_elev=50.0, el_sweep=4.0,
            wr_elev=48.0, wr_sweep=2.0,
            flight_chord=0.65,
            wing_extend=0.96,
            primary_curl=0.025,
            ground_feet=False,
        ),
        # takeoff3: Airborne launch — giant first mid-downstroke sweeping forward with full 2.30 m power!
        HawkPose(
            name="takeoff3",
            torso_pitch=50.0,
            neck_pitch=-44.0,
            hip_shift_y=0.030,
            hip_shift_z=0.080,
            leg_mode="pushoff",
            leg_pitch=38.0,
            tail_spread=46.0,
            tail_pitch_rel=42.0,
            tail_len=0.360,
            wing_mode="open",
            sh_elev=6.0, sh_sweep=14.0,
            el_elev=4.0, el_sweep=18.0,
            wr_elev=4.0, wr_sweep=16.0,
            flight_chord=0.80,
            wing_extend=1.0,
            primary_curl=0.075,
            ground_feet=False,
            target_wingspan=2.30,
        ),
        # takeoff4: Deep climb downstroke bottom — maximum upward thrust, legs pulling back under belly
        HawkPose(
            name="takeoff4",
            torso_pitch=55.0,
            neck_pitch=-49.0,
            hip_shift_y=0.010,
            hip_shift_z=0.095,
            leg_mode="tucked",
            leg_pitch=52.0,
            tail_spread=42.0,
            tail_pitch_rel=38.0,
            tail_len=0.355,
            wing_mode="open",
            sh_elev=-34.0, sh_sweep=16.0,
            el_elev=-44.0, el_sweep=18.0,
            wr_elev=-44.0, wr_sweep=12.0,
            flight_chord=0.88,
            wing_extend=0.98,
            primary_curl=0.070,
            ground_feet=False,
        ),
        # takeoff5: First climbing feathered wrist-fold upstroke (elbow lifts, hand feathers backward!)
        HawkPose(
            name="takeoff5",
            torso_pitch=56.0,
            neck_pitch=-50.0,
            hip_shift_z=0.045,
            leg_mode="tucked",
            leg_pitch=58.0,
            tail_spread=38.0,
            tail_pitch_rel=36.0,
            tail_len=0.355,
            wing_mode="open",
            sh_elev=22.0, sh_sweep=-4.0,
            el_elev=14.0, el_sweep=-8.0,
            wr_elev=-12.0, wr_sweep=-24.0,
            flight_chord=0.95,
            wing_extend=0.86,
            primary_curl=-0.028,
            ground_feet=False,
        ),
        # takeoff6: Climbing high wing-open — seamless handoff directly into flap1!
        HawkPose(
            name="takeoff6",
            torso_pitch=56.0,
            neck_pitch=-50.0,
            hip_shift_z=0.005,
            leg_mode="tucked",
            leg_pitch=60.0,
            tail_spread=38.0,
            tail_pitch_rel=35.0,
            tail_len=0.355,
            wing_mode="open",
            sh_elev=36.0, sh_sweep=-2.0,
            el_elev=34.0, el_sweep=-4.0,
            wr_elev=26.0, wr_sweep=-8.0,
            flight_chord=0.98,
            wing_extend=0.95,
            primary_curl=0.010,
            ground_feet=False,
        ),
    ])

    # 4. Seamless 8-Pose Heavy Eagle Wing-Flap Cycle (flap1..flap8)
    # Asymmetric figure-8 avian stroke: heavy extended downstroke (1->5) + clean wrist-fold feathered upstroke (6->8->1)
    flap_specs = [
        # (idx, bob_z, sh_e, sh_s, el_e, el_s, wr_e, wr_s, ext, curl, t_pitch)
        (1, -0.022,  40.0,   4.0,  46.0,   6.0,  44.0,   2.0, 0.98,  0.025, 56.0),  # Top peak: full high V
        (2, -0.008,  18.0,  10.0,  20.0,  14.0,  22.0,  12.0, 1.00,  0.055, 55.0),  # Upper downstroke bite
        (3,  0.014,  -4.0,  14.0,  -2.0,  16.0,   2.0,  14.0, 1.00,  0.080, 54.0),  # Mid downstroke: peak 2.30 m thrust!
        (4,  0.030, -24.0,  14.0, -32.0,  16.0, -30.0,  12.0, 0.99,  0.075, 55.0),  # Lower downstroke push
        (5,  0.028, -36.0,  10.0, -44.0,  10.0, -42.0,   4.0, 0.97,  0.055, 56.0),  # Bottom follow-through
        (6,  0.012,   4.0,  -2.0, -10.0,  -4.0, -30.0, -24.0, 0.85, -0.028, 57.0),  # Early upstroke: shoulder pulls UP, hand trails down/back
        (7, -0.010,  26.0,  -4.0,  14.0,  -8.0, -10.0, -24.0, 0.86, -0.032, 57.0),  # Mid upstroke: elbow high, feathered wrist recovery
        (8, -0.020,  38.0,  -2.0,  34.0,  -4.0,  24.0,  -8.0, 0.94,  0.005, 56.0),  # Late upstroke: unfurling cleanly into flap1
    ]
    for idx, bob_z, se, ss, ee, es, we, ws, ext, curl, tp in flap_specs:
        poses.append(HawkPose(
            name=f"flap{idx}",
            torso_pitch=tp,
            neck_pitch=-(tp - 6.0),
            hip_shift_z=bob_z,
            leg_mode="tucked",
            leg_pitch=60.0,
            tail_spread=38.0,
            tail_pitch_rel=35.0,
            tail_len=0.355,
            wing_mode="open",
            sh_elev=se, sh_sweep=ss,
            el_elev=ee, el_sweep=es,
            wr_elev=we, wr_sweep=ws,
            flight_chord=1.0,
            wing_extend=ext,
            primary_curl=curl,
            ground_feet=False,
            target_wingspan=2.30 if idx == 3 else None,
        ))

    # 5. 3-Step Smooth Landing Flare & Touchdown Wing-Fold (Shot 6.10 ending on high pole -> back to hawk.glb!)
    poses.extend([
        # land1: Approach pitch-up flare — torso rising halfway (32 deg), tail dropping as airbrake, wings sweeping wide!
        HawkPose(
            name="land1",
            torso_pitch=32.0,
            neck_pitch=-26.0,
            hip_shift_z=0.055,
            leg_mode="flare",
            leg_pitch=-16.0,
            tail_spread=52.0,
            tail_pitch_rel=24.0,
            tail_len=0.360,
            wing_mode="open",
            sh_elev=26.0, sh_sweep=14.0,
            el_elev=30.0, el_sweep=20.0,
            wr_elev=28.0, wr_sweep=16.0,
            flight_chord=0.45,
            wing_extend=0.98,
            primary_curl=0.045,
            ground_feet=False,
        ),
        # land2: Full upright braking flare right over pole — wings cupped forward, talons thrust forward to grab perch!
        HawkPose(
            name="land2",
            torso_pitch=8.0,
            neck_pitch=-6.0,
            hip_shift_z=0.040,
            leg_mode="flare",
            leg_pitch=-28.0,
            tail_spread=54.0,
            tail_pitch_rel=16.0,
            tail_len=0.360,
            wing_mode="open",
            sh_elev=18.0, sh_sweep=20.0,
            el_elev=24.0, el_sweep=26.0,
            wr_elev=26.0, wr_sweep=20.0,
            flight_chord=0.14,
            wing_extend=0.96,
            primary_curl=0.055,
            ground_feet=False,
        ),
        # land3: Talons locked on high pole at Y=0, wings arched high and half-folding cleanly back onto flanks
        HawkPose(
            name="land3",
            torso_pitch=10.0,
            neck_pitch=-8.0,
            hip_shift_z=-0.018,
            leg_mode="grounded",
            tail_spread=34.0,
            tail_pitch_rel=40.0,
            wing_mode="open",
            sh_elev=24.0, sh_sweep=-14.0,
            el_elev=16.0, el_sweep=-30.0,
            wr_elev=-22.0, wr_sweep=-42.0,
            flight_chord=0.14,
            wing_extend=0.58,
            primary_curl=-0.010,
            ground_feet=True,
        ),
    ])

    return poses


# ---------------------------------------------------------------------------
# Build, Verify, Export & Render Moving Previews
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


def build_pose_scene(
    pose: HawkPose,
    pal: dict[str, bpy.types.Material],
) -> tuple[bpy.types.Scene, list[bpy.types.Object], Vector, Vector, int]:
    scene = bpy.data.scenes.new(f"Pose_{pose.name}")
    bpy.context.window.scene = scene
    col = bpy.data.collections.new(f"Hawk_{pose.name}")
    scene.collection.children.link(col)

    rig = SpineRig(pose)
    objs: list[bpy.types.Object] = []
    objs.append(build_body_core(col, pal, rig))
    objs.extend(build_body_plumage_and_streaks(col, pal, rig))
    objs.extend(build_face(col, pal, rig))
    objs.extend(build_legs_and_feet(col, pal, rig))
    objs.append(build_tail(col, pal, rig))
    if pose.wing_mode == "folded":
        objs.append(build_folded_wings(col, pal, rig))
    else:
        objs.append(build_articulated_open_wings(col, pal, rig))

    bpy.context.view_layer.update()
    lo, hi = world_bbox(objs)

    if pose.target_wingspan is not None:
        span = hi.x - lo.x
        if span > 1e-4 and abs(span - pose.target_wingspan) > 0.005:
            wing_obj = next((o for o in objs if "OpenWings" in o.name), None)
            if wing_obj is not None:
                sx = pose.target_wingspan / span
                for v in wing_obj.data.vertices:
                    v.co.x *= sx
                wing_obj.data.update()
                bpy.context.view_layer.update()
                lo, hi = world_bbox(objs)

    if pose.ground_feet:
        # Lock exact foot contact at Z=0.000 (feet & talons sit right on top of the perch pole!)
        feet_obj = next((o for o in objs if "Hawk_Feet_" in o.name), None)
        f_lo, _ = world_bbox([feet_obj] if feet_obj else objs)
        dz = -f_lo.z
        if abs(dz) > 1e-6:
            for o in objs:
                if o.type == "MESH":
                    for v in o.data.vertices:
                        v.co.z += dz
                    o.data.update()
        bpy.context.view_layer.update()
        lo, hi = world_bbox(objs)

    tris = count_triangles(objs)
    return scene, objs, lo, hi, tris


def export_glb(scene: bpy.types.Scene, objs: list[bpy.types.Object], out_path: Path) -> None:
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


def setup_preview_scene(samples: int = 24) -> tuple[bpy.types.Scene, bpy.types.Object]:
    """Create a clean Cycles preview scene matching our Standard #6b7280 studio lighting."""
    scene = bpy.data.scenes.new("PreviewStage")
    bpy.context.window.scene = scene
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

    world = bpy.data.worlds.new("PreviewWorld")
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

    add_sun("PrevKeySun", Vector((1.0, 1.0, 1.414)), energy=2.8, angle_deg=3.0, color=(1.0, 0.98, 0.95))
    add_sun("PrevFillR", Vector((-1.0, 0.85, 0.70)), energy=0.90, angle_deg=38.0, color=(0.95, 0.97, 1.0))
    add_sun("PrevFillB", Vector((-0.3, -1.0, 0.80)), energy=0.60, angle_deg=45.0, color=(0.98, 0.96, 0.94))

    cdata = bpy.data.cameras.new("PreviewCam")
    cam = bpy.data.objects.new("PreviewCam", cdata)
    scene.collection.objects.link(cam)
    scene.camera = cam
    return scene, cam


def add_perch_pole(col: bpy.types.Collection, pal: dict[str, bpy.types.Material], base_pos: Vector, height: float, name: str):
    """Simple wooden T-perch for preview clarity (never exported to any GLB!)."""
    bm = bmesh.new()
    # Vertical post up to base_pos.z - 0.035, horizontal crossbar top at base_pos.z
    post_m = Matrix.Translation(Vector((base_pos.x, base_pos.y, base_pos.z - 0.5 * height - 0.03)))
    bmesh.ops.create_cone(bm, cap_ends=True, segments=14, radius1=0.036, radius2=0.032, depth=height, matrix=post_m)
    bar_m = (
        Matrix.Translation(Vector((base_pos.x, base_pos.y, base_pos.z - 0.025)))
        @ Matrix.Rotation(math.pi * 0.5, 4, "Y")
    )
    bmesh.ops.create_cone(bm, cap_ends=True, segments=14, radius1=0.026, radius2=0.026, depth=0.52, matrix=bar_m)
    return link_mesh_obj(name, bm, col, [pal["perch_wood"]], smooth=True)


def point_camera(cam: bpy.types.Object, pos: Vector, target: Vector) -> None:
    cam.location = pos
    direction = (target - pos).normalized()
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def encode_mp4(frames_dir: Path, out_mp4: Path, fps: int = 24) -> None:
    ffmpeg = shutil.which("ffmpeg") or "/Users/liorzar/.local/bin/ffmpeg"
    subprocess.run(
        [
            ffmpeg, "-y", "-framerate", str(fps),
            "-i", str(frames_dir / "f_%04d.png"),
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", "-movflags", "+faststart",
            str(out_mp4),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )


def render_moving_previews(
    pose_objs_map: dict[str, list[bpy.types.Object]],
    pal: dict[str, bpy.types.Material],
    out_dir: Path,
    samples: int,
) -> None:
    """Render 3 smooth 24fps moving preview MP4s + 1 multi-pose contact sheet."""
    prev_scene, cam = setup_preview_scene(samples=samples)
    bpy.context.window.scene = prev_scene

    # Instance each pose into a parent Empty in PreviewStage so we can switch & move cleanly without duplicating mesh data!
    pose_roots: dict[str, bpy.types.Object] = {}
    for pname, src_objs in pose_objs_map.items():
        empty = bpy.data.objects.new(f"Root_{pname}", None)
        prev_scene.collection.objects.link(empty)
        for src in src_objs:
            dup = bpy.data.objects.new(f"Inst_{pname}_{src.name}", src.data)
            if hasattr(dup, "visible_shadow") and hasattr(src, "visible_shadow"):
                dup.visible_shadow = src.visible_shadow
            dup.parent = empty
            prev_scene.collection.objects.link(dup)
        pose_roots[pname] = empty

    def show_only(active_name: str, loc: Vector = Vector((0, 0, 0)), rot_z: float = 0.0) -> None:
        for pname, root in pose_roots.items():
            vis = (pname == active_name)
            root.hide_render = not vis
            root.hide_viewport = not vis
            for ch in root.children:
                ch.hide_render = not vis
                ch.hide_viewport = not vis
            if vis:
                root.location = loc
                root.rotation_euler = (0.0, 0.0, rot_z)

    tmp_root = out_dir / "_tmp_frames"
    if tmp_root.exists():
        shutil.rmtree(tmp_root)

    # ------------------------------------------------------------------
    # Preview 1: Scene 5 Royal Bow (24 fps, 2 cycles, perched on T-pole!)
    # Mirrors Scene 5 shot 5.5 timing (~2 frames per bow step, hold bow5)
    # ------------------------------------------------------------------
    pole_col = bpy.data.collections.new("PreviewProps")
    prev_scene.collection.children.link(pole_col)
    pole_bow = add_perch_pole(pole_col, pal, Vector((0, 0, 0)), 1.05, "Perch_Bow")

    bow_seq = (
        ["perched"] * 6
        + ["bow1"] * 2 + ["bow2"] * 2 + ["bow3"] * 2 + ["bow4"] * 2 + ["bow5"] * 10
        + ["bow4"] * 2 + ["bow3"] * 2 + ["bow2"] * 2 + ["bow1"] * 2
        + ["perched"] * 8
    )
    # Render unique poses once & symlink/copy frames -> blazing fast AND pixel-consistent!
    prev_scene.render.resolution_x = 960
    prev_scene.render.resolution_y = 720
    cam.data.type = "PERSP"
    cam.data.lens = 55.0
    point_camera(cam, Vector((1.25, 1.75, 0.55)), Vector((0.0, 0.04, 0.44)))

    bow_dir = tmp_root / "bow"
    bow_dir.mkdir(parents=True, exist_ok=True)
    unique_bow_cache: dict[str, Path] = {}
    for pname in sorted(set(bow_seq)):
        show_only(pname)
        p = bow_dir / f"cache_{pname}.png"
        prev_scene.render.filepath = str(p)
        bpy.ops.render.render(write_still=True)
        unique_bow_cache[pname] = p
    for fi, pname in enumerate(bow_seq * 2, start=1):
        shutil.copyfile(unique_bow_cache[pname], bow_dir / f"f_{fi:04d}.png")
    encode_mp4(bow_dir, out_dir / "preview_bow.mp4", fps=24)
    print(f"[preview] preview_bow.mp4 ({len(bow_seq) * 2} frames @ 24fps)", flush=True)

    # Hide bow perch for flight loop preview
    pole_bow.hide_render = True

    # ------------------------------------------------------------------
    # Preview 2: Heavy Eagle Wing-Flap Cycle (4 continuous loops @ 24 fps, 2 frames per pose = 16f/beat = 0.67s/beat)
    # ------------------------------------------------------------------
    flap_dir = tmp_root / "flap"
    flap_dir.mkdir(parents=True, exist_ok=True)
    prev_scene.render.resolution_x = 1280
    prev_scene.render.resolution_y = 720
    cam.data.type = "PERSP"
    cam.data.lens = 45.0
    # 3/4 side-front airborne angle showing wingspan, figure-8 wrist fold, tail, and both gold/silver leg rings!
    point_camera(cam, Vector((2.65, 2.25, 0.95)), Vector((0.0, -0.05, 0.52)))

    flap_cycle = [f"flap{i}" for i in range(1, 9)]
    flap_cache: dict[str, Path] = {}
    for pname in flap_cycle:
        show_only(pname)
        p = flap_dir / f"cache_{pname}.png"
        prev_scene.render.filepath = str(p)
        bpy.ops.render.render(write_still=True)
        flap_cache[pname] = p
    # 4 smooth loops (2 frames per pose = 64 frames = 2.67 s @ 24 fps)
    fi = 1
    for _loop in range(4):
        for pname in flap_cycle:
            for _rep in range(2):
                shutil.copyfile(flap_cache[pname], flap_dir / f"f_{fi:04d}.png")
                fi += 1
    encode_mp4(flap_dir, out_dir / "preview_flap.mp4", fps=24)
    print(f"[preview] preview_flap.mp4 ({fi - 1} frames @ 24fps)", flush=True)

    # ------------------------------------------------------------------
    # Preview 3: Shot 6.10 Full Take-Off -> Climbing Heavy Wingbeats -> Landing Flare & Fold (84 frames = 3.5 s @ 24 fps!)
    # ------------------------------------------------------------------
    pole_lo = add_perch_pole(pole_col, pal, Vector((0.0, -2.6, 0.0)), 1.20, "Perch_Low")
    pole_hi = add_perch_pole(pole_col, pal, Vector((0.0,  3.2, 2.15)), 3.35, "Perch_High")

    to_dir = tmp_root / "takeoff610"
    to_dir.mkdir(parents=True, exist_ok=True)
    prev_scene.render.resolution_x = 1280
    prev_scene.render.resolution_y = 720
    cam.data.lens = 42.0

    # 84-frame timeline matching shot 6.10 exactly:
    #   f 0..5   : perched on low pole
    #   f 6..8   : takeoff1 (crouch/coil on low pole, wings arched)
    #   f 9..10  : takeoff2 (push-off & high wing throw)
    #   f 11..12 : takeoff3 (power downstroke launch)
    #   f 13..14 : takeoff4 (climb downstroke bottom)
    #   f 15..16 : takeoff5 (first wrist-fold upstroke)
    #   f 17..18 : takeoff6 (climbing wing open -> into flap cycle)
    #   f 19..66 : 3 full 16-frame heavy eagle wingbeats (flap1..flap8 × 2f each) climbing to high pole!
    #   f 67..69 : land1 (approach pitch-up flare, 32 deg torso)
    #   f 70..72 : land2 (full upright braking flare over pole, talons thrust forward)
    #   f 73..76 : land3 (touchdown on high pole at Y=0, wings half-folding)
    #   f 77..83 : perched on high pole (wings folded)
    timeline_610: list[tuple[str, float]] = []
    for f in range(84):
        if f <= 5:
            timeline_610.append(("perched", 0.0))
        elif f <= 8:
            timeline_610.append(("takeoff1", 0.0))
        elif f <= 10:
            timeline_610.append(("takeoff2", (f - 8) / 65.0))
        elif f <= 12:
            timeline_610.append(("takeoff3", (f - 8) / 65.0))
        elif f <= 14:
            timeline_610.append(("takeoff4", (f - 8) / 65.0))
        elif f <= 16:
            timeline_610.append(("takeoff5", (f - 8) / 65.0))
        elif f <= 18:
            timeline_610.append(("takeoff6", (f - 8) / 65.0))
        elif f <= 66:
            idx = ((f - 19) // 2) % 8 + 1
            timeline_610.append((f"flap{idx}", (f - 8) / 65.0))
        elif f <= 69:
            timeline_610.append(("land1", (f - 8) / 65.0))
        elif f <= 72:
            timeline_610.append(("land2", (f - 8) / 65.0))
        elif f <= 76:
            timeline_610.append(("land3", 1.0))
        else:
            timeline_610.append(("perched", 1.0))

    p_start = Vector((0.0, -2.6, 0.0))
    p_end = Vector((0.0, 3.2, 2.15))

    for fi, (pname, u) in enumerate(timeline_610, start=1):
        # Authentic explosive launch (fast initial clearance off low pole) + gentle flare deceleration onto high pole!
        s = 1.0 - ((1.0 - u) ** 1.48)
        arc_z = 0.80 * math.sin(math.pi * s) + 0.30 * math.sin(math.pi * min(1.0, u * 3.0)) * (1.0 - s)
        pos = p_start.lerp(p_end, s) + Vector((0.0, 0.0, arc_z))
        show_only(pname, loc=pos, rot_z=0.0)
        # Gentle follow camera from side-front 3/4 keeping Hawk centered cleanly through the climb!
        cam_pos = Vector((4.6, pos.y + 1.65, pos.z + 0.95))
        point_camera(cam, cam_pos, pos + Vector((0.0, 0.15, 0.45)))
        prev_scene.render.filepath = str(to_dir / f"f_{fi:04d}.png")
        bpy.ops.render.render(write_still=True)

    encode_mp4(to_dir, out_dir / "preview_takeoff_610.mp4", fps=24)
    print("[preview] preview_takeoff_610.mp4 (84 frames @ 24fps)", flush=True)

    # ------------------------------------------------------------------
    # Preview 4: Key-Pose Overview Contact Sheet (preview_sheet.png via ffmpeg tile filter!)
    # ------------------------------------------------------------------
    pole_lo.hide_render = True
    pole_hi.hide_render = True
    sheet_dir = tmp_root / "sheet"
    sheet_dir.mkdir(parents=True, exist_ok=True)
    prev_scene.render.resolution_x = 480
    prev_scene.render.resolution_y = 480
    cam.data.lens = 50.0
    sheet_poses = [
        ("bow1",        Vector((1.2, 1.5, 0.55)),  Vector((0, 0.03, 0.44))),
        ("bow5",        Vector((1.2, 1.5, 0.55)),  Vector((0, 0.03, 0.44))),
        ("hawk_spread", Vector((0.0, 3.6, 0.62)),  Vector((0, 0.00, 0.55))),
        ("takeoff1",    Vector((1.9, 1.5, 0.62)),  Vector((0, 0.02, 0.44))),
        ("takeoff2",    Vector((2.4, 2.0, 0.85)),  Vector((0, 0.02, 0.56))),
        ("flap1",       Vector((2.5, 2.1, 0.90)),  Vector((0, 0.00, 0.56))),
        ("flap3",       Vector((2.5, 2.1, 0.85)),  Vector((0, 0.00, 0.50))),
        ("flap5",       Vector((2.5, 2.1, 0.80)),  Vector((0, 0.00, 0.44))),
        ("flap7",       Vector((2.5, 2.1, 0.85)),  Vector((0, 0.00, 0.50))),
        ("land1",       Vector((2.4, 2.2, 0.85)),  Vector((0, 0.02, 0.52))),
        ("land2",       Vector((2.3, 2.2, 0.80)),  Vector((0, 0.02, 0.52))),
        ("land3",       Vector((1.8, 1.5, 0.60)),  Vector((0, 0.02, 0.46))),
    ]
    for idx, (pname, cpos, ctgt) in enumerate(sheet_poses, start=1):
        show_only(pname)
        point_camera(cam, cpos, ctgt)
        prev_scene.render.filepath = str(sheet_dir / f"s_{idx:02d}.png")
        bpy.ops.render.render(write_still=True)

    ffmpeg = shutil.which("ffmpeg") or "/Users/liorzar/.local/bin/ffmpeg"
    subprocess.run(
        [
            ffmpeg, "-y", "-i", str(sheet_dir / "s_%02d.png"),
            "-vf", "tile=4x3:padding=8:margin=8:color=0x374151",
            str(out_dir / "preview_sheet.png"),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    print("[preview] preview_sheet.png (4x3 key poses)", flush=True)

    # Clean up temporary frame PNGs
    shutil.rmtree(tmp_root, ignore_errors=True)
    bpy.data.scenes.remove(prev_scene)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out-dir", required=True, help="Output folder for pose GLBs, blend, and previews")
    ap.add_argument("--samples", type=int, default=24, help="Cycles samples for moving preview frames")
    ap.add_argument("--skip-previews", action="store_true")
    args = ap.parse_args()

    out_dir = Path(args.out_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    default_scene = bpy.context.scene
    pal = create_palette()

    catalog = build_pose_catalog()
    pose_objs_map: dict[str, list[bpy.types.Object]] = {}
    first_scene = None

    for pose in catalog:
        scene, objs, lo, hi, tris = build_pose_scene(pose, pal)
        if first_scene is None:
            first_scene = scene
        pose_objs_map[pose.name] = objs
        assert tris <= 20000, f"{pose.name} triangle limit exceeded: {tris} > 20000"
        print(
            f"[pose] {pose.name:12s}: tris={tris:5d} | "
            f"W={hi.x - lo.x:.3f}m ({lo.x:+.2f}..{hi.x:+.2f}) | "
            f"Z={lo.z:+.3f}..{hi.z:+.3f} (H={hi.z - lo.z:.3f}m)",
            flush=True,
        )
        # Export every motion pose (skip duplicating perched -> approved hawk.glb lives one folder up!)
        if pose.name != "perched":
            glb_path = out_dir / f"{pose.name}.glb"
            export_glb(scene, objs, glb_path)

    if default_scene and default_scene.name in bpy.data.scenes and len(bpy.data.scenes) > 1:
        bpy.data.scenes.remove(default_scene)

    if not args.skip_previews:
        render_moving_previews(pose_objs_map, pal, out_dir, samples=args.samples)

    if first_scene:
        bpy.context.window.scene = first_scene
    bpy.ops.wm.save_as_mainfile(filepath=str(out_dir / "hawk_poses.blend"))
    print(f"[save] {out_dir / 'hawk_poses.blend'}", flush=True)


if __name__ == "__main__":
    main()
