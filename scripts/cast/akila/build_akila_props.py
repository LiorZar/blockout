#!/usr/bin/env python3
"""Build standalone held props for Akila 3D per held-props.md:
  1. akila-sword.glb — 1.060 m citrine-guard longsword (upright on pommel y=0, blade +Y glTF, crossguard +/-X)
  2. akila-pipe.glb  — 0.128 m engraved brass & silver pipe (upright on mouthpiece y=0, stem +Y glTF, flared bowl +X)
Also writes props-meta.json and a side-by-side Cycles preview props-preview.png.
"""

import argparse
import json
import math
from pathlib import Path

import bpy
import bmesh
from mathutils import Vector


def srgb_to_linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_to_rgba(h: str) -> tuple[float, float, float, float]:
    h = h.lstrip("#")
    r, g, b = (int(h[i : i + 2], 16) / 255.0 for i in (0, 2, 4))
    return (srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b), 1.0)


def make_mat(name: str, hex_col: str, roughness: float = 0.55, metallic: float = 0.0) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = hex_to_rgba(hex_col)
    bsdf.inputs["Roughness"].default_value = max(0.45, roughness)
    bsdf.inputs["Metallic"].default_value = min(0.25, metallic)
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.45
    return mat


def add_loft(
    bm: bmesh.types.BMesh,
    rings: list[list[Vector]],
    cap_start: bool = True,
    cap_end: bool = True,
    mat_idx: int = 0,
    closed_loop: bool = False,
) -> None:
    bm_rings = [[bm.verts.new(p) for p in r] for r in rings]
    n_rings = len(bm_rings)
    n_segs = len(bm_rings[0])
    pair_count = n_rings if closed_loop else n_rings - 1
    for i in range(pair_count):
        r0 = bm_rings[i]
        r1 = bm_rings[(i + 1) % n_rings]
        for j in range(n_segs):
            jn = (j + 1) % n_segs
            try:
                f = bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
                f.material_index = mat_idx
            except ValueError:
                pass
    if not closed_loop and cap_start and len(bm_rings[0]) >= 3:
        c = sum(rings[0], Vector()) / len(rings[0])
        vc = bm.verts.new(c)
        for j in range(n_segs):
            jn = (j + 1) % n_segs
            try:
                f = bm.faces.new((bm_rings[0][jn], bm_rings[0][j], vc))
                f.material_index = mat_idx
            except ValueError:
                pass
    if not closed_loop and cap_end and len(bm_rings[-1]) >= 3:
        c = sum(rings[-1], Vector()) / len(rings[-1])
        vc = bm.verts.new(c)
        for j in range(n_segs):
            jn = (j + 1) % n_segs
            try:
                f = bm.faces.new((bm_rings[-1][j], bm_rings[-1][jn], vc))
                f.material_index = mat_idx
            except ValueError:
                pass


def add_tube(
    bm: bmesh.types.BMesh,
    pts: list[Vector],
    radii: list[tuple[float, float]],
    segs: int = 12,
    cap_start: bool = True,
    cap_end: bool = True,
    mat_idx: int = 0,
    up_hint: Vector = Vector((0.0, 0.0, 1.0)),
    closed_loop: bool = False,
) -> None:
    rings: list[list[Vector]] = []
    n = len(pts)
    for i, p in enumerate(pts):
        if closed_loop:
            t = pts[(i + 1) % n] - pts[(i - 1) % n]
        elif i == 0:
            t = pts[1] - pts[0]
        elif i == n - 1:
            t = pts[-1] - pts[-2]
        else:
            t = pts[i + 1] - pts[i - 1]
        if t.length < 1e-8:
            t = Vector((0.0, 0.0, 1.0))
        else:
            t = t.normalized()
        u = up_hint - t * up_hint.dot(t)
        if u.length < 1e-5:
            alt = Vector((1.0, 0.0, 0.0)) if abs(t.x) < 0.8 else Vector((0.0, 1.0, 0.0))
            u = alt - t * alt.dot(t)
        u.normalize()
        v = t.cross(u).normalized()
        ra, rb = radii[i]
        ring = []
        for s in range(segs):
            ang = 2.0 * math.pi * s / segs
            ring.append(p + u * (math.cos(ang) * ra) + v * (math.sin(ang) * rb))
        rings.append(ring)
    add_loft(
        bm,
        rings,
        cap_start=False if closed_loop else cap_start,
        cap_end=False if closed_loop else cap_end,
        mat_idx=mat_idx,
        closed_loop=closed_loop,
    )


