#!/usr/bin/env python3
"""Headless Make-It-Animatable v2 auto-rigger: GLB -> Mixamo FBX (zero Gradio)."""

import argparse
import gc
import os
import sys
import time
from argparse import Namespace
from pathlib import Path

import numpy as np
import scipy.sparse as sp
import torch
import torch.nn.functional as F
import trimesh
from huggingface_hub import snapshot_download
from pytorch3d.transforms import Transform3d


def log(msg: str) -> None:
    print(f"[mia-rig {time.strftime('%H:%M:%S')}] {msg}", flush=True)


def get_conflict_mask(dominant_idx: torch.Tensor, fn1, fn2, bones_idx_dict: dict[str, int]):
    idx1 = torch.tensor(tuple(v for k, v in bones_idx_dict.items() if fn1(k))).to(dominant_idx)
    idx2 = torch.tensor(tuple(v for k, v in bones_idx_dict.items() if fn2(k))).to(dominant_idx)
    mask2 = torch.isin(torch.arange(len(bones_idx_dict), device=dominant_idx.device), idx2)
    pts_mask1 = torch.isin(dominant_idx, idx1).unsqueeze(-1).expand([*dominant_idx.shape, len(bones_idx_dict)]).clone()
    pts_mask1[:, :, ~mask2] = False
    return pts_mask1


def get_dominant_idx(bw: np.ndarray, verts: np.ndarray, faces: np.ndarray) -> np.ndarray:
    is_torch = False
    if isinstance(bw, torch.Tensor):
        bw = bw.squeeze(0).numpy()
        is_torch = True
    if isinstance(verts, torch.Tensor):
        verts = verts.squeeze(0).numpy()

    if faces is None or faces.shape[0] < 1000:
        dominant_idx = np.argmax(bw, axis=-1)
    else:
        n = len(verts)
        row, col = [], []
        for face in faces:
            row.extend([face[0], face[0], face[1], face[1], face[2], face[2]])
            col.extend([face[1], face[2], face[0], face[2], face[0], face[1]])
        adj = sp.coo_matrix((np.ones(len(row)), (row, col)), shape=(n, n))
        adj = (adj + sp.eye(n, format="coo")).tocsr()
        adj.data[:] = 1.0
        k_ring = adj.copy()
        for _ in range(5):
            k_ring = k_ring @ adj
            k_ring.data[:] = 1.0
        dominant_idx = np.argmax(k_ring @ bw, axis=1)

    if is_torch:
        dominant_idx = torch.from_numpy(dominant_idx).unsqueeze(0)
    return dominant_idx


