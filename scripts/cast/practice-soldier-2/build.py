#!/usr/bin/env python3
"""Build and render the mannequin for Practice Soldier 2 (Olive, 1.82 m, broad & muscular)."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "practice-soldier-1"))
from soldier_builder import SoldierColors, SoldierSpec, build_and_render


SPEC = SoldierSpec(
    id="practice-soldier-2",
    name="Practice Soldier 2 (Olive)",
    height=1.82,
    colors=SoldierColors(
        skin="#a1613a",        # warm medium-deep brown skin
        skin_lip="#874b2c",
        hair="#1c1613",        # very dark black tight curls
        brow="#181311",
        beard="#1b1512",       # full black beard & curled moustache
        iris="#4a2812",        # warm brown eyes
        tunic="#53572d",       # deep warm olive moss green
        tunic_trim="#c8943c",  # warm ochre trim
        sleeve="#d9b074",      # warm golden-tan rolled linen sleeves
        leather_strap="#744528",
        leather_belt="#623821",
        leather_glove="#5a3520",
        leather_boot="#613a24",
        boot_sole="#3a2215",
        trousers="#885830",    # warm brown trousers
        steel="#767376",       # slightly darker weathered satin steel
        steel_band="#686465",
        brass="#c6963e",       # aged brass
        wood_blade="#dfa052",  # honey oak
        wood_guard="#d19044",
        sword_wrap="#663c24",
    ),
    # Broad, brawny, towering veteran build (1.82 m)
    hips_z_frac=0.512,
    shoulder_z_frac=0.796,
    neck_z_frac=0.836,
    head_base_z_frac=0.870,
    shoulder_x=0.238,
    hip_x=0.114,
    chest_rx=0.248,
    chest_ry=0.164,
    waist_rx=0.196,
    waist_ry=0.138,
    pelvis_rx=0.210,
    pelvis_ry=0.148,
    neck_r=0.074,
    upper_arm_len=0.282,
    forearm_len=0.258,
    hand_len=0.160,
    arm_scale=1.18,
    leg_scale=1.14,
    # Broad head, wide nose, full sculpted black beard & curled moustache
    head_rx=0.093,
    head_ry=0.103,
    head_rz=0.116,
    jaw_width=0.92,
    chin_width=0.78,
    chin_jut=0.012,
    nose_len=0.036,
    nose_width=0.034,
    nose_tip_up=0.002,
    brow_thickness=0.014,
    brow_style="strong",
    smile_asymmetry=0.001,
    has_beard=True,
    has_freckles=False,
    hair_style="tight_curls",
    strap_from_right=False,    # Reversed! Left shoulder -> Right hip!
    strap_back_buckle=False,
    helmet_center_rivets=4,
    helmet_brass_trim=False,   # Steel bands with brass rivets (matching sheet!)
    shoulder_cap_stud=False,
    boot_ankle_buckle=False,
    sword_scroll_guard=False,
    sword_len=0.98,
)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out-dir", required=True, help="Output directory for renders, .blend, and .glb")
    ap.add_argument("--check-poses-dir", default="", help="Optional diagnostic folder for walk/lunge stress checks")
    args = ap.parse_args()
    check_dir = Path(args.check_poses_dir) if args.check_poses_dir else None
    build_and_render(SPEC, Path(args.out_dir), export_wooden_sword=False, check_poses_dir=check_dir)


if __name__ == "__main__":
    main()
