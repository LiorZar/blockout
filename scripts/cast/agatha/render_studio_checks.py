#!/usr/bin/env python3
"""Render Blender Cycles studio close-up & turnaround checks for Job 1 (agatha-3d) & Job 2 (agatha-child)."""

import argparse
import math
from pathlib import Path

import bpy
from mathutils import Vector


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def setup_studio(samples: int = 32):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = False
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0.0

    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.28, 0.30, 0.33, 1.0)
        bg.inputs[1].default_value = 0.85

    # Soft neutral 3-point studio lighting (key + fill + rim)
    for name, energy, rot, size in [
        ("Key", 2.2, (math.radians(48), 0, math.radians(-28)), math.radians(18)),
        ("Fill", 1.3, (math.radians(55), 0, math.radians(38)), math.radians(30)),
        ("Rim", 1.1, (math.radians(40), 0, math.radians(165)), math.radians(20)),
    ]:
        ldata = bpy.data.lights.new(name, type="SUN")
        ldata.energy = energy
        ldata.angle = size
        lobj = bpy.data.objects.new(name, ldata)
        lobj.rotation_euler = rot
        scene.collection.objects.link(lobj)

    cdata = bpy.data.cameras.new("Cam")
    cdata.lens = 85
    cam = bpy.data.objects.new("Cam", cdata)
    scene.collection.objects.link(cam)
    scene.camera = cam
    return scene, cam, cdata


def world_bbox(objs):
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


def render_view(scene, cam, cdata, loc, target, out_path: Path, rx: int, ry: int, lens: float = 85.0):
    cdata.lens = lens
    scene.render.resolution_x = rx
    scene.render.resolution_y = ry
    cam.location = Vector(loc)
    cam.rotation_euler = (Vector(target) - cam.location).to_track_quat("-Z", "Y").to_euler()
    scene.render.filepath = str(out_path)
    bpy.ops.render.render(write_still=True)
    print(f"[studio] wrote {out_path.name}", flush=True)


def render_character_set(glb_path: Path, out_dir: Path, prefix: str = "", samples: int = 32, staff_glb: Path | None = None):
    clear_scene()
    scene, cam, cdata = setup_studio(samples=samples)
    bpy.ops.import_scene.gltf(filepath=str(glb_path))
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    lo, hi = world_bbox(meshes)
    h = hi.z - lo.z
    cx = 0.5 * (lo.x + hi.x)
    cy = 0.5 * (lo.y + hi.y)
    print(f"[studio] {glb_path.name}: bbox lo={tuple(round(x,3) for x in lo)} hi={tuple(round(x,3) for x in hi)} h={h:.3f}m", flush=True)

    # Optionally place moonstone staff next to / in child Agatha's right hand for studio renders
    if staff_glb and staff_glb.exists():
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=str(staff_glb))
        staff_objs = [o for o in bpy.data.objects if o not in before]
        # Place upright on ground right beside her right hand (-X in Blender, slightly forward -Y)
        sx = lo.x - 0.04
        sy = -0.05
        for o in staff_objs:
            if o.parent is None:
                o.location.x += sx
                o.location.y += sy

    # In Blender Z-up after glTF Y-up import, character faces -Y, +X is anatomical Left.
    # 1. Head + collarbone close-up (front)
    head_z = lo.z + h * 0.875
    render_view(scene, cam, cdata, (cx, cy - h * 0.52, head_z), (cx, cy, head_z), out_dir / f"{prefix}head_front.png", 640, 720, lens=85)
    # 2. Head 3/4 left & right
    render_view(scene, cam, cdata, (cx - h * 0.30, cy - h * 0.44, head_z), (cx, cy, head_z), out_dir / f"{prefix}head_3q_right.png", 512, 600, lens=85)
    render_view(scene, cam, cdata, (cx + h * 0.30, cy - h * 0.44, head_z), (cx, cy, head_z), out_dir / f"{prefix}head_3q_left.png", 512, 600, lens=85)
    # 3. Full front, 3/4, side, back, far
    mid_z = lo.z + h * 0.50
    render_view(scene, cam, cdata, (cx, cy - h * 2.15, mid_z), (cx, cy, mid_z), out_dir / f"{prefix}front.png", 640, 960, lens=60)
    render_view(scene, cam, cdata, (cx - h * 1.45, cy - h * 1.65, mid_z), (cx, cy, mid_z), out_dir / f"{prefix}threequarter.png", 640, 960, lens=60)
    render_view(scene, cam, cdata, (cx + h * 2.15, cy, mid_z), (cx, cy, mid_z), out_dir / f"{prefix}side.png", 640, 960, lens=60)
    render_view(scene, cam, cdata, (cx, cy + h * 2.15, mid_z), (cx, cy, mid_z), out_dir / f"{prefix}back.png", 640, 960, lens=60)
    render_view(scene, cam, cdata, (cx, cy - h * 5.2, mid_z + h * 0.15), (cx, cy, mid_z), out_dir / f"{prefix}far.png", 640, 640, lens=50)
    # 4. Guards close-up (forearms + shins)
    if not staff_glb:
        render_view(scene, cam, cdata, (cx, cy - h * 0.95, lo.z + h * 0.56), (cx, cy, lo.z + h * 0.56), out_dir / f"{prefix}forearms.png", 640, 512, lens=70)
        render_view(scene, cam, cdata, (cx, cy - h * 0.95, lo.z + h * 0.21), (cx, cy, lo.z + h * 0.21), out_dir / f"{prefix}shins.png", 640, 512, lens=70)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--glb", required=True)
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--prefix", default="")
    ap.add_argument("--samples", type=int, default=32)
    ap.add_argument("--staff-glb", default="")
    args = ap.parse_args()

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    staff = Path(args.staff_glb) if args.staff_glb else None
    render_character_set(Path(args.glb), out_dir, prefix=args.prefix, samples=args.samples, staff_glb=staff)


if __name__ == "__main__":
    main()
