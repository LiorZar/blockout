// @part symbols.js
//#region Plan symbols
const SYM = (() => {
    const R = (x, y, w, h, fill, cls, rx) => `<rect x="${x}" y="${y}" width="${w}" height="${h}"${rx ? ` rx="${rx}"` : ""} fill="${fill}" class="${cls ?? "it"}"/>`;
    const E = (cx, cy, rx, ry, fill, cls) => `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${fill}" class="${cls ?? "it"}"/>`;
    const P = (d, fill, cls) => `<path d="${d}" fill="${fill || "none"}" class="${cls ?? "it"}"/>`;
    const Ln = (x1, y1, x2, y2, cls) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="${cls || "sd"}"/>`;
    const g = (name, body) => `<g data-sym="${name}">${body}</g>`;
    const hw = (o) => o.w / 2, hd = (o) => o.d / 2;
    const jambs = (a, b) => Ln(-a, -b, -a, b, "dl") + Ln(a, -b, a, b, "dl");
    const leaf = (x, y, r, dir) => Ln(x, y, x, y - r, "dl") + `<path d="M${x} ${y - r}A${r} ${r} 0 0 ${dir > 0 ? 1 : 0} ${x + dir * r} ${y}" class="da"/>`;
    const fillOf = (o, t) => o.color || t.fill;
    return {
        box: (o, t) => g("box", R(-hw(o), -hd(o), o.w, o.d, fillOf(o, t))),
        round: (o, t) => g("round", E(0, 0, hw(o), hd(o), fillOf(o, t))),
        door: (o) => {
            const a = hw(o), b = hd(o);
            return g("door", R(-a, -b, o.w, o.d, BG, "") + `<g transform="scale(${o.flip ? -1 : 1} ${o.swing ? -1 : 1})">${leaf(-a, -b, o.w, 1)}</g>` + jambs(a, b));
        },
        ddoor: (o) => {
            const a = hw(o), b = hd(o);
            return g("ddoor", R(-a, -b, o.w, o.d, BG, "") + `<g transform="scale(1 ${o.swing ? -1 : 1})">${leaf(-a, -b, a, 1)}${leaf(a, -b, a, -1)}</g>` + jambs(a, b));
        },
        sdoor: (o) => {
            const a = hw(o), b = hd(o), pw = o.w * 0.55;
            return g("sdoor", R(-a, -b, o.w, o.d, BG, "") + R(-a, -0.07, pw, 0.05, "#e9d6b0", "") + R(a - pw, 0.02, pw, 0.05, "#e9d6b0", "") + Ln(-a * 0.5, -b - 0.12, a * 0.3, -b - 0.12, "dl") + P(`M${a * 0.18} ${-b - 0.2}L${a * 0.3} ${-b - 0.12}L${a * 0.18} ${-b - 0.04}`, "", "dl") + jambs(a, b));
        },
        arch: (o) => g("arch", R(-hw(o), -hd(o), o.w, o.d, BG, "") + R(-hw(o), -hd(o), o.w, o.d, "none", "da")),
        window: (o, t) => g("window", R(-hw(o), -hd(o), o.w, o.d, fillOf(o, t)) + Ln(-hw(o), 0, hw(o), 0, "thin")),
        pier: (o, t) => {
            const a = hw(o), b = hd(o);
            return g("pier", R(-a, -b, o.w, o.d, fillOf(o, t)) + Ln(-a, -b, a, b) + Ln(-a, b, a, -b));
        },
        column: (o, t) => g("column", E(0, 0, hw(o), hd(o), fillOf(o, t)) + E(0, 0, hw(o) * 0.6, hd(o) * 0.6, "none", "sd")),
        stairs: (o, t) => {
            const a = hw(o), b = hd(o), n = Math.max(2, Math.round(o.d / 0.28));
            let s = R(-a, -b, o.w, o.d, fillOf(o, t));
            for (let i = 1; i < n; ++i) s += Ln(-a, -b + i * o.d / n, a, -b + i * o.d / n);
            return g("stairs", s + Ln(0, b - 0.1, 0, -b + 0.12, "thin") + P(`M${-0.12} ${-b + 0.3}L0 ${-b + 0.12}L0.12 ${-b + 0.3}`, "", "thin"));
        },
        table: (o, t) => {
            const a = hw(o), b = hd(o), m = Math.min(0.06, a / 4, b / 4);
            return g("table", R(-a, -b, o.w, o.d, fillOf(o, t)) + R(-a + m, -b + m, o.w - 2 * m, o.d - 2 * m, "none", "sd"));
        },
        table4: (o, t) => {
            const a = hw(o), b = hd(o), c = Math.min(0.42, o.w / 3), cd = Math.min(0.4, o.d / 4);
            let s = "";
            for (const x of [-a / 2, a / 2])
                s += R(x - c / 2, -b, c, cd, "#a07a52") + R(x - c / 2, b - cd, c, cd, "#a07a52");
            return g("table4", s + R(-a, -b + cd * 0.75, o.w, o.d - cd * 1.5, fillOf(o, t), "it", 0.03));
        },
        rtable: (o, t) => g("rtable", E(0, 0, hw(o), hd(o), fillOf(o, t)) + E(0, 0, hw(o) * 0.82, hd(o) * 0.82, "none", "sd")),
        chair: (o, t) => {
            const a = hw(o), b = hd(o);
            return g("chair", R(-a, -b, o.w, o.d, fillOf(o, t)) + R(-a, b - 0.08, o.w, 0.08, "#5e4431") + `<path d="M0 ${-b - 0.18}L0.11 ${-b - 0.04}H-0.11Z" fill="#f0b44c"/>`);
        },
        bench: (o, t) => {
            const a = hw(o), b = hd(o);
            return g("bench", R(-a, -b, o.w, o.d, fillOf(o, t)) + Ln(-a / 2, -b, -a / 2, b) + Ln(a / 2, -b, a / 2, b));
        },
        bed: (o, t) => {
            const a = hw(o), b = hd(o), pw = Math.max(0.1, o.w - 0.2);
            return g("bed", R(-a, -b, o.w, o.d, fillOf(o, t), "it", 0.05) + R(-pw / 2, -b + 0.08, pw, Math.min(0.32, o.d / 4), "#8a919c", "it", 0.08) + Ln(-a, -b + Math.min(0.62, o.d / 2.5), a, -b + Math.min(0.62, o.d / 2.5)));
        },
        sofa: (o, t) => {
            const a = hw(o), b = hd(o), f = fillOf(o, t), arm = Math.min(0.2, o.w / 5), back = Math.min(0.22, o.d / 4);
            const n = Math.max(1, Math.round((o.w - 2 * arm) / 0.7)), cw = (o.w - 2 * arm) / n;
            let s = R(-a, -b, o.w, back, f) + R(-a, -b, arm, o.d, f) + R(a - arm, -b, arm, o.d, f);
            for (let i = 0; i < n; ++i) s += R(-a + arm + i * cw, -b + back, cw, o.d - back, "#6e7682");
            return g("sofa", s);
        },
        shelf: (o, t) => {
            const a = hw(o), b = hd(o), long = o.w >= o.d;
            let s = R(-a, -b, o.w, o.d, fillOf(o, t));
            for (const k of [-0.5, 0, 0.5]) s += long ? Ln(k * a, -b, k * a, b) : Ln(-a, k * b, a, k * b);
            return g("shelf", s + (long ? Ln(-a, -b, -a / 2, b) : Ln(-a, -b, a, -b / 2)));
        },
        wardrobe: (o, t) => {
            const a = hw(o), b = hd(o);
            return g("wardrobe", R(-a, -b, o.w, o.d, fillOf(o, t)) + Ln(0, -b, 0, b) + `<circle cx="-0.05" cy="${b - 0.08}" r="0.025" fill="#d6cdbb"/><circle cx="0.05" cy="${b - 0.08}" r="0.025" fill="#d6cdbb"/>`);
        },
        chest: (o, t) => {
            const a = hw(o), b = hd(o);
            return g("chest", R(-a, -b, o.w, o.d, fillOf(o, t), "it", 0.03) + Ln(-a, -b + o.d * 0.3, a, -b + o.d * 0.3) + R(-0.05, b - 0.08, 0.1, 0.08, "#b9a27a", ""));
        },
        crate: (o, t) => {
            const a = hw(o), b = hd(o), m = Math.min(a, b) * 0.2;
            return g("crate", R(-a, -b, o.w, o.d, fillOf(o, t)) + R(-a + m, -b + m, o.w - 2 * m, o.d - 2 * m, "none", "sd") + Ln(-a + m, -b + m, a - m, b - m) + Ln(a - m, -b + m, -a + m, b - m));
        },
        barrel: (o, t) => g("barrel", E(0, 0, hw(o), hd(o), fillOf(o, t)) + E(0, 0, hw(o) * 0.75, hd(o) * 0.75, "none", "sd") + E(0, 0, hw(o) * 0.12, hd(o) * 0.12, "#b9a27a", "")),
        rack: (o, t) => {
            const a = hw(o), b = hd(o), long = o.w >= o.d, L = long ? o.w : o.d, n = Math.max(2, Math.round(L / 0.2)), r = Math.min(a, b) * 0.45;
            let s = R(-a, -b, o.w, o.d, fillOf(o, t));
            for (let i = 0; i < n; ++i) {
                const k = -L / 2 + (i + 0.5) * L / n;
                s += `<circle cx="${long ? k : 0}" cy="${long ? 0 : k}" r="${r}" fill="#b9c3cf"/>`;
            }
            return g("rack", s);
        },
        workbench: (o, t) => {
            const a = hw(o), b = hd(o), long = o.d >= o.w;
            return g("workbench", R(-a, -b, o.w, o.d, fillOf(o, t)) + R(-a + 0.05, -b + 0.05, 0.22, 0.18, "#5a6068") + (long ? Ln(0, -b + 0.4, 0, b - 0.3) + Ln(a / 2, -b + 0.4, a / 2, 0) : Ln(-a + 0.4, 0, a - 0.3, 0)));
        },
        anvil: (o) => g("anvil", `<circle r="${hw(o)}" fill="#7d6347" class="it"/>` + R(-0.18, -0.09, 0.42, 0.18, "#3d4045") + `<path d="M-0.18 -0.09L-0.44 0L-0.18 0.09Z" fill="#3d4045" class="it"/>`),
        forge: (o, t) => {
            const a = hw(o), b = hd(o), r = Math.min(a, b) * 0.35;
            return g("forge", R(-a, -b, o.w, o.d, fillOf(o, t)) + R(-a * 0.6, -b * 0.6, o.w * 0.6, o.d * 0.6, "#4a241a") + `<circle r="${r}" fill="#e8833a"/><circle r="${r * 0.45}" fill="#ffd38a"/>`);
        },
        lathe: (o, t) => {
            const a = hw(o), b = hd(o);
            return g("lathe", R(-a, -b, o.w, o.d, fillOf(o, t)) + Ln(0, -b + 0.15, 0, b - 0.1, "thin") + `<circle cy="${-b + 0.15}" r="${Math.min(a, 0.12)}" fill="#3d4045" class="it"/>`);
        },
        grind: (o, t) => {
            const a = hw(o), b = hd(o);
            return g("grind", R(-a, -b * 0.6, o.w, o.d * 0.6, fillOf(o, t)) + R(-0.05, -b, 0.1, o.d, "#7c848e"));
        },
        fire: (o, t) => {
            const a = hw(o), b = hd(o), cy = -b + o.d * 0.38;
            return g("fire", R(-a, -b, o.w, o.d, fillOf(o, t)) + P(`M${-a * 0.55} ${-b}H${a * 0.55}L${a * 0.38} ${-b + o.d * 0.7}H${-a * 0.38}Z`, "#4a241a") + `<circle cy="${cy}" r="${Math.min(a, b) * 0.32}" fill="#e8833a"/><circle cy="${cy}" r="${Math.min(a, b) * 0.14}" fill="#ffd38a"/>`);
        },
        light: (o, t) => {
            const r = t.reach || 2;
            return g("light", `<circle r="${r}" class="rch"/>` + E(0, 0, hw(o), hd(o), fillOf(o, t)) + `<circle r="${Math.min(hw(o), hd(o)) * 0.45}" fill="#e8833a"/>`);
        },
        car: (o, t) => {
            const a = hw(o), b = hd(o), rx = Math.min(a, b) * 0.45;
            return g("car", R(-a, -b, o.w, o.d, fillOf(o, t), "it", rx) + P(`M${-a * 0.78} ${-b * 0.48}Q0 ${-b * 0.62} ${a * 0.78} ${-b * 0.48}L${a * 0.66} ${-b * 0.12}H${-a * 0.66}Z`, "#8fc3e8", "") + R(-a * 0.7, -b * 0.1, o.w * 0.7, o.d * 0.36, "#3a414c", "") + P(`M${-a * 0.66} ${b * 0.58}H${a * 0.66}L${a * 0.56} ${b * 0.78}H${-a * 0.56}Z`, "#8fc3e8", ""));
        },
        cart: (o, t) => {
            const a = hw(o), b = hd(o);
            return g("cart", Ln(-a * 0.25, -b * 0.55, -a * 0.25, -b, "thin") + Ln(a * 0.25, -b * 0.55, a * 0.25, -b, "thin") + R(-a * 0.8, -b * 0.55, o.w * 0.8, o.d * 0.775, fillOf(o, t)) + R(-a, b * 0.05, a * 0.2, o.d * 0.25, "#3d4045") + R(a * 0.8, b * 0.05, a * 0.2, o.d * 0.25, "#3d4045"));
        },
        tree: (o, t) => g("tree", `<ellipse rx="${hw(o)}" ry="${hd(o)}" fill="${fillOf(o, t)}" fill-opacity=".85" class="it"/>` + E(0, 0, hw(o) * 0.62, hd(o) * 0.62, "none", "sd") + `<circle r="0.15" fill="#6b5236" class="it"/>`),
        rock: (o, t) => {
            const k = [1, 0.82, 0.95, 0.78, 0.9, 0.85, 0.98];
            const pts = k.map((f, i) => { const r = i * 2 * Math.PI / k.length; return `${(Math.cos(r) * hw(o) * f).toFixed(3)} ${(Math.sin(r) * hd(o) * f).toFixed(3)}`; });
            return g("rock", P("M" + pts.join("L") + "Z", fillOf(o, t)));
        },
        rug: (o, t) => {
            const a = hw(o), b = hd(o), m = Math.min(0.12, a / 4, b / 4);
            return g("rug", R(-a, -b, o.w, o.d, fillOf(o, t)) + R(-a + m, -b + m, o.w - 2 * m, o.d - 2 * m, "none", "sd"));
        },
        plant: (o, t) => {
            const a = hw(o), b = hd(o);
            let s = "";
            for (let i = 0; i < 5; ++i) s += `<ellipse rx="${a * 0.28}" ry="${b * 0.5}" transform="rotate(${i * 72}) translate(0 ${-b * 0.45})" fill="${fillOf(o, t)}" class="it"/>`;
            return g("plant", s + `<circle r="${Math.min(a, b) * 0.38}" fill="#7d6347" class="it"/>`);
        },
        actor: (o, t) => {
            const f = fillOf(o, t);
            return g("actor", `<circle r="0.25" fill="${f}" class="it" style="stroke:#f4efe4"/><path d="M0 -0.6L0.17 -0.24L-0.17 -0.24Z" fill="${f}" class="it"/>`);
        },
        camera: (o, t) => g("camera", camBody(fillOf(o, t))),
    };
})();
function symbolFor(it) {
    const t = T[it.type] || T.other;
    return SYM[t.sym] || ("mark" === t.kind ? SYM.actor : SYM[t.kind]) || SYM["circle" === t.shape ? "round" : "box"];
}
function symbolMarkup(type) {
    const t = T[type] || T.other, o = { type, w: t.w, d: t.d, rot: 0 };
    return symbolFor(o)(o, t);
}
function symbolTile(type) {
    const t = T[type] || T.other, a = t.w / 2, b = t.d / 2;
    const top = "door" === t.kind ? b + t.w : "ddoor" === t.kind ? b + a : b;
    const h = Math.max(a, (top + b) / 2) * 1.12, cy = (b - top) / 2;
    return `<svg viewBox="${-h} ${cy - h} ${2 * h} ${2 * h}">${symbolMarkup(type)}</svg>`;
}
//#endregion
