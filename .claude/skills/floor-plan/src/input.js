// @part input.js
//#region Pointer and keys
function toW(e) {
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    return { x: p.x, z: p.y };
}
function snapPt(p, ends, exclude) {
    if (ends) {
        const rad = view.w / 60;
        let best = null, bd = rad;
        for (const w of S.walls) {
            if (w === exclude || (Array.isArray(exclude) && exclude.includes(w))) continue;
            for (const q of [{ x: w.x1, z: w.z1 }, { x: w.x2, z: w.z2 }]) {
                const d0 = dist(p, q);
                if (d0 < bd) {
                    bd = d0;
                    best = q;
                }
            }
        }
        if (best) return { x: best.x, z: best.z };
    }
    return { x: snapV(p.x), z: snapV(p.z) };
}
function setTool(t) {
    tool = t;
    armed = null;
    armedCast = null;
    chainLast = null;
    pathActor = null;
    measure = null;
    updateLib();
    svg.style.cursor = "select" === t ? "default" : "pan" === t ? "grab" : "crosshair";
    render();
}
function startPan(e) {
    drag = { mode: "pan", cx: e.clientX, cy: e.clientY, v: { x: view.x, z: view.z } };
    svg.setPointerCapture(e.pointerId);
}
function place(p, keep, alt) {
    pushUndo();
    const it = makeItem(armed, snapV(p.x), snapV(p.z), armedCast);
    snapOpening(it, alt);
    S.items.push(it);
    if (isCam(it) && V.camsOff) {
        V.camsOff = false;
        saveView();
    }
    sel = { kind: "item", id: it.id };
    if (!keep) {
        armed = null;
        armedCast = null;
        updateLib();
    }
    changed();
    return it;
}
function arm(type, cast) {
    setTool("select");
    armed = type;
    armedCast = cast || null;
    updateLib();
    render();
}
svg.addEventListener("contextmenu", (e) => e.preventDefault());
svg.addEventListener("pointerdown", (e) => {
    const p = toW(e);
    if (1 === e.button || spaceDown || (0 === e.button && "pan" === tool && !armed)) return startPan(e);
    if (2 === e.button) {
        if ("wall" === tool) {
            chainLast = null;
            render();
        }
        if (armed) {
            armed = null;
            armedCast = null;
            updateLib();
            render();
        }
        return;
    }
    if (armed) return place(p, e.shiftKey, e.altKey);
    if ("dim" !== tool) measure = null;
    if ("select" === tool) {
        const h = e.target.closest("[data-h]");
        const snapStr = JSON.stringify(S);
        if (h && sel) {
            drag = { mode: "c" === h.dataset.h ? "corner" : h.dataset.h, sx: +h.dataset.sx, sz: +h.dataset.sz, p0: p, o: JSON.parse(JSON.stringify(getSel())), snap: snapStr, moved: false, joins: "wall" === sel.kind ? wallJoins(getSel()) : null };
            svg.setPointerCapture(e.pointerId);
            return;
        }
        const el = e.target.closest("[data-kind]");
        if (el && "axis" === el.dataset.kind) {
            sel = { kind: "axis", id: "axis" };
            return render();
        }
        if (el && "pmark" === el.dataset.kind) {
            sel = { kind: "pmark", id: el.dataset.id, i: +el.dataset.i };
            drag = { mode: "move", p0: p, o: JSON.parse(JSON.stringify(getSel())), snap: snapStr, moved: false };
            svg.setPointerCapture(e.pointerId);
            return render();
        }
        if (el) {
            const id = el.dataset.id;
            if ("underlay" === el.dataset.kind) sel = { kind: "underlay", id };
            else {
                const grp = e.altKey ? [id] : groupOf(id);
                if (e.shiftKey) {
                    const cur = selIds();
                    selectIds(cur.includes(id) ? cur.filter((k) => !grp.includes(k)) : cur.concat(grp));
                    return render();
                }
                if (e.altKey || !selIds().includes(id)) selectIds(grp);
            }
            if ("multi" === sel.kind) {
                const ents = selEnts().filter((x) => !x.o.locked), o = {};
                for (const x of ents) o[x.o.id] = JSON.parse(JSON.stringify(x.o));
                drag = { mode: "mmove", p0: p, o, ents, joins: multiJoins(ents), snap: snapStr, moved: false };
                svg.setPointerCapture(e.pointerId);
            }
            else if (!getSel().locked) {
                drag = { mode: "move", p0: p, o: JSON.parse(JSON.stringify(getSel())), snap: snapStr, moved: false, joins: "wall" === sel.kind ? wallJoins(getSel()) : null };
                svg.setPointerCapture(e.pointerId);
            }
            render();
            return;
        }
        drag = { mode: "box", a: p, b: p, add: e.shiftKey, big: false };
        svg.setPointerCapture(e.pointerId);
        return;
    }
    if ("axis" === tool) {
        const q = axisEnd(p);
        drag = { mode: "axis", a: q, b: q };
        svg.setPointerCapture(e.pointerId);
        return renderTemp();
    }
    if ("path" === tool) {
        if (!pathActor) {
            const el = e.target.closest('[data-kind="item"]'), it = el && S.items.find((x) => x.id === el.dataset.id);
            if (!it || !isMarkItem(it)) return toast("Click an actor first");
            pathActor = it.id;
            sel = { kind: "item", id: it.id };
            return render();
        }
        const a = S.items.find((x) => x.id === pathActor);
        if (!a) {
            pathActor = null;
            return render();
        }
        pushUndo();
        if (!a.path) a.path = [];
        a.path.push({ x: snapV(p.x), z: snapV(p.z) });
        return changed();
    }
    if ("room" === tool) {
        const q = snapPt(p, true);
        drag = { mode: "room", a: q, b: q };
        svg.setPointerCapture(e.pointerId);
        return;
    }
    if ("wall" === tool) {
        let q = snapPt(p, true);
        if (chainLast) {
            if (e.shiftKey) q = ortho(chainLast, q);
            if (dist(chainLast, q) > 0.02) {
                pushUndo();
                S.walls.push({ id: uid(), x1: chainLast.x, z1: chainLast.z, x2: q.x, z2: q.z, t: Math.max(0.05, +document.getElementById("wallT").value || 0.3) });
                chainLast = q;
                changed();
            }
        }
        else {
            chainLast = q;
            render();
        }
        return;
    }
    if ("pen" === tool) {
        pushUndo();
        const s = { id: uid(), color: document.getElementById("penC").value, pts: [[r3(p.x), r3(p.z)]] };
        S.strokes.push(s);
        drag = { mode: "pen", s };
        svg.setPointerCapture(e.pointerId);
        return;
    }
    if ("text" === tool) {
        pushUndo();
        const n = { id: uid(), text: "note", x: snapV(p.x), z: snapV(p.z), size: 0.3 };
        S.notes.push(n);
        sel = { kind: "note", id: n.id };
        setTool("select");
        changed();
        const ta = propsEl.querySelector("textarea");
        if (ta) {
            ta.focus();
            ta.select();
        }
        return;
    }
    if ("dim" === tool) {
        let q = snapPt(p, true);
        if (!measure) {
            measure = { a: q, b: q };
            return renderTemp();
        }
        if (e.shiftKey) q = ortho(measure.a, q);
        if (dist(measure.a, q) <= 0.02) return;
        pushUndo();
        if (!S.dims) S.dims = [];
        S.dims.push({ id: uid(), x1: measure.a.x, z1: measure.a.z, x2: q.x, z2: q.z });
        measure = null;
        changed();
    }
});
svg.addEventListener("pointermove", (e) => {
    const p = toW(e);
    cursorP = p;
    renderStatus();
    if (drag) return dragMove(drag, p, e);
    if ("dim" === tool && measure) {
        let q = snapPt(p, true);
        if (e.shiftKey) q = ortho(measure.a, q);
        measure.b = q;
        renderTemp();
    }
    if (("wall" === tool && chainLast) || armed || ("path" === tool && pathActor)) {
        hover = { x: p.x, z: p.z, shift: e.shiftKey, alt: e.altKey };
        renderTemp();
    }
});
function dragMove(d, p, e) {
    if ("pan" === d.mode) {
        const k = view.w / svg.clientWidth;
        view.x = d.v.x - (e.clientX - d.cx) * k;
        view.z = d.v.z - (e.clientY - d.cy) * k;
        return render();
    }
    if ("pen" === d.mode) {
        const last = d.s.pts[d.s.pts.length - 1];
        if (Math.hypot(p.x - last[0], p.z - last[1]) > 0.03) {
            d.s.pts.push([r3(p.x), r3(p.z)]);
            L("sceneL").innerHTML = sceneSVG(S, false);
        }
        return;
    }
    if ("room" === d.mode) {
        d.b = snapPt(p, true);
        return renderTemp();
    }
    if ("axis" === d.mode) {
        d.b = axisEnd(p);
        return renderTemp();
    }
    if ("box" === d.mode) {
        d.b = p;
        const k = 4 * view.w / Math.max(1, svg.clientWidth);
        d.big = d.big || Math.abs(p.x - d.a.x) > k || Math.abs(p.z - d.a.z) > k;
        return renderTemp();
    }
    if ("mmove" === d.mode) {
        if (!d.moved) {
            if (Math.hypot(p.x - d.p0.x, p.z - d.p0.z) < 0.01) return;
            undoS.push(d.snap);
            redoS = [];
            d.moved = true;
        }
        for (const x of d.ents) Object.assign(x.o, JSON.parse(JSON.stringify(d.o[x.o.id])));
        moveEnts(d.ents, snapV(p.x - d.p0.x), snapV(p.z - d.p0.z), d.joins, e.altKey);
        return render();
    }
    const o = getSel();
    if (!o) return;
    if (!d.moved) {
        if (Math.hypot(p.x - d.p0.x, p.z - d.p0.z) < 0.01) return;
        if ("underlay" !== sel.kind) {
            undoS.push(d.snap);
            redoS = [];
        }
        d.moved = true;
    }
    const dx = p.x - d.p0.x, dz = p.z - d.p0.z;
    switch (d.mode) {
        case "move":
            if ("item" === sel.kind || "note" === sel.kind || "pmark" === sel.kind) {
                o.x = snapV(d.o.x + dx);
                o.z = snapV(d.o.z + dz);
                if ("item" === sel.kind) {
                    o.rot = d.o.rot;
                    snapOpening(o, e.altKey);
                }
            }
            else if ("wall" === sel.kind) {
                const ddx = snapV(d.o.x1 + dx) - d.o.x1, ddz = snapV(d.o.z1 + dz) - d.o.z1;
                o.x1 = d.o.x1 + ddx; o.z1 = d.o.z1 + ddz; o.x2 = d.o.x2 + ddx; o.z2 = d.o.z2 + ddz;
                moveJoins(d.joins, o, [1, 2]);
            }
            else if ("dim" === sel.kind) {
                const ddx = snapV(d.o.x1 + dx) - d.o.x1, ddz = snapV(d.o.z1 + dz) - d.o.z1;
                o.x1 = r3(d.o.x1 + ddx); o.z1 = r3(d.o.z1 + ddz); o.x2 = r3(d.o.x2 + ddx); o.z2 = r3(d.o.z2 + ddz);
            }
            else if ("stroke" === sel.kind) o.pts = d.o.pts.map((q) => [r3(q[0] + dx), r3(q[1] + dz)]);
            else if ("underlay" === sel.kind) {
                o.x = d.o.x + dx;
                o.z = d.o.z + dz;
            }
            break;
        case "corner": {
            const rr = (d.o.rot || 0) * Math.PI / 180, c = Math.cos(rr), s = Math.sin(rr);
            const F = { x: -d.sx * d.o.w / 2, z: -d.sz * d.o.d / 2 };
            const vx = p.x - d.o.x, vz = p.z - d.o.z;
            const P = { x: vx * c + vz * s, z: -vx * s + vz * c };
            const w = Math.max(0.05, snapV(Math.abs(P.x - F.x)) || 0.05);
            const dd = Math.max(0.05, snapV(Math.abs(P.z - F.z)) || 0.05);
            const lx = F.x + d.sx * w / 2, lz = F.z + d.sz * dd / 2;
            o.w = w;
            o.d = dd;
            o.x = r3(d.o.x + lx * c - lz * s);
            o.z = r3(d.o.z + lx * s + lz * c);
            break;
        }
        case "rad":
            o.w = o.d = Math.max(0.1, snapV(2 * Math.hypot(p.x - o.x, p.z - o.z)) || 0.1);
            break;
        case "r": {
            const st = e.shiftKey ? 15 : 5;
            const a = Math.round(Math.atan2(p.x - o.x, -(p.z - o.z)) * 180 / Math.PI / st) * st;
            o.rot = ((a % 360) + 360) % 360;
            delete o.aimAt;
            break;
        }
        case "p1":
        case "p2": {
            const e1 = "p1" === d.mode ? 1 : 2, q = snapPt(p, true, [o].concat(d.joins ? d.joins[e1].map((j) => j[0]) : []));
            o["x" + e1] = q.x;
            o["z" + e1] = q.z;
            if (d.joins) moveJoins(d.joins, o, [e1]);
            break;
        }
    }
    render();
}
function moveJoins(joins, o, ends) {
    const ids = [o.id];
    for (const e of ends)
        for (const [w, we] of joins[e]) {
            w["x" + we] = o["x" + e];
            w["z" + we] = o["z" + e];
            ids.push(w.id);
        }
    followOpenings(ids);
}
svg.addEventListener("pointerup", () => {
    if (!drag) return;
    const d = drag;
    drag = null;
    if ("axis" === d.mode) {
        if (dist(d.a, d.b) < 0.2) return renderTemp();
        pushUndo();
        S.axis = makeAxis(d.a, d.b);
        sel = { kind: "axis", id: "axis" };
        return changed();
    }
    if ("box" === d.mode) {
        if (d.big) boxSelect(d.a, d.b, d.add);
        else if (!d.add) sel = null;
        return render();
    }
    if ("room" === d.mode) {
        const a = d.a, b = d.b;
        if (Math.abs(b.x - a.x) >= 0.2 && Math.abs(b.z - a.z) >= 0.2) {
            pushUndo();
            addWalls(S, [[a.x, a.z], [b.x, a.z], [b.x, b.z], [a.x, b.z], [a.x, a.z]], Math.max(0.05, +document.getElementById("wallT").value || 0.3));
            changed();
        }
        else renderTemp();
        return;
    }
    if ("pen" === d.mode && d.s.pts.length < 2) S.strokes.pop();
    if ("pen" === d.mode || d.moved) {
        if (sel && "underlay" === sel.kind) saveUnderlay();
        changed();
    }
});
svg.addEventListener("dblclick", (e) => {
    if ("wall" === tool) {
        chainLast = null;
        return render();
    }
    if ("select" === tool && sel && "item" === sel.kind) {
        const inp = propsEl.querySelector('[data-k="label"]');
        if (inp) {
            inp.focus();
            inp.select();
        }
    }
});
svg.addEventListener("wheel", (e) => {
    e.preventDefault();
    const p = toW(e);
    const nw = Math.min(200, Math.max(2, view.w * Math.pow(1.0015, e.deltaY)));
    const k = nw / view.w;
    view.x = p.x - (p.x - view.x) * k;
    view.z = p.z - (p.z - view.z) * k;
    view.w = nw;
    render();
}, { passive: false });
window.addEventListener("resize", render);
window.addEventListener("keydown", (e) => {
    if (!sheetEl.hidden) {
        if ("Escape" === e.key) closeSheet();
        return;
    }
    const tag = (document.activeElement && document.activeElement.tagName) || "";
    if ("INPUT" === tag || "TEXTAREA" === tag || "SELECT" === tag) return;
    const k = e.key.toLowerCase();
    if (" " === e.key) {
        spaceDown = true;
        e.preventDefault();
        return;
    }
    if (e.ctrlKey || e.metaKey) {
        if ("z" === k) {
            e.preventDefault();
            e.shiftKey ? redo() : undo();
        }
        else if ("y" === k) {
            e.preventDefault();
            redo();
        }
        else if ("d" === k) {
            e.preventDefault();
            duplicate();
        }
        else if ("a" === k) {
            e.preventDefault();
            selectIds(pickEnts().map((x) => x.o.id));
            render();
        }
        else if ("g" === k) {
            e.preventDefault();
            e.shiftKey ? ungroupSel() : groupSel();
        }
        return;
    }
    if ("escape" === k) {
        if (armed) {
            armed = null;
            armedCast = null;
            updateLib();
        }
        else if (chainLast) chainLast = null;
        else if (measure) measure = null;
        else if (pathActor) pathActor = null;
        else if ("select" !== tool) return setTool("select");
        else sel = null;
        measure = null;
        return render();
    }
    if ("enter" === k && pathActor) {
        pathActor = null;
        return render();
    }
    if ("delete" === k || "backspace" === k) return delSel();
    if ("f" === k) return fit();
    const tools = { v: "select", h: "pan", w: "wall", b: "room", k: "path", x: "axis", m: "dim", p: "pen", t: "text" };
    if (tools[k]) return setTool(tools[k]);
    const arms = { c: "camera", d: "door", n: "window", a: "person" };
    if (arms[k]) return arm(arms[k]);
    if ("i" === k) return document.getElementById("uFile").click();
    if ("/" === k) {
        e.preventDefault();
        return document.getElementById("libSearch").focus();
    }
    if (!selEnts().length) return;
    if ("l" === k) return lockSel();
    if ("r" === k) {
        e.preventDefault();
        return rotateSel(e.shiftKey ? -1 : 1);
    }
    const nud = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[k];
    if (nud) {
        e.preventDefault();
        const st = e.shiftKey ? 0.5 : 0.05;
        nudgeSel(nud[0] * st, nud[1] * st);
    }
});
const typingNow = () => ["INPUT", "TEXTAREA", "SELECT"].includes((document.activeElement && document.activeElement.tagName) || "");
function onCopy(e, cut) {
    if (typingNow() || !sheetEl.hidden) return;
    const t = clipText();
    if (!t) return;
    e.clipboardData.setData("text/plain", t);
    e.preventDefault();
    if (cut) delSel();
}
document.addEventListener("copy", (e) => onCopy(e, false));
document.addEventListener("cut", (e) => onCopy(e, true));
document.addEventListener("paste", (e) => {
    if (typingNow() || !sheetEl.hidden) return;
    const t = e.clipboardData && e.clipboardData.getData("text/plain");
    if (t && pasteClip(t)) e.preventDefault();
});
window.addEventListener("keyup", (e) => {
    if (" " === e.key) spaceDown = false;
});
//#endregion
