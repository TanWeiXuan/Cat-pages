"use strict";
const $ = (id) => document.getElementById(id);
const all = (selector) => [...document.querySelectorAll(selector)];
const clamp = (x, min, max) => Math.max(min, Math.min(max, x));
const mobile = () => matchMedia("(max-width: 900px), (max-height: 600px)").matches;
const view = $("view"),
  screenCtx = view.getContext("2d", { alpha: false });
const profiles = {
  sitting: { bounds: [530, 119, 1154, 1300], roi: [445, 115, 1305], folder: "cats" },
  standing: { bounds: [579, 119, 1092, 1152], roi: [540, 115, 1165], folder: "cats_2" },
};
const W = 2520,
  H = 1680,
  limit = 8,
  historyLimit = 70;
function canvas(w, h) {
  const el = document.createElement("canvas");
  el.width = w;
  el.height = h;
  return el;
}
async function loadImage(src) {
  const image = new Image();
  if (/^https:/.test(src)) image.crossOrigin = "anonymous";
  image.src = src;
  await image.decode();
  return image;
}
function plainLayer(id) {
  return { id, name: "Layer " + id, visible: true, opacity: 100, strokes: [] };
}
const empty = () => ({ layers: [plainLayer(1)], active: 1, next: 2 });
function cloneDoc(doc) {
  return { ...doc, layers: doc.layers.map((l) => ({ ...l, strokes: l.strokes.slice() })) };
}
let pose = "sitting",
  d = empty(),
  back = [],
  forward = [],
  tool = "brush",
  ready = false;
let template, mask, composite, artwork, offsetX, offsetY, artWidth, artHeight;
let cache = new Map(),
  imports = new Map(),
  drafts = {},
  camera = {},
  brushSize = 14,
  eraseSize = 36;
let current = null,
  gesture = null,
  space = false,
  points = new Map(),
  dirty = false;
let noticeTimer,
  saveTimer,
  db,
  serial = 0,
  settings = {};
