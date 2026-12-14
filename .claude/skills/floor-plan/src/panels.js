// @part panels.js
//#region Cameras panel
const ic = (name) => `<svg class="ic"><use href="#i-${name}"/></svg>`;
function renderCams() {
    if (camsDown) {
        camsStale = true;
        return;
    }
    if (V.solo && !S.items.some((o) => o.id === V.solo)) V.solo = null;
    const cams = S.items.filter(isCam);
    let h = `<h4>${ic("camera")}Cameras <span>${cams.length}</span></h4>`;
    if (!cams.length) h += `<p class="none">No cameras. Press <b>C</b> or <b>Add</b>, then click the plan.</p>`;
    for (const c of cams) {
        const meta = [c.shot, c.lens + " mm", (+c.height || 0).toFixed(2) + " m"].filter(Boolean).join(" · ");
        const cls = "row" + (sel && "item" === sel.kind && sel.id === c.id ? " sel" : "") + (c.hidden ? " off" : "");
        h += `<div class="${cls}" data-row="${c.id}"><i class="chip" style="background:${esc(c.color)}"></i><div class="nm"><b><span>${esc(c.label)}</span>${crossesLine(c) ? '<i class="cross">crosses 180°</i>' : ""}</b><span>${esc(meta)}</span></div>` +
            `<button class="ib" data-act="hide" title="${c.hidden ? "Show" : "Hide"}">${ic(c.hidden ? "eyeoff" : "eye")}</button>` +
            `<button class="ib${V.solo === c.id ? " on" : ""}" data-act="solo" title="Solo: only this camera draws its cone">${ic("solo")}</button>` +
            `<button class="ib${c.locked ? " on" : ""}" data-act="lock" title="${c.locked ? "Unlock" : "Lock"}">${ic(c.locked ? "lock" : "unlock")}</button>` +
            `<button class="ib" data-act="remove" title="Remove">${ic("trash")}</button></div>`;
    }
    h += `<div class="foot"><button data-act="add" title="C">${ic("plus")}Add</button><button data-act="hideAll">${V.camsOff ? "Show all" : "Hide all"}</button><button data-act="removeAll">Remove all</button></div>`;
    if (h === camsHtml) return;
    camsHtml = h;
    camsEl.innerHTML = h;
}
function saveView() {
    try {
        localStorage.setItem(KEY + "-view", JSON.stringify(V));
    }
    catch (err) {
        toast("Could not save in this browser: " + err.message);
    }
}
function camAct(a, id) {
    const o = id ? S.items.find((i) => i.id === id) : null;
    if ("undo" === a) return undo();
    if ("add" === a) return arm("camera");
    if ("hideAll" === a) {
        V.camsOff = !V.camsOff;
        saveView();
        return render();
    }
    if ("removeAll" === a) {
        const cams = S.items.filter(isCam), kept = cams.filter((c) => c.locked).length, n = cams.length - kept;
        if (!n) return toast(kept ? "All cameras are locked" : "There are no cameras");
        pushUndo();
        S.items = S.items.filter((i) => !isCam(i) || i.locked);
        pruneSel();
        changed();
        return toast(`Removed ${n} camera${1 === n ? "" : "s"} — Ctrl+Z brings them back` + (kept ? ` · ${kept} locked kept` : ""));
    }
    if (!o) return;
    if ("solo" === a) {
        V.solo = V.solo === o.id ? null : o.id;
        saveView();
        return render();
    }
    if ("remove" === a) {
        if (o.locked) return toast("Unlock it first");
        pushUndo();
        S.items.splice(S.items.indexOf(o), 1);
        pruneSel();
        return changed();
    }
    if ("hide" === a || "lock" === a) {
        pushUndo();
        const k = "hide" === a ? "hidden" : "locked";
        o[k] = !o[k];
        changed();
    }
}
camsEl.addEventListener("click", (e) => {
    camsDown = false;
    const b = e.target.closest("[data-act]");
    const r = e.target.closest("[data-row]");
    if (b) return camAct(b.dataset.act, r ? r.dataset.row : null);
    if (r) {
        sel = { kind: "item", id: r.dataset.row };
        render();
    }
});
//#endregion

