import { createWipe } from "./comparison-wipe.js";

const folder = "assets/comparisons/";
const section = document.querySelector("#comparisons");
const panels = section.querySelector(".compare-panels");
const canvases = [...panels.querySelectorAll("canvas")];
const images = [...section.querySelectorAll(".compare-frame img")];
const tabs = section.querySelector("#compare-scenes");
const methodList = section.querySelector("#compare-methods");
const modes = section.querySelector("#compare-modes");
const wipeHost = section.querySelector("#compare-wipe");
const wipe = createWipe(wipeHost);
const overviewImages = [...section.querySelectorAll(".overview-pair img")];
const overviewDialog = section.querySelector("#overview-dialog");
const overviewWipe = createWipe(section.querySelector("#overview-wipe"));
const controls = section.querySelector("#compare-controls");
const status = section.querySelector("#compare-status");
let scene, method, request, renderers, drawing = 0;
const loaded = [null, null];
let mode = "wipe", chosenMethod;
let interactive = false;
let camera;

// The two files are expressed in the same camera coordinates, in units of the
// pivot depth. Rotating each cloud around this common pivot preserves alignment.
const vertexSource = `
  attribute vec3 position, rgb;
  uniform vec2 angles, center, magnification, pan;
  uniform float diameter;
  varying lowp vec3 color;
  void main() {
    vec3 pivot = vec3(center, 1.0);
    vec3 p = position - pivot;
    vec2 c = cos(angles), s = sin(angles);
    vec3 turned = vec3(c.x*p.x + s.x*p.z, p.y, -s.x*p.x + c.x*p.z);
    p = pivot + vec3(turned.x, c.y*turned.y - s.y*turned.z, s.y*turned.y + c.y*turned.z);
    vec2 pos = (p.xy - (center + pan) * p.z) * magnification;
    gl_Position = vec4(pos.x, -pos.y, 1.000002*p.z - 0.002, p.z);
    gl_PointSize = diameter;
    color = rgb;
  }`;
const fragmentSource = `
  precision mediump float;
  varying lowp vec3 color;
  void main() { gl_FragColor = vec4(color, 1.0); }`;

function createRenderer(canvas) {
  const gl = canvas.getContext("webgl", { alpha: false, antialias: false });
  if (!gl) throw Error("WebGL unavailable");
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  gl.clearColor(.075, .085, .085, 1);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  const xyz = gl.getAttribLocation(program, "position"), rgb = gl.getAttribLocation(program, "rgb");
  gl.enableVertexAttribArray(xyz);
  gl.vertexAttribPointer(xyz, 3, gl.FLOAT, false, 16, 0);
  gl.enableVertexAttribArray(rgb);
  gl.vertexAttribPointer(rgb, 3, gl.UNSIGNED_BYTE, true, 16, 12);
  const uniforms = Object.fromEntries(["center", "angles", "magnification", "diameter", "pan"]
    .map(key => [key, gl.getUniformLocation(program, key)]));
  let count = 0;
  return {
    upload(bytes) {
      gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.STATIC_DRAW);
      if (gl.getError() !== gl.NO_ERROR) throw Error("Insufficient graphics memory");
      count = bytes.byteLength / 16;
    },
    draw() {
      const ratio = Math.min(devicePixelRatio, 2);
      const w = Math.max(1, Math.round(canvas.clientWidth * ratio));
      const h = Math.max(1, Math.round(canvas.clientHeight * ratio));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      const mag = camera.zoom / scene.halfWidth;
      gl.viewport(0, 0, w, h);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniform2fv(uniforms.center, scene.center);
      gl.uniform2f(uniforms.angles, camera.yaw, camera.pitch);
      gl.uniform2f(uniforms.pan, camera.panX, camera.panY);
      gl.uniform2f(uniforms.magnification, mag, mag * w / h);
      gl.uniform1f(uniforms.diameter, Math.max(1, ratio * Math.min(2.6, canvas.clientWidth / 420 * Math.sqrt(camera.zoom))));
      gl.drawArrays(gl.POINTS, 0, count);
    }
  };
}

