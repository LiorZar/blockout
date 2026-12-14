// @part api.js
(function init() {
    document.title = CFG.title || "Floor plan";
    document.getElementById("docTitle").textContent = CFG.title || "Floor plan";
    if (CFG.tabs && CFG.tabs.length) {
        const nav = document.getElementById("tabs");
        nav.innerHTML = CFG.tabs.map((t) => `<a href="${esc(t.href)}"${t.on ? ' class="on"' : ""}>${esc(t.label)}</a>`).join("");
        nav.style.display = "";
    }
    const plates = CFG.plates || [];
    if (plates.length) document.getElementById("plates").innerHTML = plates.map((p) => `<div>${esc(p.label)}</div><img data-src="${esc(p.src)}">`).join("");
    else document.getElementById("platesB").style.display = "none";
    try {
        const s = localStorage.getItem(KEY);
        S = s ? JSON.parse(s) : myLayout();
        const u = localStorage.getItem(KEY + "-u");
        if (u) U = JSON.parse(u);
    }
    catch (err) {
        S = myLayout();
    }
    try {
        const v = localStorage.getItem(KEY + "-view");
        if (v) V = Object.assign(V, JSON.parse(v));
    }
    catch (err) {
        V = { solo: null, camsOff: false, layers: {} };
    }
    for (const k of ["walls", "items", "strokes", "notes", "dims"]) S[k] = S[k] || [];
    castColors(S);
    for (const it of S.items)
        if (isCam(it)) camDefaults(it);
    setTool("select");
    fit();
    if ("plan" !== modeNow()) setMode(V.mode);
    window.__fp = {
        get S() { return S; }, exportText, setTool, fit, moves: MOVES, speedWords: SPEED,
        cams: () => S.items.filter(isCam),
        fov: hfovDeg,
        moveStart,
        words: shotWords,
        rewrite: rewriteWords,
        place: (type, x, z) => {
            armed = type;
            return place({ x, z });
        },
        axis: () => S.axis || null,
        view3d: { mode: modeNow, setMode, info: view3dInfo },
        sheetSvg,
        sheetPng: (o) => sheetPng(o).then((b) => createImageBitmap(b).then((bm) => ({ type: b.type, w: bm.width, h: bm.height }))),
        select: (id) => {
            sel = "axis" === id ? { kind: "axis", id } : { kind: "item", id };
            render();
        },
        setProp,
        act: camAct,
        get view() { return Object.assign({}, V); },
        loadJson,
        pngSvg: () => pngSvg(),
        library: libraryList,
        castList,
        symbol: symbolMarkup,
        get armed() { return armed; },
        get sel() { return sel; },
        get tool() { return tool; },
        scaleBar,
        walls: () => S.walls,
        dims: () => S.dims || [],
        markFacing,
        rooms: () => roomsOf(S.walls),
        runs: () => wallRuns(S.walls).map((r) => ({ ids: r.ids, t: r.t, closed: r.closed })),
        addWall: (x1, z1, x2, z2, t) => {
            pushUndo();
            const w = { id: uid(), x1, z1, x2, z2, t: t || 0.3 };
            S.walls.push(w);
            changed();
            return w.id;
        },
        selectIds: (ids) => {
            selectIds(ids);
            render();
        },
        layers: () => Object.fromEntries(LAYERS.map(([n]) => [n, { show: layerShown(n), lock: layerLocked(n) }])),
        setLayer,
        copy: clipText,
        paste: pasteClip,
        align: alignSel,
        space: spaceSel,
        group: groupSel,
        ungroup: ungroupSel,
        selectWall: (id) => {
            sel = { kind: "wall", id };
            render();
        },
    };
})();
