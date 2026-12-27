#!/usr/bin/env python3
"""Build and render the mannequin for Practice Soldier 3 (Pine, 1.83 m, slim & lanky)."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "practice-soldier-1"))
from soldier_builder import SoldierColors, SoldierSpec, build_and_render


SPEC = SoldierSpec(
    id="practice-soldier-3",
    name="Practice Soldier 3 (Pine)",
    height=1.83,
    colors=SoldierColors(
        skin="#e9b58e",        # fair warm peach skin
        skin_lip="#c67d58",
        hair="#9d4c1e",        # copper-auburn tousled waves
        brow="#6b3417",        # warm auburn-brown arched brows
        iris="#a66c1c",        # bright amber-hazel eyes
        freckle="#c27a50",
        tunic="#3d553a",       # cooler deep pine green
        tunic_trim="#c89440",  # ochre trim
        sleeve="#dfd2b9",      # pale oatmeal / cream linen sleeves
        leather_strap="#7a492b",
        leather_belt="#683e26",
        leather_glove="#5e3a25",
        leather_boot="#674029",
        boot_sole="#3f2618",
        trousers="#865834",    # warm earthy brown trousers
        steel="#7e8086",       # satin steel
        steel_band="#6d6f76",
        brass="#c69642",       # aged brass
        wood_blade="#e1a65a",  # honey oak
        wood_guard="#d4954a",
        sword_wrap="#6a4027",
    ),
    # Slim, lanky, long-limbed build (1.83 m)
    hips_z_frac=0.528,
    shoulder_z_frac=0.798,
    neck_z_frac=0.826,
    head_base_z_frac=0.868,    # visibly longer slender neck with clean helmet clearance!
    shoulder_x=0.178,
    hip_x=0.092,
    chest_rx=0.180,
    chest_ry=0.122,
    waist_rx=0.142,
    waist_ry=0.104,
    pelvis_rx=0.160,
    pelvis_ry=0.114,
    neck_r=0.055,
    upper_arm_len=0.295,
    forearm_len=0.272,
    hand_len=0.158,
    arm_scale=0.88,
    leg_scale=0.90,
    # Expressive long narrow face, pointed chin, long nose, arched brows, freckles
    head_rx=0.081,
    head_ry=0.096,
    head_rz=0.116,
    jaw_width=0.60,
    chin_width=0.46,
    chin_jut=0.014,
    nose_len=0.041,
    nose_width=0.023,
    nose_tip_up=0.006,
    brow_thickness=0.010,
    brow_style="arched",
    smile_asymmetry=0.002,
    has_beard=False,
    has_freckles=True,
    hair_style="tousled_auburn",
    strap_from_right=True,
    strap_back_buckle=True,    # Back strap buckle visible in back reference!
    helmet_center_rivets=4,
    helmet_brass_trim=False,
    shoulder_cap_stud=False,
    boot_ankle_buckle=True,
    sword_scroll_guard=True,   # Scrolled spiral wooden crossguard tips!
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