function redraw() {
  if (drawing || !interactive) return;
  drawing = requestAnimationFrame(() => {
    drawing = 0;
    if (interactive) renderers.forEach(renderer => renderer.draw());
  });
}
function reset() {
  camera = { yaw: 0, pitch: 0, zoom: 1, panX: 0, panY: 0 };
  redraw();
}
function zoom(factor) {
  camera.zoom = Math.max(.6, Math.min(8, camera.zoom * factor));
  redraw();
}
function orbit(dx, dy) {
  camera.yaw -= dx * .006;
  camera.pitch = Math.max(-1.5, Math.min(1.5, camera.pitch + dy * .006));
  redraw();
}
// The compact site stores log depth and RGB565 on two sampling grids.
// Reconstruct camera coordinates before uploading to the same WebGL renderer.
async function decodeGrid(response, asset, view) {
  const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
  const data = new Uint16Array(await new Response(stream).arrayBuffer());
  const width = asset.grid;
  const size = width * width * 9 / 16 * 1.25;
  if (data.length !== 2 * size || asset.count > size) throw Error("Incomplete grid");
  const buffer = new ArrayBuffer(asset.count * 16);
  const xyz = new Float32Array(buffer);
  const rgb = new Uint8Array(buffer);
  let cell = 0, index = 0;
  for (const extent of [1, 2]) {
    const w = width / extent, h = w * 9 / 16;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++, cell++) {
        if (!data[cell]) continue;
        const depth = 2 ** ((data[cell] - 32768) / 4096);
        const scale = extent * view.halfWidth;
        xyz[index] = (view.center[0] + ((2*x+1)/w-1) * scale) * depth;
        xyz[index+1] = (view.center[1] + ((2*y+1)/h-1) * scale / view.aspect) * depth;
        xyz[index+2] = depth;
        const color = data[size + cell], at = 4*index + 12;
        rgb[at] = Math.round((color >> 11) * 255 / 31);
        rgb[at+1] = Math.round(((color >> 5) & 63) * 255 / 63);
        rgb[at+2] = Math.round((color & 31) * 255 / 31);
        index += 4;
      }
    }
  }
  if (index !== xyz.length) throw Error("Unexpected point count");
  return buffer;
}
async function showClouds() {
  const controller = new AbortController();
  request = controller;
  status.textContent = "Loading point clouds…";
  try {
    if (!renderers) renderers = canvases.map(createRenderer);
    await Promise.all([scene.ours, method].map(async (asset, i) => {
      if (loaded[i] === asset.stem) return;
      const res = await fetch(folder + asset.stem + (asset.grid ? ".grid" : ".bin"), { signal: controller.signal });
      if (!res.ok) throw Error("Could not load point cloud");
      const bytes = await (asset.grid ? decodeGrid(res, asset, scene) : res.arrayBuffer());
      if (controller.signal.aborted) return;
      if (bytes.byteLength !== asset.count * 16) throw Error("Incomplete point cloud");
      loaded[i] = null;
      renderers[i].upload(bytes);
      loaded[i] = asset.stem;
    }));
    if (controller.signal.aborted) return;
    interactive = true;
    images.forEach(img => { img.hidden = true; });
    canvases.forEach(canvas => { canvas.hidden = false; });
    controls.hidden = false;
    status.textContent = "";
    redraw();
  } catch {
    if (controller.signal.aborted) return;
    setMode("side");
    status.textContent = "The 3D view could not load. Select Linked 3D to retry.";
  } finally {
    if (request === controller) request = null;
  }
}
function setMode(nextMode) {
  request?.abort();
  request = null;
  interactive = false;
  mode = nextMode;
  for (const button of modes.children) button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
  wipeHost.hidden = mode !== "wipe";
  panels.hidden = mode === "wipe";
  controls.hidden = true;
  images.forEach(img => { img.hidden = false; });
  canvases.forEach(canvas => { canvas.hidden = true; });
  status.textContent = "";
  if (mode === "wipe") {
    wipe.setImages({
      ours: images[0].getAttribute("src"), baseline: images[1].getAttribute("src"),
      label: method.variant || method.label, subject: scene.subject
    });
  }
  if (mode === "3d") showClouds();
}
for (const button of modes.children) {
  button.addEventListener("click", () => { if (mode !== button.dataset.mode) setMode(button.dataset.mode); });
}
section.querySelector("#expand-overview").addEventListener("click", () => {
  section.querySelector("#overview-dialog-title").textContent = scene.label + (method.overviewZoom ? " · Shared scale" : " · Full point clouds");
  overviewDialog.showModal();
  overviewWipe.setImages({
    ours: overviewImages[0].getAttribute("src"),
    baseline: method.overviewZoom ? folder + method.stem + "-overview-shared.webp" : overviewImages[1].getAttribute("src"),
    label: method.variant || method.label, subject: scene.label + " full point cloud"
  });
});
function selectMethod(next, remember = true) {
  method = next;
  if (remember) chosenMethod = next.id;
  for (const button of methodList.children) button.setAttribute("aria-pressed", String(button.dataset.id === next.id));
  const ours = folder + scene.ours.stem + ".webp", baseline = folder + next.stem + ".webp";
  const label = next.variant || next.label;
  section.querySelector("#compare-method").textContent = label;
  section.querySelector("#overview-method").textContent = label;
  const scaleLabel = section.querySelector("#overview-scale");
  scaleLabel.hidden = !next.overviewZoom;
  scaleLabel.textContent = next.overviewZoom ? next.overviewZoom + "× display zoom" : "";
  section.querySelector("#expand-overview span").textContent = next.overviewZoom ? "Compare at shared scale" : "Enlarge comparison";
  for (const [i, asset] of [scene.ours, next].entries()) {
    const src = folder + asset.stem + "-overview.webp";
    const img = overviewImages[i];
    if (img.getAttribute("src") !== src) img.src = src;
    img.alt = scene.label + " overview by " + (i ? label : "ConsCa") +
      (asset.overviewZoom ? ", displayed at " + asset.overviewZoom + " times the shared scale." : ".");
  }
  canvases[1].setAttribute("aria-label", label + " point cloud. Drag or use arrow keys to rotate both views.");
  images.forEach((img, i) => {
    const src = i ? baseline : ours;
    if (img.getAttribute("src") !== src) img.src = src;
    img.alt = scene.subject + ", reconstructed by " + (i ? label : "ConsCa") + ".";
  });
  setMode(mode);
}
function browse(direction) {
  const index = (scene.methods.indexOf(method) + direction + scene.methods.length) % scene.methods.length;
  selectMethod(scene.methods[index]);
}
section.querySelector("#method-prev").addEventListener("click", () => browse(-1));
section.querySelector("#method-next").addEventListener("click", () => browse(1));
methodList.addEventListener("keydown", event => {
  const direction = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[event.key];
  if (!direction) return;
  event.preventDefault();
  // Start at the focused method even if the user tabbed to an unselected one.
  const index = scene.methods.findIndex(item => item.id === event.target.dataset.id);
  if (index < 0) return;
  const nextIndex = (index + direction + scene.methods.length) % scene.methods.length;
  selectMethod(scene.methods[nextIndex]);
  methodList.children[nextIndex].focus();
});