//#region Properties panel
const HELP = `<div class="help">
<h3 style="color:var(--text)">Draw the floor plan</h3>${CFG.help ? `<p style="color:var(--acc)">${CFG.help}</p>` : ""}
<p><b>Place:</b> click a piece on the left, then click on the plan. Hold <kbd>Shift</kbd> to drop several. Doors and windows snap into a wall and cut it (<kbd>Alt</kbd> drops them free).</p>
<p><b>Select:</b> click a piece; <kbd>Shift</kbd>-click adds; drag empty space to box-select; <kbd>Ctrl+A</kbd> all. The bar above a selection rotates, duplicates, locks, aligns, spaces and groups. <kbd>Ctrl+G</kbd> groups, <kbd>Alt</kbd>-click picks one piece of a group.</p>
<p><b>Edit:</b> drag to move. Corner squares resize; the round handle rotates (5° steps, <kbd>Shift</kbd> 15°). Double-click to rename. Exact numbers go in this panel.</p>
<p><b>Walls:</b> <kbd>W</kbd> click point to point, double-click or <kbd>Esc</kbd> ends; <kbd>B</kbd> drags a whole room. Walls that share an end move together.</p>
<p><b>Cast:</b> <kbd>K</kbd> click an actor, then each mark they walk to; <kbd>Enter</kbd> ends. <kbd>X</kbd> drags the 180° line from one actor to the other; cameras on the wrong side are flagged.</p>
<p><b>Measure:</b> <kbd>M</kbd> two clicks make a dimension. Rooms show their size and area.</p>
<p><b>Pen / Note:</b> sketch or write anything; I read them too.</p>
<p><b>View:</b> <kbd>Space</kbd>-drag or <kbd>H</kbd> pans, wheel zooms, <kbd>F</kbd> fits. <b>3D</b> orbits a grey-box model; <b>Lens</b> looks through a camera and scrubs its move. <b>Layers</b> hide or lock walls, furniture, cast, cameras, dimensions and notes.</p>
<p><b>Keys:</b> <kbd>Del</kbd> remove · <kbd>Ctrl+Z</kbd>/<kbd>Ctrl+Y</kbd> · <kbd>Ctrl+C</kbd>/<kbd>Ctrl+V</kbd> · <kbd>Ctrl+D</kbd> duplicate · <kbd>R</kbd> rotate 90° · <kbd>L</kbd> lock · arrows nudge 5 cm (<kbd>Shift</kbd> 50 cm) · <kbd>V W B D N C A K X M P T I</kbd> tools</p>
<p><b>Plan axes:</b> metres, north up, x east, z south. Grid 1 m (fine lines 0.5 m).</p>
<p><b>Start:</b> the starting layout (Claude's current guess, if any) is loaded. Change it, or press <b>Nothing</b> / <b>Empty room</b> and turn on <b>ghost of starting layout</b> to compare. <b>Trace image</b> puts a photo or sketch under the plan.</p>
<p><b>Done:</b> it saves in this browser by itself. Press <b>Copy for Claude</b> and paste it in chat. <b>Sheet</b> prints the plan on A4 or A3 with a title block.</p></div>`;
const num = (k, lab, v, step) => `<label>${lab}<input type="number" step="${step || 0.05}" data-k="${k}" value="${null == v || "" === v ? "" : r3(v)}"></label>`;
const txt = (k, lab, v) => `<label>${lab}<input type="text" data-k="${k}" value="${esc(v)}"></label>`;
const chk = (k, lab, v) => `<label>${lab}<input type="checkbox" data-k="${k}" ${v ? "checked" : ""}></label>`;
const btns = (dup) => `<div class="row">${dup ? `<button data-act="dup">Duplicate</button>` : ""}<button data-act="del">Delete</button></div>`;
const SENSOR_NAMES = { super16: "Super 16", super35: "Super 35", fullFrame: "Full frame", imax65: "IMAX 65" };
function camProps(o) {
    const opt = (v, lab, cur) => `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${esc(lab)}</option>`;
    const sl = (k, lab, opts) => `<label>${lab}<select data-k="${k}">${opts}</select></label>`;
    const chips = (k, list, cur) => `<div class="chips">${list.map((v) => `<button data-set="${k}:${v}"${String(v) === String(cur) ? ' class="on"' : ""}>${v}</button>`).join("")}</div>`;
    const name = (i) => i.label || (T[i.type] || T.other).label;
    const aims = S.items.filter((i) => i.id !== o.id && (i.label || i.id === o.aimAt));
    const marks = S.items.filter((i) => i.id !== o.id && "mark" === (T[i.type] || {}).kind);
    let h = `<h3><i class="chip" style="background:${esc(o.color)}"></i>${esc(o.label)}</h3>` + txt("label", "Label", o.label) + num("x", "x (east)", o.x) + num("z", "z (south)", o.z) + num("rot", "Rotation °", o.rot, 5);
    h += `<div class="sub">Shot size</div>` + chips("shot", Object.keys(SHOT_WORDS), o.shot);
    h += sl("aimAt", "Aim at", opt("", "—", o.aimAt || "") + aims.map((i) => opt(i.id, name(i), o.aimAt)).join(""));
    h += sl("over", "Over shoulder", opt("", "—", o.over || "") + marks.map((i) => opt(i.id, name(i), o.over)).join(""));
    h += `<div class="sub" data-fov>Lens · ${hfovDeg(o).toFixed(1)}° wide</div>` + chips("lens", LENSES, o.lens) + num("lens", "Lens mm", o.lens, 1);
    h += sl("sensor", "Sensor", Object.keys(SENSORS).map((k) => opt(k, SENSOR_NAMES[k] || k, o.sensor)).join(""));
    h += sl("aspect", "Aspect", Object.keys(ASPECTS).map((k) => opt(k, k, o.aspect)).join(""));
    h += num("height", "Height m", o.height) + num("tilt", "Tilt °", o.tilt, 1);
    h += sl("move", "Move", MOVES.map((m) => opt(m.id, m.name, o.move)).join(""));
    if (RAIL_MOVES[o.move]) h += num("moveDist", "Distance m", o.moveDist, 0.1);
    else if (degMove(o.move)) h += num("moveDeg", "Angle °", o.moveDeg, 5);
    if (ARC_MOVES[o.move] && !o.aimAt) h += `<p class="help">Arcs and orbits turn around the <b>Aim at</b> item; pick one.</p>`;
    h += `<label style="display:block">Shot words<textarea data-k="words">${esc(o.words)}</textarea></label>` +
        `<div class="row" style="margin-top:4px"><button data-act="rewrite" title="Write the words from the fields again">Rewrite</button></div>`;
    h += chk("hidden", "Hidden", o.hidden) + chk("locked", "Locked", o.locked) + btns(true);
    return h + `<p class="help">Rotation is the way it faces: 0 north, 90 east, 180 south, 270 west. With <b>Aim at</b> set it follows that item; dragging the round handle frees it.</p>`;
}
function selKey() {
    return sel ? sel.kind + ":" + ("multi" === sel.kind ? sel.ids.join(",") : sel.id) + ("pmark" === sel.kind ? ":" + sel.i : "") : "";
}
function syncProps() {
    const o = getSel();
    if (!o || "item" !== sel.kind) return;
    for (const el of propsEl.querySelectorAll("[data-k]")) {
        if (el === document.activeElement) continue;
        const v = o[el.dataset.k];
        if ("checkbox" === el.type) el.checked = !!v;
        else if ("number" === el.type) el.value = null == v || "" === v ? "" : r3(v);
        else el.value = null == v ? "" : v;
    }
    for (const b of propsEl.querySelectorAll("[data-set]")) {
        const i = b.dataset.set.indexOf(":");
        b.classList.toggle("on", String(o[b.dataset.set.slice(0, i)]) === b.dataset.set.slice(i + 1));
    }
    const fov = propsEl.querySelector("[data-fov]");
    if (fov) fov.textContent = `Lens · ${hfovDeg(o).toFixed(1)}° wide`;
}
function renderProps() {
    if (propsDown && propsEl.dataset.for === selKey()) {
        propsStale = true;
        return syncProps();
    }
    if (propsEl.contains(document.activeElement) && propsEl.dataset.for === selKey()) return syncProps();
    propsEl.dataset.for = selKey();
    const o = getSel();
    let h = "";
    if (sel && "multi" === sel.kind) h = `<h3>${sel.ids.length} selected</h3><p class="mut">Drag any of them to move them all. The bar above the selection aligns, spaces, groups, locks and removes them.</p>`;
    else if (!o) h = HELP;
    else if ("item" === sel.kind && isCam(o)) h = camProps(o);
    else if ("item" === sel.kind) {
        const t = T[o.type] || T.other;
        h = `<h3>${esc(t.label)}</h3>` + txt("label", "Label", o.label) + num("x", "x (east)", o.x) + num("z", "z (south)", o.z);
        if ("mark" !== t.kind && "camera" !== t.kind) h += num("w", "Width (x)", o.w) + num("d", "Depth (z)", o.d);
        h += num("rot", "Rotation °", o.rot, 5) + num("h", "Height", o.h);
        if ("door" === t.kind) h += chk("flip", "Hinge side", o.flip) + chk("swing", "Swing side", o.swing);
        else if ("ddoor" === t.kind) h += chk("swing", "Swing side", o.swing);
        if ("camera" === t.kind) h += num("lens", "Lens mm", o.lens, 1);
        h += btns(true);
        if ("mark" === t.kind || "camera" === t.kind) h += `<p class="help">Rotation is the way it faces: 0 north, 90 east, 180 south, 270 west.</p>`;
        else h += `<p class="help">Rotation is clockwise on the plan. Doors swing to the arc side; chairs face the yellow arrow.</p>`;
    }
    else if ("wall" === sel.kind) {
        h = `<h3>Wall</h3>` + num("x1", "x1", o.x1) + num("z1", "z1", o.z1) + num("x2", "x2", o.x2) + num("z2", "z2", o.z2) + num("t", "Thickness", o.t) +
            `<label>Length<input type="number" step="0.05" data-k="len" value="${r3(Math.hypot(o.x2 - o.x1, o.z2 - o.z1))}"></label>` + btns(true);
    }
    else if ("axis" === sel.kind) {
        const nm = (k) => {
            const it = o[k] && S.items.find((x) => x.id === o[k]);
            return it ? esc(it.label) : "a point";
        };
        const n = S.items.filter((c) => isCam(c) && crossesLine(c)).length;
        h = `<h3>180° line</h3><p class="mut">Between ${nm("a")} and ${nm("b")}. Cameras stay on one side of it; ${n ? `${n} camera${1 === n ? " is" : "s are"} on the other side.` : "every camera is on the safe side."}</p>` +
            `<div class="row"><button data-act="flip-side">Flip safe side</button><button data-act="del">Delete</button></div>`;
    }
    else if ("pmark" === sel.kind) {
        const a = S.items.find((x) => x.id === sel.id);
        h = `<h3>Mark ${sel.i + 2} · ${esc(a.label || "")}</h3>` + num("x", "x (east)", o.x) + num("z", "z (south)", o.z) +
            `<label>Facing °<input type="number" step="5" data-k="rot" value="${null == o.rot ? "" : o.rot}" placeholder="${markFacing(a.id, sel.i)} (travel)"></label>` + btns(false);
    }
    else if ("dim" === sel.kind)
        h = `<h3>Dimension</h3>` + num("x1", "x1", o.x1) + num("z1", "z1", o.z1) + num("x2", "x2", o.x2) + num("z2", "z2", o.z2) +
            `<label>Length<input type="number" step="0.05" data-k="len" value="${r3(Math.hypot(o.x2 - o.x1, o.z2 - o.z1))}"></label>` + btns(true);
    else if ("note" === sel.kind)
        h = `<h3>Note</h3><label style="display:block">Text<textarea data-k="text">${esc(o.text)}</textarea></label>` + num("x", "x", o.x) + num("z", "z", o.z) + num("size", "Text size", o.size || 0.3) + btns(true);
    else if ("stroke" === sel.kind)
        h = `<h3>Pen stroke</h3><label>Colour<input type="color" data-k="color" value="${o.color}"></label>` + btns(true);
    else if ("underlay" === sel.kind)
        h = `<h3>Trace image</h3>` + num("x", "Left x", o.x) + num("z", "Top z", o.z) + num("w", "Width m", o.w, 0.1) + num("op", "Opacity", o.op, 0.05) +
            `<p class="help">Drag it while <b>Move image</b> is on. Set the width so its scale matches the grid.</p><div class="row"><button data-act="udel">Remove image</button></div>`;
    propsEl.innerHTML = h;
}
propsEl.addEventListener("focusin", () => { propUndoPending = true; });
// A field's change event fires on blur, before the click it lost focus to; re-rendering then would swap the button out from under that click.
propsEl.addEventListener("pointerdown", () => { propsDown = true; }, true);
camsEl.addEventListener("pointerdown", () => { camsDown = true; }, true);
window.addEventListener("pointerup", () => {
    if (!propsDown && !camsDown) return;
    setTimeout(() => {
        const a = document.activeElement;
        if (propsDown && propsStale && !(propsEl.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) {
            propsDown = false;
            propsEl.dataset.for = "";
            renderProps();
        }
        propsDown = false;
        propsStale = false;
        camsDown = false;
        if (camsStale) {
            camsStale = false;
            renderCams();
        }
    });
}, true);
function applyProp(el) {
    const k = el.dataset.k, o = getSel();
    if (!k || !o) return;
    if (propUndoPending && "underlay" !== sel.kind) {
        pushUndo();
        propUndoPending = false;
    }
    if ("item" === sel.kind) {
        if ("move" === k || "aimAt" === k || "over" === k) propsEl.dataset.for = "";
        return setProp(o.id, k, "checkbox" === el.type ? el.checked : el.value, false);
    }
    if ("checkbox" === el.type) o[k] = el.checked;
    else if ("label" === k || "text" === k || "color" === k) o[k] = el.value;
    else {
        const v = parseFloat(el.value);
        if (isNaN(v)) {
            if ("h" === k) delete o.h;
            if ("rot" === k && "pmark" === sel.kind) delete o.rot;
            return changed();
        }
        if ("len" === k) {
            const L0 = Math.hypot(o.x2 - o.x1, o.z2 - o.z1) || 1;
            o.x2 = o.x1 + (o.x2 - o.x1) * v / L0;
            o.z2 = o.z1 + (o.z2 - o.z1) * v / L0;
        }
        else if ("rot" === k) o.rot = ((v % 360) + 360) % 360;
        else if ("w" === k || "d" === k || "t" === k || "size" === k) o[k] = Math.max(0.02, v);
        else o[k] = v;
    }
    changed();
}
function setProp(id, k, v, withUndo) {
    const o = S.items.find((i) => i.id === id);
    if (!o) return;
    let nv = v;
    if (Array.isArray(v)) nv = JSON.parse(JSON.stringify(v));
    else if ("boolean" !== typeof v && !STR_KEYS.includes(k)) {
        nv = "number" === typeof v ? v : parseFloat(v);
        if (null == v || "" === v || isNaN(nv)) {
            if ("h" !== k || null == o.h) return;
            nv = undefined;
        }
        else if ("rot" === k) nv = ((nv % 360) + 360) % 360;
        else if ("w" === k || "d" === k) nv = Math.max(0.02, nv);
        else if (CLAMPS[k]) nv = Math.min(CLAMPS[k][1], Math.max(CLAMPS[k][0], nv));
    }
    else if ("string" === typeof v || null == v) {
        nv = null == v ? "" : String(v);
        if ("" === nv && DROP_EMPTY.includes(k)) nv = undefined;
    }
    if (o[k] === nv) return;
    if (false !== withUndo) pushUndo();
    if (undefined === nv) delete o[k];
    else o[k] = nv;
    if ("words" === k) o.wordsAuto = false;
    if ("rot" === k) delete o.aimAt;
    changed();
}
propsEl.addEventListener("change", (e) => applyProp(e.target));
propsEl.addEventListener("input", (e) => {
    if ("text" === e.target.type || "TEXTAREA" === e.target.tagName) applyProp(e.target);
});
propsEl.addEventListener("click", (e) => {
    const a = e.target.dataset.act;
    if ("flip-side" === a && S.axis) {
        pushUndo();
        S.axis.side = -S.axis.side;
        return changed();
    }
    const chip = e.target.closest("[data-set]"), o = getSel();
    if (chip && o) {
        const i = chip.dataset.set.indexOf(":"), k = chip.dataset.set.slice(0, i), v = chip.dataset.set.slice(i + 1);
        propsEl.dataset.for = "";
        return setProp(o.id, k, "shot" === k && v === o.shot ? "" : v);
    }
    if ("rewrite" === a && o) {
        propsEl.dataset.for = "";
        return rewriteWords(o.id);
    }
    if ("dup" === a) duplicate();
    else if ("del" === a) delSel();
    else if ("udel" === a) {
        U = null;
        sel = null;
        saveUnderlay();
        render();
    }
});
//#endregion

//#region Palette, toolbar, export
function libraryCats() {
    const cats = Object.values(T).some((t) => "This plan" === t.cat) ? ["This plan"].concat(CATS) : CATS.slice();
    for (const k in T)
        if (T[k].cat && !cats.includes(T[k].cat)) cats.push(T[k].cat);
    return cats;
}
function libraryList() {
    const out = [];
    for (const c of libraryCats())
        for (const k in T)
            if (c === T[k].cat) out.push({ type: k, label: T[k].label, cat: c });
    return out;
}
function castList() {
    const out = (CFG.cast || []).map((c) => ({ name: c.name, color: c.color, type: "person" }));
    for (const k in CFG.types || {})
        if ("mark" === T[k].kind) out.push({ name: T[k].label, color: T[k].fill, type: k });
    return out;
}
function castColors(s) {
    for (const it of s.items) {
        if ("person" !== it.type || it.color) continue;
        const c = (CFG.cast || []).find((v) => v.name === it.label);
        if (c) it.color = c.color;
    }
    return s;
}
const RAIL_ARMS = { door: "door", window: "window", camera: "camera", actor: "person" };
const TOOL_HINTS = {
    pan: "Pan · drag to move the view",
    wall: "Wall · click to add points · double-click or Esc ends · thickness",
    room: "Room · drag from corner to corner · thickness",
    path: "Path · click an actor, then each mark · Enter ends",
    axis: "180° line · drag from one actor to the other",
    dim: "Dimension · click two points",
    pen: "Pen · drag to draw · colour",
    text: "Note · click to place a note",
};
function updateRail() {
    for (const b of document.querySelectorAll("#rail [data-tool]")) {
        const a = RAIL_ARMS[b.dataset.tool];
        b.classList.toggle("on", a ? a === armed && !armedCast : !armed && b.dataset.tool === tool);
    }
}
function railTool(name) {
    if (RAIL_ARMS[name]) return arm(RAIL_ARMS[name]);
    if ("trace" === name) return document.getElementById("uFile").click();
    setTool(name);
}
function hintText() {
    if ("3d" === modeNow()) return "3D · drag to orbit · Shift or right-drag pans · wheel zooms · Plan to edit";
    if ("lens" === modeNow()) return lensCamera() ? "Lens" : "Lens · no camera";
    if (armed) return `${armedCast ? armedCast.label : T[armed].label} · click the plan to place it · Esc cancels`;
    if ("path" === tool && pathActor) {
        const a = S.items.find((x) => x.id === pathActor);
        return `Path · ${a ? a.label : ""} · click to add mark ${(a && a.path ? a.path.length : 0) + 2} · Enter ends`;
    }
    if ("select" !== tool) return TOOL_HINTS[tool] || "";
    if (sel && "pmark" === sel.kind) return `Mark ${sel.i + 2} · drag to move · Del removes`;
    if (sel && "axis" === sel.kind) return "180° line · Del removes · flip the safe side in the panel";
    if (sel && "multi" === sel.kind) return `${sel.ids.length} selected · drag to move · Ctrl+G groups`;
    const o = getSel();
    if (!o) return "Select · click a piece · drag empty space to box-select";
    if ("wall" === sel.kind) return "Wall · drag to move · drag an end to reshape";
    if ("item" === sel.kind && isCam(o)) return `${o.label} · drag to move · round handle aims · C adds a camera`;
    const name = "item" === sel.kind ? o.label || (T[o.type] || T.other).label : { note: "Note", stroke: "Pen stroke", underlay: "Trace image", dim: "Dimension" }[sel.kind];
    return `${name} · drag to move · R rotates · Del removes`;
}
function renderHint() {
    const s = hintText(), wt = !armed && ("wall" === tool || "room" === tool), pc = !armed && "pen" === tool;
    document.getElementById("hintT").textContent = s;
    document.getElementById("wallT").hidden = !wt;
    document.getElementById("penC").hidden = !pc;
    const lens = "lens" === modeNow() && lensCamera(), lc = document.getElementById("lensCam");
    for (const id of ["lensCam", "lensInfo", "lensScrub"]) document.getElementById(id).hidden = !lens;
    if (lens) {
        const opts = lensCams().map((c) => `<option value="${esc(c.id)}"${c.id === lens.id ? " selected" : ""}>${esc(c.label)}</option>`).join("");
        if (lc.dataset.html !== opts) {
            lc.innerHTML = opts;
            lc.dataset.html = opts;
        }
        lc.value = lens.id;
        document.getElementById("lensInfo").textContent = lensLabel(lens);
    }
    document.getElementById("hint").style.display = s ? "" : "none";
}
function renderStatus() {
    const n = (f) => S.items.filter(f).length, ppm = Math.max(1, svg.clientWidth) / view.w;
    const cams = n(isCam), cast = n((i) => "mark" === (T[i.type] || {}).kind), pieces = S.items.length - cams - cast;
    const parts = [cursorP ? `x ${cursorP.x.toFixed(2)}  z ${cursorP.z.toFixed(2)} m` : "x –  z – m", `snap ${snapStep ? Math.round(snapStep * 100) + " cm" : "off"}`, ("plan" === modeNow() ? `zoom ${Math.round(ppm / 50 * 100)}%` : ("3d" === modeNow() ? "3D view" : "Lens view")), `${cams} camera${1 === cams ? "" : "s"}`, `${cast} cast`, `${pieces} piece${1 === pieces ? "" : "s"}`];
    document.getElementById("status").innerHTML = `<span>${esc(parts.join(" · "))}</span><span class="sp"></span><span class="ok">● saved in this browser</span>`;
}
function scaleBar() {
    const ppm = Math.max(1, svg.clientWidth) / view.w;
    let m = 1;
    for (const v of [1, 2, 5, 10, 20, 50])
        if (v * ppm <= 160) m = v;
    return { m, px: Math.round(m * ppm) };
}
function renderScale() {
    const s = scaleBar(), el = document.getElementById("scalebar");
    el.querySelector("i").style.width = s.px + "px";
    el.querySelector("span").textContent = s.m + " m";
}
function updateLib() {
    updateRail();
    for (const b of document.querySelectorAll("#lib .tiles button"))
        b.classList.toggle("on", !armedCast && b.dataset.type === armed);
    for (const b of document.querySelectorAll("#castList button"))
        b.classList.toggle("on", !!armedCast && b.dataset.cast === armedCast.label);
    for (const b of document.querySelectorAll("#lib .chips button"))
        b.classList.toggle("on", b.dataset.cat === libCat);
}
function filterLib() {
    const q = document.getElementById("libSearch").value.trim().toLowerCase();
    for (const grp of document.querySelectorAll("#lib [data-grp]")) {
        let n = 0;
        for (const b of grp.querySelectorAll(".tiles button")) {
            const show = (!libCat || libCat === grp.dataset.grp) && (!q || b.textContent.toLowerCase().includes(q));
            b.hidden = !show;
            if (show) ++n;
        }
        grp.hidden = !n;
    }
    updateLib();
}
(function buildLib() {
    const list = libraryList(), cats = libraryCats();
    let h = `<input id="libSearch" type="search" placeholder="Search ${list.length} pieces…" autocomplete="off"><div class="chips">${cats.map((c) => `<button data-cat="${esc(c)}">${esc(c)}</button>`).join("")}</div>`;
    for (const c of cats) {
        const tiles = list.filter((p) => c === p.cat);
        if (tiles.length) h += `<div data-grp="${esc(c)}"><h4>${esc(c)}</h4><div class="tiles">${tiles.map((p) => `<button data-type="${esc(p.type)}" title="${esc(p.label)}">${symbolTile(p.type)}<span>${esc(p.label)}</span></button>`).join("")}</div></div>`;
    }
    const cast = castList();
    if (cast.length) h += `<h4>This plan's cast</h4><div id="castList">${cast.map((c) => `<button data-cast="${esc(c.name)}"><i style="background:${esc(c.color)}"></i>${esc(c.name)}</button>`).join("")}</div>`;
    const lib = document.getElementById("lib");
    lib.innerHTML = h;
    document.getElementById("libSearch").addEventListener("input", filterLib);
    lib.addEventListener("click", (e) => {
        const cat = e.target.closest("[data-cat]"), tile = e.target.closest(".tiles button"), cb = e.target.closest("[data-cast]");
        if (cat) {
            libCat = libCat === cat.dataset.cat ? null : cat.dataset.cat;
            return filterLib();
        }
        if (tile) return arm(tile.dataset.type);
        if (!cb) return;
        const c = cast.find((v) => v.name === cb.dataset.cast);
        const it = S.items.find((i) => c.name === i.label && c.type === i.type);
        if (!it) return arm(c.type, "person" === c.type ? { label: c.name, color: c.color } : { label: c.name });
        setTool("select");
        sel = { kind: "item", id: it.id };
        render();
    });
})();
document.getElementById("rail").addEventListener("click", (e) => {
    const b = e.target.closest("[data-tool]");
    if (b) railTool(b.dataset.tool);
});
document.getElementById("snap").addEventListener("change", (e) => {
    snapStep = +e.target.value;
    renderStatus();
});
document.getElementById("exportB").addEventListener("click", () => {
    const m = document.getElementById("exportMenu");
    m.hidden = !m.hidden;
});
document.addEventListener("pointerdown", (e) => {
    if (!e.target.closest(".menuW")) document.getElementById("exportMenu").hidden = true;
});
document.getElementById("exportMenu").addEventListener("click", (e) => {
    if (e.target.closest("button")) document.getElementById("exportMenu").hidden = true;
});
document.getElementById("labels").addEventListener("change", render);
document.getElementById("ghost").addEventListener("change", render);
document.getElementById("undo").addEventListener("click", undo);
document.getElementById("redo").addEventListener("click", redo);
document.getElementById("fit").addEventListener("click", fit);
document.getElementById("stMine").addEventListener("click", () => startFrom(myLayout()));
document.getElementById("stRoom").addEventListener("click", () => startFrom(emptyRoom()));
document.getElementById("stClear").addEventListener("click", () => startFrom({ walls: [], items: [], strokes: [], notes: [] }));
document.getElementById("platesB").addEventListener("click", () => {
    const p = document.getElementById("plates");
    const on = "block" !== p.style.display;
    p.style.display = on ? "block" : "none";
    document.getElementById("platesB").classList.toggle("on", on);
    if (on) for (const im of p.querySelectorAll("img[data-src]")) if (!im.src) im.src = im.dataset.src;
});
document.getElementById("uLoad").addEventListener("click", () => document.getElementById("uFile").click());
document.getElementById("uFile").addEventListener("change", (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const rd = new FileReader();
    rd.onload = () => {
        const im = new Image();
        im.onload = () => {
            U = { src: rd.result, x: view.x + view.w * 0.1, z: view.z + view.h * 0.1, w: view.w * 0.6, ar: im.height / im.width, op: 0.5, edit: true };
            sel = { kind: "underlay", id: "u" };
            saveUnderlay();
            render();
        };
        im.src = rd.result;
    };
    rd.readAsDataURL(f);
    e.target.value = "";
});
document.getElementById("uEdit").addEventListener("click", () => {
    if (!U) return toast("Load an image first (Trace image…).");
    U.edit = !U.edit;
    sel = U.edit ? { kind: "underlay", id: "u" } : null;
    render();
});
const SB_ICON = { rotate: "i-rotate", dup: "i-dup", hide: "i-eyeoff", lock: "i-lock", del: "i-trash", "align-l": "i-al-l", "align-c": "i-al-c", "align-r": "i-al-r", "align-t": "i-al-t", "align-m": "i-al-m", "align-b": "i-al-b", "space-x": "i-sp-x", "space-z": "i-sp-z", group: "i-group", ungroup: "i-ungroup" };
const SB_TITLE = { rotate: "Rotate 90° · R", dup: "Duplicate · Ctrl+D", hide: "Hide", lock: "Lock · L", del: "Remove · Del", "align-l": "Align left", "align-c": "Align centre", "align-r": "Align right", "align-t": "Align top", "align-m": "Align middle", "align-b": "Align bottom", "space-x": "Space evenly across", "space-z": "Space evenly down", group: "Group · Ctrl+G", ungroup: "Ungroup · Ctrl+Shift+G" };
function selbarButtons() {
    const ents = selEnts();
    if (!ents.length || armed || "select" !== tool) return [];
    if (1 === ents.length) {
        const e = ents[0];
        if ("item" !== e.kind && "wall" !== e.kind) return ["dup", "del"];
        return ["rotate", "dup"].concat("item" === e.kind && isCam(e.o) ? ["hide"] : [], ["lock", "del"]);
    }
    const g = ents[0].o.group, grouped = !!g && ents.every((e) => e.o.group === g);
    return ["rotate", "dup", "lock", "del", "align-l", "align-c", "align-r", "align-t", "align-m", "align-b", "space-x", "space-z", grouped ? "ungroup" : "group"];
}
function renderSelbar() {
    const bar = document.getElementById("selbar"), bs = selbarButtons();
    let B = selBox();
    if (!bs.length || !B || (drag && drag.moved)) {
        bar.hidden = true;
        return;
    }
    const ents = selEnts(), n = ents.filter((e) => "item" === e.kind).length, locked = ents.every((e) => e.o.locked);
    const key = bs.join(",") + "|" + n + "|" + locked;
    if (bar.dataset.key !== key) {
        bar.dataset.key = key;
        bar.innerHTML = bs.map((b) => {
            const off = (/^space-/.test(b) && n < 3) || (/^align-/.test(b) && n < 2);
            const sep = "align-l" === b || "group" === b || "ungroup" === b ? '<i class="sep"></i>' : "";
            const icon = "lock" === b && locked ? "i-unlock" : SB_ICON[b], title = "lock" === b && locked ? "Unlock · L" : SB_TITLE[b];
            return `${sep}<button class="ib${"del" === b ? " dz" : ""}" data-sb="${b}" title="${title}"${off ? " disabled" : ""}><svg class="ic"><use href="#${icon}"/></svg></button>`;
        }).join("");
    }
    bar.hidden = false;
    const lb = L("selL").getBBox();
    if (lb.width || lb.height) B = unionBox([B, [lb.x, lb.y, lb.x + lb.width, lb.y + lb.height]]);
    const m = svg.getScreenCTM(), r = document.getElementById("stage").getBoundingClientRect();
    const cx = m.a * (B[0] + B[2]) / 2 + m.e - r.left, top = m.d * B[1] + m.f - r.top, bot = m.d * B[3] + m.f - r.top;
    const w = bar.offsetWidth, h = bar.offsetHeight;
    bar.style.left = Math.round(Math.min(Math.max(6, cx - w / 2), r.width - w - 6)) + "px";
    bar.style.top = Math.round(top - h - 12 >= 46 ? top - h - 12 : Math.min(bot + 12, r.height - h - 30)) + "px";
}
function selbarAct(a) {
    if ("rotate" === a) return rotateSel(1);
    if ("dup" === a) return duplicate();
    if ("hide" === a) return camAct("hide", sel.id);
    if ("lock" === a) return lockSel();
    if ("del" === a) return delSel();
    if (/^align-/.test(a)) return alignSel(a);
    if (/^space-/.test(a)) return spaceSel(a);
    if ("group" === a) return groupSel();
    if ("ungroup" === a) return ungroupSel();
}
document.getElementById("selbar").addEventListener("click", (e) => {
    const b = e.target.closest("[data-sb]");
    if (b && !b.disabled) selbarAct(b.dataset.sb);
});
function renderLayers() {
    const box = document.getElementById("layerRows"), key = LAYERS.map(([n]) => +layerShown(n) + "" + +layerLocked(n)).join("");
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    box.innerHTML = LAYERS.map(([n, label]) => {
        const sh = layerShown(n), lk = layerLocked(n);
        return `<div class="lrow${sh ? "" : " off"}" data-layer="${n}"><span class="nm">${esc(label)}</span>` +
            `<button class="ib" data-la="show" title="${sh ? "Hide" : "Show"} ${esc(label)}"><svg class="ic"><use href="#${sh ? "i-eye" : "i-eyeoff"}"/></svg></button>` +
            `<button class="ib${lk ? " on" : ""}" data-la="lock" title="${lk ? "Unlock" : "Lock"} ${esc(label)}"><svg class="ic"><use href="#${lk ? "i-lock" : "i-unlock"}"/></svg></button></div>`;
    }).join("");
}
document.getElementById("layerRows").addEventListener("click", (e) => {
    const b = e.target.closest("[data-la]");
    if (!b) return;
    const n = b.closest("[data-layer]").dataset.layer;
    if ("show" === b.dataset.la) setLayer(n, "show", !layerShown(n));
    else setLayer(n, "lock", !layerLocked(n));
});
function toast(s) {
    const t = document.getElementById("toast");
    t.textContent = s;
    t.style.display = "block";
    clearTimeout(toast.h);
    toast.h = setTimeout(() => { t.style.display = "none"; }, 4000);
}
function showModal(title, text, loadMode) {
    document.getElementById("mTitle").textContent = title;
    const ta = document.getElementById("mText");
    ta.value = text;
    document.getElementById("mOk").style.display = loadMode ? "" : "none";
    document.getElementById("modal").style.display = "flex";
    ta.focus();
    ta.select();
}
document.getElementById("mClose").addEventListener("click", () => { document.getElementById("modal").style.display = "none"; });
document.getElementById("mOk").addEventListener("click", () => {
    try {
        loadJson(document.getElementById("mText").value);
        document.getElementById("modal").style.display = "none";
    }
    catch (err) {
        toast("That is not valid floor-plan JSON: " + err.message);
    }
});
document.getElementById("loadJson").addEventListener("click", () => showModal("Paste floor-plan JSON", "", true));
document.getElementById("copy").addEventListener("click", async () => {
    const s = exportText();
    try {
        await navigator.clipboard.writeText(s);
        toast(`Copied: ${S.walls.length} walls, ${S.items.length} pieces, ${S.notes.length} notes, ${S.strokes.length} strokes. Paste it in the chat.`);
    }
    catch (err) {
        showModal("Copy this (Ctrl+C) and paste it in the chat", s, false);
    }
});
function download(name, blob) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
        URL.revokeObjectURL(a.href);
        a.remove();
    }, 1000);
}
document.getElementById("dlJson").addEventListener("click", () => download((CFG.fileStem || "floorplan") + ".json", new Blob([exportText()], { type: "application/json" })));
document.getElementById("dlPng").addEventListener("click", () => {
    const vb = pngView(), xml = pngSvg(vb);
    const img = new Image();
    img.onload = () => {
        const cv = document.createElement("canvas");
        cv.width = Math.round(vb[2] * PNG_PPM);
        cv.height = Math.round(vb[3] * PNG_PPM);
        cv.getContext("2d").drawImage(img, 0, 0);
        cv.toBlob((bl) => download((CFG.fileStem || "floorplan") + ".png", bl), "image/png");
    };
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml);
});
//#endregion

