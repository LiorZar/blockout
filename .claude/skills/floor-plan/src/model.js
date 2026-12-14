// @part model.js
function camDefaults(it, list) {
    if (!it.lens) it.lens = 35;
    if (!it.sensor) it.sensor = "super35";
    if (!it.aspect) it.aspect = "16:9";
    if (null == it.height) it.height = 1.6;
    if (null == it.tilt) it.tilt = 0;
    if (!it.move) it.move = "static";
    if (null == it.moveDist) it.moveDist = 1;
    if (null == it.moveDeg) it.moveDeg = 30;
    if (null == it.wordsAuto) it.wordsAuto = true;
    if (!it.color) {
        const others = (list || (S ? S.items : [])).filter((o) => o !== it && isCam(o));
        const used = new Set(others.map((o) => o.color));
        it.color = CAM_COLORS.find((c) => !used.has(c)) || CAM_COLORS[others.length % CAM_COLORS.length];
    }
}
function hfovDeg(it) {
    const sn = SENSORS[it.sensor] || SENSORS.super35, a = ASPECTS[it.aspect] || ASPECTS["16:9"];
    const usedH = Math.min(sn[1], sn[0] / a);
    return 2 * Math.atan(usedH * a / (2 * (it.lens || 35))) * 180 / Math.PI;
}
function nextCamLabel() {
    const used = new Set((S ? S.items : []).filter(isCam).map((o) => o.label));
    for (let i = 0; i < 26; ++i) {
        const l = "Cam " + String.fromCharCode(65 + i);
        if (!used.has(l)) return l;
    }
    let n = 27;
    while (used.has("Cam " + n)) ++n;
    return "Cam " + n;
}
function makeItem(type, x, z, o) {
    const t = T[type];
    const it = { id: uid(), type, label: t.label, x, z, w: t.w, d: t.d, rot: 0 };
    if (null != t.h) it.h = t.h;
    if (t.lens) it.lens = t.lens;
    Object.assign(it, o || {});
    if (isCam(it)) {
        if (!o || !o.label) it.label = nextCamLabel();
        camDefaults(it);
    }
    return it;
}
function addWalls(s, poly, t) {
    for (let i = 0; i < poly.length - 1; ++i)
        s.walls.push({ id: uid(), x1: poly[i][0], z1: poly[i][1], x2: poly[i + 1][0], z2: poly[i + 1][1], t });
}
const nodeKey = (x, z) => (+x).toFixed(3) + "," + (+z).toFixed(3);
const wallLen = (w) => Math.hypot(w.x2 - w.x1, w.z2 - w.z1);
function nodesOf(walls) {
    const m = new Map();
    for (const w of walls)
        for (const e of [1, 2]) {
            const k = nodeKey(w["x" + e], w["z" + e]);
            if (!m.has(k)) m.set(k, { x: w["x" + e], z: w["z" + e], ends: [] });
            m.get(k).ends.push([w.id, e]);
        }
    return m;
}
function wallRuns(walls) {
    const byId = new Map(walls.map((w) => [w.id, w])), link = new Map(walls.map((w) => [w.id, {}]));
    for (const n of nodesOf(walls).values()) {
        if (2 !== n.ends.length) continue;
        const [a, b] = n.ends;
        if (a[0] === b[0] || byId.get(a[0]).t !== byId.get(b[0]).t) continue;
        link.get(a[0])[a[1]] = b;
        link.get(b[0])[b[1]] = a;
    }
    const seen = new Set(), runs = [];
    for (const w of walls) {
        if (seen.has(w.id)) continue;
        let cur = w.id, out = 1, closed = false;
        for (let guard = 0; guard <= walls.length; ++guard) {
            const nx = link.get(cur)[out];
            if (!nx) break;
            if (nx[0] === w.id) {
                closed = true;
                break;
            }
            cur = nx[0];
            out = 3 - nx[1];
        }
        const start = closed ? w.id : cur, ids = [], pts = [];
        let c = start, inE = closed ? 1 : out;
        for (;;) {
            const cw = byId.get(c), outE = 3 - inE;
            ids.push(c);
            seen.add(c);
            if (!pts.length) pts.push([cw["x" + inE], cw["z" + inE]]);
            pts.push([cw["x" + outE], cw["z" + outE]]);
            const nx = link.get(c)[outE];
            if (!nx || seen.has(nx[0])) break;
            c = nx[0];
            inE = nx[1];
        }
        if (closed) pts.pop();
        runs.push({ ids, t: byId.get(start).t, closed, d: "M" + pts.map((p) => p[0] + " " + p[1]).join("L") + (closed ? "Z" : "") });
    }
    return runs;
}
function wallJoins(w) {
    const nodes = nodesOf(S.walls), out = { 1: [], 2: [] };
    for (const e of [1, 2])
        for (const [id, we] of nodes.get(nodeKey(w["x" + e], w["z" + e])).ends)
            if (id !== w.id) {
                const v = S.walls.find((k) => k.id === id);
                if (!v.locked) out[e].push([v, we]);
            }
    return out;
}
function roomsOf(walls) {
    const r2 = (v) => Math.round(v * 100) / 100, ws = walls.filter((w) => wallLen(w) > 1e-6), segs = [];
    for (const w of ws) {
        const len = wallLen(w), ux = (w.x2 - w.x1) / len, uz = (w.z2 - w.z1) / len, cuts = [0, len];
        for (const v of ws) {
            if (v === w) continue;
            for (const e of [1, 2]) {
                const px = v["x" + e] - w.x1, pz = v["z" + e] - w.z1, s = px * ux + pz * uz;
                if (s > 0.001 && s < len - 0.001 && Math.abs(px * uz - pz * ux) < 0.001) cuts.push(s);
            }
        }
        cuts.sort((a, b) => a - b);
        for (let i = 0; i < cuts.length - 1; ++i)
            if (cuts[i + 1] - cuts[i] > 0.001)
                segs.push([[w.x1 + ux * cuts[i], w.z1 + uz * cuts[i]], [w.x1 + ux * cuts[i + 1], w.z1 + uz * cuts[i + 1]], w.t]);
    }
    const nodes = new Map(), edges = new Map();
    const node = (p) => {
        const k = nodeKey(p[0], p[1]);
        if (!nodes.has(k)) nodes.set(k, { p: [r3(p[0]), r3(p[1])], out: [] });
        return k;
    };
    for (const [a, b, t] of segs) {
        const ka = node(a), kb = node(b);
        if (ka === kb || edges.has(ka + "|" + kb)) continue;
        edges.set(ka + "|" + kb, t);
        edges.set(kb + "|" + ka, t);
        nodes.get(ka).out.push(kb);
        nodes.get(kb).out.push(ka);
    }
    for (let pruned = true; pruned;) {
        pruned = false;
        for (const [k, n] of nodes) {
            if (n.out.length > 1) continue;
            for (const o of n.out) {
                const m = nodes.get(o);
                m.out = m.out.filter((x) => x !== k);
                edges.delete(k + "|" + o);
                edges.delete(o + "|" + k);
            }
            nodes.delete(k);
            pruned = true;
        }
    }
    const ang = (n, k) => Math.atan2(nodes.get(k).p[1] - n.p[1], nodes.get(k).p[0] - n.p[0]);
    for (const n of nodes.values()) n.out.sort((a, b) => ang(n, a) - ang(n, b));
    const seen = new Set(), rooms = [];
    for (const ek of edges.keys()) {
        if (seen.has(ek)) continue;
        const face = [];
        let [u, v] = ek.split("|");
        for (let guard = 0; !seen.has(u + "|" + v) && guard < 100000; ++guard) {
            seen.add(u + "|" + v);
            face.push([u, v]);
            const out = nodes.get(v).out, i = out.indexOf(u);
            [u, v] = [v, out[(i - 1 + out.length) % out.length]];
        }
        const P = face.map((f) => nodes.get(f[0]).p), n = P.length;
        let A = 0;
        for (let i = 0; i < n; ++i) A += P[i][0] * P[(i + 1) % n][1] - P[(i + 1) % n][0] * P[i][1];
        if (A / 2 < 1) continue;
        const d = P.map((p, i) => {
            const q = P[(i + 1) % n], l = Math.hypot(q[0] - p[0], q[1] - p[1]);
            return [(q[0] - p[0]) / l, (q[1] - p[1]) / l];
        });
        const O = P.map((p, i) => {
            const h = edges.get(face[i][0] + "|" + face[i][1]) / 2;
            return [p[0] - d[i][1] * h, p[1] + d[i][0] * h];
        });
        const Q = P.map((p, j) => {
            const i = (j - 1 + n) % n, cr = d[i][0] * d[j][1] - d[i][1] * d[j][0];
            if (Math.abs(cr) < 1e-9) return O[j];
            const s = ((O[j][0] - O[i][0]) * d[j][1] - (O[j][1] - O[i][1]) * d[j][0]) / cr;
            return [O[i][0] + d[i][0] * s, O[i][1] + d[i][1] * s];
        });
        let qa = 0, cx = 0, cz = 0;
        for (let i = 0; i < n; ++i) {
            const a = Q[i], b = Q[(i + 1) % n], c = a[0] * b[1] - b[0] * a[1];
            qa += c;
            cx += (a[0] + b[0]) * c;
            cz += (a[1] + b[1]) * c;
        }
        qa /= 2;
        const room = { centre: [r3(cx / (6 * qa)), r3(cz / (6 * qa))], area: r2(qa) };
        const S4 = Q.filter((p, i) => {
            const a = Q[(i - 1 + n) % n], b = Q[(i + 1) % n];
            return Math.abs((p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0])) > 1e-9;
        });
        if (4 === S4.length && S4.every((p, i) => {
            const q = S4[(i + 1) % 4];
            return Math.abs(q[0] - p[0]) < 1e-6 || Math.abs(q[1] - p[1]) < 1e-6;
        })) {
            const xs = S4.map((p) => p[0]), zs = S4.map((p) => p[1]);
            room.size = [r2(Math.max(...xs) - Math.min(...xs)), r2(Math.max(...zs) - Math.min(...zs))];
        }
        rooms.push(room);
    }
    return rooms;
}
function seatOpening(it, w, at) {
    const len = wallLen(w), ux = (w.x2 - w.x1) / len, uz = (w.z2 - w.z1) / len;
    const a = Math.min(Math.max(at, it.w / 2), Math.max(it.w / 2, len - it.w / 2));
    const rot = normDeg(Math.atan2(uz, ux) * 180 / Math.PI), flip = normDeg(rot + 180), prev = it.rot || 0;
    const diff = (r) => Math.abs((((r - prev) % 360) + 540) % 360 - 180);
    it.x = r3(w.x1 + ux * a);
    it.z = r3(w.z1 + uz * a);
    it.rot = r3(diff(rot) <= diff(flip) ? rot : flip);
    it.d = w.t;
    it.wall = w.id;
    it.at = r3(a);
}
function snapOpening(it, alt) {
    if (!OPENING_KINDS.includes((T[it.type] || {}).kind)) return;
    delete it.wall;
    delete it.at;
    if (alt) return;
    let best = null, bd = Infinity;
    for (const w of S.walls) {
        const len = wallLen(w);
        if (len < 1e-6) continue;
        const ux = (w.x2 - w.x1) / len, uz = (w.z2 - w.z1) / len, s = (it.x - w.x1) * ux + (it.z - w.z1) * uz;
        const dd = Math.abs((it.x - w.x1) * uz - (it.z - w.z1) * ux);
        if (s >= 0 && s <= len && dd <= Math.max(0.4, w.t) && dd < bd) {
            bd = dd;
            best = [w, s];
        }
    }
    if (best) seatOpening(it, best[0], best[1]);
}
function followOpenings(ids) {
    for (const it of S.items) {
        if (!it.wall || (ids && !ids.includes(it.wall))) continue;
        const w = S.walls.find((v) => v.id === it.wall);
        if (w && wallLen(w) > 1e-6) seatOpening(it, w, it.at || 0);
        else {
            delete it.wall;
            delete it.at;
        }
    }
}
const ENT_ARR = { item: "items", wall: "walls", note: "notes", stroke: "strokes", dim: "dims" };
function entityById(id) {
    for (const k in ENT_ARR) {
        const o = (S[ENT_ARR[k]] || []).find((x) => x.id === id);
        if (o) return { kind: k, o };
    }
    return null;
}
function selIds() {
    if (!sel || "underlay" === sel.kind || "pmark" === sel.kind || "axis" === sel.kind) return [];
    return "multi" === sel.kind ? sel.ids.slice() : [sel.id];
}
function selectIds(ids) {
    const u = [...new Set(ids)].filter((id) => entityById(id));
    if (!u.length) sel = null;
    else if (1 === u.length) sel = { kind: entityById(u[0]).kind, id: u[0] };
    else sel = { kind: "multi", ids: u };
    return sel;
}
function pruneSel() {
    if (sel && "pmark" === sel.kind) {
        const a = S.items.find((x) => x.id === sel.id);
        if (!a || !a.path || !a.path[sel.i]) sel = null;
    }
    else if (sel && "axis" === sel.kind) {
        if (!S.axis) sel = null;
    }
    else if (sel && "underlay" !== sel.kind) selectIds(selIds());
}
function resolveAxis() {
    const A = S.axis;
    if (!A) return;
    for (const [k, e] of [["a", 1], ["b", 2]]) {
        if (!A[k]) continue;
        const it = S.items.find((x) => x.id === A[k]);
        if (!it) {
            delete A[k];
            continue;
        }
        A["x" + e] = r3(it.x);
        A["z" + e] = r3(it.z);
    }
}
function sideOf(px, pz, A) {
    const L0 = A || S.axis;
    if (!L0) return 0;
    const v = (L0.x2 - L0.x1) * (pz - L0.z1) - (L0.z2 - L0.z1) * (px - L0.x1);
    return Math.abs(v) < 1e-9 ? 0 : Math.sign(v);
}
const crossesLine = (cam) => !!S.axis && sideOf(cam.x, cam.z) === -S.axis.side;
function axisEnd(p) {
    let best = null, bd = 0.4;
    for (const it of S.items) {
        if (!isMarkItem(it) || !entPickable({ kind: "item", o: it })) continue;
        const d0 = Math.hypot(it.x - p.x, it.z - p.z);
        if (d0 <= bd) {
            bd = d0;
            best = it;
        }
    }
    return best ? { x: best.x, z: best.z, id: best.id } : { x: snapV(p.x), z: snapV(p.z) };
}
function makeAxis(a, b) {
    const A = { x1: a.x, z1: a.z, x2: b.x, z2: b.z, side: 1 };
    if (a.id) A.a = a.id;
    if (b.id) A.b = b.id;
    const cam = S.items.find(isCam);
    if (cam) A.side = sideOf(cam.x, cam.z, A) || 1;
    return A;
}
const isMarkItem = (it) => "mark" === (T[it.type] || T.other).kind;
const isPiece = (it) => {
    const k = (T[it.type] || T.other).kind;
    return !OPENING_KINDS.includes(k) && "mark" !== k && "camera" !== k;
};
function markFacing(id, i) {
    const a = S.items.find((x) => x.id === id);
    if (!a || !a.path || !a.path[i]) return null;
    const m = a.path[i];
    if (null != m.rot) return m.rot;
    const p = i ? a.path[i - 1] : a;
    if (Math.hypot(m.x - p.x, m.z - p.z) < 1e-6) return i ? markFacing(id, i - 1) : a.rot || 0;
    return r3(normDeg(Math.atan2(m.x - p.x, -(m.z - p.z)) * 180 / Math.PI));
}
function selEnts() {
    return selIds().map(entityById).filter(Boolean);
}
function allEnts() {
    const out = [];
    for (const k in ENT_ARR)
        for (const o of S[ENT_ARR[k]] || []) out.push({ kind: k, o });
    return out;
}
function layerOf(kind, o) {
    if ("wall" === kind) return "walls";
    if ("dim" === kind) return "dims";
    if ("note" === kind || "stroke" === kind) return "notes";
    if ("underlay" === kind) return "trace";
    if ("axis" === kind) return "cameras";
    if ("pmark" === kind) return "cast";
    const k = (T[o.type] || T.other).kind;
    if ("camera" === k) return "cameras";
    if ("mark" === k) return "cast";
    if (OPENING_KINDS.includes(k) || WALL_LAYER_TYPES.includes(o.type)) return "walls";
    return "furniture";
}
const layerState = (n) => LAYER_OVR ? { show: !!LAYER_OVR[n], lock: true } : (V.layers && V.layers["axis" === n ? "cameras" : n]) || {};
const layerShown = (n) => false !== layerState(n).show;
const layerLocked = (n) => !!layerState(n).lock;
const entShown = (e) => layerShown(layerOf(e.kind, e.o)) && !("item" === e.kind && isCam(e.o) && !camDrawn(e.o));
const entPickable = (e) => entShown(e) && !layerLocked(layerOf(e.kind, e.o));
const pickEnts = () => allEnts().filter(entPickable);
function setLayer(n, k, v) {
    if (!V.layers) V.layers = {};
    V.layers[n] = Object.assign({ show: true, lock: false }, V.layers[n], { [k]: !!v });
    saveView();
    if (sel && "underlay" === sel.kind) {
        if ("trace" === n) sel = null;
    }
    else if (sel) selectIds(selIds().filter((id) => entPickable(entityById(id))));
    render();
}
function groupOf(id) {
    const e = entityById(id);
    if (!e || !e.o.group) return [id];
    return pickEnts().filter((x) => x.o.group === e.o.group).map((x) => x.o.id);
}
function itemExt(o) {
    const r = (o.rot || 0) * Math.PI / 180, c = Math.abs(Math.cos(r)), s = Math.abs(Math.sin(r)), w = o.w || 0.5, d = o.d || 0.5;
    return { hx: (w * c + d * s) / 2, hz: (w * s + d * c) / 2 };
}
function entBox(e) {
    const o = e.o;
    if ("item" === e.kind) {
        const x = itemExt(o);
        return [o.x - x.hx, o.z - x.hz, o.x + x.hx, o.z + x.hz];
    }
    if ("wall" === e.kind || "dim" === e.kind) {
        const h = (o.t || 0) / 2;
        return [Math.min(o.x1, o.x2) - h, Math.min(o.z1, o.z2) - h, Math.max(o.x1, o.x2) + h, Math.max(o.z1, o.z2) + h];
    }
    if ("stroke" === e.kind) return ptsBounds(o.pts);
    if ("note" === e.kind) {
        const fs = o.size || 0.3, lines = String(o.text).split("\n");
        return [o.x, o.z - fs, o.x + Math.max(...lines.map((l) => l.length), 1) * fs * 0.55, o.z + (lines.length - 1) * fs * 1.2 + fs * 0.3];
    }
    return null;
}
function unionBox(bs) {
    return bs.reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
}
function selBox() {
    const bs = selEnts().map(entBox).filter(Boolean);
    return bs.length ? unionBox(bs) : null;
}
function shiftEnt(e, dx, dz, withPath) {
    const o = e.o;
    if ("wall" === e.kind || "dim" === e.kind) {
        o.x1 = r3(o.x1 + dx); o.x2 = r3(o.x2 + dx); o.z1 = r3(o.z1 + dz); o.z2 = r3(o.z2 + dz);
    }
    else if ("stroke" === e.kind) o.pts = o.pts.map((q) => [r3(q[0] + dx), r3(q[1] + dz)]);
    else {
        o.x = r3(o.x + dx);
        o.z = r3(o.z + dz);
        if (withPath && o.path) o.path = o.path.map((m) => Object.assign({}, m, { x: r3(m.x + dx), z: r3(m.z + dz) }));
    }
}
function multiJoins(ents) {
    const ids = new Set(ents.map((e) => e.o.id)), out = [];
    for (const e of ents) {
        if ("wall" !== e.kind) continue;
        const j = wallJoins(e.o);
        out.push([e.o, { 1: j[1].filter((x) => !ids.has(x[0].id)), 2: j[2].filter((x) => !ids.has(x[0].id)) }]);
    }
    return out;
}
function settleEnts(ents, joins, alt) {
    const ids = new Set(ents.map((e) => e.o.id));
    for (const [w, j] of joins) moveJoins(j, w, [1, 2]);
    for (const e of ents)
        if ("item" === e.kind && e.o.wall && !ids.has(e.o.wall)) snapOpening(e.o, alt);
}
function moveEnts(ents, dx, dz, joins, alt) {
    for (const e of ents) shiftEnt(e, dx, dz, ents.length > 1);
    settleEnts(ents, joins, alt);
}
function rotateEnts(ents, cx, cz, dir) {
    const joins = multiJoins(ents);
    const rp = (x, z) => dir > 0 ? [r3(cx - (z - cz)), r3(cz + (x - cx))] : [r3(cx + (z - cz)), r3(cz - (x - cx))];
    for (const e of ents) {
        const o = e.o;
        if ("wall" === e.kind || "dim" === e.kind) {
            [o.x1, o.z1] = rp(o.x1, o.z1);
            [o.x2, o.z2] = rp(o.x2, o.z2);
        }
        else if ("stroke" === e.kind) o.pts = o.pts.map((q) => rp(q[0], q[1]));
        else {
            [o.x, o.z] = rp(o.x, o.z);
            if ("item" === e.kind) o.rot = normDeg((o.rot || 0) + 90 * dir);
            if (o.path)
                o.path = o.path.map((m) => {
                    const [x, z] = rp(m.x, m.z), c = Object.assign({}, m, { x, z });
                    if (null != m.rot) c.rot = normDeg(m.rot + 90 * dir);
                    return c;
                });
        }
    }
    settleEnts(ents, joins, false);
}
function freeEnts() {
    const all = selEnts(), ents = all.filter((e) => !e.o.locked);
    if (all.length && !ents.length) toast("Unlock it first");
    return ents;
}
function rotateSel(dir) {
    const all = selEnts();
    if (1 === all.length && "item" !== all[0].kind && "wall" !== all[0].kind) return;
    const ents = freeEnts();
    if (!ents.length) return;
    pushUndo();
    if (1 === all.length && "item" === all[0].kind) {
        const o = all[0].o;
        o.rot = normDeg((o.rot || 0) + 90 * dir);
        delete o.aimAt;
    }
    else {
        const b = unionBox(all.map(entBox).filter(Boolean));
        rotateEnts(ents, (b[0] + b[2]) / 2, (b[1] + b[3]) / 2, dir);
    }
    changed();
}
function nudgeSel(dx, dz) {
    const ents = freeEnts();
    if (!ents.length) return;
    pushUndo();
    moveEnts(ents, dx, dz, multiJoins(ents), false);
    changed();
}
function removeEnts(ents) {
    for (const e of ents) {
        const arr = S[ENT_ARR[e.kind]], i = arr.indexOf(e.o);
        if (i >= 0) arr.splice(i, 1);
    }
    followOpenings(ents.filter((e) => "wall" === e.kind).map((e) => e.o.id));
}
function cloneEnts(list, dx, dz, keepLoneGroup) {
    const idMap = new Map(), gMap = new Map(), gCount = {}, out = [];
    for (const e of list) {
        idMap.set(e.o.id, uid());
        if (e.o.group) gCount[e.o.group] = (gCount[e.o.group] || 0) + 1;
    }
    for (const e of list) {
        const c = JSON.parse(JSON.stringify(e.o));
        c.id = idMap.get(e.o.id);
        shiftEnt({ kind: e.kind, o: c }, dx, dz, true);
        for (const k of ["aimAt", "over", "wall"]) {
            if (null == c[k]) continue;
            if (idMap.has(c[k])) c[k] = idMap.get(c[k]);
            else if (!entityById(c[k]) || ("wall" === k && (dx || dz))) {
                delete c[k];
                if ("wall" === k) delete c.at;
            }
        }
        if (c.group && gCount[c.group] < 2) {
            if (!keepLoneGroup || !allEnts().some((x) => x.o.group === c.group)) delete c.group;
        }
        else if (c.group) {
            if (!gMap.has(c.group)) gMap.set(c.group, "g" + uid());
            c.group = gMap.get(c.group);
        }
        if ("item" === e.kind && isCam(c)) {
            c.label = nextCamLabel();
            delete c.color;
            delete c.locked;
            delete c.hidden;
            camDefaults(c);
        }
        if (!S[ENT_ARR[e.kind]]) S[ENT_ARR[e.kind]] = [];
        S[ENT_ARR[e.kind]].push(c);
        out.push(c.id);
    }
    return out;
}
const CLIP_KINDS = [["wall", "walls"], ["item", "items"], ["note", "notes"], ["stroke", "strokes"], ["dim", "dims"]];
function clipText() {
    const ents = selEnts();
    if (!ents.length) return "";
    const c = { floorplanClip: 2 };
    for (const [k, a] of CLIP_KINDS) c[a] = ents.filter((e) => k === e.kind).map((e) => JSON.parse(JSON.stringify(e.o)));
    return JSON.stringify(c);
}
function clipEnts(text) {
    let j = null;
    try {
        j = JSON.parse(text);
    }
    catch (err) {
        return null;
    }
    if (!j || "object" !== typeof j || 2 !== j.floorplanClip) return null;
    const fin = (...v) => v.every((n) => "number" === typeof n && isFinite(n));
    const ok = {
        wall: (o) => fin(o.x1, o.z1, o.x2, o.z2),
        dim: (o) => fin(o.x1, o.z1, o.x2, o.z2),
        item: (o) => "string" === typeof o.type && fin(o.x, o.z),
        note: (o) => fin(o.x, o.z),
        stroke: (o) => Array.isArray(o.pts) && o.pts.length > 0 && o.pts.every((p) => Array.isArray(p) && fin(p[0], p[1]))
    };
    const out = [];
    for (const [k, a] of CLIP_KINDS)
        for (const o of Array.isArray(j[a]) ? j[a] : [])
            if (o && "object" === typeof o && ok[k](o)) out.push({ kind: k, o: Object.assign({ id: uid() }, o) });
    return out.length ? out : null;
}
function sameSpot(e) {
    const o = e.o, arr = S[ENT_ARR[e.kind]] || [];
    if ("wall" === e.kind || "dim" === e.kind) return arr.some((x) => x.x1 === o.x1 && x.z1 === o.z1 && x.x2 === o.x2 && x.z2 === o.z2);
    if ("stroke" === e.kind) return arr.some((x) => x.pts[0][0] === o.pts[0][0] && x.pts[0][1] === o.pts[0][1]);
    return arr.some((x) => x.x === o.x && x.z === o.z && ("item" !== e.kind || x.type === o.type));
}
function pasteClip(text) {
    const list = clipEnts(text);
    if (!list) return false;
    const off = list.every(sameSpot) ? 0.5 : 0;
    pushUndo();
    selectIds(cloneEnts(list, off, off, true));
    changed();
    return true;
}
function lockSel() {
    const ents = selEnts().filter((e) => "wall" === e.kind || "item" === e.kind);
    if (!ents.length) return;
    pushUndo();
    const on = ents.some((e) => !e.o.locked);
    for (const e of ents) {
        if (on) e.o.locked = true;
        else delete e.o.locked;
    }
    changed();
}
function groupSel() {
    const ents = selEnts();
    if (ents.length < 2) return;
    pushUndo();
    const g = "g" + uid();
    for (const e of ents) e.o.group = g;
    changed();
}
function ungroupSel() {
    const ents = selEnts().filter((e) => e.o.group);
    if (!ents.length) return;
    pushUndo();
    for (const e of ents) delete e.o.group;
    changed();
}
function alignSel(how) {
    const its = selEnts().filter((e) => "item" === e.kind);
    if (its.length < 2) return;
    const bs = its.map(entBox), B = unionBox(bs), cx = (B[0] + B[2]) / 2, cz = (B[1] + B[3]) / 2;
    pushUndo();
    its.forEach((e, i) => {
        const o = e.o, b = bs[i];
        if (o.locked) return;
        if ("align-l" === how) o.x = r3(o.x + B[0] - b[0]);
        else if ("align-r" === how) o.x = r3(o.x + B[2] - b[2]);
        else if ("align-c" === how) o.x = r3(cx);
        else if ("align-t" === how) o.z = r3(o.z + B[1] - b[1]);
        else if ("align-b" === how) o.z = r3(o.z + B[3] - b[3]);
        else if ("align-m" === how) o.z = r3(cz);
        if (o.wall) snapOpening(o, false);
    });
    changed();
}
function spaceSel(axis) {
    const its = selEnts().filter((e) => "item" === e.kind);
    if (its.length < 3) return;
    const k = /z$/.test(axis) ? "z" : "x", s = its.slice().sort((a, b) => a.o[k] - b.o[k]);
    const a = s[0].o[k], step = (s[s.length - 1].o[k] - a) / (s.length - 1);
    pushUndo();
    s.forEach((e, i) => {
        if (e.o.locked) return;
        e.o[k] = r3(a + i * step);
        if (e.o.wall) snapOpening(e.o, false);
    });
    changed();
}
function boxSelect(a, b, add) {
    const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), z0 = Math.min(a.z, b.z), z1 = Math.max(a.z, b.z);
    const hit = pickEnts().filter((e) => {
        const bb = entBox(e);
        return bb && bb[0] >= x0 && bb[1] >= z0 && bb[2] <= x1 && bb[3] <= z1;
    }).map((e) => e.o.id);
    if (!add) return selectIds(hit);
    const cur = selIds();
    for (const id of hit) {
        const i = cur.indexOf(id);
        if (i >= 0) cur.splice(i, 1);
        else cur.push(id);
    }
    return selectIds(cur);
}
function wallUnder(walls, p) {
    let best = null, bd = Infinity;
    for (const w of walls) {
        const len = wallLen(w);
        if (len < 1e-6) continue;
        const ux = (w.x2 - w.x1) / len, uz = (w.z2 - w.z1) / len, a = (p.x - w.x1) * ux + (p.z - w.z1) * uz;
        const d = Math.abs((p.x - w.x1) * uz - (p.z - w.z1) * ux);
        if (a >= 0 && a <= len && d <= w.t / 2 + 0.05 && d < bd) {
            bd = d;
            best = w;
        }
    }
    return best;
}
function layoutFrom(j) {
    const s = { walls: [], items: [], strokes: [], notes: [], dims: [] }, groups = {};
    const fix = (o) => {
        if (null != o.group) o.group = groups[o.group] || (groups[o.group] = "g" + uid());
        if (!o.locked) delete o.locked;
        return o;
    };
    for (const w of (j && j.walls) || []) s.walls.push(fix(Object.assign({ t: 0.3 }, w, { id: uid() })));
    for (const it of (j && j.items) || []) {
        const t = T[it.type] || T.other, o = Object.assign({ label: t.label, w: t.w, d: t.d, rot: 0 }, null != t.h ? { h: t.h } : {}, t.lens ? { lens: t.lens } : {}, it, { id: uid() });
        delete o.crossesLine;
        if (T[it.type] || "round" !== o.shape) delete o.shape;
        if (Array.isArray(o.path)) o.path = o.path.filter((m) => Array.isArray(m) && m.length >= 2).map((m) => null != m[2] ? { x: +m[0], z: +m[1], rot: +m[2] } : { x: +m[0], z: +m[1] });
        else delete o.path;
        if (o.path && !o.path.length) delete o.path;
        const w = "number" === typeof o.wall ? s.walls[o.wall] : (OPENING_KINDS.includes(t.kind) ? wallUnder(s.walls, o) : null);
        delete o.wall;
        delete o.at;
        if (w && OPENING_KINDS.includes(t.kind)) {
            const len = wallLen(w);
            if (len > 1e-6) seatOpening(o, w, ((o.x - w.x1) * (w.x2 - w.x1) + (o.z - w.z1) * (w.z2 - w.z1)) / len);
        }
        s.items.push(fix(o));
    }
    for (const it of s.items) {
        if (!isCam(it)) continue;
        camDefaults(it, s.items);
        for (const k of ["aimAt", "over"]) {
            if (null == it[k]) continue;
            const pt = it[REF_POINT[k]], hits = s.items.filter((o) => o !== it && o.label === it[k]);
            if (pt && hits.length > 1) hits.sort((a, b) => Math.hypot(a.x - pt[0], a.z - pt[1]) - Math.hypot(b.x - pt[0], b.z - pt[1]));
            if (hits.length) it[k] = hits[0].id;
            else delete it[k];
            delete it[REF_POINT[k]];
        }
    }
    for (const n of (j && j.notes) || []) s.notes.push(fix(Object.assign({ size: 0.3 }, n, { id: uid() })));
    for (const st of (j && j.strokes) || []) s.strokes.push(fix(Object.assign({}, st, { id: uid() })));
    for (const m of (j && j.dims) || []) s.dims.push(fix(Object.assign({}, m, { id: uid() })));
    const A = j && j.axis;
    if (A && [A.x1, A.z1, A.x2, A.z2].every((v) => "number" === typeof v)) {
        s.axis = { x1: A.x1, z1: A.z1, x2: A.x2, z2: A.z2, side: -1 === A.side ? -1 : 1 };
        (A.between || []).forEach((lbl, i) => {
            const e = i + 1, hits = s.items.filter((o) => null != lbl && o.label === lbl && "mark" === (T[o.type] || T.other).kind);
            hits.sort((a, b) => Math.hypot(a.x - A["x" + e], a.z - A["z" + e]) - Math.hypot(b.x - A["x" + e], b.z - A["z" + e]));
            if (hits.length && i < 2) s.axis[i ? "b" : "a"] = hits[0].id;
        });
    }
    return castColors(s);
}
const ROOM = CFG.room || [10, 8];
function emptyRoom() {
    const s = { walls: [], items: [], strokes: [], notes: [] };
    const hx = ROOM[0] / 2 + 0.15, hz = ROOM[1] / 2 + 0.15;
    addWalls(s, [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz], [-hx, -hz]], 0.3);
    return s;
}
const myLayout = () => layoutFrom(CFG.layout);
const MINE = myLayout();


