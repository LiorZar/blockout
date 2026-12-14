// @part draw.js
//#region Rendering
const SVGCSS = `
.wall{stroke:#bdb4a2;stroke-linecap:square;stroke-linejoin:miter;stroke-miterlimit:10;fill:none}
.hit{stroke:transparent;fill:none;pointer-events:stroke}.axl{stroke:#e5534b;stroke-width:2px;stroke-dasharray:9 5;vector-effect:non-scaling-stroke}.axt,.xb{font-family:system-ui,Segoe UI,sans-serif;font-weight:800;text-anchor:middle;dominant-baseline:central;pointer-events:none}.axt{fill:#e5534b;paint-order:stroke;stroke:#0b0d10;stroke-linejoin:round}.xb{fill:#fff}.mk,.pill{font-family:system-ui,Segoe UI,sans-serif;font-weight:800;text-anchor:middle;dominant-baseline:central;pointer-events:none}.mk{fill:#11151a}.route{fill:none;stroke-width:1.8px;stroke-dasharray:5 4;vector-effect:non-scaling-stroke;pointer-events:none}.dml{stroke:#8fa3b8;stroke-width:1.2px;vector-effect:non-scaling-stroke}.dt{fill:#c9d4df;font-family:ui-monospace,Consolas,monospace;font-weight:600;text-anchor:middle;paint-order:stroke;stroke:#161b21;stroke-linejoin:round}.room{fill:#8b98a6;font-family:system-ui,Segoe UI,sans-serif;font-weight:600;text-anchor:middle;dominant-baseline:central;paint-order:stroke;stroke:#161b21;stroke-linejoin:round;pointer-events:none}
.it{stroke:#0b0d10;stroke-width:1.2px;vector-effect:non-scaling-stroke}
.thin{stroke:#0b0d10;stroke-width:1px;vector-effect:non-scaling-stroke;fill:none}
.sd{stroke:#0b0d10;stroke-opacity:.55;stroke-width:1px;vector-effect:non-scaling-stroke;fill:none}
.rch{fill:none;stroke:#f0b44c;stroke-opacity:.35;stroke-width:1px;stroke-dasharray:3 3;vector-effect:non-scaling-stroke;pointer-events:none}
.dl{stroke:#e9d6b0;stroke-width:2px;vector-effect:non-scaling-stroke}
.da{stroke:#e9d6b0;stroke-width:1px;stroke-dasharray:4 3;vector-effect:non-scaling-stroke;fill:none}
.lbl{fill:#f4efe4;font-family:system-ui,Segoe UI,sans-serif;font-weight:600;text-anchor:middle;dominant-baseline:central;paint-order:stroke;stroke:#0b0d10;stroke-linejoin:round;pointer-events:none}
.note{fill:#ffe28a;font-family:system-ui,Segoe UI,sans-serif;font-weight:600;paint-order:stroke;stroke:#0b0d10;stroke-linejoin:round}
.stk{fill:none;stroke-linecap:round;stroke-linejoin:round}
.g1{stroke:#1f252d;stroke-width:1px;vector-effect:non-scaling-stroke}
.g2{stroke:#2c3540;stroke-width:1px;vector-effect:non-scaling-stroke}
.g0{stroke:#4a5666;stroke-width:1.5px;vector-effect:non-scaling-stroke}
.gl{fill:#6b7787;font-family:ui-monospace,Consolas,monospace;pointer-events:none}
.selo{fill:none;stroke:#f0b44c;stroke-width:1.5px;stroke-dasharray:5 3;vector-effect:non-scaling-stroke;pointer-events:none}
.hdl{fill:#f0b44c;stroke:#1a1405;stroke-width:1px;vector-effect:non-scaling-stroke;cursor:pointer}
.tick{stroke-width:1.5px;vector-effect:non-scaling-stroke;pointer-events:none}
.rl{stroke-width:1.5px;vector-effect:non-scaling-stroke}
.mv{fill:none;stroke-width:1.5px;stroke-dasharray:5 4;vector-effect:non-scaling-stroke;pointer-events:none}
.mvt{font-family:system-ui,Segoe UI,sans-serif;font-weight:600;text-anchor:middle;dominant-baseline:central;paint-order:stroke;stroke:#0b0d10;stroke-linejoin:round;pointer-events:none}
.tmp{stroke:#f0b44c;stroke-width:2px;vector-effect:non-scaling-stroke;stroke-dasharray:6 4;fill:none;pointer-events:none}
.tl{fill:#f0b44c;font-family:ui-monospace,Consolas,monospace;font-weight:700;paint-order:stroke;stroke:#0b0d10;text-anchor:middle;pointer-events:none}`;
svg.innerHTML = `<style>${SVGCSS}</style><rect id="bgR" fill="${BG}"/><image id="uImg" preserveAspectRatio="none" style="display:none"/><g id="gridL"></g><g id="ghostL" opacity=".3" style="pointer-events:none"></g><g id="sceneL"></g><g id="selL"></g><g id="tmpL"></g>`;
const L = (id) => document.getElementById(id);