def bw_post_process(bw: torch.Tensor, bones_idx_dict: dict[str, int], mixamo_prefix: str, no_fingers=True, verts=None, faces=None):
    if no_fingers:
        for side in ("Left", "Right"):
            hand_idx = bones_idx_dict[f"{mixamo_prefix}{side}Hand"]
            finger_indices = [
                v for k, v in bones_idx_dict.items()
                if k.startswith(f"{mixamo_prefix}{side}Hand") and k != f"{mixamo_prefix}{side}Hand"
            ]
            for fi in finger_indices:
                bw[..., hand_idx] = bw[..., hand_idx] + bw[..., fi]
                bw[..., fi] = 0.0

    # Suppress left/right arm-leg cross-bleeding via topological dominant region
    dominant = get_dominant_idx(bw, verts, faces)
    is_left = lambda k: "Left" in k
    is_right = lambda k: "Right" in k
    is_arm = lambda k: any(w in k for w in ("Arm", "Hand"))
    is_leg = lambda k: any(w in k for w in ("Leg", "Foot", "Toe"))
    is_torso = lambda k: any(w in k for w in ("Hips", "Spine", "Neck", "Head"))

    for fn1, fn2 in [
        (lambda k: is_left(k) and is_arm(k), lambda k: is_right(k) or is_leg(k)),
        (lambda k: is_right(k) and is_arm(k), lambda k: is_left(k) or is_leg(k)),
        (lambda k: is_left(k) and is_leg(k), lambda k: is_right(k) or is_arm(k)),
        (lambda k: is_right(k) and is_leg(k), lambda k: is_left(k) or is_arm(k)),
        (is_torso, lambda k: is_arm(k) or is_leg(k)),
    ]:
        bw[get_conflict_mask(dominant, fn1, fn2, bones_idx_dict)] = 0.0

    # Keep top-4 weights and renormalize
    top_vals, top_idx = torch.topk(bw, k=min(4, bw.shape[-1]), dim=-1)
    clean = torch.zeros_like(bw)
    clean.scatter_(-1, top_idx, top_vals)
    denom = clean.sum(dim=-1, keepdim=True).clamp_min(1e-8)
    return clean / denom


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--mia-dir", required=True)
    ap.add_argument("--input", required=True)
    ap.add_argument("--output-fbx", required=True)
    ap.add_argument("--fallback-template", default="")
    ap.add_argument("--no-fingers", action="store_true", default=True)
    args = ap.parse_args()

    mia_dir = Path(args.mia_dir).resolve()
    os.chdir(mia_dir)
    sys.path.insert(0, str(mia_dir))

    # Download MIA v2 checkpoints if missing
    v2_ckpts = [
        mia_dir / "output/best/v2/bw_joints.pth",
        mia_dir / "output/best/v2/joints_coarse.pth",
    ]
    if not all(p.exists() for p in v2_ckpts):
        log("Downloading Make-It-Animatable v2 checkpoints from Hugging Face...")
        snapshot_download(
            repo_id="jasongzy/Make-It-Animatable",
            allow_patterns=["output/best/v2/**"],
            local_dir=str(mia_dir),
        )

    # Ensure data/Mixamo/bones.fbx exists before importing util.dataset_mixamo
    bones_fbx = mia_dir / "data/Mixamo/bones.fbx"
    if not bones_fbx.exists():
        bones_fbx.parent.mkdir(parents=True, exist_ok=True)
        try:
            log("Trying to fetch bones.fbx from jasongzy/Mixamo dataset...")
            snapshot_download(
                repo_id="jasongzy/Mixamo",
                repo_type="dataset",
                allow_patterns=["bones*.fbx"],
                local_dir=str(mia_dir / "data/Mixamo"),
            )
        except Exception as e:
            log(f"Could not fetch jasongzy/Mixamo ({e}); using fallback Mixamo template.")
        if not bones_fbx.exists() and args.fallback_template and os.path.isfile(args.fallback_template):
            os.symlink(os.path.abspath(args.fallback_template), str(bones_fbx))
            log(f"Symlinked {args.fallback_template} -> {bones_fbx}")

    from model import PCAE
    from util.dataset_mixamo import (
        BONES_IDX_DICT,
        JOINTS_NUM,
        KINEMATIC_TREE,
        MIXAMO_PREFIX,
        TEMPLATE_PATH,
        get_hips_transform,
    )
    from util.utils import fix_random, get_normalize_transform, sample_mesh
    import app_blender

    fix_random()
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    log(f"MIA v2 device: {device}")

    N = 32768
    hands_resample_ratio = 0.5

    log("Loading coarse joint localization model...")
    model_coarse = PCAE(
        ae_type="hy3d2.1",
        N=N,
        input_normal=True,
        deterministic=True,
        hierarchical_ratio=0.0,
        output_dim=JOINTS_NUM,
        predict_bw=True,
        predict_joints=True,
        predict_joints_tail=True,
        joints_attn_causal=False,
    )
    model_coarse.load("output/best/v2/joints_coarse.pth")
    model_coarse.to(device).eval()

    log(f"Loading input mesh: {args.input}")
    mesh: trimesh.Trimesh = trimesh.load(args.input, force="mesh")
    verts_np = np.array(mesh.vertices, dtype=np.float32)
    verts_normal_np = np.array(mesh.vertex_normals, dtype=np.float32)
    faces_np = np.array(mesh.faces)

    pts_np = sample_mesh(mesh, N, get_normals=True).astype(np.float32)
    pts_t = torch.from_numpy(pts_np).unsqueeze(0)
    pts, pts_normal = torch.chunk(pts_t, 2, dim=-1)
    verts = torch.from_numpy(verts_np).unsqueeze(0)
    verts_normal = torch.from_numpy(verts_normal_np).unsqueeze(0)

    # Step 1: Coarse localization -> align to canonical Hips frame
    norm = get_normalize_transform(pts, keep_ratio=True, recenter=True)
    pts = norm.transform_points(pts)
    pts_normal = F.normalize(norm.transform_normals(pts_normal), dim=-1)
    verts = norm.transform_points(verts)
    verts_normal = F.normalize(norm.transform_normals(verts_normal), dim=-1)

    with torch.no_grad(), torch.amp.autocast("cuda", enabled=True):
        joints_c = model_coarse.forward(torch.cat([pts.to(device), pts_normal.to(device)], dim=-1)).joints.float().cpu()
    del model_coarse
    gc.collect()
    torch.cuda.empty_cache()

    joints_c_head, joints_c_tail = joints_c[..., :3], joints_c[..., 3:]
    hips = joints_c_head[:, BONES_IDX_DICT[f"{MIXAMO_PREFIX}Hips"]]
    rightupleg = joints_c_head[:, BONES_IDX_DICT[f"{MIXAMO_PREFIX}RightUpLeg"]]
    leftupleg = joints_c_head[:, BONES_IDX_DICT[f"{MIXAMO_PREFIX}LeftUpLeg"]]
    rotate = Transform3d(matrix=get_hips_transform(hips, rightupleg, leftupleg).transpose(-1, -2))
    global_transform = norm.compose(rotate)

    verts = rotate.transform_points(verts)
    verts_normal = F.normalize(rotate.transform_normals(verts_normal), dim=-1)
    mesh.vertices = verts.squeeze(0).cpu().numpy()

    joints_tail_hips = rotate.transform_points(joints_c_tail).squeeze(0).cpu().numpy()
    hands_centers = [
        joints_tail_hips[BONES_IDX_DICT[f"{MIXAMO_PREFIX}LeftHand"]],
        joints_tail_hips[BONES_IDX_DICT[f"{MIXAMO_PREFIX}RightHand"]],
    ]
    pts_np2 = sample_mesh(
        mesh,
        N,
        get_normals=True,
        attn_ratio=hands_resample_ratio,
        attn_centers=hands_centers,
        attn_geo_ratio=0.0,
    ).astype(np.float32)
    pts, pts_normal = torch.chunk(torch.from_numpy(pts_np2).unsqueeze(0), 2, dim=-1)

    norm2 = get_normalize_transform(pts, keep_ratio=True, recenter=False)
    pts = norm2.transform_points(pts)
    verts = norm2.transform_points(verts)
    global_transform = global_transform.compose(norm2)

    # Step 2: Fine joints + blend weights prediction
    log("Loading fine bw_joints model...")
    model_bw = PCAE(
        ae_type="hy3d2.1",
        N=N,
        input_normal=True,
        deterministic=True,
        hierarchical_ratio=hands_resample_ratio,
        output_dim=JOINTS_NUM,
        kinematic_tree=KINEMATIC_TREE,
        predict_bw=True,
        bw_dot=False,
        predict_joints=True,
        predict_joints_tail=True,
        joints_attn_causal=False,
    )
    model_bw.load("output/best/v2/bw_joints.pth")
    model_bw.to(device).eval()

    log("Predicting Mixamo joints and skinning weights...")
    pts_in = torch.cat([pts.to(device), pts_normal.to(device)], dim=-1)
    with torch.no_grad(), torch.amp.autocast("cuda", enabled=True):
        joints = model_bw.forward(pts_in).joints.float().cpu()
        bw_chunks = []
        for vc, vnc in zip(torch.split(verts, 100000, dim=-2), torch.split(verts_normal, 100000, dim=-2)):
            bw_c = model_bw.forward(pts_in, torch.cat([vc.to(device), vnc.to(device)], dim=-1)).bw.float().cpu()
            bw_chunks.append(bw_c)
        bw = torch.cat(bw_chunks, dim=-2)
    del model_bw
    gc.collect()
    torch.cuda.empty_cache()

    # Post-process weights
    log("Post-processing blend weights...")
    bw = bw_post_process(bw, BONES_IDX_DICT, MIXAMO_PREFIX, no_fingers=args.no_fingers, verts=verts, faces=faces_np)

    # Restore to input coordinates so mesh keeps its original scale/frame
    t_inv = global_transform.inverse()
    verts = t_inv.transform_points(verts)
    joints[..., :3] = t_inv.transform_points(joints[..., :3])
    joints[..., 3:] = t_inv.transform_points(joints[..., 3:])

    mesh.vertices = verts.squeeze(0).cpu().numpy()
    joints_head_np = joints.squeeze(0)[..., :3].cpu().numpy()
    joints_tail_np = joints.squeeze(0)[..., 3:].cpu().numpy()
    bw_np = bw.squeeze(0).cpu().numpy()

    template_path = TEMPLATE_PATH if os.path.isfile(TEMPLATE_PATH) else args.fallback_template
    if not template_path or not os.path.isfile(template_path):
        raise FileNotFoundError(f"Mixamo template FBX not found (checked {TEMPLATE_PATH} and {args.fallback_template})")
    log(f"Exporting rigged FBX via Blender (template={template_path})...")

    data = dict(
        mesh=mesh,
        gs=None,
        joints=joints_head_np,
        joints_tail=joints_tail_np,
        bw=bw_np,
        pose=None,  # Keep Agatha's natural A-pose at bind; Blockout fitMocapRig handles A-pose natively.
        bones_idx_dict=dict(BONES_IDX_DICT),
        pose_ignore_list=[],
    )
    out_fbx = Path(args.output_fbx).resolve()
    out_fbx.parent.mkdir(parents=True, exist_ok=True)
    app_blender.main(
        Namespace(
            input_path=data,
            output_path=str(out_fbx),
            template_path=template_path,
            keep_raw=True,
            rest_path=None,
            pose_local=False,
            reset_to_rest=False,
            remove_fingers=args.no_fingers,
            animation_path=None,
            retarget=False,
            inplace=False,
        )
    )
    log(f"Rigged FBX saved: {out_fbx} ({out_fbx.stat().st_size / 1e6:.2f} MB)")


if __name__ == "__main__":
    main()