// Only the still image owns this gesture. The wipe and the 3D canvases
// keep their own pointer handling, while touch users can still scroll vertically.
let drag;
images[1].addEventListener("pointerdown", e => {
  if (mode !== "side" || e.button !== 0 || !e.isPrimary) return;
  drag = [e.pointerId, e.clientX, e.clientY];
  images[1].setPointerCapture(e.pointerId);
});
images[1].addEventListener("pointerup", e => {
  if (drag?.[0] !== e.pointerId) return;
  const dx = e.clientX - drag[1], dy = e.clientY - drag[2];
  drag = null;
  if (Math.abs(dx) > 34 && Math.abs(dx) > 1.4 * Math.abs(dy)) browse(dx < 0 ? 1 : -1);
});
images[1].addEventListener("lostpointercapture", () => { drag = null; });

function selectScene(next) {
  scene = next;
  reset();
  for (const button of tabs.children) button.setAttribute("aria-pressed", String(button.dataset.id === next.id));
  const overviewNote = section.querySelector("#overview-note");
  overviewNote.textContent = next.overviewNote ?? "";
  overviewNote.hidden = !overviewNote.textContent;
  methodList.replaceChildren(...scene.methods.map(entry => {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.id = entry.id;
    const thumb = document.createElement("img");
    thumb.src = folder + entry.stem + "-thumb.webp";
    thumb.alt = "";
    thumb.loading = "lazy";
    const text = document.createElement("span");
    text.textContent = entry.label;
    if (entry.variant && entry.variant !== entry.label) {
      const variant = document.createElement("small");
      variant.textContent = entry.variant.replace(entry.label, "").replace(/^\s*\((.*)\)$/, "$1").trim();
      text.append(variant);
    }
    button.append(thumb, text);
    button.addEventListener("click", () => { if (method !== entry) selectMethod(entry); });
    return button;
  }));
  const selected = scene.methods.find(entry => entry.id === (chosenMethod || scene.preferredMethod));
  selectMethod(selected || scene.methods[0], false);
}