function camCone(it, st) {
    const t = it.aimAt && st && st.items.find((o) => o.id === it.aimAt);
    const d = t ? Math.hypot(t.x - it.x, t.z - it.z) : null;
    return { len: null == d ? 5 : d + 1, d };
}
function resolveAims() {
    for (const it of S.items) {
        if (!isCam(it)) continue;
        for (const k of ["aimAt", "over"])
            if (it[k] && !S.items.some((o) => o.id === it[k])) delete it[k];
        const t = it.aimAt && S.items.find((o) => o.id === it.aimAt);
        if (t) it.rot = r3(((Math.atan2(t.x - it.x, -(t.z - it.z)) * 180 / Math.PI) % 360 + 360) % 360);
        if (false !== it.wordsAuto) it.words = shotWords(it);
    }
}
function heightWord(it) {
    if (it.height >= 2.4 || it.tilt <= -15) return "high angle";
    if (it.height <= 0.9 || it.tilt >= 10) return "low angle";
    return "eye level";
}
function shotWords(it) {
    const lbl = (id) => {
        const o = id && S.items.find((v) => v.id === id);
        return o ? (o.label || (T[o.type] || T.other).label) : "";
    };
    const subj = lbl(it.aimAt), over = lbl(it.over), m = MOVES.find((v) => v.id === it.move);
    return (SHOT_WORDS[it.shot] || "Shot") + (subj ? " on " + subj : " of the set") + (over ? " over " + over + "'s shoulder" : "") +
        ", " + it.lens + " mm, " + heightWord(it) + "." + (m && m.prompt ? " " + m.prompt.replace(/\{speed\}/g, SPEED.slow) : "");
}
function rewriteWords(id) {
    const o = S.items.find((i) => i.id === id);
    if (!o) return;
    pushUndo();
    o.wordsAuto = true;
    changed();
}
function moveStart(it) {
    const r = (it.rot || 0) * Math.PI / 180, fwd = [Math.sin(r), -Math.cos(r)], right = [Math.cos(r), Math.sin(r)];
    const rail = RAIL_MOVES[it.move], pan = PAN_MOVES[it.move], arc = ARC_MOVES[it.move];
    let x = it.x, z = it.z, rot = it.rot || 0;
    if (rail) {
        const d = it.moveDist || 0;
        x += d * (rail[0] * fwd[0] + rail[1] * right[0]);
        z += d * (rail[0] * fwd[1] + rail[1] * right[1]);
    }
    else if (pan) rot = normDeg(rot + pan * (it.moveDeg || 0));
    else if (arc) {
        const t = it.aimAt && S.items.find((o) => o.id === it.aimAt);
        if (t) {
            const a = arc[0] * (arc[1] || it.moveDeg || 0) * Math.PI / 180, vx = it.x - t.x, vz = it.z - t.z;
            x = t.x + vx * Math.cos(a) - vz * Math.sin(a);
            z = t.z + vx * Math.sin(a) + vz * Math.cos(a);
            rot = normDeg(Math.atan2(t.x - x, -(t.z - z)) * 180 / Math.PI);
        }
    }
    return { x: r3(x), z: r3(z), rot: r3(rot) };
}
const camBody = (c) => `<rect x="-0.17" y="-0.08" width="0.34" height="0.26" fill="${c}" class="it"/><path d="M-0.09 -0.08L-0.16 -0.24H0.16L0.09 -0.08Z" fill="${c}" class="it"/>`;
function moveSVG(it) {
    if ("static" === it.move) return "";
    const c = it.color, st = moveStart(it);
    const arcPath = (cx, cz, R, a0, a1, cw) => {
        const P = (a) => `${r3(cx + R * Math.sin(a * Math.PI / 180))} ${r3(cz - R * Math.cos(a * Math.PI / 180))}`;
        if (Math.abs(a1 - a0) >= 359.99) return `M${P(a0)}A${R} ${R} 0 1 1 ${P(a0 + 180)}A${R} ${R} 0 1 1 ${P(a0)}`;
        return `M${P(a0)}A${R} ${R} 0 ${Math.abs(a1 - a0) > 180 ? 1 : 0} ${cw ? 1 : 0} ${P(a1)}`;
    };
    if (RAIL_MOVES[it.move]) {
        const L0 = Math.hypot(it.x - st.x, it.z - st.z) || 1, nx = -(it.z - st.z) / L0 * 0.1, nz = (it.x - st.x) / L0 * 0.1;
        const ln = (s) => `<line class="rl" x1="${r3(st.x + s * nx)}" y1="${r3(st.z + s * nz)}" x2="${r3(it.x + s * nx)}" y2="${r3(it.z + s * nz)}" style="stroke:${c}"/>`;
        return `<g data-move="rail" style="pointer-events:none">${ln(1)}${ln(-1)}<g opacity=".38" transform="translate(${st.x} ${st.z}) rotate(${st.rot})">${camBody(c)}</g></g>`;
    }
    const pan = PAN_MOVES[it.move], arc = ARC_MOVES[it.move], t = arc && it.aimAt && S.items.find((o) => o.id === it.aimAt);
    if (pan) {
        const a0 = st.rot, sweep = -pan * (it.moveDeg || 0);
        return `<path data-move="arc" class="mv" d="${arcPath(it.x, it.z, 0.7, a0, a0 + sweep, sweep > 0)}" style="stroke:${c}"/>`;
    }
    if (t) {
        const R = Math.hypot(it.x - t.x, it.z - t.z), a0 = Math.atan2(st.x - t.x, -(st.z - t.z)) * 180 / Math.PI;
        const sweep = -arc[0] * (arc[1] || it.moveDeg || 0);
        return `<path data-move="arc" class="mv" d="${arcPath(t.x, t.z, R, a0, a0 + sweep, sweep > 0)}" style="stroke:${c}"/>`;
    }
    const m = MOVES.find((v) => v.id === it.move);
    return `<text data-move="tag" class="mvt" x="${it.x}" y="${r3(it.z + 0.75)}" font-size="0.16" stroke-width="0.04" style="fill:${c}">${esc(m ? m.name : it.move)}</text>`;
}
const camDrawn = (it) => !it.hidden && !V.camsOff;
function itemInner(o, st, bodyOnly) {
    const t = T[o.type] || T.other;
    if ("camera" !== t.kind) return symbolFor(o)(o, t);
    const c = o.color || t.fill, hf = hfovDeg(o) * Math.PI / 360, cone = camCone(o, st), x = cone.len * Math.tan(hf);
    if (bodyOnly) return `<g data-sym="camera">${camBody(c)}</g>`;
    let s = `<path data-cone data-len="${cone.len.toFixed(2)}" d="M0 0L${-x} ${-cone.len}L${x} ${-cone.len}Z" fill="${c}" fill-opacity=".06" class="da" style="stroke:${c};stroke-opacity:.6;pointer-events:none"/>`;
    if (null != cone.d) {
        const w = cone.d * Math.tan(hf);
        s += `<line class="tick" x1="${-w}" y1="${-cone.d}" x2="${w}" y2="${-cone.d}" style="stroke:${c}"/>`;
    }
    return s + `<g data-sym="camera">${camBody(c)}</g>`;
}
function dimSVG(x1, z1, x2, z2, attrs, hit) {
    const len = Math.hypot(x2 - x1, z2 - z1);
    if (len < 1e-6) return "";
    const ux = (x2 - x1) / len, uz = (z2 - z1) / len, nx = -uz * 0.12, nz = ux * 0.12;
    let a = Math.atan2(uz, ux) * 180 / Math.PI;
    if (a >= 90) a -= 180;
    else if (a < -90) a += 180;
    const tick = (x, z) => `<line class="dml" x1="${r3(x - nx)}" y1="${r3(z - nz)}" x2="${r3(x + nx)}" y2="${r3(z + nz)}"/>`;
    return `<g${attrs}><line class="dml" x1="${x1}" y1="${z1}" x2="${x2}" y2="${z2}"/>${tick(x1, z1)}${tick(x2, z2)}` +
        `<text class="dt" transform="translate(${r3((x1 + x2) / 2)} ${r3((z1 + z2) / 2)}) rotate(${r3(a)})" y="-0.07" font-size="0.2" stroke-width="0.05">${len.toFixed(2)}</text>` +
        (hit ? `<line class="hit" x1="${x1}" y1="${z1}" x2="${x2}" y2="${z2}" stroke-width="0.25"/>` : "") + "</g>";
}
function sceneSVG(st, ghost) {
    const showL = !ghost && document.getElementById("labels").checked;
    const da = (kind, id) => ghost ? "" : ` data-kind="${kind}" data-id="${id}"`;
    const shown = (kind, x) => ghost || entShown({ kind, o: x });
    const nohit = (kind, x) => !ghost && layerLocked(layerOf(kind, x)) ? ' style="pointer-events:none"' : "";
    const wallsOn = ghost || layerShown("walls"), wallsHit = !ghost && !layerLocked("walls");
    let o = "";
    const mid = ghost ? "wallCutG" : "wallCut";
    let cut = "";
    for (const it of st.items) {
        if (!wallsOn || !OPENING_KINDS.includes((T[it.type] || T.other).kind)) continue;
        const w = it.wall && st.walls.find((v) => v.id === it.wall), dd = Math.max(it.d, w ? w.t : 0) + 0.02;
        cut += `<rect x="${-it.w / 2}" y="${-dd / 2}" width="${it.w}" height="${dd}" transform="translate(${it.x} ${it.z}) rotate(${it.rot || 0})" fill="#000"/>`;
    }
    o += `<mask id="${mid}" maskUnits="userSpaceOnUse" x="-10000" y="-10000" width="20000" height="20000"><path d="M-10000 -10000H10000V10000H-10000Z" fill="#fff"/>${cut}</mask><g${ghost ? "" : ' id="wallsL"'} mask="url(#${mid})">`;
    for (const r of wallsOn ? wallRuns(st.walls) : []) o += `<path class="wall" data-run d="${r.d}" stroke-width="${r.t}"/>`;
    for (const n of wallsOn ? nodesOf(st.walls).values() : []) {
        if (n.ends.length < 3) continue;
        const t = Math.max(...n.ends.map((e) => st.walls.find((w) => w.id === e[0]).t));
        o += `<rect data-node x="${n.x - t / 2}" y="${n.z - t / 2}" width="${t}" height="${t}" fill="#bdb4a2"/>`;
    }
    o += "</g>";
    if (wallsOn && wallsHit)
        for (const w of st.walls) o += `<line class="hit" x1="${w.x1}" y1="${w.z1}" x2="${w.x2}" y2="${w.z2}" stroke-width="${Math.max(w.t, 0.3)}"${da("wall", w.id)}/>`;
    const dimsOn = !ghost && layerShown("dims");
    if (dimsOn) {
        for (const r of roomsOf(st.walls))
            o += `<text class="room" data-room x="${r.centre[0]}" y="${r.centre[1]}" font-size="0.22" stroke-width="0.05">${r.size ? `${r.size[0].toFixed(2)} × ${r.size[1].toFixed(2)} m · ` : ""}${r.area.toFixed(1)} m²</text>`;
        if (st.walls.length) {
            const B = unionBox(st.walls.map((w) => entBox({ kind: "wall", o: w })));
            o += dimSVG(r3(B[0]), r3(B[1] - 0.6), r3(B[2]), r3(B[1] - 0.6), ' data-overall="w" style="pointer-events:none"', false);
            o += dimSVG(r3(B[0] - 0.6), r3(B[1]), r3(B[0] - 0.6), r3(B[3]), ' data-overall="d" style="pointer-events:none"', false);
        }
    }
    if (!ghost && st.axis && layerShown("axis")) {
        const A = st.axis, len = Math.hypot(A.x2 - A.x1, A.z2 - A.z1) || 1, ux = (A.x2 - A.x1) / len, uz = (A.z2 - A.z1) / len;
        const e1 = [r3(A.x1 - ux * 3), r3(A.z1 - uz * 3)], e2 = [r3(A.x2 + ux * 3), r3(A.z2 + uz * 3)], nh = nohit("axis", A);
        o += `<g data-axis data-kind="axis" data-id="axis"${nh}><line class="axl" x1="${e1[0]}" y1="${e1[1]}" x2="${e2[0]}" y2="${e2[1]}"/>` +
            (nh ? "" : `<line class="hit" x1="${e1[0]}" y1="${e1[1]}" x2="${e2[0]}" y2="${e2[1]}" stroke-width="0.3"/>`) +
            `<text class="axt" x="${r3(A.x2 + ux * 2.4 + uz * 0.25)}" y="${r3(A.z2 + uz * 2.4 - ux * 0.25)}" font-size="0.22" stroke-width="0.05">180°</text></g>`;
    }
    const xBadge = (it) => crossesLine(it) ? `<g data-cross="${it.id}" style="pointer-events:none"><rect x="${r3(it.x + 0.3)}" y="${r3(it.z - 0.62)}" width="0.56" height="0.24" rx="0.06" fill="#d23f37"/><text class="xb" x="${r3(it.x + 0.58)}" y="${r3(it.z - 0.5)}" font-size="0.15">180°</text></g>` : "";
    const itemG = (it, bodyOnly) => `<g transform="translate(${it.x} ${it.z}) rotate(${it.rot || 0})"${da("item", it.id)}${nohit("item", it)}>${itemInner(it, st, bodyOnly)}</g>`;
    for (const it of st.items) {
        if (!shown("item", it) || (ghost && isCam(it) && !camDrawn(it))) continue;
        if (ghost || !isCam(it)) {
            o += itemG(it, false);
            continue;
        }
        if (V.solo && V.solo !== it.id) {
            o += `<g data-cam="${it.id}"${nohit("item", it)}>${itemG(it, true)}${xBadge(it)}</g>`;
            continue;
        }
        const cone = camCone(it, st);
        let wide = "";
        if (null != cone.d) {
            const r = (it.rot || 0) * Math.PI / 180, hw = cone.d * Math.tan(hfovDeg(it) * Math.PI / 360), k = hw + 0.5;
            const tx = it.x + cone.d * Math.sin(r) + k * Math.cos(r), tz = it.z - cone.d * Math.cos(r) + k * Math.sin(r);
            wide = `<text data-wide class="tl" x="${r3(tx)}" y="${r3(tz)}" font-size="0.18" stroke-width="0.04" style="fill:${it.color}">${(2 * hw).toFixed(1)} m wide</text>`;
        }
        o += `<g data-cam="${it.id}"${nohit("item", it)}>${moveSVG(it)}${itemG(it, false)}${wide}${xBadge(it)}</g>`;
    }
    if (!ghost)
        for (const it of st.items) {
            if (!it.path || !it.path.length || !isMarkItem(it) || !shown("item", it)) continue;
            const c = it.color || (T[it.type] || T.other).fill, nh = nohit("item", it);
            o += `<path class="route" data-route="${it.id}" d="M${it.x} ${it.z}${it.path.map((m) => `L${m.x} ${m.z}`).join("")}" style="stroke:${c}"/>`;
            o += `<g style="pointer-events:none"><circle cx="${r3(it.x - 0.36)}" cy="${it.z}" r="0.11" fill="${c}"/><text class="mk" x="${r3(it.x - 0.36)}" y="${it.z}" font-size="0.15">1</text></g>`;
            it.path.forEach((m, i) => {
                o += `<g data-pmark="${it.id}:${i}" data-kind="pmark" data-id="${it.id}" data-i="${i}" transform="translate(${m.x} ${m.z})"${nh}>` +
                    `<path d="M0 -0.19L0.07 -0.09H-0.07Z" fill="${c}" transform="rotate(${markFacing(it.id, i)})"/><circle r="0.11" fill="${c}" style="cursor:move"/><text class="mk" font-size="0.15">${i + 2}</text></g>`;
            });
        }
    for (const s of st.strokes) {
        if (!shown("stroke", s)) continue;
        const pts = s.pts.map((p) => p[0] + "," + p[1]).join(" ");
        o += `<polyline class="stk" points="${pts}" stroke="${s.color}" stroke-width="0.06"${da("stroke", s.id)}${nohit("stroke", s)}/>` +
            (ghost || nohit("stroke", s) ? "" : `<polyline class="hit" points="${pts}" stroke-width="0.3"${da("stroke", s.id)}/>`);
    }
    for (const n of st.notes) {
        if (!shown("note", n)) continue;
        const fs = n.size || 0.3;
        const lines = String(n.text).split("\n").map((l, i) => `<tspan x="${n.x}" dy="${i ? fs * 1.2 : 0}">${esc(l) || " "}</tspan>`).join("");
        o += `<text class="note" x="${n.x}" y="${n.z}" font-size="${fs}" stroke-width="${fs * 0.18}"${da("note", n.id)}${nohit("note", n)}>${lines}</text>`;
    }
    if (dimsOn)
        for (const dm of st.dims || []) o += dimSVG(dm.x1, dm.z1, dm.x2, dm.z2, ` data-dim${da("dim", dm.id)}${nohit("dim", dm)}`, !nohit("dim", dm));
    if (showL)
        for (const it of st.items) {
            if (!shown("item", it)) continue;
            const k = (T[it.type] || T.other).kind;
            if ("mark" === k) {
                const c = it.color || (T[it.type] || T.other).fill, name = String(it.label || "").toUpperCase(), w = r3(0.115 * name.length + 0.22);
                const tz = r3(it.z + (Math.cos((it.rot || 0) * Math.PI / 180) > 0.01 ? 0.5 : -0.5));
                o += `<rect x="${r3(it.x - w / 2)}" y="${r3(tz - 0.13)}" width="${w}" height="0.26" rx="0.13" fill="#0d1014" stroke="${c}" stroke-width="0.025" style="pointer-events:none"/><text class="pill" data-pill="${it.id}" x="${it.x}" y="${tz}" font-size="0.16" fill="${c}">${esc(name)}</text>`;
                continue;
            }
            const off = "camera" === k ? 0.5 : 0;
            o += `<text class="lbl" x="${it.x}" y="${it.z + off}" font-size="0.2" stroke-width="0.05">${esc(it.label)}</text>`;
        }
    return o;
}
function gridSVG() {
    const x1 = view.x + view.w, z1 = view.z + view.h;
    const major = view.w > 70 ? 5 : view.w > 35 ? 2 : 1;
    let o = "";
    if (view.w < 40) {
        for (let x = Math.ceil(view.x * 2) / 2; x <= x1; x += 0.5)
            if (0 !== x % 1) o += `<line class="g1" x1="${x}" y1="${view.z}" x2="${x}" y2="${z1}"/>`;
        for (let z = Math.ceil(view.z * 2) / 2; z <= z1; z += 0.5)
            if (0 !== z % 1) o += `<line class="g1" x1="${view.x}" y1="${z}" x2="${x1}" y2="${z}"/>`;
    }
    const fs = view.w / 95;
    for (let x = Math.ceil(view.x / major) * major; x <= x1; x += major)
        o += `<line class="${0 === x ? "g0" : "g2"}" x1="${x}" y1="${view.z}" x2="${x}" y2="${z1}"/><text class="gl" x="${x + fs * 0.3}" y="${view.z + fs * 1.1}" font-size="${fs}">${x}</text>`;
    for (let z = Math.ceil(view.z / major) * major; z <= z1; z += major)
        o += `<line class="${0 === z ? "g0" : "g2"}" x1="${view.x}" y1="${z}" x2="${x1}" y2="${z}"/><text class="gl" x="${view.x + fs * 0.3}" y="${z - fs * 0.3}" font-size="${fs}">${z}</text>`;
    return o;
}
function getSel() {
    if (!sel || "multi" === sel.kind) return null;
    if ("underlay" === sel.kind) return U;
    if ("pmark" === sel.kind) {
        const a = S.items.find((x) => x.id === sel.id);
        return (a && a.path && a.path[sel.i]) || null;
    }
    if ("axis" === sel.kind) return S.axis || null;
    const e = entityById(sel.id);
    return e ? e.o : null;
}
function selSVG() {
    if (sel && "multi" === sel.kind)
        return selEnts().map((e) => {
            const b = entBox(e), p = 0.06;
            return b ? `<rect class="selo" x="${b[0] - p}" y="${b[1] - p}" width="${b[2] - b[0] + 2 * p}" height="${b[3] - b[1] + 2 * p}"/>` : "";
        }).join("");
    const o = getSel();
    if (!o) return "";
    const hs = view.w / 110;
    const H = (x, y, attrs) => `<rect class="hdl" x="${x - hs / 2}" y="${y - hs / 2}" width="${hs}" height="${hs}" ${attrs}/>`;
    const RH = (y0, y) => `<line class="selo" x1="0" y1="${y0}" x2="0" y2="${y}"/><circle class="hdl" data-h="r" cx="0" cy="${y}" r="${hs * 0.7}"/>`;
    if ("item" === sel.kind) {
        const t = T[o.type] || T.other, k = t.kind, hw = o.w / 2, hd = o.d / 2;
        if (isCam(o) && !camDrawn(o)) return "";
        let g = `<g transform="translate(${o.x} ${o.z}) rotate(${o.rot || 0})">`;
        if ("mark" === k || "camera" === k)
            g += `<circle class="selo" r="0.36"/>` + (o.locked ? "" : RH(-0.36, -0.95));
        else if ("circle" === t.shape)
            g += `<circle class="selo" r="${hw}"/>` + (o.locked ? "" : H(hw, 0, `data-h="rad"`) + RH(-hw, -hw - Math.max(0.35, hs * 4)));
        else if (o.locked) g += `<rect class="selo" x="${-hw}" y="${-hd}" width="${o.w}" height="${o.d}"/>`;
        else {
            g += `<rect class="selo" x="${-hw}" y="${-hd}" width="${o.w}" height="${o.d}"/>`;
            for (const sx of [-1, 1])
                for (const sz of [-1, 1])
                    g += H(sx * hw, sz * hd, `data-h="c" data-sx="${sx}" data-sz="${sz}"`);
            g += RH(-hd, -hd - Math.max(0.35, hs * 4));
        }
        return g + "</g>";
    }
    if ("wall" === sel.kind) {
        const len = Math.hypot(o.x2 - o.x1, o.z2 - o.z1), fs = view.w / 70;
        return `<line class="selo" x1="${o.x1}" y1="${o.z1}" x2="${o.x2}" y2="${o.z2}"/>` +
            (o.locked ? "" : `<circle class="hdl" data-h="p1" cx="${o.x1}" cy="${o.z1}" r="${hs * 0.8}"/><circle class="hdl" data-h="p2" cx="${o.x2}" cy="${o.z2}" r="${hs * 0.8}"/>`) +
            `<text class="tl" x="${(o.x1 + o.x2) / 2}" y="${(o.z1 + o.z2) / 2 - fs * 0.6}" font-size="${fs}" stroke-width="${fs * 0.2}">${len.toFixed(2)} m</text>`;
    }
    if ("axis" === sel.kind)
        return `<line class="selo" x1="${o.x1}" y1="${o.z1}" x2="${o.x2}" y2="${o.z2}"/>`;
    if ("pmark" === sel.kind)
        return `<circle class="selo" cx="${o.x}" cy="${o.z}" r="0.19"/>`;
    if ("dim" === sel.kind)
        return `<line class="selo" x1="${o.x1}" y1="${o.z1}" x2="${o.x2}" y2="${o.z2}"/><circle class="hdl" data-h="p1" cx="${o.x1}" cy="${o.z1}" r="${hs * 0.8}"/><circle class="hdl" data-h="p2" cx="${o.x2}" cy="${o.z2}" r="${hs * 0.8}"/>`;
    if ("note" === sel.kind)
        return `<circle class="hdl" cx="${o.x}" cy="${o.z}" r="${hs * 0.5}" style="pointer-events:none"/>`;
    if ("stroke" === sel.kind) {
        const b = ptsBounds(o.pts);
        return `<rect class="selo" x="${b[0] - 0.1}" y="${b[1] - 0.1}" width="${b[2] - b[0] + 0.2}" height="${b[3] - b[1] + 0.2}"/>`;
    }
    if ("underlay" === sel.kind)
        return `<rect class="selo" x="${o.x}" y="${o.z}" width="${o.w}" height="${o.w * o.ar}"/>`;
    return "";
}
function tempSVG() {
    let o = "";
    const fs = view.w / 70;
    if ("wall" === tool && chainLast && hover) {
        let q = snapPt(hover, true);
        if (hover.shift) q = ortho(chainLast, q);
        o += `<line class="tmp" x1="${chainLast.x}" y1="${chainLast.z}" x2="${q.x}" y2="${q.z}"/><text class="tl" x="${(chainLast.x + q.x) / 2}" y="${(chainLast.z + q.z) / 2 - fs * 0.5}" font-size="${fs}" stroke-width="${fs * 0.2}">${dist(chainLast, q).toFixed(2)} m</text>`;
    }
    if (measure)
        o += `<line class="tmp" x1="${measure.a.x}" y1="${measure.a.z}" x2="${measure.b.x}" y2="${measure.b.z}"/><text class="tl" x="${(measure.a.x + measure.b.x) / 2}" y="${(measure.a.z + measure.b.z) / 2 - fs * 0.5}" font-size="${fs}" stroke-width="${fs * 0.2}">${dist(measure.a, measure.b).toFixed(2)} m</text>`;
    if (armed && hover) {
        const g = makeItem(armed, snapV(hover.x), snapV(hover.z), armedCast);
        snapOpening(g, hover.alt);
        o += `<g opacity=".55" style="pointer-events:none" transform="translate(${g.x} ${g.z}) rotate(${g.rot || 0})">${itemInner(g)}</g>`;
    }
    if ("path" === tool && pathActor && hover) {
        const a = S.items.find((x) => x.id === pathActor);
        if (a) {
            const last = a.path && a.path.length ? a.path[a.path.length - 1] : a, q = { x: snapV(hover.x), z: snapV(hover.z) };
            o += `<line class="tmp" x1="${last.x}" y1="${last.z}" x2="${q.x}" y2="${q.z}"/><circle cx="${q.x}" cy="${q.z}" r="0.11" fill="${a.color || (T[a.type] || T.other).fill}" opacity=".6"/><text class="mk" x="${q.x}" y="${q.z}" font-size="0.15">${(a.path ? a.path.length : 0) + 2}</text>`;
        }
    }
    if (drag && "axis" === drag.mode)
        o += `<line class="axl" x1="${drag.a.x}" y1="${drag.a.z}" x2="${drag.b.x}" y2="${drag.b.z}" style="opacity:.7"/>`;
    if (drag && "box" === drag.mode && drag.big) {
        const a = drag.a, b = drag.b;
        o += `<rect class="tmp" x="${Math.min(a.x, b.x)}" y="${Math.min(a.z, b.z)}" width="${Math.abs(b.x - a.x)}" height="${Math.abs(b.z - a.z)}" style="fill:#e8a83814"/>`;
    }
    if (drag && "room" === drag.mode) {
        const a = drag.a, b = drag.b, x = Math.min(a.x, b.x), z = Math.min(a.z, b.z), w = Math.abs(b.x - a.x), h = Math.abs(b.z - a.z);
        o += `<rect class="tmp" x="${x}" y="${z}" width="${w}" height="${h}"/><text class="tl" x="${x + w / 2}" y="${z - fs * 0.5}" font-size="${fs}" stroke-width="${fs * 0.25}" text-anchor="middle">${w.toFixed(2)} × ${h.toFixed(2)} m</text>`;
    }
    return o;
}
function renderTemp() {
    L("tmpL").innerHTML = tempSVG();
}
function renderUnderlay() {
    const im = L("uImg");
    if (!U) {
        im.style.display = "none";
        return;
    }
    if (im.getAttribute("href") !== U.src) im.setAttribute("href", U.src);
    im.setAttribute("x", U.x);
    im.setAttribute("y", U.z);
    im.setAttribute("width", U.w);
    im.setAttribute("height", U.w * U.ar);
    im.setAttribute("opacity", U.op);
    im.setAttribute("data-kind", "underlay");
    im.setAttribute("data-id", "u");
    im.style.display = layerShown("trace") ? "" : "none";
    im.style.pointerEvents = U.edit && !layerLocked("trace") ? "auto" : "none";
}
function render() {
    pruneSel();
    resolveAxis();
    resolveAims();
    view.h =view.w * Math.max(1, svg.clientHeight) / Math.max(1, svg.clientWidth);
    svg.setAttribute("viewBox", `${view.x} ${view.z} ${view.w} ${view.h}`);
    const bg = L("bgR");
    bg.setAttribute("x", view.x - 1);
    bg.setAttribute("y", view.z - 1);
    bg.setAttribute("width", view.w + 2);
    bg.setAttribute("height", view.h + 2);
    renderUnderlay();
    L("gridL").innerHTML = gridSVG();
    L("ghostL").innerHTML = document.getElementById("ghost").checked ? sceneSVG(MINE, true) : "";
    L("sceneL").innerHTML = sceneSVG(S, false);
    L("selL").innerHTML = selSVG();
    renderTemp();
    renderProps();
    renderCams();
    renderHint();
    renderStatus();
    renderScale();
    renderSelbar();
    renderLayers();
    document.getElementById("uEdit").classList.toggle("on", !!(U && U.edit));
}
//#endregion