//#region State, history, storage
function changed() {
    render();
    schedule3d();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 250);
}
function pushUndo() {
    undoS.push(JSON.stringify(S));
    if (undoS.length > 300) undoS.shift();
    redoS = [];
}
function undo() {
    if (!undoS.length) return;
    redoS.push(JSON.stringify(S));
    S = JSON.parse(undoS.pop());
    pruneSel();
    changed();
}
function redo() {
    if (!redoS.length) return;
    undoS.push(JSON.stringify(S));
    S = JSON.parse(redoS.pop());
    pruneSel();
    changed();
}
function save() {
    try {
        localStorage.setItem(KEY, JSON.stringify(S));
    }
    catch (err) {
        toast("Could not save in this browser: " + err.message);
    }
}
function saveUnderlay() {
    try {
        if (U) localStorage.setItem(KEY + "-u", JSON.stringify(Object.assign({}, U, { edit: false })));
        else localStorage.removeItem(KEY + "-u");
    }
    catch (err) {
        toast("The image is too large to keep after a reload; it works for this session.");
    }
}
function delSel() {
    if (!sel) return;
    if ("underlay" === sel.kind) {
        U = null;
        sel = null;
        saveUnderlay();
        return render();
    }
    if ("axis" === sel.kind) {
        pushUndo();
        delete S.axis;
        sel = null;
        return changed();
    }
    if ("pmark" === sel.kind) {
        const a = S.items.find((x) => x.id === sel.id);
        if (!a || !a.path) return;
        pushUndo();
        a.path.splice(sel.i, 1);
        if (!a.path.length) delete a.path;
        sel = { kind: "item", id: a.id };
        return changed();
    }
    if ("multi" === sel.kind) {
        const ents = freeEnts();
        if (!ents.length) return;
        pushUndo();
        removeEnts(ents);
        selectIds(selIds());
        return changed();
    }
    const cur = getSel();
    if (cur && cur.locked) return toast("Unlock it first");
    pushUndo();
    const arr = S[ENT_ARR[sel.kind]] || [];
    const i = arr.findIndex((o) => o.id === sel.id);
    if (i >= 0) arr.splice(i, 1);
    if ("wall" === sel.kind) followOpenings([sel.id]);
    sel = null;
    changed();
}
function duplicate() {
    if (!sel || "underlay" === sel.kind) return;
    const ents = freeEnts();
    if (!ents.length) return;
    pushUndo();
    selectIds(cloneEnts(ents, 0.5, 0.5));
    changed();
}
function startFrom(s) {
    pushUndo();
    for (const k of ["walls", "items", "strokes", "notes", "dims"]) s[k] = s[k] || [];
    S = s;
    sel = null;
    chainLast = null;
    changed();
    fit();
}
//#endregion

