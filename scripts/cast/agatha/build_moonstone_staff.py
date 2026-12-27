#!/usr/bin/env python3
"""Build child Agatha's standalone Moonstone Staff prop GLB per held-props.md.

Conventions (held-props.md):
- Static GLB (no armature/skin), Y-up (export_yup=True), metres, scale (1,1,1) applied.
- Origin (0,0,0) on ground plane (min_z=0 in Blender -> min_y=0 in glTF), centered on shaft X=0, Y=0.
- Shaft runs upright along +Z in Blender (+Y in glTF).
- Forked cradle widens along +/-X so the silhouette & teardrop opening face front (-Y Blender / +Z glTF).
"""

import argparse
import json
import math
from pathlib import Path

import bpy
import bmesh
from mathutils import Matrix, Vector


def make_mat(name: str, color, roughness: float = 0.65, metallic: float = 0.0, emission=None, emission_strength: float = 0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Roughness"].default_value = max(0.45, roughness)
    bsdf.inputs["Metallic"].default_value = min(0.25, metallic)
    if emission is not None and emission_strength > 0.0:
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def assign_mat(obj, mat):
    if obj.data.materials:
        obj.data.materials[0] = mat
    else:
        obj.data.materials.append(mat)


def make_lathe(name: str, profile, segs: int = 24, cap_bottom: bool = True, cap_top: bool = True, wobble: float = 0.0):
    """Build a smooth surface of revolution along Z from [(z, r), ...]."""
    bm = bmesh.new()
    rings = []
    for zi, (z, r) in enumerate(profile):
        ring = []
        for i in range(segs):
            ang = 2.0 * math.pi * i / segs
            # Very subtle organic bough irregularity (zero at caps)
            w = 1.0
            if wobble > 0.0 and 0 < zi < len(profile) - 1:
                w += wobble * (0.6 * math.sin(ang * 2.0 + z * 9.0) + 0.4 * math.cos(ang * 3.0 - z * 6.0))
            rr = r * w
            ring.append(bm.verts.new((rr * math.cos(ang), rr * math.sin(ang), z)))
        rings.append(ring)

    for k in range(len(rings) - 1):
        r0, r1 = rings[k], rings[k + 1]
        for i in range(segs):
            ni = (i + 1) % segs
            bm.faces.new((r0[i], r0[ni], r1[ni], r1[i]))

    if cap_bottom and profile[0][1] > 1e-5:
        c = bm.verts.new((0.0, 0.0, profile[0][0]))
        for i in range(segs):
            ni = (i + 1) % segs
            bm.faces.new((rings[0][ni], rings[0][i], c))
    if cap_top and profile[-1][1] > 1e-5:
        c = bm.verts.new((0.0, 0.0, profile[-1][0]))
        for i in range(segs):
            ni = (i + 1) % segs
            bm.faces.new((rings[-1][i], rings[-1][ni], c))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for poly in mesh.polygons:
        poly.use_smooth = True
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def make_tube_along_curve(name: str, pts, radii, segs: int = 16, cap_ends: bool = True, squash_y: float = 0.85):
    """Sweep an elliptical organic branch tube along 3D polyline pts with radii."""
    bm = bmesh.new()
    rings = []
    n = len(pts)
    prev_up = Vector((0.0, 1.0, 0.0))
    for k in range(n):
        p = Vector(pts[k])
        if k == 0:
            t = (Vector(pts[1]) - p).normalized()
        elif k == n - 1:
            t = (p - Vector(pts[k - 1])).normalized()
        else:
            t = (Vector(pts[k + 1]) - Vector(pts[k - 1])).normalized()
        # Keep frame aligned with world Y (front/back) so branches lie nicely in X-Z plane
        y_axis = prev_up - t * prev_up.dot(t)
        if y_axis.length < 1e-5:
            y_axis = Vector((0.0, 1.0, 0.0))
        y_axis.normalize()
        x_axis = y_axis.cross(t).normalized()
        y_axis = t.cross(x_axis).normalized()
        prev_up = y_axis

        rx, ry = radii[k], radii[k] * squash_y
        ring = []
        for i in range(segs):
            ang = 2.0 * math.pi * i / segs
            v = p + x_axis * (rx * math.cos(ang)) + y_axis * (ry * math.sin(ang))
            ring.append(bm.verts.new(v))
        rings.append(ring)

    for k in range(n - 1):
        r0, r1 = rings[k], rings[k + 1]
        for i in range(segs):
            ni = (i + 1) % segs
            bm.faces.new((r0[i], r0[ni], r1[ni], r1[i]))

    if cap_ends:
        c0 = bm.verts.new(Vector(pts[0]))
        c1 = bm.verts.new(Vector(pts[-1]))
        for i in range(segs):
            ni = (i + 1) % segs
            bm.faces.new((rings[0][ni], rings[0][i], c0))
            bm.faces.new((rings[-1][i], rings[-1][ni], c1))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for poly in mesh.polygons:
        poly.use_smooth = True
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def make_leather_wrap(name: str, z0: float, z1: float, r_base: float, mat_green, mat_trim):
    """Create forest-green leather wrap sleeve with helical strap ridges and end trim rings."""
    objs = []
    # Main cylindrical leather wrap with subtle rib profile
    profile = []
    steps = 22
    for i in range(steps + 1):
        u = i / steps
        z = z0 + (z1 - z0) * u
        edge = min(u, 1.0 - u)
        taper = 1.0 if edge > 0.06 else (0.86 + 0.14 * (edge / 0.06))
        rib = 0.0009 * math.sin(u * math.pi * 10.0)
        profile.append((z, r_base * taper + rib))
    sleeve = make_lathe(name, profile, segs=24)
    assign_mat(sleeve, mat_green)
    objs.append(sleeve)

    # Helical overlapping diagonal green leather cord strips (3 criss-cross turns)
    for turn_idx, sign in enumerate((1.0, -1.0)):
        pts = []
        rads = []
        n_pts = 28
        for i in range(n_pts):
            u = i / (n_pts - 1)
            z = z0 + 0.008 + (z1 - z0 - 0.016) * u
            ang = sign * (u * 2.3 * math.pi + turn_idx * 1.4)
            rr = r_base + 0.0018
            pts.append((rr * math.cos(ang), rr * math.sin(ang), z))
            rads.append(0.0026)
        strap = make_tube_along_curve(f"{name}_strap_{turn_idx}", pts, rads, segs=8, cap_ends=True, squash_y=0.75)
        assign_mat(strap, mat_trim)
        objs.append(strap)

    # Top and bottom bound edge rings
    for end_name, ze in (("bot", z0 + 0.003), ("top", z1 - 0.003)):
        pts = []
        rads = []
        for i in range(25):
            ang = 2.0 * math.pi * i / 24
            rr = r_base + 0.0015
            pts.append((rr * math.cos(ang), rr * math.sin(ang), ze))
            rads.append(0.0028)
        ring = make_tube_along_curve(f"{name}_{end_name}_ring", pts, rads, segs=8, cap_ends=False, squash_y=0.85)
        assign_mat(ring, mat_trim)
        objs.append(ring)

    return objs


def make_moonstone_crystal(name: str, z_bot: float, z_top: float, rx: float, ry: float, mat_stone):
    """Build a crisp faceted teardrop/almond milky-white moonstone crystal."""
    bm = bmesh.new()
    # Layered octagonal/decagonal diamond rings from rounded bottom to pointed apex
    rings_spec = [
        (0.00, 0.001, 0.001, 0.0),
        (0.09, 0.56, 0.54, 0.0),
        (0.24, 0.88, 0.82, 0.5),
        (0.44, 1.00, 0.90, 0.0),
        (0.64, 0.90, 0.80, 0.5),
        (0.81, 0.62, 0.56, 0.0),
        (0.93, 0.28, 0.25, 0.5),
        (1.00, 0.001, 0.001, 0.0),
    ]
    segs = 10
    h = z_top - z_bot
    rings = []
    v_bot = bm.verts.new((0.0, 0.0, z_bot))
    for u, sx, sy, phase in rings_spec[1:-1]:
        z = z_bot + u * h
        ring = []
        for i in range(segs):
            ang = 2.0 * math.pi * (i + phase) / segs
            # Subtle natural facet variation so highlights catch unevenly like cut crystal
            var = 1.0 + 0.03 * math.sin(i * 2.3 + u * 5.0)
            ring.append(bm.verts.new((rx * sx * var * math.cos(ang), ry * sy * var * math.sin(ang), z)))
        rings.append(ring)
    v_top = bm.verts.new((0.0, 0.0, z_top))

    # Bottom fan
    for i in range(segs):
        ni = (i + 1) % segs
        bm.faces.new((rings[0][ni], rings[0][i], v_bot))
    # Triangulated faceted diamond bands (staggered vertices produce clean triangular crystal facets!)
    for k in range(len(rings) - 1):
        r0, r1 = rings[k], rings[k + 1]
        odd = (k % 2 == 0)
        for i in range(segs):
            ni = (i + 1) % segs
            if odd:
                bm.faces.new((r0[i], r0[ni], r1[i]))
                bm.faces.new((r0[ni], r1[ni], r1[i]))
            else:
                bm.faces.new((r0[i], r0[ni], r1[ni]))
                bm.faces.new((r0[i], r1[ni], r1[i]))
    # Top apex fan
    for i in range(segs):
        ni = (i + 1) % segs
        bm.faces.new((rings[-1][i], rings[-1][ni], v_top))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    # Flat-shaded so crystal facets read sharply!
    for poly in mesh.polygons:
        poly.use_smooth = False
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    assign_mat(obj, mat_stone)
    return obj


def build_staff(total_height: float = 1.035):
    """Build the moonstone staff at exact real-world child scale (~1.035m tall)."""
    bpy.ops.wm.read_factory_settings(use_empty=True)

    # Materials matched closely to first_bout_staff/studio-front.png & head-front.png
    # Blender uses linear RGB; sRGB-to-linear helper for exact visual tones
    def srgb(r, g, b):
        def c(x):
            x /= 255.0
            return x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4
        return (c(r), c(g), c(b))

    mat_wood = make_mat("ChestnutWood", srgb(186, 126, 68), roughness=0.68, metallic=0.0)
    mat_wood_dark = make_mat("ChestnutWoodDark", srgb(142, 90, 44), roughness=0.72, metallic=0.0)
    mat_green = make_mat("ForestWrap", srgb(68, 86, 52), roughness=0.78, metallic=0.0)
    mat_green_trim = make_mat("OliveWrapCord", srgb(104, 114, 68), roughness=0.72, metallic=0.0)
    mat_collar = make_mat("TanCordCollar", srgb(176, 134, 78), roughness=0.66, metallic=0.0)
    mat_stone = make_mat(
        "MoonstoneCrystal",
        srgb(232, 240, 248),
        roughness=0.45,
        metallic=0.05,
        emission=srgb(198, 224, 255),
        emission_strength=0.22,
    )

    s = total_height / 1.035  # uniform scale factor if ever adjusted

    # 1. Main stout chestnut shaft: rounded bulbous butt (z=0) up to top collar (z=0.825)
    shaft_profile = [
        (0.000 * s, 0.003 * s),
        (0.003 * s, 0.012 * s),
        (0.010 * s, 0.019 * s),
        (0.022 * s, 0.0235 * s),
        (0.040 * s, 0.0238 * s),
        (0.068 * s, 0.0215 * s),
        (0.120 * s, 0.0205 * s),
        (0.240 * s, 0.0202 * s),
        (0.380 * s, 0.0204 * s),
        (0.470 * s, 0.0202 * s),
        (0.580 * s, 0.0200 * s),
        (0.680 * s, 0.0202 * s),
        (0.795 * s, 0.0205 * s),
        (0.818 * s, 0.0210 * s),
        (0.824 * s, 0.0140 * s),
    ]
    shaft = make_lathe("StaffShaft", shaft_profile, segs=24, cap_bottom=True, cap_top=True, wobble=0.03)
    assign_mat(shaft, mat_wood)

    # 2. Lower green leather wrap (support hand): z = 0.480 .. 0.578 (center 0.529)
    make_leather_wrap("LowerWrap", 0.480 * s, 0.578 * s, 0.0228 * s, mat_green, mat_green_trim)

    # 3. Upper green leather wrap (right grip hand): z = 0.690 .. 0.812 (center 0.751)
    make_leather_wrap("UpperWrap", 0.690 * s, 0.812 * s, 0.0230 * s, mat_green, mat_green_trim)

    # 4. Three neat golden-tan cord binding rings just below the forked cradle (z = 0.814 .. 0.834)
    for k, zc in enumerate((0.815 * s, 0.823 * s, 0.831 * s)):
        pts = [(0.0228 * s * math.cos(2 * math.pi * i / 24), 0.0228 * s * math.sin(2 * math.pi * i / 24), zc) for i in range(25)]
        ring = make_tube_along_curve(f"TopCollarRing_{k}", pts, [0.0036 * s] * 25, segs=10, cap_ends=False, squash_y=0.9)
        assign_mat(ring, mat_collar)

    # 5. Split-bough forked wooden cradle with tiny central teardrop opening (z = 0.832 .. 0.986)
    # Two symmetrical organic branches curving out to form a teardrop loop (z=0.842..0.888),
    # crossing/pinching lightly at the neck of the teardrop (z=0.888), then cradling the crystal along +/-X!
    for side_name, sx in (("Left", -1.0), ("Right", 1.0)):
        # Outer main cradling branch rooted seamlessly inside the collar rings (no flat shaft disc!)
        pts = [
            (sx * 0.005 * s, 0.000 * s, 0.818 * s),
            (sx * 0.012 * s, 0.001 * s, 0.834 * s),
            (sx * 0.018 * s, 0.002 * s, 0.854 * s),
            (sx * 0.016 * s, 0.003 * s, 0.870 * s),
            (sx * 0.012 * s, 0.003 * s, 0.883 * s),  # narrows at top of teardrop hole
            (sx * 0.024 * s, 0.002 * s, 0.898 * s),
            (sx * 0.041 * s, 0.000 * s, 0.917 * s),  # cups lower curve of moonstone
            (sx * 0.048 * s, 0.000 * s, 0.942 * s),  # widest outer edge of cradle
            (sx * 0.045 * s, 0.000 * s, 0.966 * s),
            (sx * 0.036 * s, 0.000 * s, 0.985 * s),  # graceful inward tip
        ]
        rads = [
            0.0120 * s, 0.0110 * s, 0.0100 * s, 0.0092 * s, 0.0086 * s,
            0.0096 * s, 0.0102 * s, 0.0094 * s, 0.0074 * s, 0.0042 * s,
        ]
        branch = make_tube_along_curve(f"CradleBranch_{side_name}", pts, rads, segs=14, cap_ends=True, squash_y=1.18)
        assign_mat(branch, mat_wood)

        # Subtle sculpted inner twist bridge across the neck above the teardrop (z ~ 0.884..0.902)
        bridge_pts = [
            (sx * 0.014 * s, sx * 0.007 * s, 0.876 * s),
            (sx * 0.003 * s, sx * 0.009 * s, 0.888 * s),
            (-sx * 0.014 * s, sx * 0.006 * s, 0.899 * s),
            (-sx * 0.031 * s, sx * 0.003 * s, 0.916 * s),
        ]
        bridge_rads = [0.0068 * s, 0.0062 * s, 0.0062 * s, 0.0054 * s]
        bridge = make_tube_along_curve(f"CradleTwist_{side_name}", bridge_pts, bridge_rads, segs=10, cap_ends=True, squash_y=0.9)
        assign_mat(bridge, mat_wood_dark)

    # 6. Faceted milky-white moonstone crystal nestled in cradle (z = 0.898 .. 1.035)
    make_moonstone_crystal(
        "MoonstoneCrystal",
        z_bot=0.898 * s,
        z_top=1.035 * s,
        rx=0.037 * s,
        ry=0.031 * s,
        mat_stone=mat_stone,
    )

    # Apply all transforms & verify exact min_z = 0.000
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # Compute world bbox and shift Z if min_z != 0
    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    for o in bpy.data.objects:
        if o.type != "MESH":
            continue
        for v in o.data.vertices:
            p = o.matrix_world @ v.co
            lo.x, lo.y, lo.z = min(lo.x, p.x), min(lo.y, p.y), min(lo.z, p.z)
            hi.x, hi.y, hi.z = max(hi.x, p.x), max(hi.y, p.y), max(hi.z, p.z)

    if abs(lo.z) > 1e-6:
        for o in bpy.data.objects:
            o.location.z -= lo.z
        bpy.ops.object.select_all(action="SELECT")
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        hi.z -= lo.z
        lo.z = 0.0

    meta = {
        "key": "moonstone_staff",
        "name": "Agatha's Moonstone Staff",
        "kind": "staff",
        "hand": "R",
        "grip": [0.0, round(0.751 * s, 4), 0.0],
        "support": [0.0, round(0.529 * s, 4), 0.0],
        "tip": [0.0, round(hi.z, 4), 0.0],
        "height": round(hi.z, 4),
        "radius": round(max(abs(lo.x), abs(hi.x), abs(lo.y), abs(hi.y)), 4),
        "mass": 1.1,
        "bbox_blender_lo": [round(lo.x, 4), round(lo.y, 4), round(lo.z, 4)],
        "bbox_blender_hi": [round(hi.x, 4), round(hi.y, 4), round(hi.z, 4)],
        "tris": sum(len(o.data.polygons) for o in bpy.data.objects if o.type == "MESH"),
    }
    return meta


def render_preview(out_dir: Path, height: float):
    """Render front, side, and close-up cradle views of the moonstone staff."""
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 24
    scene.render.image_settings.file_format = "PNG"

    world = bpy.data.worlds.new("StudioW")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.35, 0.36, 0.39, 1.0)
        bg.inputs[1].default_value = 1.0

    for name, energy, rot in [
        ("Key", 2.8, (math.radians(52), 0, math.radians(-30))),
        ("Fill", 1.3, (math.radians(65), 0, math.radians(145))),
        ("Rim", 1.5, (math.radians(35), 0, math.radians(175))),
    ]:
        ldata = bpy.data.lights.new(name, type="SUN")
        ldata.energy = energy
        lobj = bpy.data.objects.new(name, ldata)
        lobj.rotation_euler = rot
        scene.collection.objects.link(lobj)

    cdata = bpy.data.cameras.new("Cam")
    cdata.lens = 50
    cam = bpy.data.objects.new("Cam", cdata)
    scene.collection.objects.link(cam)
    scene.camera = cam

    # Full front + side + 3/4 cradle closeup
    views = [
        ("staff_front.png", (0.0, -1.55, height * 0.50), (0.0, 0.0, height * 0.50), 512, 1024),
        ("staff_side.png", (1.55, 0.0, height * 0.50), (0.0, 0.0, height * 0.50), 512, 1024),
        ("staff_head_closeup.png", (0.08, -0.36, height * 0.89), (0.0, 0.0, height * 0.89), 640, 640),
    ]
    for fname, loc, tgt, rx, ry in views:
        scene.render.resolution_x = rx
        scene.render.resolution_y = ry
        cam.location = Vector(loc)
        cam.rotation_euler = (Vector(tgt) - cam.location).to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = str(out_dir / fname)
        bpy.ops.render.render(write_still=True)
        print(f"[staff] rendered {fname}", flush=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True, help="Output GLB path")
    ap.add_argument("--preview-dir", default="", help="Optional preview render directory")
    ap.add_argument("--height", type=float, default=1.035, help="Total staff height in metres")
    args = ap.parse_args()

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    meta = build_staff(args.height)

    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format="GLB",
        export_yup=True,
        export_materials="EXPORT",
        export_normals=True,
    )
    print("STAFF_META:", json.dumps(meta, indent=2), flush=True)
    if args.preview_dir:
        pdir = Path(args.preview_dir)
        pdir.mkdir(parents=True, exist_ok=True)
        render_preview(pdir, meta["height"])
        (pdir / "staff_meta.json").write_text(json.dumps(meta, indent=2))


if __name__ == "__main__":
    main()