function fit() {
    const b = contentBounds(), m = 1;
    const bw = b[2] - b[0] + 2 * m, bh = b[3] - b[1] + 2 * m;
    const ar = Math.max(1, svg.clientHeight) / Math.max(1, svg.clientWidth);
    view.w = Math.max(bw, bh / ar);
    view.h = view.w * ar;
    view.x = (b[0] + b[2]) / 2 - view.w / 2;
    view.z = (b[1] + b[3]) / 2 - view.h / 2;
    render();
}
function pngView() {
    const b = contentBounds(), m = 0.8;
    return [b[0] - m, b[1] - m, b[2] - b[0] + 2 * m, b[3] - b[1] + 2 * m];
}
function pngSvg(box) {
    const vb = box || pngView();
    const c = svg.cloneNode(true);
    c.setAttribute("viewBox", vb.join(" "));
    c.setAttribute("width", Math.round(vb[2] * PNG_PPM));
    c.setAttribute("height", Math.round(vb[3] * PNG_PPM));
    c.querySelector("#selL").innerHTML = "";
    c.querySelector("#tmpL").innerHTML = "";
    const bg = c.querySelector("#bgR");
    bg.setAttribute("x", vb[0]); bg.setAttribute("y", vb[1]); bg.setAttribute("width", vb[2]); bg.setAttribute("height", vb[3]);
    const saved = { ...view };
    view = { x: vb[0], z: vb[1], w: vb[2], h: vb[3] };
    c.querySelector("#gridL").innerHTML = gridSVG();
    view = saved;
    return new XMLSerializer().serializeToString(c);
}