def finish_bmesh(
    bm: bmesh.types.BMesh,
    name: str,
    materials: list[bpy.types.Material],
    col: bpy.types.Collection,
    smooth: bool = True,
) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for m in materials:
        mesh.materials.append(m)
    mesh.polygons.foreach_set("use_smooth", [smooth] * len(mesh.polygons))
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    col.objects.link(obj)
    return obj


def world_bbox(objs: list[bpy.types.Object]) -> tuple[Vector, Vector]:
    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    dg = bpy.context.evaluated_depsgraph_get()
    for o in objs:
        if o.type != "MESH":
            continue
        eo = o.evaluated_get(dg)
        me = eo.to_mesh()
        for v in me.vertices:
            p = eo.matrix_world @ v.co
            lo.x, lo.y, lo.z = min(lo.x, p.x), min(lo.y, p.y), min(lo.z, p.z)
            hi.x, hi.y, hi.z = max(hi.x, p.x), max(hi.y, p.y), max(hi.z, p.z)
        eo.to_mesh_clear()
    return lo, hi


def build_sword_glb(out_path: Path) -> dict:
    """Export Akila's 1.060 m citrine-guard longsword per held-props.md."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    col = bpy.context.scene.collection

    mats = {
        "leather": make_mat("akila_sword_leather", "#482f22", roughness=0.78, metallic=0.0),
        "leather_wrap": make_mat("akila_sword_wrap", "#2c1b13", roughness=0.84, metallic=0.0),
        "gold": make_mat("akila_sword_gold", "#c89b3c", roughness=0.45, metallic=0.25),
        "citrine": make_mat("akila_sword_citrine", "#f4b930", roughness=0.45, metallic=0.22),
        "steel": make_mat("akila_sword_steel", "#a6adb6", roughness=0.45, metallic=0.25),
        "steel_fuller": make_mat("akila_sword_fuller", "#6b737e", roughness=0.52, metallic=0.25),
    }

    bm = bmesh.new()
    # Materials: 0=leather, 1=gold, 2=citrine, 3=steel, 4=leather_wrap, 5=steel_fuller

    # 1. Chunky ornate gold pommel resting at z = 0.000..0.062 m
    pommel_rings = [
        [Vector((rx * math.cos(2 * math.pi * s / 16), ry * math.sin(2 * math.pi * s / 16), z)) for s in range(16)]
        for z, rx, ry in [
            (0.000, 0.015, 0.013),
            (0.008, 0.027, 0.022),
            (0.042, 0.0275, 0.0225),
            (0.052, 0.030, 0.0245),
            (0.062, 0.023, 0.019),
        ]
    ]
    add_loft(bm, pommel_rings, cap_start=True, cap_end=True, mat_idx=1)

    # 2. Substantial dark leather-wrapped oval grip (z = 0.058..0.240 m)
    grip_rings = [
        [Vector((rx * math.cos(2 * math.pi * s / 16), ry * math.sin(2 * math.pi * s / 16), z)) for s in range(16)]
        for z, rx, ry in [
            (0.058, 0.023, 0.0185),
            (0.112, 0.024, 0.019),
            (0.172, 0.025, 0.020),
            (0.240, 0.025, 0.020),
        ]
    ]
    add_loft(bm, grip_rings, cap_start=True, cap_end=True, mat_idx=0)
    for zg in (0.082, 0.112, 0.142, 0.172, 0.202):
        rpts = [
            Vector((0.0254 * math.cos(2 * math.pi * s / 12), 0.0204 * math.sin(2 * math.pi * s / 12), zg + 0.005 * math.sin(2 * math.pi * s / 12)))
            for s in range(12)
        ]
        add_tube(bm, rpts, [(0.0036, 0.0030)] * len(rpts), segs=5, closed_loop=True, up_hint=Vector((0, 0, 1)), mat_idx=4)

    # Gold ferrule collar at base of crossguard
    add_tube(
        bm,
        [Vector((0, 0, 0.232)), Vector((0, 0, 0.252))],
        [(0.029, 0.023), (0.030, 0.024)],
        segs=14,
        mat_idx=1,
        up_hint=Vector((1, 0, 0)),
    )

    # 3. Bold ornate gold crossguard along +/-X (215 mm wide, flared tips, sweeping slightly toward blade)
    guard_z = 0.265
    guard_pts = [
        Vector((-0.103, 0.0, guard_z + 0.014)),
        Vector((-0.078, 0.0, guard_z + 0.006)),
        Vector((-0.036, 0.0, guard_z)),
        Vector((0.000, 0.0, guard_z)),
        Vector((0.036, 0.0, guard_z)),
        Vector((0.078, 0.0, guard_z + 0.006)),
        Vector((0.103, 0.0, guard_z + 0.014)),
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
    add_tube(bm, guard_pts, guard_rads, segs=12, mat_idx=1, up_hint=Vector((0.0, 0.0, 1.0)))

    # 4. Faceted golden-yellow CITRINE diamond stone on both faces (+/-Y Blender -> +/-Z glTF)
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

    # 5. Broad double-edged forged steel blade with crisp fuller channel (z = 0.272..1.060 m)
    blade_stations = [
        (0.272, 0.0265, 0.0085, 0.0052),
        (0.420, 0.0250, 0.0078, 0.0046),
        (0.620, 0.0230, 0.0068, 0.0040),
        (0.810, 0.0205, 0.0058, 0.0038),
        (0.935, 0.0175, 0.0048, 0.0042),
        (1.008, 0.0100, 0.0030, 0.0030),
        (1.060, 0.0006, 0.0005, 0.0005),
    ]
    blade_rings = []
    for z, hw, ht, hmid in blade_stations:
        blade_rings.append([
            Vector((hw, 0.0, z)),
            Vector((hw * 0.42, ht * 0.80, z)),
            Vector((0.0, hmid, z)),
            Vector((-hw * 0.42, ht * 0.80, z)),
            Vector((-hw, 0.0, z)),
            Vector((-hw * 0.42, -ht * 0.80, z)),
            Vector((0.0, -hmid, z)),
            Vector((hw * 0.42, -ht * 0.80, z)),
        ])
    add_loft(bm, blade_rings, cap_start=True, cap_end=True, mat_idx=3)

    obj = finish_bmesh(
        bm,
        "AkilaSword",
        [mats["leather"], mats["gold"], mats["citrine"], mats["steel"], mats["leather_wrap"], mats["steel_fuller"]],
        col,
        smooth=True,
    )
    for poly in obj.data.polygons:
        if poly.material_index in (2, 3):
            poly.use_smooth = False
        # Shade the center fuller channel slightly darker steel along lower 65% of blade
        if poly.material_index == 3 and 0.29 < poly.center.z < 0.82 and abs(poly.center.x) < 0.0075:
            poly.material_index = 5
    obj.data.update()

    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    lo, hi = world_bbox([obj])
    obj.data.calc_loop_triangles()
    tris = len(obj.data.loop_triangles)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        use_selection=True,
        export_format="GLB",
        export_yup=True,
        export_texcoords=False,
        export_normals=True,
        export_materials="EXPORT",
        export_skins=False,
        export_animations=False,
    )
    # glTF frame: X -> X, Z -> Y, -Y -> Z
    return {
        "file": out_path.name,
        "kind": "sword",
        "hand": "R",
        "tris": tris,
        "grip": [0.0, 0.148, 0.0],
        "tip": [0.0, round(float(hi.z), 4), 0.0],
        "height": round(float(hi.z - lo.z), 4),
        "radius": round(float(max(abs(lo.x), abs(hi.x))), 4),
        "mass": 1.35,
        "bbox_gltf": {
            "min": [round(float(lo.x), 4), round(float(lo.z), 4), round(float(-hi.y), 4)],
            "max": [round(float(hi.x), 4), round(float(hi.z), 4), round(float(-lo.y), 4)],
        },
    }


def build_pipe_glb(out_path: Path) -> dict:
    """Export Akila's engraved brass & silver pipe per held-props.md.
    Upright on mouthpiece butt at z=0 (glTF y=0), straight stem along +Z Blender (+Y glTF),
    flared brass bowl projecting along +X near the tip (z=0.106 m).
    """
    bpy.ops.wm.read_factory_settings(use_empty=True)
    col = bpy.context.scene.collection

    mats = {
        "brass": make_mat("akila_pipe_brass", "#c8a048", roughness=0.46, metallic=0.25),
        "silver": make_mat("akila_pipe_silver", "#9ca4ae", roughness=0.48, metallic=0.25),
        "dark": make_mat("akila_pipe_chamber", "#211914", roughness=0.92, metallic=0.0),
        "engraving": make_mat("akila_pipe_engraving", "#7a6130", roughness=0.60, metallic=0.20),
    }

    bm = bmesh.new()
    # Materials: 0=brass, 1=silver, 2=dark, 3=engraving

    # 1. Brass mouthpiece (z = 0.000..0.048 m, gently tapered oval bit)
    add_tube(
        bm,
        [Vector((0, 0, 0.000)), Vector((0, 0, 0.016)), Vector((0, 0, 0.034)), Vector((0, 0, 0.048))],
        [(0.0024, 0.0032), (0.0032, 0.0038), (0.0040, 0.0044), (0.0048, 0.0048)],
        segs=12,
        mat_idx=0,
        up_hint=Vector((1, 0, 0)),
    )

    # 2. Pewter-silver main stem tube (z = 0.046..0.125 m)
    add_tube(
        bm,
        [Vector((0, 0, 0.046)), Vector((0, 0, 0.084)), Vector((0, 0, 0.125))],
        [(0.0054, 0.0054), (0.0061, 0.0061), (0.0067, 0.0067)],
        segs=14,
        mat_idx=1,
        up_hint=Vector((1, 0, 0)),
    )

    # 3. Twin gold rings + ornamental collar + front brass end cap (z = 0.125..0.130 m)
    for z_ring, rad, hw in [
        (0.052, 0.0066, 0.0030),
        (0.063, 0.0068, 0.0030),
        (0.092, 0.0070, 0.0025),
        (0.124, 0.0078, 0.0035),
    ]:
        add_tube(
            bm,
            [Vector((0, 0, z_ring - hw)), Vector((0, 0, z_ring + hw))],
            [(rad, rad), (rad, rad)],
            segs=14,
            mat_idx=0,
            up_hint=Vector((1, 0, 0)),
        )
    # Domed front brass knob cap
    cap_rings = [
        [Vector((r * math.cos(2 * math.pi * s / 12), r * math.sin(2 * math.pi * s / 12), z)) for s in range(12)]
        for z, r in [(0.125, 0.0076), (0.128, 0.0056), (0.130, 0.0020)]
    ]
    add_loft(bm, cap_rings, cap_start=True, cap_end=True, mat_idx=0)

    # 4. Upright flared engraved brass bowl projecting along +X at z = 0.106 m
    bz = 0.106
    bowl_pts = [
        Vector((0.000, 0.0, bz)),
        Vector((0.008, 0.0, bz)),
        Vector((0.017, 0.0, bz)),
        Vector((0.025, 0.0, bz)),
        Vector((0.029, 0.0, bz)),
    ]
    bowl_rads = [(0.0066, 0.0066), (0.0074, 0.0074), (0.0086, 0.0086), (0.0108, 0.0108), (0.0118, 0.0118)]
    add_tube(bm, bowl_pts, bowl_rads, segs=16, mat_idx=0, up_hint=Vector((0, 0, 1)))

    # Engraved brass decorative rim band around bowl
    add_tube(
        bm,
        [Vector((0.0215, 0.0, bz)), Vector((0.0255, 0.0, bz))],
        [(0.0108, 0.0108), (0.0116, 0.0116)],
        segs=16,
        mat_idx=3,
        up_hint=Vector((0, 0, 1)),
    )

    # Dark tobacco recess inside bowl rim
    add_tube(
        bm,
        [Vector((0.025, 0.0, bz)), Vector((0.0295, 0.0, bz))],
        [(0.0080, 0.0080), (0.0080, 0.0080)],
        segs=14,
        mat_idx=2,
        up_hint=Vector((0, 0, 1)),
    )

    obj = finish_bmesh(
        bm,
        "AkilaPipe",
        [mats["brass"], mats["silver"], mats["dark"], mats["engraving"]],
        col,
        smooth=True,
    )

    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    lo, hi = world_bbox([obj])
    obj.data.calc_loop_triangles()
    tris = len(obj.data.loop_triangles)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        use_selection=True,
        export_format="GLB",
        export_yup=True,
        export_texcoords=False,
        export_normals=True,
        export_materials="EXPORT",
        export_skins=False,
        export_animations=False,
    )
    return {
        "file": out_path.name,
        "kind": "club",
        "hand": "L",
        "tris": tris,
        "grip": [0.0, 0.062, 0.0],
        "tip": [0.0, round(float(hi.z), 4), 0.0],
        "height": round(float(hi.z - lo.z), 4),
        "radius": round(float(max(abs(lo.x), abs(hi.x), abs(lo.y), abs(hi.y))), 4),
        "mass": 0.08,
        "bbox_gltf": {
            "min": [round(float(lo.x), 4), round(float(lo.z), 4), round(float(-hi.y), 4)],
            "max": [round(float(hi.x), 4), round(float(hi.z), 4), round(float(-lo.y), 4)],
        },
    }


def render_props_preview(sword_glb: Path, pipe_glb: Path, out_png: Path) -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 24
    scene.render.resolution_x = 960
    scene.render.resolution_y = 640
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"

    world = bpy.data.worlds.new("W")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.16, 0.18, 0.22, 1.0)
        bg.inputs[1].default_value = 0.9

    for name, energy, rot in [
        ("Key", 2.8, (math.radians(48), 0, math.radians(-30))),
        ("Fill", 1.4, (math.radians(58), 0, math.radians(40))),
        ("Rim", 1.2, (math.radians(38), 0, math.radians(160))),
    ]:
        ld = bpy.data.lights.new(name, type="SUN")
        ld.energy = energy
        lo_obj = bpy.data.objects.new(name, ld)
        lo_obj.rotation_euler = rot
        scene.collection.objects.link(lo_obj)

    bpy.ops.import_scene.gltf(filepath=str(sword_glb))
    sword_objs = list(bpy.data.objects)
    for o in sword_objs:
        if o.type == "MESH" and o.parent is None:
            o.location.x = -0.22

    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(pipe_glb))
    pipe_objs = [o for o in bpy.data.objects if o not in before]
    # Show pipe zoomed 3.5x next to sword (labeled in report; actual GLB is 0.130 m true scale)
    for o in pipe_objs:
        if o.parent is None:
            o.location = Vector((0.24, 0.0, 0.26))
            o.scale = Vector((3.5, 3.5, 3.5))
            o.rotation_euler = (0.0, math.radians(20), math.radians(-20))

    cd = bpy.data.cameras.new("Cam")
    cd.lens = 55
    cam = bpy.data.objects.new("Cam", cd)
    scene.collection.objects.link(cam)
    scene.camera = cam
    cam.location = Vector((0.02, -1.55, 0.54))
    cam.rotation_euler = (Vector((0.02, 0.0, 0.52)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    scene.render.filepath = str(out_png)
    bpy.ops.render.render(write_still=True)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out-dir", required=True)
    args = ap.parse_args()
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    sword_glb = out_dir / "akila-sword.glb"
    pipe_glb = out_dir / "akila-pipe.glb"

    sword_meta = build_sword_glb(sword_glb)
    pipe_meta = build_pipe_glb(pipe_glb)
    meta = {"sword": sword_meta, "pipe": pipe_meta}
    (out_dir / "props-meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    render_props_preview(sword_glb, pipe_glb, out_dir / "props-preview.png")
    print("[props] Built akila-sword.glb and akila-pipe.glb:", json.dumps(meta, indent=2), flush=True)


if __name__ == "__main__":
    main()
