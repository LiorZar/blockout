#!/usr/bin/env python3
"""Build and render the mannequin for Practice Soldier 1 (Sage, 1.75 m, stocky) + shared wooden-sword.glb."""

from __future__ import annotations

import argparse
from pathlib import Path

from soldier_builder import SoldierColors, SoldierSpec, build_and_render


SPEC = SoldierSpec(
    id="practice-soldier-1",
    name="Practice Soldier 1 (Sage)",
    height=1.75,
    colors=SoldierColors(
        skin="#d99a6c",
        skin_lip="#b46e48",
        hair="#432615",
        brow="#331d10",
        iris="#5b3418",
        tunic="#717b58",       # muted sage green (lightest of the three)
        tunic_trim="#c59748",  # ochre trim
        sleeve="#dfd0b2",      # pale cream/wheat linen
        leather_strap="#7c4b2e",
        leather_belt="#683d25",
        leather_glove="#5d3822",
        leather_boot="#653d26",
        boot_sole="#3e2517",
        trousers="#835732",    # earthy medium brown
        steel="#85868b",       # satin steel
        steel_band="#737378",
        brass="#c59642",       # aged brass
        wood_blade="#e0a458",  # honey oak
        wood_guard="#d39448",
        sword_wrap="#693e25",
    ),
    # Stocky compact athletic build (1.75 m)
    hips_z_frac=0.510,
    shoulder_z_frac=0.790,
    neck_z_frac=0.832,
    head_base_z_frac=0.868,
    shoulder_x=0.208,
    hip_x=0.104,
    chest_rx=0.215,
    chest_ry=0.144,
    waist_rx=0.174,
    waist_ry=0.122,
    pelvis_rx=0.190,
    pelvis_ry=0.134,
    neck_r=0.066,
    upper_arm_len=0.262,
    forearm_len=0.242,
    hand_len=0.150,
    arm_scale=1.06,
    leg_scale=1.06,
    # Square jaw, prominent thick dark brows, wry smile
    head_rx=0.090,
    head_ry=0.101,
    head_rz=0.114,
    jaw_width=0.98,
    chin_width=0.82,
    chin_jut=0.017,
    nose_len=0.037,
    nose_width=0.028,
    nose_tip_up=0.004,
    brow_thickness=0.014,
    brow_style="cocked",
    smile_asymmetry=0.007,
    has_beard=False,
    has_freckles=False,
    hair_style="wavy_chestnut",
    strap_from_right=True,
    strap_back_buckle=False,
    helmet_center_rivets=3,
    helmet_brass_trim=False,
    shoulder_cap_stud=True,
    boot_ankle_buckle=True,
    sword_scroll_guard=False,
    sword_len=0.94,
)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out-dir", required=True, help="Output directory for renders, .blend, and .glb")
    ap.add_argument("--check-poses-dir", default="", help="Optional diagnostic folder for walk/lunge stress checks")
    args = ap.parse_args()
    check_dir = Path(args.check_poses_dir) if args.check_poses_dir else None
    build_and_render(SPEC, Path(args.out_dir), export_wooden_sword=True, check_poses_dir=check_dir)


if __name__ == "__main__":
    main()
