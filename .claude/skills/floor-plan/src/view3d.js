// @part view3d.js
//#region 3D and lens views
const v3d = document.getElementById("v3d");
const OPEN_SPAN = { door: [0, 2.1], ddoor: [0, 2.1], sdoor: [0, 2.1], arch: [0, 2.4], window: [0.9, 2.1] };
const WALL_H = () => +CFG.wallHeight || 3;
let threeP = null, g3 = null, orbit = null, build3dTimer = 0, drag3d = null;
const info3d = { meshes: 0, walls: 0, pieces: 0, cast: 0, cameras: 0 };
function loadThree() {
    if (!threeP) {
        const src = document.getElementById("three-src").textContent;
        threeP = import(URL.createObjectURL(new Blob([src], { type: "text/javascript" })));
    }
    return threeP;
}
function wallPieces3d(w, openings) {
    const len = wallLen(w), H = WALL_H(), gaps = [], out = [];
    for (const it of openings) {
        const span = OPEN_SPAN[(T[it.type] || T.other).kind];
        if (!span || null == it.at) continue;
        gaps.push([Math.max(0, it.at - it.w / 2), Math.min(len, it.at + it.w / 2), span[0], Math.min(H, span[1])]);
    }
    gaps.sort((a, b) => a[0] - b[0]);
    let c = 0;
    for (const g of gaps) {
        if (g[1] <= g[0]) continue;
        if (g[0] > c) out.push([c, g[0], 0, H]);
        if (g[2] > 0) out.push([g[0], g[1], 0, g[2]]);
        if (g[3] < H) out.push([g[0], g[1], g[3], H]);
        c = Math.max(c, g[1]);
    }
    if (c < len) out.push([c, len, 0, H]);
    return out;
}
function vfovDeg(cam) {
    const sn = SENSORS[cam.sensor] || SENSORS.super35, a = ASPECTS[cam.aspect] || ASPECTS["16:9"];
    return 2 * Math.atan(Math.min(sn[1], sn[0] / a) / (2 * (cam.lens || 35))) * 180 / Math.PI;
}
function lensPose(cam, s) {
    const e = { x: cam.x, z: cam.z, rot: cam.rot || 0 }, arc = ARC_MOVES[cam.move], t = arc && cam.aimAt && S.items.find((o) => o.id === cam.aimAt);
    let x, z, rot;
    if (t) {
        const a = arc[0] * (arc[1] || cam.moveDeg || 0) * Math.PI / 180 * (1 - s), vx = e.x - t.x, vz = e.z - t.z;
        x = t.x + vx * Math.cos(a) - vz * Math.sin(a);
        z = t.z + vx * Math.sin(a) + vz * Math.cos(a);
        rot = e.rot + a * 180 / Math.PI;
    }
    else {
        const st = moveStart(cam), d = ((e.rot - st.rot) % 360 + 540) % 360 - 180;
        x = st.x + (e.x - st.x) * s;
        z = st.z + (e.z - st.z) * s;
        rot = st.rot + d * s;
    }
    return { x: r3(x), y: r3(+cam.height || 0), z: r3(z), rot: r3(normDeg(rot)), tilt: +cam.tilt || 0 };
}
function lensCams() {
    return S.items.filter((c) => isCam(c) && camDrawn(c));
}
function lensCamera() {
    const cams = lensCams(), o = sel && "item" === sel.kind && cams.find((c) => c.id === sel.id);
    return o || cams.find((c) => c.id === V.lensCam) || cams[0] || null;
}
function lensLabel(c) {
    return [c.label, c.shot, (c.lens || 35) + " mm", SENSOR_NAMES[c.sensor] || c.sensor, c.aspect].filter(Boolean).join(" · ");
}
function modeNow() {
    return "3d" === V.mode || "lens" === V.mode ? V.mode : "plan";
}
function setMode(m) {
    V.mode = "3d" === m || "lens" === m ? m : "plan";
    saveView();
    const p = "plan" === V.mode;
    svg.toggleAttribute("hidden", !p);
    v3d.hidden = p;
    for (const id of ["scalebar", "selbar", "plates"]) {
        const el = document.getElementById(id);
        if (el) el.style.visibility = p ? "" : "hidden";
    }
    for (const b of document.querySelectorAll("#modeSw [data-mode]")) b.classList.toggle("on", b.dataset.mode === V.mode);
    if ("lens" !== V.mode) {
        document.getElementById("lensEmpty").hidden = true;
        v3d.style.cssText = "";
    }
    if (!p) build3d();
    render();
}
function schedule3d() {
    if ("plan" === modeNow()) return;
    clearTimeout(build3dTimer);
    build3dTimer = setTimeout(build3d, 100);
}
function disposeTree(o) {
    o.traverse((x) => {
        if (x.geometry) x.geometry.dispose();
        if (x.material) x.material.dispose();
    });
}
function build3d() {
    if ("plan" === modeNow()) return Promise.resolve();
    return loadThree().then((THREE) => {
        if (!g3) {
            const renderer = new THREE.WebGLRenderer({ canvas: v3d, antialias: true, preserveDrawingBuffer: true });
            renderer.setClearColor(BG);
            g3 = { THREE, renderer, scene: null, cam: new THREE.PerspectiveCamera(50, 1, 0.05, 1000), lens: new THREE.PerspectiveCamera(40, 1, 0.05, 1000) };
            g3.lens.rotation.order = "YXZ";
            new ResizeObserver(() => {
                if ("plan" !== modeNow()) draw3d();
            }).observe(v3d.parentElement);
        }
        if (g3.scene) disposeTree(g3.scene);
        g3.scene = scene3d(THREE);
        if (!orbit) orbitReset();
        draw3d();
    });
}
function mesh3d(THREE, geo, color, kind) {
    const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color }));
    m.userData.kind = kind;
    return m;
}
function scene3d(THREE) {
    const sc = new THREE.Scene(), H = WALL_H();
    sc.add(new THREE.HemisphereLight(0xe8eef5, 0x30353d, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 2.0);
    sun.position.set(6, 12, 4);
    sc.add(sun);
    const b = contentBounds(), cx = (b[0] + b[2]) / 2, cz = (b[1] + b[3]) / 2, fw = b[2] - b[0] + 4, fd = b[3] - b[1] + 4;
    const floor = mesh3d(THREE, new THREE.PlaneGeometry(fw, fd), "#3a4048", "floor");
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(cx, 0, cz);
    sc.add(floor);
    const grid = new THREE.GridHelper(Math.ceil(Math.max(fw, fd)), Math.ceil(Math.max(fw, fd)), 0x55606e, 0x465260);
    grid.position.set(Math.round(cx), 0.002, Math.round(cz));
    grid.material.transparent = true;
    grid.material.opacity = 0.45;
    sc.add(grid);
    if (layerShown("walls"))
        for (const w of S.walls) {
            const len = wallLen(w);
            if (len < 1e-6) continue;
            const ux = (w.x2 - w.x1) / len, uz = (w.z2 - w.z1) / len, ry = -Math.atan2(uz, ux);
            const ops = [];
            for (const it of S.items) {
                if (!entShown({ kind: "item", o: it })) continue;
                if (it.wall) {
                    if (it.wall === w.id) ops.push(it);
                    continue;
                }
                if (OPENING_KINDS.includes((T[it.type] || T.other).kind) && wallUnder(S.walls, it) === w)
                    ops.push(Object.assign({}, it, { at: (it.x - w.x1) * ux + (it.z - w.z1) * uz }));
            }
            for (const p of wallPieces3d(w, ops)) {
                const a0 = p[0] <= 0 ? -w.t / 2 : p[0], a1 = p[1] >= len ? len + w.t / 2 : p[1], m = (a0 + a1) / 2;
                const box = mesh3d(THREE, new THREE.BoxGeometry(a1 - a0, p[3] - p[2], w.t), "#bdb4a2", "wall");
                box.position.set(w.x1 + ux * m, (p[2] + p[3]) / 2, w.z1 + uz * m);
                box.rotation.y = ry;
                sc.add(box);
            }
        }
    for (const it of S.items) {
        if (!entShown({ kind: "item", o: it })) continue;
        const t = T[it.type] || T.other, ry = -(it.rot || 0) * Math.PI / 180;
        if (isPiece(it)) {
            const h = null != it.h ? it.h : (null != t.h ? t.h : 0.75);
            const round = t.shape ? "circle" === t.shape : "round" === it.shape;
            const m = mesh3d(THREE, round ? new THREE.CylinderGeometry(0.5, 0.5, 1, 28) : new THREE.BoxGeometry(1, 1, 1), it.color || t.fill, "piece");
            m.scale.set(Math.max(0.02, it.w), Math.max(0.02, h), Math.max(0.02, it.d));
            m.position.set(it.x, h / 2, it.z);
            m.rotation.y = ry;
            sc.add(m);
        }
        else if (isMarkItem(it)) {
            const c = it.color || t.fill, m = mesh3d(THREE, new THREE.CapsuleGeometry(0.22, 1.75 - 0.44, 4, 14), c, "cast");
            m.position.set(it.x, 1.75 / 2, it.z);
            m.rotation.y = ry;
            const nose = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.2, 12), new THREE.MeshLambertMaterial({ color: c }));
            nose.rotation.x = -Math.PI / 2;
            nose.position.set(0, 0.62, -0.27);
            m.add(nose);
            sc.add(m);
        }
        else if (isCam(it)) {
            const c = it.color || t.fill, m = mesh3d(THREE, new THREE.BoxGeometry(0.22, 0.18, 0.32), c, "camera");
            m.rotation.order = "YXZ";
            m.position.set(it.x, +it.height || 0, it.z);
            m.rotation.y = ry;
            m.rotation.x = (+it.tilt || 0) * Math.PI / 180;
            const hf = Math.tan(hfovDeg(it) * Math.PI / 360) * 2, vf = hf / (ASPECTS[it.aspect] || 16 / 9), L = 2;
            const pts = [];
            for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) pts.push(0, 0, 0, sx * hf, sy * vf, -L);
            for (let i = 0; i < 4; ++i) {
                const a = [[-1, -1], [1, -1], [1, 1], [-1, 1]][i], b2 = [[-1, -1], [1, -1], [1, 1], [-1, 1]][(i + 1) % 4];
                pts.push(a[0] * hf, a[1] * vf, -L, b2[0] * hf, b2[1] * vf, -L);
            }
            const geo = new THREE.BufferGeometry();
            geo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
            m.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: c })));
            m.userData.cam = it.id;
            sc.add(m);
        }
    }
    let n = 0;
    const cnt = { walls: 0, pieces: 0, cast: 0, cameras: 0 }, key = { wall: "walls", piece: "pieces", cast: "cast", camera: "cameras" };
    sc.traverse((o) => {
        if (o.isMesh) ++n;
        if (key[o.userData.kind]) ++cnt[key[o.userData.kind]];
    });
    Object.assign(info3d, cnt, { meshes: n });
    return sc;
}
function orbitReset() {
    const b = contentBounds();
    orbit = { tx: (b[0] + b[2]) / 2, ty: 0.8, tz: (b[1] + b[3]) / 2, az: Math.PI / 4, el: Math.PI / 4, dist: Math.max(b[2] - b[0], b[3] - b[1]) * 1.15 + 3 };
}
function sizeRenderer(aspect) {
    const r = v3d.parentElement.getBoundingClientRect();
    let w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
    if (aspect) {
        if (w / h > aspect) w = Math.max(1, Math.round(h * aspect));
        else h = Math.max(1, Math.round(w / aspect));
        v3d.style.cssText = `inset:auto;left:${Math.round((r.width - w) / 2)}px;top:${Math.round((r.height - h) / 2)}px;width:${w}px;height:${h}px;cursor:default`;
    }
    g3.renderer.setPixelRatio(window.devicePixelRatio || 1);
    g3.renderer.setSize(w, h, false);
    return [w, h];
}
function drawLens() {
    const cam = lensCamera();
    document.getElementById("lensEmpty").hidden = !!cam;
    v3d.style.visibility = cam ? "" : "hidden";
    renderHint();
    if (!cam) return;
    const a = ASPECTS[cam.aspect] || ASPECTS["16:9"], [w, h] = sizeRenderer(a);
    v3d.style.visibility = "";
    const p = lensPose(cam, (+document.getElementById("lensScrub").value || 0) / 100), L = g3.lens;
    L.fov = vfovDeg(cam);
    L.aspect = a;
    L.position.set(p.x, p.y, p.z);
    L.rotation.set(p.tilt * Math.PI / 180, -p.rot * Math.PI / 180, 0, "YXZ");
    L.updateProjectionMatrix();
    for (const o of g3.scene.children) if (o.userData.cam) o.visible = o.userData.cam !== cam.id;
    g3.renderer.setViewport(0, 0, w, h);
    g3.renderer.render(g3.scene, L);
}
function draw3d() {
    if (!g3 || !g3.scene) return;
    if ("lens" === modeNow()) return drawLens();
    for (const o of g3.scene.children) if (o.userData.cam) o.visible = true;
    const [w, h] = sizeRenderer();
    const cam = g3.cam;
    cam.aspect = w / h;
    const ce = Math.cos(orbit.el);
    cam.position.set(orbit.tx + orbit.dist * ce * Math.sin(orbit.az), orbit.ty + orbit.dist * Math.sin(orbit.el), orbit.tz + orbit.dist * ce * Math.cos(orbit.az));
    cam.lookAt(orbit.tx, orbit.ty, orbit.tz);
    cam.updateProjectionMatrix();
    g3.renderer.setViewport(0, 0, w, h);
    g3.renderer.render(g3.scene, cam);
}
function view3dInfo() {
    const c = g3 ? ("lens" === modeNow() ? g3.lens : g3.cam) : null;
    return Object.assign({}, info3d, { fov: c ? r3(c.fov) : 0, pos: c ? [r3(c.position.x), r3(c.position.y), r3(c.position.z)] : [0, 0, 0] });
}
v3d.addEventListener("contextmenu", (e) => e.preventDefault());
v3d.addEventListener("pointerdown", (e) => {
    if (!orbit || "3d" !== modeNow()) return;
    drag3d = { x: e.clientX, y: e.clientY, pan: 2 === e.button || e.shiftKey };
    v3d.setPointerCapture(e.pointerId);
});
v3d.addEventListener("pointermove", (e) => {
    if (!drag3d) return;
    const dx = e.clientX - drag3d.x, dy = e.clientY - drag3d.y;
    drag3d.x = e.clientX;
    drag3d.y = e.clientY;
    if (drag3d.pan) {
        const k = orbit.dist * 0.0016, sa = Math.sin(orbit.az), ca = Math.cos(orbit.az);
        orbit.tx -= (dx * ca - dy * sa) * k;
        orbit.tz -= (-dx * sa - dy * ca) * k;
    }
    else {
        orbit.az -= dx * 0.008;
        orbit.el = Math.min(1.5, Math.max(0.05, orbit.el + dy * 0.008));
    }
    draw3d();
});
v3d.addEventListener("pointerup", () => {
    drag3d = null;
});
v3d.addEventListener("wheel", (e) => {
    if (!orbit || "3d" !== modeNow()) return;
    e.preventDefault();
    orbit.dist = Math.min(400, Math.max(1, orbit.dist * Math.exp(e.deltaY * 0.0012)));
    draw3d();
}, { passive: false });
document.getElementById("lensScrub").addEventListener("input", () => {
    if ("lens" === modeNow()) draw3d();
});
document.getElementById("lensCam").addEventListener("change", (e) => {
    V.lensCam = e.target.value;
    saveView();
    if (lensCams().some((c) => c.id === V.lensCam)) sel = { kind: "item", id: V.lensCam };
    render();
    draw3d();
});
document.getElementById("modeSw").addEventListener("click", (e) => {
    const b = e.target.closest("[data-mode]");
    if (b) setMode(b.dataset.mode);
});
//#endregion
