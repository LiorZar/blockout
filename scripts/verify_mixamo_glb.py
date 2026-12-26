#!/usr/bin/env python3
"""Verify, normalize and pack a Mixamo-rigged character GLB for Blockout.

Run via Blender Python (`bpy` pip package or `blender --background --python`):
  python3 scripts/verify_mixamo_glb.py \
      --rigged /content/agatha-work/agatha_mia.fbx \
      --textured /content/agatha-work/agatha_textured.glb \
      --out /content/agatha-work/agatha_mixamo.glb \
      --height 1.75

Ensures:
1. All 22 Blockout MOCAP_BONES + LeftHandMiddle1 + RightHandMiddle1 exist with
   exact parent-child hierarchy rooted at Hips (no bone above Hips).
2. Original UV-textured material from `--textured` is preserved (transferring
   armature + skinning weights onto the textured mesh if the rigger dropped UVs
   or materials).
3. Character faces +Z (glTF forward -> Blockout flips to -Z), Y-up in glTF,
   soles at y=0, total height = `--height` metres, identity object transforms.
4. Max 4 vertex-group weights per vertex, normalized to 1.0, exported as GLB
   with embedded textures.
"""

import argparse
import math
import re
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Vector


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


def strip_mixamo(name: str) -> str:
    return re.sub(r"^mixamorig\d*:?", "", name)


def import_file(path: Path) -> list:
    before = set(bpy.data.objects)
    ext = path.suffix.lower()
    if ext == ".fbx":
        bpy.ops.import_scene.fbx(filepath=str(path), automatic_bone_orientation=False)
    elif ext in (".glb", ".gltf"):
        bpy.ops.import_scene.gltf(filepath=str(path))
    else:
        raise ValueError(f"Unsupported input format: {ext}")
    return [o for o in bpy.data.objects if o not in before]


def mesh_has_image_texture(mesh_obj) -> bool:
    for slot in mesh_obj.material_slots:
        mat = slot.material
        if not mat or not mat.use_nodes or not mat.node_tree:
            continue
        for node in mat.node_tree.nodes:
            if node.type == "TEX_IMAGE" and node.image is not None:
                return True
    return False


def world_bbox(objs: list) -> tuple[Vector, Vector]:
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
            lo.x = min(lo.x, p.x)
            lo.y = min(lo.y, p.y)
            lo.z = min(lo.z, p.z)
            hi.x = max(hi.x, p.x)
            hi.y = max(hi.y, p.y)
            hi.z = max(hi.z, p.z)
        eo.to_mesh_clear()
    return lo, hi


