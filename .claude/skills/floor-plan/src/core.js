// @part core.js
"use strict";
const CFG = JSON.parse(document.getElementById("fp-config").textContent);
const KEY = CFG.storageKey || "floorplan-v1";
const MOVES = CFG.moves || [{ id: "static", name: "Static", prompt: "The camera is locked off on a tripod and does not move." }];
const SPEED = CFG.speedWords || { slow: "slowly", medium: "steadily", fast: "rapidly" };
const BG = "#161b21";
const T = {
    door:       { label: "Door", w: 1.1, d: 0.32, kind: "door", fill: "#c9a26b", cat: "Room", sym: "door" },
    ddoor:      { label: "Double door", w: 1.6, d: 0.32, kind: "ddoor", fill: "#c9a26b", cat: "Room", sym: "ddoor" },
    sdoor:      { label: "Sliding door", w: 1.6, d: 0.32, kind: "sdoor", fill: "#c9a26b", cat: "Room", sym: "sdoor" },
    arch:       { label: "Open arch", w: 1.6, d: 0.32, kind: "arch", fill: "#c9a26b", cat: "Room", sym: "arch" },
    window:     { label: "Window", w: 1.3, d: 0.32, kind: "window", fill: "#8fc3e8", cat: "Room", sym: "window" },
    pier:       { label: "Pier / column", w: 1.1, d: 1.1, h: 3.5, fill: "#b9ae98", cat: "Room", sym: "pier" },
    column:     { label: "Column", w: 0.4, d: 0.4, h: 3.0, shape: "circle", fill: "#b9ae98", cat: "Room", sym: "column" },
    stairs:     { label: "Stairs", w: 1.0, d: 3.0, h: 3.0, fill: "#4a505a", cat: "Room", sym: "stairs" },
    table:      { label: "Table", w: 1.2, d: 0.8, h: 0.75, fill: "#8a6a4a", cat: "Furniture", sym: "table" },
    table4:     { label: "Table + 4 chairs", w: 1.4, d: 1.8, h: 0.75, fill: "#8a6a4a", cat: "Furniture", sym: "table4" },
    rtable:     { label: "Round table", w: 1.0, d: 1.0, h: 0.75, shape: "circle", fill: "#8a6a4a", cat: "Furniture", sym: "rtable" },
    chair:      { label: "Chair", w: 0.45, d: 0.45, h: 0.9, kind: "chair", fill: "#a07a52", cat: "Furniture", sym: "chair" },
    stool:      { label: "Stool", w: 0.4, d: 0.4, h: 0.45, shape: "circle", fill: "#a07a52", cat: "Furniture", sym: "round" },
    bench:      { label: "Bench", w: 1.6, d: 0.4, h: 0.45, fill: "#a07a52", cat: "Furniture", sym: "bench" },
    bed:        { label: "Bed", w: 1.4, d: 2.0, h: 0.5, fill: "#5d6470", cat: "Furniture", sym: "bed" },
    sofa:       { label: "Sofa", w: 2.0, d: 0.9, h: 0.85, fill: "#5d6470", cat: "Furniture", sym: "sofa" },
    armchair:   { label: "Armchair", w: 0.85, d: 0.85, h: 0.9, fill: "#5d6470", cat: "Furniture", sym: "sofa" },
    desk:       { label: "Desk", w: 1.4, d: 0.7, h: 0.75, fill: "#8a6a4a", cat: "Furniture", sym: "table" },
    counter:    { label: "Bar counter", w: 0.6, d: 3.0, h: 1.1, fill: "#6f5a44", cat: "Furniture", sym: "table" },
    shelf:      { label: "Shelf unit", w: 1.2, d: 0.5, h: 2.85, fill: "#6f5a44", cat: "Storage", sym: "shelf" },
    wardrobe:   { label: "Wardrobe", w: 1.2, d: 0.6, h: 2.0, fill: "#6f5a44", cat: "Storage", sym: "wardrobe" },
    chest:      { label: "Chest", w: 0.9, d: 0.5, h: 0.5, fill: "#6f5a44", cat: "Storage", sym: "chest" },
    crate:      { label: "Crate", w: 0.6, d: 0.6, h: 0.5, fill: "#7d6347", cat: "Storage", sym: "crate" },
    barrel:     { label: "Barrel", w: 0.6, d: 0.6, h: 0.8, shape: "circle", fill: "#7d6347", cat: "Storage", sym: "barrel" },
    spears:     { label: "Spear rack", w: 0.35, d: 0.75, h: 2.4, fill: "#7d6347", cat: "Storage", sym: "rack" },
    rack:       { label: "Wall rack", w: 1.2, d: 0.15, h: 1.5, fill: "#5a5f66", cat: "Storage", sym: "rack" },
    workbench:  { label: "Workbench", w: 0.9, d: 3.0, h: 0.85, fill: "#8a6a4a", cat: "Workshop", sym: "workbench" },
    anvil:      { label: "Anvil on stump", w: 0.7, d: 0.7, h: 0.9, kind: "anvil", shape: "circle", fill: "#5a5f66", cat: "Workshop", sym: "anvil" },
    forge:      { label: "Forge", w: 1.15, d: 1.05, h: 3.5, fill: "#a3664f", cat: "Workshop", sym: "forge" },
    lathe:      { label: "Lathe", w: 0.45, d: 1.5, h: 1.2, fill: "#5a5f66", cat: "Workshop", sym: "lathe" },
    grindstone: { label: "Grindstone", w: 0.6, d: 0.6, h: 1.0, fill: "#5a5f66", cat: "Workshop", sym: "grind" },
    fireplace:  { label: "Fireplace", w: 1.5, d: 0.6, h: 1.2, fill: "#6b5a52", cat: "Fire & light", sym: "fire" },
    brazier:    { label: "Brazier / light", w: 0.6, d: 0.6, h: 1.0, shape: "circle", reach: 2, fill: "#5a5f66", cat: "Fire & light", sym: "light" },
    lamp:       { label: "Lamp", w: 0.4, d: 0.4, h: 1.6, shape: "circle", reach: 3, fill: "#c9b98a", cat: "Fire & light", sym: "light" },
    car:        { label: "Vehicle", w: 1.8, d: 4.5, h: 1.5, fill: "#55606e", cat: "Outdoor", sym: "car" },
    cart:       { label: "Cart", w: 1.4, d: 2.4, h: 1.2, fill: "#7d6347", cat: "Outdoor", sym: "cart" },
    tree:       { label: "Tree", w: 3.0, d: 3.0, h: 6.0, shape: "circle", fill: "#4f6b45", cat: "Outdoor", sym: "tree" },
    rock:       { label: "Rock", w: 1.2, d: 0.9, h: 0.8, fill: "#6d6f73", cat: "Outdoor", sym: "rock" },
    prop:       { label: "Small prop", w: 0.3, d: 0.2, h: 0.15, fill: "#c09a58", cat: "Props", sym: "box" },
    other:      { label: "Object", w: 1.0, d: 1.0, fill: "#7a7f86", cat: "Props", sym: "box" },
    rug:        { label: "Rug", w: 2.0, d: 1.4, h: 0.01, fill: "#5c4a5e", cat: "Props", sym: "rug" },
    plant:      { label: "Plant", w: 0.5, d: 0.5, h: 1.0, shape: "circle", fill: "#5f8a4f", cat: "Props", sym: "plant" },
    person:     { label: "Person", w: 0.5, d: 0.5, kind: "mark", fill: "#8a96a8", cat: "Cast", sym: "actor" },
    camera:     { label: "Camera", w: 0.5, d: 0.5, kind: "camera", fill: "#f0b44c", lens: 35, cat: "Camera", sym: "camera" },
};
const CATS = ["Room", "Furniture", "Storage", "Workshop", "Fire & light", "Outdoor", "Props", "Cast", "Camera"];
const OPENING_KINDS = ["door", "ddoor", "sdoor", "arch", "window"];
const normDeg = (a) => ((a % 360) + 360) % 360;
const LAYERS = [["walls", "Walls & openings"], ["furniture", "Furniture & props"], ["cast", "Cast & paths"], ["cameras", "Cameras & 180° line"], ["dims", "Dimensions"], ["notes", "Notes & pen"], ["trace", "Trace image"]];
const WALL_LAYER_TYPES = ["pier", "column", "stairs"];
const SENSORS = { super16: [12.52, 7.41], super35: [24.89, 18.66], fullFrame: [36, 24], imax65: [52.63, 23.01] };
const ASPECTS = { "16:9": 16 / 9, "9:16": 9 / 16, "2.39:1": 2.39, "4:3": 4 / 3, "1:1": 1 };
const LENSES = [12, 16, 24, 35, 50, 85, 100, 135];
const CAM_COLORS = ["#f0b44c", "#5cc8d6", "#b48ae0", "#9bbf6a", "#e58aa8", "#e8833a", "#8fc3e8", "#d6cdbb"];
const STR_KEYS = ["label", "text", "color", "asset", "move", "aimAt", "over", "shot", "sensor", "aspect", "words"];
const DROP_EMPTY = ["aimAt", "over", "shot"];
const CLAMPS = { lens: [4, 1200], height: [0, Infinity], tilt: [-90, 90], moveDist: [0, Infinity], moveDeg: [0, 360] };
const RAIL_MOVES = { "dolly-in": [-1, 0], "crash-in": [-1, 0], "dolly-out": [1, 0], "truck-right": [0, -1], "side-track-right": [0, -1], "truck-left": [0, 1], "side-track-left": [0, 1] };
const SHOT_WORDS = { EWS: "Extreme wide shot", WS: "Wide shot", FS: "Full shot", MS: "Medium shot", MCU: "Medium close-up", CU: "Close-up", ECU: "Extreme close-up" };
const PAN_MOVES ={ "pan-left": 1, "pan-right": -1, "whip-pan": 1 };
const ARC_MOVES = { "arc-left": [-1, 0], "arc-right": [1, 0], orbit: [1, 180], "orbit-360": [1, 360] };
const degMove = (m) => !!(PAN_MOVES[m] || (ARC_MOVES[m] && !ARC_MOVES[m][1]));
const PNG_PPM = 100;
const REF_POINT = { aimAt: "aimPoint", over: "overPoint" };
for (const k in CFG.types || {}) {
    const base = T[k];
    T[k] = Object.assign({}, base || {}, CFG.types[k]);
    if (!base && "mark" !== T[k].kind && !T[k].cat) T[k].cat = "This plan";
}
const svg = document.getElementById("svg");
const propsEl = document.getElementById("props");
const camsEl = document.getElementById("cams");
let s_id = 1;
let S = null;
let U = null;
let sel = null;
let tool = "select";
let armed = null;
let armedCast = null;
let libCat = null;
let view = { x: -9, z: -6.5, w: 20, h: 14 };
let chainLast = null;
let pathActor = null;
let LAYER_OVR = null;
let hover = null;
let measure = null;
let cursorP = null;
let drag = null;
let spaceDown = false;
let undoS = [];
let redoS = [];
let snapStep = 0.05;
let propUndoPending = false;
let propsDown = false;
let propsStale = false;
let camsDown = false;
let camsStale = false;
let saveTimer = 0;
let V = { solo: null, camsOff: false, layers: {} };
let camsHtml = "";

const uid = () => "e" + Date.now().toString(36) + (s_id++);
const r3 = (v) => Math.round(v * 1000) / 1000;
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const snapV = (v) => snapStep ? +(Math.round(v / snapStep) * snapStep).toFixed(4) : v;
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const ortho = (a, b) => Math.abs(b.x - a.x) >= Math.abs(b.z - a.z) ? { x: b.x, z: a.z } : { x: a.x, z: b.z };

const isCam = (it) => "camera" === (T[it.type] || {}).kind;