const active = () => d.layers.find((l) => l.id === d.active);
const hasInk = (l) => Boolean(l.image || l.strokes.some((s) => !s.erase));
const hasDrawing = () => d.layers.some(hasInk);
function announce(text) {
  clearTimeout(noticeTimer);
  $("notice").textContent = text;
  $("notice").hidden = false;
  noticeTimer = setTimeout(() => ($("notice").hidden = true), 2600);
}
function button(text, iconName, title, click) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = text;
  b.title = title || text;
  if (iconName) decorate(b, iconName);
  b.onclick = click;
  return b;
}
function getPrefs() {
  try {
    settings = JSON.parse(localStorage.getItem("cat.preferences.v2")) || {};
  } catch {}
}
function prefs() {
  settings = {
    brushSize,
    eraseSize,
    smooth: +$("smooth").value,
    pressure: $("pressure").checked,
    pose,
    dark: document.body.classList.contains("dark"),
  };
  try {
    localStorage.setItem("cat.preferences.v2", JSON.stringify(settings));
  } catch {}
}
async function openDB() {
  try {
    db = await new Promise((resolve, reject) => {
      const req = indexedDB.open("cat-studio", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("drawings");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } catch {
    db = null;
  }
}
function status(text) {
  $("status").replaceChildren();
  if (text === "Draft saved") $("status").append(icon("check"));
  $("status").append(text);
}
async function readDraft(key) {
  if (drafts[key]) return drafts[key];
  if (db)
    try {
      return await new Promise((resolve, reject) => {
        const req = db.transaction("drawings").objectStore("drawings").get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    } catch {}
  try {
    return JSON.parse(localStorage.getItem("cat.draft." + key));
  } catch {
    return null;
  }
}
function persist() {
  clearTimeout(saveTimer);
  if (!dirty) return;
  dirty = false;
  const key = pose,
    snapshot = cloneDoc(d),
    token = serial;
  drafts[key] = snapshot;
  const done = (success) => {
    if (token === serial && !dirty) status(success ? "Draft saved" : "Session only");
  };
  if (db) {
    try {
      const tx = db.transaction("drawings", "readwrite");
      tx.objectStore("drawings").put(snapshot, key);
      tx.oncomplete = () => done(true);
      tx.onabort = () => done(false);
      return;
    } catch {}
  }
  try {
    localStorage.setItem("cat.draft." + key, JSON.stringify(snapshot));
    done(true);
  } catch {
    done(false);
  }
}
function changed() {
  dirty = true;
  status("Saving…");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persist, 220);
}
window.addEventListener("pagehide", persist);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) persist();
});

function makeMask() {
  [offsetX, offsetY, artWidth, artHeight] = profiles[pose].bounds;
  mask = canvas(artWidth, artHeight);
  composite = canvas(artWidth, artHeight);
  artwork = canvas(artWidth, artHeight);
  const ctx = mask.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(template, -offsetX, -offsetY);
  const data = ctx.getImageData(0, 0, artWidth, artHeight),
    a = data.data;
  // Include the antialiased inner edge, stopping at solid black or the blue side.
  let fringe = [];
  for (let i = 0; i < a.length; i += 4) {
    const grey = a[i] === a[i + 1] && a[i] === a[i + 2];
    a[i + 3] = grey && a[i] === 255 ? 255 : 0;
    if (grey && a[i] > 0 && a[i] < 255) fringe.push(i + 3);
  }
  const stride = artWidth * 4;
  while (fringe.length) {
    const remaining = fringe.filter((i) => {
      if (!(a[i - 4] || a[i + 4] || a[i - stride] || a[i + stride])) return true;
      a[i] = 255;
      return false;
    });
    if (remaining.length === fringe.length) break;
    fringe = remaining;
  }
  ctx.putImageData(data, 0, 0);
}
function stroke(ctx, s) {
  ctx.save();
  ctx.globalCompositeOperation = s.erase ? "destination-out" : "source-over";
  if (s.pressure && s.path.length > 1) {
    for (let i = 1; i < s.path.length; i++)
      line(ctx, [s.path[i - 1], s.path[i]], (s.width * (s.path[i][2] + s.path[i - 1][2])) / 2);
  } else line(ctx, s.path, s.width * (s.path[0]?.[2] || 1));
  ctx.restore();
}
function layerCanvas(layer) {
  let el = cache.get(layer.id);
  if (el) return el;
  el = canvas(artWidth, artHeight);
  const ctx = el.getContext("2d");
  if (layer.image) ctx.drawImage(imports.get(layer.image), 0, 0);
  for (const s of layer.strokes) stroke(ctx, s);
  cache.set(layer.id, el);
  return el;
}
let preview;
function combine() {
  const ctx = composite.getContext("2d");
  ctx.clearRect(0, 0, artWidth, artHeight);
  for (const layer of d.layers) {
    if (!layer.visible || !layer.opacity) continue;
    let el = layerCanvas(layer);
    if (current && layer.id === d.active) {
      preview ??= canvas(artWidth, artHeight);
      const pc = preview.getContext("2d");
      pc.clearRect(0, 0, artWidth, artHeight);
      pc.drawImage(el, 0, 0);
      stroke(pc, current);
      el = preview;
    }
    ctx.globalAlpha = layer.opacity / 100;
    ctx.drawImage(el, 0, 0);
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "destination-in";
  ctx.drawImage(mask, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  // Scale the finished drawing once so zooming cannot introduce a light halo.
  const art = artwork.getContext("2d");
  art.drawImage(template, -offsetX, -offsetY);
  art.drawImage(composite, 0, 0);
  paint();
}
function paint() {
  if (!ready) return;
  const { x, y, k, w, h, base } = camera;
  const ratio = view.width / w;
  screenCtx.setTransform(ratio, 0, 0, ratio, 0, 0);
  screenCtx.fillStyle = "#99d9ea";
  screenCtx.fillRect(0, 0, w, h + 1);
  screenCtx.setTransform(ratio * k, 0, 0, ratio * k, x * ratio, y * ratio);
  screenCtx.imageSmoothingQuality = ratio * k < 0.5 ? "medium" : "low";
  screenCtx.drawImage(artwork, offsetX, offsetY);
  $("percent").textContent = Math.round((k / base) * 100) + "%";
  const hint = $("hint"),
    show = !current && !hasDrawing() && Math.abs(k - base) < 0.001;
  const width = clamp(k * 324, 112, 176),
    left = x + 1040 * k - width,
    top = y + 385 * k - width * 0.55;
  hint.style.display = show && left > (mobile() ? 6 : 102) && top > 10 ? "block" : "none";
  Object.assign(hint.style, { width: width + "px", left: left + "px", top: top + "px" });
}
function viewport() {
  const { w, h } = camera;
  const side = mobile() ? 12 : 110,
    right = mobile() ? 12 : $("layers").classList.contains("collapsed") ? 110 : 296;
  const landscape = h < 450 && w > h;
  const top = landscape ? 8 : mobile() ? 66 : 22,
    bottom = landscape ? 76 : mobile() ? 147 : 48;
  return {
    cx: (w + side - right) / 2,
    cy: (h + top - bottom) / 2,
    areaW: w - side - right,
    areaH: h - top - bottom,
  };
}
function fit(face = false) {
  if (!ready) return;
  const { areaW, areaH, cx, cy } = viewport();
  const base = Math.min(areaW / (artWidth + 100), areaH / (artHeight + 145));
  const k = face ? Math.min(areaW / 605, areaH / 525) : base;
  Object.assign(camera, {
    base,
    k,
    x: cx - (face ? 1295 : offsetX + artWidth / 2) * k,
    y: cy - (face ? 326 : offsetY + artHeight / 2) * k,
  });
  paint();
}
function resize() {
  if (!ready) return;
  const w = view.clientWidth,
    h = view.clientHeight,
    ratio = Math.min(devicePixelRatio || 1, 2);
  view.width = Math.round(w * ratio);
  view.height = Math.round(h * ratio);
  camera = { w, h };
  fit();
}
function zoomAt(factor, anchor = viewport(), dx = 0, dy = 0) {
  const old = camera.k,
    k = clamp(old * factor, camera.base * 0.5, camera.base * 12);
  camera.x = anchor.cx - ((anchor.cx - camera.x) * k) / old + dx;
  camera.y = anchor.cy - ((anchor.cy - camera.y) * k) / old + dy;
  camera.k = k;
  boundPan();
  paint();
}
function boundPan() {
  const { w, h, k } = camera;
  camera.x = clamp(camera.x, 55 - (offsetX + artWidth) * k, w - 55 - offsetX * k);
  camera.y = clamp(camera.y, 55 - (offsetY + artHeight) * k, h - 55 - offsetY * k);
}
const historyByPose = {};
async function selectPose(next) {
  if (ready && pose === next) return;
  toggleMobileLayers(false);
  if (ready) {
    stopInput();
    persist();
    historyByPose[pose] = { back, forward, active: d.active };
  }
  ready = false;
  closeMenus();
  pose = next;
  const token = ++serial;
  $("studio").setAttribute("aria-busy", "true");
  $("save").disabled = true;
  all("[data-pose]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.pose === pose));
  status("");
  try {
    const [image, saved] = await Promise.all([
      loadImage(window.assets?.[pose] || "cat_" + pose + "_template.png"),
      readDraft(pose),
    ]);
    if (token !== serial) return;
    const doc = cloneDoc(saved || empty());
    const old = historyByPose[next];
    if (old && doc.layers.some((l) => l.id === old.active)) doc.active = old.active;
    for (const layer of doc.layers)
      if (layer.image && !imports.has(layer.image))
        imports.set(layer.image, await loadImage(layer.image));
    if (token !== serial) return;
    d = doc;
    back = old?.back || [];
    forward = old?.forward || [];
    template = image;
    makeMask();
    cache.clear();
    preview = null;
    ready = true;
    resize();
    combine();
    layers();
    prefs();
    if (saved) status("Draft restored");
    $("save").disabled = false;
  } catch (error) {
    console.error(error);
    announce("Could not open this cat. Try the other pose.");
  } finally {
    if (token === serial) $("studio").removeAttribute("aria-busy");
  }
}
function record() {
  back.push(cloneDoc(d));
  if (back.length > historyLimit) back.shift();
  forward = [];
  buttons();
}
function buttons() {
  $("undo").disabled = !back.length;
  $("redo").disabled = !forward.length;
  $("add").disabled = d.layers.length >= limit;
}
function refresh() {
  combine();
  layers();
  changed();
}
function edit(fn) {
  if (!ready || current) return;
  record();
  fn();
  refresh();
}
function historyMove(from, to) {
  if (!ready || !from.length || current) return;
  closeMenus();
  to.push(cloneDoc(d));
  d = from.pop();
  cache.clear();
  refresh();
}
function undo() {
  historyMove(back, forward);
}
function redo() {
  historyMove(forward, back);
}
function addLayer(copy = false, image = null) {
  if (d.layers.length >= limit) {
    announce("Up to eight drawing layers per cat.");
    return;
  }
  edit(() => {
    const layer = copy
      ? {
          ...active(),
          id: d.next++,
          name: active().name.slice(0, 17) + " copy",
          strokes: active().strokes.slice(),
        }
      : plainLayer(d.next++);
    if (image) {
      layer.image = image;
      layer.name = "Imported ink";
    }
    d.layers.splice(d.layers.indexOf(active()) + 1, 0, layer);
    d.active = layer.id;
  });
  $("stack").querySelector(".active").scrollIntoView({ block: "nearest" });
}
function thumb(img, layer) {
  const el = canvas(84, 76);
  el.className = "thumb";
  const ctx = el.getContext("2d");
  let left = 0,
    top = 0,
    right = artWidth,
    bottom = artHeight;
  // Magnify a small drawing so eyes and whiskers remain visible in the layer list.
  if (layer && !layer.image && hasInk(layer)) {
    left = artWidth;
    top = artHeight;
    right = bottom = 0;
    for (const stroke of layer.strokes) {
      if (stroke.erase) continue;
      for (const [x, y] of stroke.path) {
        left = Math.min(left, x - stroke.width);
        top = Math.min(top, y - stroke.width);
        right = Math.max(right, x + stroke.width);
        bottom = Math.max(bottom, y + stroke.width);
      }
    }
  }
  const k = Math.min(1, 82 / (right - left), 72 / (bottom - top));
  ctx.imageSmoothingQuality = "high";
  ctx.translate(42, 38);
  ctx.scale(k, k);
  ctx.translate(-(left + right) / 2, -(top + bottom) / 2);
  if (!layer) {
    ctx.fillStyle = "#99d9ea";
    ctx.fillRect(-2000, -2000, 4000, 4000);
    ctx.drawImage(img, -offsetX, -offsetY);
  } else {
    ctx.drawImage(img, 0, 0);
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(mask, 0, 0);
  }
  return el;
}
function moveLayer(layer, index) {
  if (index === d.layers.indexOf(layer)) return;
  edit(() => {
    d.layers.splice(d.layers.indexOf(layer), 1);
    d.layers.splice(index, 0, layer);
    d.active = layer.id;
  });
  $("stack").querySelector(".active").scrollIntoView({ block: "nearest" });
}
let cancelDrag;
function startLayerDrag(e, layer) {
  if (e.button !== 0 || !e.isPrimary || current || cancelDrag) return;
  closeMenus();
  const handle = e.currentTarget,
    stack = $("stack");
  const rows = all("#stack .row:not(.locked)");
  const row = handle.parentElement,
    start = rows.indexOf(row);
  const pitch = rows[1].offsetTop - rows[0].offsetTop;
  const scroll = stack.scrollTop;
  let y = e.clientY,
    target = start,
    dragging = false,
    frame;
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  function update() {
    const delta = y - e.clientY + stack.scrollTop - scroll;
    target = clamp(start + Math.round(delta / pitch), 0, rows.length - 1);
    rows.forEach((item, i) => {
      let shift = 0;
      if (i === start) shift = clamp(delta, -start * pitch, (rows.length - 1 - start) * pitch);
      else if (start < i && i <= target) shift = -pitch;
      else if (target <= i && i < start) shift = pitch;
      item.style.transform = "translateY(" + shift + "px)";
    });
  }
  function scrollAtEdge() {
    const { top, bottom } = stack.getBoundingClientRect();
    const old = stack.scrollTop;
    if (y < top + 20) stack.scrollTop -= 6;
    else if (y > bottom - 20) stack.scrollTop += 6;
    if (old !== stack.scrollTop) update();
    frame = requestAnimationFrame(scrollAtEdge);
  }
  function finish(event) {
    if (event && event.pointerId !== e.pointerId) return;
    cancelAnimationFrame(frame);
    listeners.abort();
    cancelDrag = null;
    if (!dragging) return;
    row.classList.remove("dragging");
    for (const item of rows) item.style.transform = "";
    if (event?.type === "pointerup") moveLayer(layer, rows.length - 1 - target);
  }
  cancelDrag = () => finish();
  handle.setPointerCapture(e.pointerId);
  // Prevent a quick drop from turning into a scroll fling that consumes the next tap.
  handle.addEventListener(
    "touchmove",
    (event) => {
      if (event.cancelable) event.preventDefault();
    },
    { ...options, passive: false },
  );
  handle.addEventListener(
    "pointermove",
    (event) => {
      if (e.pointerId !== event.pointerId) return;
      y = event.clientY;
      if (!dragging) {
        if (Math.abs(y - e.clientY) < 5) return;
        dragging = true;
        row.classList.add("dragging");
        frame = requestAnimationFrame(scrollAtEdge);
      }
      update();
    },
    options,
  );
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"])
    handle.addEventListener(type, finish, options);
}
function layers() {
  cancelDrag?.();
  const stack = $("stack");
  const scroll = stack.scrollTop;
  stack.replaceChildren();
  for (const l of d.layers.slice().reverse()) {
    const row = document.createElement("div");
    row.className = "row" + (l.id === d.active ? " active" : "");
    const eye = button("", l.visible ? "eye" : "hidden", (l.visible ? "Hide " : "Show ") + l.name, () =>
      edit(() => (l.visible = !l.visible)),
    );
    const select = button("", null, l.name, () => {
      d.active = l.id;
      layers();
    });
    select.className = "select";
    select.setAttribute("aria-pressed", l.id === d.active);
    const label = document.createElement("span");
    label.textContent = l.name;
    select.append(thumb(layerCanvas(l), l), label);
    if (d.layers.length > 1) {
      select.title = l.name + " · Drag to reorder";
      select.classList.add("movable");
      select.onpointerdown = (event) => startLayerDrag(event, l);
    }
    select.ondblclick = () => rename(l);
    const options = button("", "more", "Options for " + l.name, () => layerMenu(l, options));
    row.append(eye, select, options);
    stack.append(row);
  }
  const base = document.createElement("div");
  base.className = "row locked";
  base.title = "The template is locked";
  const label = document.createElement("span");
  label.className = "select";
  label.append(thumb(template), "Template");
  base.append(icon("eye"), label, icon("lock"));
  stack.append(base);
  stack.scrollTop = scroll;
  $("opacity").value = active().opacity;
  range("opacity", "%");
  buttons();
}
function mergeDown(upper) {
  const index = d.layers.indexOf(upper);
  const lower = d.layers[index - 1];
  if (!lower) return;
  if (![upper, lower].every((layer) => layer.visible && layer.opacity))
    return announce("Show both layers and raise their opacity above zero first.");
  edit(() => {
    // Combine just these two sheets of ink, keeping the template and other layers editable separately.
    if (hasInk(upper) || hasInk(lower)) {
      const ink = canvas(artWidth, artHeight);
      const ctx = ink.getContext("2d");
      for (const layer of [lower, upper]) {
        ctx.globalAlpha = layer.opacity / 100;
        ctx.drawImage(layerCanvas(layer), 0, 0);
      }
      lower.image = ink.toDataURL();
      imports.set(lower.image, ink);
    }
    lower.strokes = [];
    lower.opacity = 100;
    cache.delete(upper.id);
    cache.delete(lower.id);
    d.layers.splice(index, 1);
    d.active = lower.id;
  });
}
function layerMenu(l, anchor) {
  const i = d.layers.indexOf(l);
  menu(anchor, [
    ["Rename", "rename", () => rename(l)],
    [
      "Duplicate",
      "copy",
      () => {
        d.active = l.id;
        addLayer(true);
      },
      d.layers.length >= limit,
    ],
    ["Move up", "up", () => moveLayer(l, i + 1), i === d.layers.length - 1],
    ["Move down", "down", () => moveLayer(l, i - 1), i === 0],
    ["Merge down", "merge", () => mergeDown(l), i === 0],
    ["Clear layer", "eraser", () => clearLayer(l), !hasInk(l)],
    [
      "Delete layer",
      "trash",
      () =>
        edit(() => {
          d.layers.splice(i, 1);
          cache.delete(l.id);
          if (d.active === l.id) d.active = d.layers[Math.max(0, i - 1)].id;
        }),
      d.layers.length < 2,
    ],
  ]);
}
function clearLayer(l) {
  confirmAction(
    "Clear " + l.name + "?",
    "Only the ink on this layer will be erased.",
    "Clear layer",
    () =>
      edit(() => {
        l.strokes = [];
        delete l.image;
        cache.delete(l.id);
      }),
  );
}
function rename(l) {
  dialog(
    "Rename layer",
    '<label for="newName">Layer name</label><input id="newName" maxlength="26" type="text"><button class="primary" id="rename">Rename</button>',
  );
  $("newName").value = l.name;
  $("newName").select();
  $("rename").onclick = () => {
    let value = $("newName").value.trim();
    if (value) {
      edit(() => (l.name = value));
      closeDialog();
    }
  };
  $("newName").onkeydown = (e) => {
    if (e.key === "Enter") $("rename").click();
  };
}

function local(e) {
  const rect = view.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}
function artPoint(p) {
  return [(p.x - camera.x) / camera.k - offsetX, (p.y - camera.y) / camera.k - offsetY];
}
function validStart([x, y]) {
  return (
    x >= 0 &&
    y >= 0 &&
    x < artWidth &&
    y < artHeight &&
    mask.getContext("2d").getImageData(Math.floor(x), Math.floor(y), 1, 1).data[3] > 0
  );
}
function pair() {
  const [a, b] = points.values();
  return {
    cx: (a.x + b.x) / 2,
    cy: (a.y + b.y) / 2,
    dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
  };
}
function pointer(e) {
  if (!ready || e.pointerType === "touch" || tool === "pan" || space || gesture) {
    $("cursor").style.display = "none";
    view.style.cursor = gesture ? "grabbing" : space || tool === "pan" ? "grab" : "crosshair";
    return;
  }
  const { x, y } = local(e),
    diam = Math.max(3, +$("size").value * camera.k);
  Object.assign($("cursor").style, {
    display: "block",
    left: x + "px",
    top: y + "px",
    width: diam + "px",
    height: diam + "px",
    background: tool === "eraser" ? "#ffffff88" : "#000",
  });
  view.style.cursor = "none";
}
function appendPoint(e) {
  let [x, y] = artPoint(local(e));
  const last = current.path.at(-1);
  if (last) {
    const dist = Math.hypot(x - last[0], y - last[1]);
    if (dist < 0.25) return;
    const blend = 1 - +$("smooth").value * 0.0075;
    x = last[0] + (x - last[0]) * blend;
    y = last[1] + (y - last[1]) * blend;
  }
  const force = current.pressure ? 0.2 + Math.min(e.pressure * 1.3, 1.15) : 1;
  current.path.push([x, y, force]);
}
let frame = 0;
function redraw() {
  if (!frame)
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (ready) combine();
    });
}
function finishStroke(cancel = false) {
  if (!current) return;
  const s = current;
  current = null;
  if (cancel) {
    combine();
    return;
  }
  record();
  const l = active();
  stroke(layerCanvas(l).getContext("2d"), s);
  l.strokes.push(s);
  refresh();
}
function stopInput() {
  cancelDrag?.();
  finishStroke();
  gesture = null;
  points.clear();
  $("cursor").style.display = "none";
  space = false;
}
view.onpointerdown = (e) => {
  if (!ready || e.button > 1) return;
  closeMenus();
  if (mobile()) toggleMobileLayers(false);
  e.preventDefault();
  view.setPointerCapture(e.pointerId);
  points.set(e.pointerId, local(e));
  if (points.size >= 2) {
    // A first fingertip landing before its partner should not leave ink behind.
    finishStroke(true);
    gesture = { pair: pair() };
    pointer(e);
    return;
  }
  if (e.button === 1 || e.ctrlKey || space || tool === "pan") {
    gesture = { last: local(e) };
    pointer(e);
    return;
  }
  if (!active().visible || !active().opacity) {
    announce("This layer is invisible. Show it or choose another.");
    return;
  }
  if (!validStart(artPoint(local(e)))) return;
  if (tool === "eraser" && !hasInk(active())) return;
  current = {
    erase: tool === "eraser",
    width: +$("size").value,
    pressure: e.pointerType === "pen" && $("pressure").checked,
    path: [],
  };
  appendPoint(e);
  redraw();
};
view.onpointermove = (e) => {
  pointer(e);
  if (!points.has(e.pointerId)) return;
  const pos = local(e);
  points.set(e.pointerId, pos);
  if (points.size >= 2) {
    const next = pair(),
      old = gesture.pair;
    zoomAt(next.dist / old.dist, old, next.cx - old.cx, next.cy - old.cy);
    gesture.pair = next;
  } else if (gesture?.last) {
    camera.x += pos.x - gesture.last.x;
    camera.y += pos.y - gesture.last.y;
    gesture.last = pos;
    boundPan();
    paint();
  } else if (current) {
    const samples = e.getCoalescedEvents?.();
    for (const sample of samples?.length ? samples : [e]) appendPoint(sample);
    redraw();
  }
};
function release(e) {
  if (!points.delete(e.pointerId)) return;
  if (current) finishStroke(e.type === "pointercancel");
  if (!points.size) gesture = null;
  else if (points.size === 1) gesture = { last: [...points.values()][0] };
  else gesture = { pair: pair() };
  if (e.pointerType !== "touch") pointer(e);
}
view.onpointerup = release;
view.onpointercancel = release;
view.onlostpointercapture = release;
view.onpointerleave = () => ($("cursor").style.display = "none");
view.oncontextmenu = (e) => e.preventDefault();
view.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    if (!ready || current) return;
    const p = local(e);
    zoomAt(Math.exp(clamp(-e.deltaY * 0.002, -0.4, 0.4)), { cx: p.x, cy: p.y });
    pointer(e);
  },
  { passive: false },
);
window.addEventListener("blur", stopInput);
function range(id, suffix) {
  const input = $(id);
  input.style.setProperty("--value", ((input.value - input.min) / (input.max - input.min)) * 100 + "%");
  $(id + "Text").textContent = input.value + suffix;
}
function chooseTool(name) {
  tool = name;
  all("[data-tool]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.tool === name));
  $("size").value = name === "eraser" ? eraseSize : brushSize;
  view.style.cursor = name === "pan" ? "grab" : "crosshair";
  updateSize();
}
function updateSize() {
  const v = +$("size").value;
  if (tool === "eraser") eraseSize = v;
  else brushSize = v;
  const dot = Math.max(3, Math.min(v, 28)) + "px";
  Object.assign(document.querySelector(".sample i").style, { width: dot, height: dot });
  range("size", " px");
  swatch();
  prefs();
}
function swatch() {
  const c = surface($("swatch"), 200, 60, 2);
  line(
    c,
    Array.from({ length: 150 }, (_, i) => [i + 25, 30 + Math.sin(i / 22) * 11]),
    brushSize * 0.7,
  );
  range("smooth", "%");
}
function closeMenus() {
  $("settingsPanel").hidden = true;
  $("menu").hidden = true;
  $("more").setAttribute("aria-expanded", false);
  $("settings").setAttribute("aria-expanded", false);
}
function menu(anchor, items) {
  const el = $("menu"),
    wasOpen = !el.hidden && el.anchor === anchor;
  closeMenus();
  if (wasOpen) return;
  el.anchor = anchor;
  el.hidden = false;
  el.replaceChildren();
  if (anchor === $("more")) anchor.setAttribute("aria-expanded", true);
  for (const [text, name, fn, disabled] of items) {
    const b = button(text, name, text, () => {
      closeMenus();
      fn();
    });
    if (name === "trash") b.className += " danger";
    b.disabled = !!disabled;
    el.append(b);
  }
  const r = anchor.getBoundingClientRect();
  el.style.left = clamp(r.right - el.offsetWidth, 10, innerWidth - el.offsetWidth - 12) + "px";
  el.style.top = clamp(r.bottom + 6, 8, innerHeight - el.offsetHeight - 12) + "px";
}
document.addEventListener("pointerdown", (e) => {
  if (!e.target.closest("#settingsPanel,#settings,#menu,#more,.row")) closeMenus();
});
function toggleMobileLayers(open) {
  if (open) $("notice").hidden = true;
  $("layers").classList.toggle("open", open);
  $("mobileLayers").setAttribute("aria-expanded", open);
}
function dialog(title, body, wide = false) {
  $("notice").hidden = true;
  closeMenus();
  stopInput();
  const modal = $("modal");
  modal.classList.toggle("large", wide);
  const container = $("dialogContent");
  container.innerHTML = '<div class="dialogHead"><h2 id="heading"></h2></div>' + body;
  $("heading").textContent = title;
  container.firstChild.append(button("", "close", "Close", closeDialog));
  modal.setAttribute("aria-labelledby", "heading");
  if (!modal.open) modal.showModal();
}
function closeDialog() {
  $("modal").close();
}
$("modal").onclick = (e) => {
  if (e.target === $("modal")) closeDialog();
};
function confirmAction(title, message, label, fn) {
  dialog(
    title,
    '<p></p><div class="dialogBtns"><button id="cancel">Cancel</button><button id="confirm" class="primary"></button></div>',
  );
  $("dialogContent").querySelector("p").textContent = message;
  $("cancel").onclick = closeDialog;
  $("confirm").textContent = label;
  $("confirm").onclick = () => {
    closeDialog();
    fn();
  };
}
function help() {
  dialog(
    "A few shortcuts.",
    `<p>Draw inside the cat. Use two fingers to move or pinch to zoom. With a mouse, scroll to zoom and hold Space to pan.</p>
 <dl><dt>Brush / Eraser / Pan</dt><dd>B · E · H</dd><dt>Brush size</dt><dd>[ &nbsp; ]</dd><dt>Fit cat / Face</dt><dd>F · Shift F</dd><dt>Undo / Redo</dt><dd>⌘ or Ctrl Z · Shift Z</dd><dt>Save cat</dt><dd>⌘ or Ctrl S</dd></dl>
 <p>Use + in Layers to draw on a separate sheet. Drag a layer by its name or thumbnail to reorder it. Tap the three dots for layer options. Merge down combines two visible layers and keeps the lower name. Undo separates them again. Each pose keeps its own draft in this browser.</p>`,
  );
}
function more() {
  menu($("more"), [
    ["Gallery", "gallery", gallery],
    ["Import PNG", "upload", () => $("source").click(), d.layers.length >= limit],
    [
      "Brush settings",
      "adjust",
      () => {
        $("settingsPanel").hidden = false;
        $("settings").setAttribute("aria-expanded", true);
      },
    ],
    [
      "Clear drawing",
      "trash",
      () =>
        confirmAction(
          "Clear your cat?",
          "This clears every drawing layer for this pose. You can undo it.",
          "Clear drawing",
          () =>
            edit(() => {
              cache.clear();
              d = empty();
            }),
        ),
      !hasDrawing(),
    ],
    [
      settings.dark ? "Light mode" : "Dark mode",
      "moon",
      () => {
        document.body.classList.toggle("dark");
        prefs();
      },
    ],
    ...(document.fullscreenEnabled
      ? [
          [
            document.fullscreenElement ? "Exit fullscreen" : "Fullscreen",
            "expand",
            () =>
              document.fullscreenElement
                ? document.exitFullscreen()
                : document.documentElement.requestFullscreen(),
          ],
        ]
      : []),
    ["Help & shortcuts", "help", help],
    [
      "View on GitHub",
      "git",
      () => window.open("https://github.com/TanWeiXuan/Cat", "_blank", "noopener"),
    ],
  ]);
}
function wire() {
  all("[data-tool]").forEach((b) => (b.onclick = () => chooseTool(b.dataset.tool)));
  all("[data-pose]").forEach((b) => (b.onclick = () => selectPose(b.dataset.pose)));
  $("undo").onclick = undo;
  $("redo").onclick = redo;
  $("add").onclick = () => addLayer();
  $("fold").onclick = () => {
    if (mobile()) return toggleMobileLayers(false);
    const folded = $("layers").classList.toggle("collapsed");
    $("fold").title = folded ? "Expand layers" : "Collapse layers";
    fit();
  };
  $("mobileLayers").onclick = () => toggleMobileLayers(!$("layers").classList.contains("open"));
  $("settings").onclick = () => {
    const open = $("settingsPanel").hidden;
    closeMenus();
    $("settingsPanel").hidden = !open;
    $("settings").setAttribute("aria-expanded", open);
  };
  $("size").oninput = () => {
    if (tool === "pan") {
      brushSize = +$("size").value;
      chooseTool("brush");
    } else updateSize();
    if (!$("view").matches(":hover")) $("cursor").style.display = "none";
  };
  $("smooth").oninput = () => {
    swatch();
    prefs();
  };
  $("pressure").onchange = prefs;
  let adjusting = false;
  $("opacity").oninput = () => {
    if (!adjusting) {
      record();
      adjusting = true;
    }
    active().opacity = +$("opacity").value;
    range("opacity", "%");
    combine();
    changed();
  };
  $("opacity").onchange = () => (adjusting = false);
  $("fit").onclick = $("percent").onclick = () => fit();
  $("face").onclick = () => fit(true);
  $("minus").onclick = () => zoomAt(0.8);
  $("plus").onclick = () => zoomAt(1.25);
  $("gallery").onclick = gallery;
  $("help").onclick = help;
  $("more").onclick = more;
  $("save").onclick = saveDialog;
  $("source").onchange = importPNG;
  document.addEventListener("keydown", (e) => {
    if ($("modal").open || !ready || e.altKey) return;
    const key = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (!["s", "z", "y"].includes(key)) return;
      e.preventDefault();
      if (key === "s") saveDialog();
      else if (key === "y" || e.shiftKey) redo();
      else undo();
      return;
    }
    if (key === "escape") {
      if (cancelDrag) return cancelDrag();
      closeMenus();
      toggleMobileLayers(false);
      finishStroke(true);
      return;
    }
    if (e.target.matches("button,input") && key === " ") return;
    if (current) return;
    if (key === " ") {
      e.preventDefault();
      space = true;
      view.style.cursor = "grab";
      $("cursor").style.display = "none";
    }
    if (["b", "e", "h"].includes(key)) chooseTool({ b: "brush", e: "eraser", h: "pan" }[key]);
    if (key === "f") fit(e.shiftKey);
    if (["+", "=", "-"].includes(key)) zoomAt(key === "-" ? 0.8 : 1.25);
    if (key === "[" || key === "]") {
      $("size").value = +$("size").value + (key === "[" ? -1 : 1);
      updateSize();
    }
  });
  document.addEventListener("keyup", (e) => {
    if (e.key === " ") {
      space = false;
      view.style.cursor = tool === "pan" ? "grab" : "crosshair";
    }
  });
  new ResizeObserver(() => {
    cancelDrag?.();
    closeMenus();
    resize();
  }).observe($("studio"));
}
const repo = "https://raw.githubusercontent.com/TanWeiXuan/Cat/main/";
let catalogue = window.assets?.cats;
async function catalog() {
  if (!catalogue) {
    const response = await fetch(repo + "cats.json", { signal: AbortSignal.timeout(7000) });
    if (!response.ok) throw Error();
    catalogue = await response.json();
  }
  return catalogue;
}
function outputCanvas(type = "original", image = null, which = pose) {
  const result = canvas(W, H),
    c = result.getContext("2d", { willReadFrequently: true });
  c.drawImage(image || template, 0, 0);
  if (!image) c.drawImage(composite, offsetX, offsetY);
  if (type === "original") return result;
  const pixels = c.getImageData(0, 0, W, H),
    a = pixels.data;
  for (let i = 0; i < a.length; i += 4)
    if (a[i] === 153 && a[i + 1] === 217 && a[i + 2] === 234) a[i + 3] = 0;
  c.putImageData(pixels, 0, 0);
  if (type === "transparent") return result;
  const sticker = canvas(512, 512),
    sc = sticker.getContext("2d");
  const [left, top, side] = profiles[which].roi;
  sc.imageSmoothingEnabled = true;
  sc.imageSmoothingQuality = "high";
  sc.drawImage(result, left, top, side, side, 0, 0, 512, 512);
  return sticker;
}
function download(el, name) {
  el.toBlob((blob) => {
    if (!blob) {
      announce("Could not create that PNG.");
      return;
    }
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }, "image/png");
}
function visibleInk() {
  const data = composite.getContext("2d").getImageData(0, 0, artWidth, artHeight).data;
  for (let i = 3; i < data.length; i += 4) if (data[i]) return true;
  return false;
}
function saveDialog() {
  if (!ready) return;
  stopInput();
  persist();
  if (!visibleInk()) {
    announce("You haven't drawn anything visible yet.");
    return;
  }
  const folder = profiles[pose].folder;
  dialog(
    "Save your cat.",
    `<div id="exportPreview"></div>
 <label for="catName">What did you draw?</label>
 <input type="text" id="catName" placeholder="sleepy" maxlength="64" autocomplete="off">
 <div class="fileInfo" id="fileInfo"></div>
 <label for="format">Download as</label>
 <select id="format"><option value="original">Original PNG · 2520 × 1680</option><option value="transparent">Transparent PNG · 2520 × 1680</option><option value="sticker">Sticker · 512 × 512</option></select>
 <button id="export" class="primary">Download PNG</button>
 <p class="small">To contribute, add the original PNG to <a href="https://github.com/TanWeiXuan/Cat/tree/main/${folder}" target="_blank" rel="noopener">${folder}/ on GitHub ↗</a>.</p>`,
  );
  const name = $("catName"),
    format = $("format"),
    info = $("fileInfo");
  let out, path;
  function validate() {
    const slug = name.value.trim().replace(/\s+/g, "_");
    const base = "cat_" + pose + "_" + slug;
    const valid = /^[\p{L}\p{N}_-]+$/u.test(slug);
    const exists = catalogue?.some((c) => c.pose === pose && c.name.toLowerCase() === slug.toLowerCase());
    path = base + (format.value === "original" ? "" : "_" + format.value) + ".png";
    $("export").disabled = !valid;
    info.textContent = !slug
      ? "Give the cat a name."
      : !valid
        ? "Use letters, numbers, hyphens or underscores."
        : path + (exists ? " · Already in the gallery." : !catalogue ? " · Name not checked" : "");
  }
  function update() {
    out = outputCanvas(format.value);
    const target = $("exportPreview"),
      small = canvas(800, 530),
      sc = small.getContext("2d");
    sc.imageSmoothingQuality = "high";
    const [u, v, w, h] = profiles[pose].bounds;
    const k = 470 / h;
    if (format.value === "sticker") sc.drawImage(out, 145, 10, 510, 510);
    else sc.drawImage(out, 400 - (u + w / 2) * k, 265 - (v + h / 2) * k, W * k, H * k);
    target.className = format.value;
    target.replaceChildren(small);
    validate();
  }
  name.oninput = validate;
  format.onchange = update;
  update();
  name.focus();
  catalog()
    .then(() => {
      if (name.isConnected) validate();
    })
    .catch(() => {});
  $("export").onclick = () => {
    download(out, path);
    closeDialog();
    announce("Nice cat.");
  };
}
async function importPNG() {
  const file = $("source").files[0];
  $("source").value = "";
  if (!file || !ready) return;
  const token = serial,
    url = URL.createObjectURL(file);
  try {
    const image = await loadImage(url);
    if (token !== serial) return;
    if (file.type !== "image/png" || image.width !== W || image.height !== H) throw Error();
    const el = canvas(W, H),
      ctx = el.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(image, 0, 0);
    const data = ctx.getImageData(0, 0, W, H).data;
    ctx.drawImage(template, 0, 0);
    const base = ctx.getImageData(0, 0, W, H).data;
    const cut = canvas(artWidth, artHeight),
      cc = cut.getContext("2d"),
      pixels = cc.createImageData(artWidth, artHeight);
    const allowed = mask.getContext("2d").getImageData(0, 0, artWidth, artHeight).data;
    let found = false;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        if (
          base[i] === 153 &&
          base[i + 1] === 217 &&
          base[i + 2] === 234 &&
          data[i + 3] &&
          (data[i] !== 153 || data[i + 1] !== 217 || data[i + 2] !== 234)
        )
          throw Error();
        if (x < offsetX || x >= offsetX + artWidth) continue;
        const j = ((y - offsetY) * artWidth + (x - offsetX)) * 4 + 3;
        if (!allowed[j]) continue;
        const grey = Math.max(data[i], data[i + 1], data[i + 2]);
        const alpha = (1 - grey / base[i]) * data[i + 3];
        if (alpha > 0) {
          pixels.data[j] = alpha;
          found = true;
        }
      }
    if (!found) return announce("No ink found in that PNG.");
    cc.putImageData(pixels, 0, 0);
    const src = cut.toDataURL();
    imports.set(src, cut);
    addLayer(false, src);
    announce("Imported as a new layer.");
  } catch {
    announce("Choose a 2520 × 1680 PNG matching this pose and background.");
  } finally {
    URL.revokeObjectURL(url);
  }
}
async function gallery() {
  dialog(
    "Cat gallery",
    `<div class="search"><input type="search" aria-label="Search cats" id="search" placeholder="Find a cat"><select aria-label="Pose" id="filter"><option value="">Both poses</option><option value="sitting">Sitting</option><option value="standing">Standing</option></select><button id="random">Random</button></div><div id="grid">Looking for cats…</div>`,
    true,
  );
  const grid = $("grid");
  try {
    const cats = await catalog();
    if (!grid.isConnected) return;
    function show(random = false) {
      const term = $("search").value.toLowerCase(),
        filter = $("filter").value;
      let list = cats.filter(
        (c) => (!filter || filter === c.pose) && c.name.toLowerCase().includes(term),
      );
      if (random && list.length) list = [list[Math.floor(Math.random() * list.length)]];
      grid.replaceChildren();
      if (!list.length) grid.textContent = "No cats found.";
      for (const cat of list) {
        const item = button(cat.name, null, cat.pose + " " + cat.name, () => previewCat(cat));
        const img = new Image();
        img.loading = "lazy";
        img.alt = cat.pose + " " + cat.name;
        img.src = window.assets?.[cat.thumbnail] || repo + encodeURI(cat.thumbnail);
        item.prepend(img);
        grid.append(item);
      }
    }
    $("search").oninput = () => show();
    $("filter").onchange = () => show();
    $("random").onclick = () => show(true);
    show();
  } catch {
    grid.textContent = "The gallery is offline. Your drawing is still here.";
  }
}
function previewCat(cat) {
  dialog(
    cat.name,
    `<div id="exportPreview"></div><div class="dialogBtns"><button id="back">Gallery</button><button id="original">PNG</button><button class="primary" id="sticker">Sticker</button></div>`,
  );
  const img = new Image();
  img.alt = cat.name;
  img.src = window.assets?.[cat.thumbnail] || repo + encodeURI(cat.thumbnail);
  $("exportPreview").append(img);
  $("back").onclick = gallery;
  for (const type of ["original", "sticker"]) {
    const btn = $(type);
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        const full = await loadImage(repo + encodeURI(cat.image));
        download(
          outputCanvas(type, full, cat.pose),
          "cat_" + cat.pose + "_" + cat.name + (type === "sticker" ? "_sticker" : "") + ".png",
        );
      } catch {
        btn.textContent = "Try online";
      } finally {
        btn.disabled = false;
      }
    };
  }
}
async function init() {
  doodles();
  getPrefs();
  document.body.classList.toggle("dark", !!settings.dark);
  brushSize = settings.brushSize || 14;
  eraseSize = settings.eraseSize || 36;
  $("smooth").value = settings.smooth ?? 30;
  $("pressure").checked = !!settings.pressure;
  const initial = settings.pose === "standing" ? "standing" : "sitting";
  wire();
  chooseTool("brush");
  await openDB();
  await selectPose(initial);
}
init();