function ptsBounds(pts) {
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of pts) {
        b[0] = Math.min(b[0], p[0]); b[1] = Math.min(b[1], p[1]);
        b[2] = Math.max(b[2], p[0]); b[3] = Math.max(b[3], p[1]);
    }
    return b;
}
function contentBounds() {
    const pts = [];
    if (layerShown("walls"))
        for (const w of S.walls) pts.push([w.x1, w.z1], [w.x2, w.z2]);
    for (const it of S.items) {
        if (!entShown({ kind: "item", o: it })) continue;
        const a = (it.rot || 0) * Math.PI / 180, c = Math.abs(Math.cos(a)), sn = Math.abs(Math.sin(a));
        const pad = "camera" === (T[it.type] || {}).kind ? 1 : 0.1;
        const ex = c * it.w / 2 + sn * it.d / 2 + pad, ez = sn * it.w / 2 + c * it.d / 2 + pad;
        pts.push([it.x - ex, it.z - ez], [it.x + ex, it.z + ez]);
    }
    if (layerShown("notes")) {
        for (const n of S.notes) pts.push([n.x, n.z - 0.4], [n.x + String(n.text).length * (n.size || 0.3) * 0.55, n.z + 0.3]);
        for (const s of S.strokes) pts.push(...s.pts);
    }
    if (!pts.length) pts.push([-5.5, -4.5], [5.5, 4.5]);
    return ptsBounds(pts);
}
function exportText() {
    const conv = "Metres. Plan view, north up: x = east, z = south. Items: x,z = centre; w = size along the item's own x, d = along its own z; rot = degrees clockwise on the plan. Marks, chairs and cameras face north at rot 0 (90 = east). Doors/arches/windows lie along x at rot 0 and a door swings to its arc side. Walls are centre lines with thickness t." +
        " Cameras: x,z,rot is where the shot ends and the move's start follows from move, moveDist and moveDeg; height = lens height above the floor in m; tilt in degrees, negative looks down; lens in mm on sensor and aspect (Blockout ids); aimAt and over are labels, aimPoint and overPoint their x,z; move is a Blockout shared camera-move id; words describe the shot; hidden cameras are still part of the plan." +
        " v2: walls meet at shared ends; an item's wall = index of the wall it sits in. Cast (people, and kind \"mark\" for this plan's own cast types) carry color and path = marks 2…n after their own x,z (mark 1); each mark faces its direction of travel unless it has a third value rot. axis = the 180° line; cameras should stay on its side, crossesLine marks a camera that does not. dims are dimension lines Lior drew; rooms are derived (area m², size = inner w,d). group ties pieces that move together.";
    const gName = {}, tag = (src, o) => {
        if (src.locked) o.locked = true;
        if (src.group) o.group = gName[src.group] || (gName[src.group] = "g" + (Object.keys(gName).length + 1));
        return o;
    };
    const walls = S.walls.map((w) => tag(w, { x1: r3(w.x1), z1: r3(w.z1), x2: r3(w.x2), z2: r3(w.z2), t: r3(w.t) }));
    const items = S.items.map((it) => {
        const t = T[it.type], o = { type: it.type, label: it.label, x: r3(it.x), z: r3(it.z), w: r3(it.w), d: r3(it.d), rot: r3(it.rot || 0) };
        if (null != it.h || isPiece(it)) o.h = r3(null != it.h ? it.h : (t && null != t.h ? t.h : 0.75));
        if (t ? "circle" === t.shape : "round" === it.shape) o.shape = "round";
        if (it.lens) o.lens = it.lens;
        if (it.flip) o.flip = true;
        if (it.swing) o.swing = true;
        if (it.asset) o.asset = it.asset;
        const wi = it.wall ? S.walls.findIndex((w) => w.id === it.wall) : -1;
        if (wi >= 0) o.wall = wi;
        if (!isCam(it)) {
            const mark = "person" !== it.type && isMarkItem(it);
            if (mark) o.kind = "mark";
            if (it.color || mark) o.color = it.color || t.fill;
            if (it.path && it.path.length) o.path = it.path.map((m) => null != m.rot ? [r3(m.x), r3(m.z), r3(m.rot)] : [r3(m.x), r3(m.z)]);
            return tag(it, o);
        }
        Object.assign(o, { sensor: it.sensor, aspect: it.aspect, height: r3(it.height), tilt: r3(it.tilt), move: it.move });
        if (RAIL_MOVES[it.move]) o.moveDist = r3(it.moveDist);
        else if (degMove(it.move)) o.moveDeg = r3(it.moveDeg);
        if (it.shot) o.shot = it.shot;
        for (const k of ["aimAt", "over"]) {
            const t = it[k] && S.items.find((v) => v.id === it[k]);
            if (!t) continue;
            o[k] = t.label || (T[t.type] || T.other).label;
            o[REF_POINT[k]] = [r3(t.x), r3(t.z)];
        }
        o.color = it.color;
        o.words = it.words;
        if (false === it.wordsAuto) o.wordsAuto = false;
        if (it.hidden) o.hidden = true;
        if (crossesLine(it)) o.crossesLine = true;
        return tag(it, o);
    });
    const dims = (S.dims || []).map((m) => tag(m, { x1: r3(m.x1), z1: r3(m.z1), x2: r3(m.x2), z2: r3(m.z2) }));
    const notes = S.notes.map((n) => tag(n, { text: n.text, x: r3(n.x), z: r3(n.z) }));
    const strokes = S.strokes.map((s) => tag(s, { color: s.color, pts: s.pts.map((p) => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100]) }));
    const list = (a) => a.length ? "[\n" + a.map((o) => "  " + JSON.stringify(o)).join(",\n") + "\n ]" : "[]";
    let out = `{"floorplan":${JSON.stringify((CFG.title || "Floor plan") + " (drawn by Lior)")},\n "version":2,\n "wallHeight":${+CFG.wallHeight || 3},\n "convention":${JSON.stringify(conv)},\n "walls":${list(walls)},\n "items":${list(items)}`;
    if (dims.length) out += `,\n "dims":${list(dims)}`;
    if (S.axis) {
        const A = S.axis, ax = { x1: r3(A.x1), z1: r3(A.z1), x2: r3(A.x2), z2: r3(A.z2) }, lbl = (k) => {
            const it = A[k] && S.items.find((x) => x.id === A[k]);
            return it ? it.label : null;
        };
        if (A.a || A.b) ax.between = [lbl("a"), lbl("b")];
        ax.side = A.side;
        out += `,\n "axis":${JSON.stringify(ax)}`;
    }
    const rooms = roomsOf(S.walls);
    if (rooms.length) out += `,\n "rooms":${list(rooms)}`;
    return out + `,\n "notes":${list(notes)},\n "strokes":${list(strokes)}\n}`;
}
function loadJson(text) {
    startFrom(layoutFrom(JSON.parse(text)));
}
