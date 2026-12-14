// @part sheet.js
//#region Printable sheet
const SHEET_SCALES = [20, 25, 50, 75, 100, 200, 500];
const PAPER = { A4: [297, 210], A3: [420, 297] };
const SHEET_PPM = 6;
const SHEET_LAYERS = { set: ["walls", "furniture"], cast: ["cast"], dims: ["dims"], cams: ["cameras"], axis: ["axis"], notes: ["notes"] };
const SHEET_INK = `
.wall{stroke:#222}.it,.thin,.sd{stroke:#262626}.dl{stroke:#3a3a3a}.da{stroke:#6a6a6a}
[data-sheet-layer="set"] .it{fill:#ebe6da}[data-sheet-layer="set"] [fill="${BG}"]{fill:#f4f1ea}
.lbl,.dt,.room,.mvt,.axt,.note,.tl{stroke:#f4f1ea}.lbl{fill:#222}.dt{fill:#333}.room{fill:#5f6670}.note{fill:#7a5a00}.dml{stroke:#4d5a68}
.sh{font-family:system-ui,Segoe UI,sans-serif;fill:#222}.shm{font-family:ui-monospace,Consolas,monospace;fill:#444}`;
const sheetEl = document.getElementById("sheet");
const todayIso = () => {
    const d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
};
function sheetOpts() {
    const o = { paper: document.getElementById("sheetPaper").value, subtitle: document.getElementById("sheetSub").value };
    for (const c of sheetEl.querySelectorAll("input[data-so]")) o[c.dataset.so] = c.checked;
    return o;
}
function withSheetLayers(keys, fn) {
    const ovr = {};
    for (const k of keys) for (const n of SHEET_LAYERS[k]) ovr[n] = true;
    const prev = LAYER_OVR;
    LAYER_OVR = ovr;
    try {
        return fn();
    }
    finally {
        LAYER_OVR = prev;
    }
}
function sheetWrap(text, n) {
    const out = [];
    let line = "";
    for (const w of String(text || "").split(/\s+/).filter(Boolean)) {
        if (line && (line + " " + w).length > n) {
            out.push(line);
            line = w;
        }
        else
            line = line ? line + " " + w : w;
    }
    if (line) out.push(line);
    return out;
}
function sheetSvg(opts) {
    const o = Object.assign({ paper: "A4", subtitle: null != CFG.subtitle ? CFG.subtitle : "" }, opts || {});
    if (null == o.subtitle) o.subtitle = "";
    const P = PAPER[o.paper] || PAPER.A4, on = Object.keys(SHEET_LAYERS).filter((k) => o[k]);
    const M = 10, COL = 70, aw = P[0] - 2 * M - COL - 6, ah = P[1] - 2 * M;
    const bb = withSheetLayers(on, () => on.length ? contentBounds() : [-5, -4, 5, 4]);
    const b = { x: bb[0], z: bb[1], w: bb[2] - bb[0], h: bb[3] - bb[1] };
    let N = SHEET_SCALES[SHEET_SCALES.length - 1];
    for (const n of SHEET_SCALES) {
        const k = 1000 / n;
        if ((b.w + 2) * k <= aw && (b.h + 2) * k <= ah) {
            N = n;
            break;
        }
    }
    const k = 1000 / N, cx = M + aw / 2, cy = M + ah / 2;
    let plan = "";
    for (const key of on)
        plan += `<g data-sheet-layer="${key}">${withSheetLayers([key], () => sceneSVG(S, false)).replace(/wallCut/g, "sheetCut-" + key)}</g>`;
    const tx = P[0] - M - COL + 4, tw = COL - 8, ink = "#222";
    let t = "", y = M + 9;
    for (const ln of sheetWrap(CFG.title || "Floor plan", 22)) {
        t += `<text class="sh" x="${tx}" y="${y}" font-size="5.2" font-weight="800">${esc(ln)}</text>`;
        y += 6.4;
    }
    for (const ln of sheetWrap(o.subtitle, 34)) {
        t += `<text class="sh" x="${tx}" y="${y}" font-size="3.4" fill="#555">${esc(ln)}</text>`;
        y += 4.6;
    }
    y += 3;
    t += `<line x1="${tx}" y1="${y}" x2="${tx + tw}" y2="${y}" stroke="${ink}" stroke-width="0.25"/>`;
    y += 6;
    for (const ln of ["Scale 1:" + N, todayIso(), "Drawn: " + (CFG.drawnBy || "Lior")]) {
        t += `<text class="shm" x="${tx}" y="${y}" font-size="3.4">${esc(ln)}</text>`;
        y += 5;
    }
    const nx = tx + tw - 7, ny = M + ah - 26;
    t += `<g transform="translate(${nx} ${ny})"><circle r="6" fill="none" stroke="${ink}" stroke-width="0.3"/><path d="M0 -5L2.2 3L0 1.6L-2.2 3Z" fill="${ink}"/><text class="sh" y="-7.6" font-size="3.4" font-weight="800" text-anchor="middle">N</text></g>`;
    let L = 1;
    for (const v of [1, 2, 5, 10, 20, 50, 100]) if (v * k <= tw - 18) L = v;
    const sy = M + ah - 8, half = L * k / 2;
    t += `<g transform="translate(${tx} ${sy})"><rect width="${half}" height="1.6" fill="${ink}"/><rect x="${half}" width="${half}" height="1.6" fill="#f4f1ea" stroke="${ink}" stroke-width="0.25"/>` +
        `<text class="shm" y="5" font-size="2.8">0</text><text class="shm" x="${L * k}" y="5" font-size="2.8" text-anchor="end">${L} m</text></g>`;
    let lg = "", ly = y + 6;
    const row = (sw, text) => {
        lg += `<g transform="translate(${tx} ${ly})">${sw}<text class="sh" x="6" y="1.2" font-size="3.2">${esc(text)}</text></g>`;
        ly += 5.2;
    };
    if (o.cast)
        for (const it of S.items)
            if (isMarkItem(it) && entShown({ kind: "item", o: it })) row(`<circle cx="2" r="1.8" fill="${esc(it.color || (T[it.type] || T.other).fill)}" stroke="${ink}" stroke-width="0.2"/>`, it.label || "");
    if (o.cams)
        for (const c of S.items)
            if (isCam(c) && camDrawn(c)) row(`<rect x="0.2" y="-1.6" width="3.6" height="3.2" rx="0.5" fill="${esc(c.color || T.camera.fill)}" stroke="${ink}" stroke-width="0.2"/>`, [c.label, c.shot, c.lens + " mm"].filter(Boolean).join(" · "));
    if (lg) lg = `<text class="sh" x="${tx}" y="${y + 1}" font-size="2.8" font-weight="700" fill="#777" letter-spacing="0.3">LEGEND</text>` + lg.replace(/translate\(([\d.]+) ([\d.]+)\)/g, (m0, a, c) => `translate(${a} ${r3(+c + 5)})`);
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${P[0]} ${P[1]}" width="${P[0]}mm" height="${P[1]}mm" data-scale="${N}" data-paper="${o.paper}">` +
        `<style>${SVGCSS}${SHEET_INK}</style><rect width="${P[0]}" height="${P[1]}" fill="#f4f1ea"/>` +
        `<rect x="${M}" y="${M}" width="${P[0] - 2 * M}" height="${ah}" fill="none" stroke="${ink}" stroke-width="0.35"/><line x1="${P[0] - M - COL}" y1="${M}" x2="${P[0] - M - COL}" y2="${M + ah}" stroke="${ink}" stroke-width="0.35"/>` +
        `<svg x="${M}" y="${M}" width="${aw + 6}" height="${ah}" viewBox="${r3(b.x + b.w / 2 - (aw + 6) / 2 / k)} ${r3(b.z + b.h / 2 - ah / 2 / k)} ${r3((aw + 6) / k)} ${r3(ah / k)}">${plan}</svg>` +
        `<g id="sheetTitle">${t}</g><g id="sheetLegend">${lg}</g></svg>`;
}
function sheetPng(opts) {
    const o = Object.assign({ paper: "A4" }, opts || {}), P = PAPER[o.paper] || PAPER.A4, W = P[0] * SHEET_PPM, H = P[1] * SHEET_PPM;
    const box = document.createElement("div");
    box.innerHTML = sheetSvg(o);
    const el = box.firstElementChild;
    el.setAttribute("width", W);
    el.setAttribute("height", H);
    const xml = new XMLSerializer().serializeToString(el);
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
            const cv = document.createElement("canvas");
            cv.width = W;
            cv.height = H;
            cv.getContext("2d").drawImage(img, 0, 0);
            cv.toBlob(resolve, "image/png");
        };
        img.onerror = () => reject(new Error("sheet image failed"));
        img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml);
    });
}
function renderSheet() {
    document.getElementById("sheetPage").innerHTML = sheetSvg(sheetOpts());
}
function openSheet() {
    const sub = document.getElementById("sheetSub");
    if (!sheetEl.dataset.ready) {
        sub.value = CFG.subtitle || "";
        sheetEl.dataset.ready = "1";
    }
    sheetEl.hidden = false;
    renderSheet();
}
function closeSheet() {
    sheetEl.hidden = true;
}
document.getElementById("sheetB").addEventListener("click", openSheet);
sheetEl.addEventListener("change", renderSheet);
document.getElementById("sheetSub").addEventListener("input", renderSheet);
document.getElementById("sheetClose").addEventListener("click", closeSheet);
document.getElementById("sheetPng").addEventListener("click", () => {
    const o = sheetOpts();
    sheetPng(o).then((bl) => download((CFG.fileStem || "floorplan") + "-sheet-" + o.paper + ".png", bl), () => toast("Could not render the sheet"));
});
document.getElementById("sheetPrint").addEventListener("click", () => {
    const P = PAPER[sheetOpts().paper] || PAPER.A4;
    let st = document.getElementById("sheetPageCss");
    if (!st) {
        st = document.createElement("style");
        st.id = "sheetPageCss";
        document.head.appendChild(st);
    }
    st.textContent = `@page{size:${P[0]}mm ${P[1]}mm;margin:0}`;
    window.print();
});
//#endregion