def main() -> None:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else sys.argv[1:]
    ap = argparse.ArgumentParser()
    ap.add_argument("--rigged", required=True, help="Auto-rigged FBX or GLB from Make-It-Animatable")
    ap.add_argument("--textured", default="", help="Optional original textured GLB to preserve UVs/materials")
    ap.add_argument("--out", required=True, help="Output normalized GLB path")
    ap.add_argument("--height", type=float, default=1.75)
    args = ap.parse_args(argv)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    rigged_objs = import_file(Path(args.rigged))
    armatures = [o for o in rigged_objs if o.type == "ARMATURE"]
    rigged_meshes = [o for o in rigged_objs if o.type == "MESH"]
    if not armatures:
        raise RuntimeError(f"No armature found in {args.rigged}")
    if not rigged_meshes:
        raise RuntimeError(f"No mesh found in {args.rigged}")
    arm = armatures[0]

    # Check if the rigged mesh kept image textures; otherwise transfer weights onto the textured mesh.
    keep_meshes = rigged_meshes
    if args.textured and not any(mesh_has_image_texture(m) for m in rigged_meshes):
        print("[verify] Rigged output lacks image textures; transferring weights onto textured GLB...", flush=True)
        tex_objs = import_file(Path(args.textured))
        tex_meshes = [o for o in tex_objs if o.type == "MESH"]
        if tex_meshes:
            # Align textured meshes' bounding box to rigged meshes' bounding box before weight transfer.
            r_lo, r_hi = world_bbox(rigged_meshes)
            t_lo, t_hi = world_bbox(tex_meshes)
            r_size = r_hi - r_lo
            t_size = t_hi - t_lo
            scale_k = r_size.z / max(t_size.z, 1e-6)
            r_center = Vector(((r_lo.x + r_hi.x) / 2, (r_lo.y + r_hi.y) / 2, r_lo.z))
            t_center = Vector(((t_lo.x + t_hi.x) / 2, (t_lo.y + t_hi.y) / 2, t_lo.z))
            for tm in tex_meshes:
                bpy.ops.object.select_all(action="DESELECT")
                tm.select_set(True)
                bpy.context.view_layer.objects.active = tm
                bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
                for v in tm.data.vertices:
                    v.co = (v.co - t_center) * scale_k + r_center
                tm.data.update()

            # Join rigged meshes into one weight-transfer source if needed
            src_mesh = rigged_meshes[0]
            if len(rigged_meshes) > 1:
                bpy.ops.object.select_all(action="DESELECT")
                for rm in rigged_meshes:
                    rm.select_set(True)
                bpy.context.view_layer.objects.active = src_mesh
                bpy.ops.object.join()

            for tm in tex_meshes:
                tm.vertex_groups.clear()
                for vg in src_mesh.vertex_groups:
                    tm.vertex_groups.new(name=vg.name)
                mod = tm.modifiers.new(name="WeightTransfer", type="DATA_TRANSFER")
                mod.object = src_mesh
                mod.use_vert_data = True
                mod.data_types_verts = {"VGROUP_WEIGHTS"}
                mod.vert_mapping = "POLYINTERP_NEAREST"
                bpy.ops.object.select_all(action="DESELECT")
                tm.select_set(True)
                bpy.context.view_layer.objects.active = tm
                bpy.ops.object.modifier_apply(modifier=mod.name)
                arm_mod = tm.modifiers.new(name="Armature", type="ARMATURE")
                arm_mod.object = arm
                tm.parent = arm
                tm.matrix_parent_inverse = arm.matrix_world.inverted()

            bpy.data.objects.remove(src_mesh, do_unlink=True)
            for o in tex_objs:
                if o.type != "MESH" and o.name in bpy.data.objects:
                    bpy.data.objects.remove(o, do_unlink=True)
            keep_meshes = tex_meshes

    # Unparent any root wrapper above armature, apply transforms, align facing -Y in Blender (+Z in glTF!)
    arm.parent = None
    bpy.context.view_layer.update()

    # Check bone orientation in Blender world space (Z-up):
    # glTF export maps Blender (+X, +Y, +Z) -> glTF (+X, +Z, -Y).
    # So facing +Z in glTF requires facing -Y in Blender (character's LeftArm at +X in Blender, RightArm at -X).
    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="OBJECT")

    by_clean = {strip_mixamo(b.name): b for b in arm.data.bones}
    if "LeftArm" in by_clean and "RightArm" in by_clean:
        l_pos = arm.matrix_world @ by_clean["LeftArm"].head_local
        r_pos = arm.matrix_world @ by_clean["RightArm"].head_local
        # In Blender Z-up facing -Y: character's anatomical Left is +X, Right is -X.
        if l_pos.x < r_pos.x:
            print("[verify] Character faces +Y in Blender (-Z in glTF); rotating 180 deg around Z to face +Z in glTF.", flush=True)
            arm.rotation_euler.z += math.pi
            bpy.context.view_layer.update()

    # Normalize height to target meters and soles to Z=0 (Y=0 in glTF)
    lo, hi = world_bbox(keep_meshes)
    cur_h = hi.z - lo.z
    if cur_h <= 1e-4:
        raise RuntimeError(f"Degenerate mesh height: {cur_h}")
    scale = args.height / cur_h
    hips_world = arm.matrix_world @ by_clean["Hips"].head_local if "Hips" in by_clean else Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
    shift = Vector((-hips_world.x, -hips_world.y, -lo.z))

    arm.location += shift
    bpy.context.view_layer.update()
    # Scale around origin
    arm.scale *= scale
    arm.location *= scale
    bpy.context.view_layer.update()

    # Apply transforms cleanly on armature and all meshes
    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    for m in keep_meshes:
        m.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # Verify & sanitize Mixamo bone hierarchy in Edit Mode
    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    ebones = arm.data.edit_bones

    # Rename bones cleanly to mixamorig:<Name> and remove any bone above Hips
    hips = next((b for b in ebones if strip_mixamo(b.name) == "Hips"), None)
    if hips is None:
        raise RuntimeError(f"Missing Hips bone! Found: {[b.name for b in ebones]}")
    if hips.parent is not None:
        print(f"[verify] Detaching Hips from root bone {hips.parent.name}", flush=True)
        old_root = hips.parent
        hips.parent = None
        if len(old_root.children) == 0:
            ebones.remove(old_root)

    # Ensure LeftHandMiddle1 / RightHandMiddle1 exist (Blockout fitMocapRig requires them for palm/SWING)
    for side in ("Left", "Right"):
        mid_name = f"{side}HandMiddle1"
        if not any(strip_mixamo(b.name) == mid_name for b in ebones):
            hand = next((b for b in ebones if strip_mixamo(b.name) == f"{side}Hand"), None)
            if hand is None:
                raise RuntimeError(f"Missing {side}Hand bone")
            print(f"[verify] Synthesizing {mid_name} bone from {hand.name}", flush=True)
            nb = ebones.new(f"mixamorig:{mid_name}")
            nb.parent = hand
            d = (hand.tail - hand.head)
            if d.length < 1e-4:
                d = Vector((0, 0, -0.08))
            nb.head = hand.head + d * 0.85
            nb.tail = nb.head + d * 0.45

    # Remove any stray root bones that are not Hips or descendants of Hips
    for b in list(ebones):
        p = b
        while p.parent is not None:
            p = p.parent
        if p != hips:
            print(f"[verify] Removing stray root bone {b.name}", flush=True)
            ebones.remove(b)

    # Verify all 22 core bones and parent links
    by_clean_eb = {strip_mixamo(b.name): b for b in ebones}
    missing = [name for name in MOCAP_BONES if name not in by_clean_eb]
    if missing:
        raise RuntimeError(f"Missing required Mixamo bones: {missing}. Have: {sorted(by_clean_eb.keys())}")
    for name, req_parent in REQUIRED_PARENT.items():
        b = by_clean_eb[name]
        got_parent = strip_mixamo(b.parent.name) if b.parent else None
        if got_parent != req_parent:
            print(f"[verify] Reparenting {name}: {got_parent} -> {req_parent}", flush=True)
            b.parent = by_clean_eb[req_parent] if req_parent else None

    bpy.ops.object.mode_set(mode="OBJECT")

    # Smooth-shade meshes (clearing any flat split normals from FBX) and normalize skin weights
    for m in keep_meshes:
        bpy.ops.object.select_all(action="DESELECT")
        m.select_set(True)
        bpy.context.view_layer.objects.active = m
        try:
            bpy.ops.mesh.customdata_custom_splitnormals_clear()
        except Exception:
            pass
        if len(m.data.polygons) > 0:
            m.data.polygons.foreach_set("use_smooth", [True] * len(m.data.polygons))
        m.data.update()
        bpy.ops.object.vertex_group_limit_total(group_select_mode="ALL", limit=4)
        bpy.ops.object.vertex_group_normalize_all(group_select_mode="ALL", lock_active=False)

    # Pack images and export GLB
    bpy.ops.file.pack_all()
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format="GLB",
        export_yup=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="AUTO",
        export_skins=True,
        export_all_influences=False,
        export_def_bones=False,
        export_animations=False,
    )
    lo2, hi2 = world_bbox(keep_meshes)
    print(
        f"[verify] Exported {out_path} ({out_path.stat().st_size / 1e6:.2f} MB) | "
        f"bones={len(arm.data.bones)} | height={hi2.z - lo2.z:.3f}m | "
        f"bbox=({lo2.x:.2f}..{hi2.x:.2f}, {lo2.y:.2f}..{hi2.y:.2f}, {lo2.z:.2f}..{hi2.z:.2f})",
        flush=True,
    )


if __name__ == "__main__":
    main()
