#!/usr/bin/env python3
"""Render a 4-view preview sheet (front, left, back, right) of a GLB using trimesh/pyrender or PIL fallback, or Blender bpy."""

import argparse
import math
from pathlib import Path

import bpy
from mathutils import Vector


def world_bbox(objs):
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


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--glb", required=True)
    ap.add_argument("--out-dir", required=True)
    args = ap.parse_args()

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(args.glb))
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    lo, hi = world_bbox(meshes)
    center = (lo + hi) * 0.5
    h = max(hi.z - lo.z, 1e-3)
    dist = h * 1.9

    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 16
    scene.render.resolution_x = 512
    scene.render.resolution_y = 768
    scene.render.image_settings.file_format = "PNG"

    world = bpy.data.worlds.new("W")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.18, 0.2, 0.24, 1.0)
        bg.inputs[1].default_value = 1.2

    # Key + fill sun lights
    for name, energy, rot in [
        ("Key", 2.5, (math.radians(55), 0, math.radians(-35))),
        ("Fill", 1.2, (math.radians(65), 0, math.radians(145))),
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

    # In Blender Z-up after glTF Y-up import, glTF +Z is Blender -Y.
    angles = {
        "front": (0, -dist),
        "left": (dist, 0),
        "back": (0, dist),
        "right": (-dist, 0),
    }
    for label, (dx, dy) in angles.items():
        cam.location = Vector((center.x + dx, center.y + dy, center.z))
        direction = center - cam.location
        cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = str(out_dir / f"preview_{label}.png")
        bpy.ops.render.render(write_still=True)
        print(f"[preview] rendered {label}", flush=True)


if __name__ == "__main__":
    main()