for (const button of controls.querySelectorAll("button")) {
  button.addEventListener("click", () => {
    if (button.dataset.camera === "reset") reset();
    else zoom(button.dataset.camera === "in" ? 1.25 : .8);
  });
}
for (const canvas of canvases) {
  const pointers = new Map();
  function pan(dx, dy) {
    const units = 2 * scene.halfWidth / (canvas.clientWidth * camera.zoom);
    camera.panX -= dx * units;
    camera.panY -= dy * units;
    redraw();
  }
  const observer = new ResizeObserver(redraw);
  observer.observe(canvas);
  canvas.addEventListener("pointerdown", e => {
    if (e.button !== 0 || pointers.size >= 2) return;
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    canvas.focus({preventScroll: true});
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", e => {
    const previous = pointers.get(e.pointerId);
    if (!previous) return;
    const dx = e.clientX - previous[0], dy = e.clientY - previous[1];
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    if (pointers.size === 2) {
      const other = [...pointers].find(([id]) => id !== e.pointerId)[1];
      const before = Math.hypot(previous[0] - other[0], previous[1] - other[1]);
      const after = Math.hypot(e.clientX - other[0], e.clientY - other[1]);
      if (before > 3 && after > 3) zoom(after / before);
      pan(dx / 2, dy / 2);
    } else if (e.shiftKey) pan(dx, dy);
    else orbit(dx, dy);
  });
  canvas.addEventListener("lostpointercapture", e => pointers.delete(e.pointerId));
  canvas.addEventListener("wheel", e => {
    e.preventDefault();
    const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? canvas.clientHeight : 1);
    zoom(Math.exp(Math.max(-.5, Math.min(.5, -delta * .0015))));
  }, {passive: false});
  canvas.addEventListener("keydown", e => {
    const delta = { ArrowLeft: [-8,0], ArrowRight: [8,0], ArrowUp: [0,-8], ArrowDown: [0,8] }[e.key];
    if (delta) orbit(...delta);
    else if (e.key === "Home") reset();
    else if (["+", "=", "-"].includes(e.key)) zoom(e.key === "-" ? .8 : 1.25);
    else return;
    e.preventDefault();
  });
  canvas.addEventListener("webglcontextlost", event => {
    event.preventDefault();
    setMode("side");
    loaded.fill(null);
    renderers = null;
    status.textContent = "Graphics memory was released. Showing the matched detail images.";
  });
}

try {
  const res = await fetch(folder + "scenes.json?v=2");
  if (!res.ok) throw Error("Could not load comparison scenes");
  const scenes = await res.json();
  for (const entry of scenes) {
    const button = document.createElement("button");
    button.type = "button";
    const [dataset, detail] = entry.label.split(" · ");
    button.append(dataset);
    if (detail) {
      const sceneName = document.createElement("span");
      sceneName.className = "scene-name";
      sceneName.textContent = detail;
      button.append(sceneName);
    }
    button.setAttribute("aria-label", entry.label);
    button.dataset.id = entry.id;
    button.addEventListener("click", () => {
      if (scene === entry) return;
      selectScene(entry);
      const url = new URL(location.href);
      url.searchParams.set("scene", entry.id);
      history.replaceState(history.state, "", url);
    });
    tabs.append(button);
  }
  const initialId = new URLSearchParams(location.search).get("scene");
  selectScene(scenes.find(entry => entry.id === initialId) || scenes[0]);
  for (const button of section.querySelectorAll("#compare-modes button, .method-paging button, #expand-overview")) button.disabled = false;
} catch { status.textContent = "Comparison scenes could not load. Reload this page to try again."; }
