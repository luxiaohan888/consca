export function createWipe(host) {
  const frame = document.createElement("div");
  frame.className = "wipe-frame";
  frame.innerHTML = `
    <div class="wipe-side wipe-theirs"><span class="wipe-label"></span></div>
    <div class="wipe-side wipe-ours"><span class="wipe-label">ConsCa <small>(ours)</small></span></div>
    <input class="wipe-range" type="range" min="0" max="100" value="50" step="1"
      aria-label="Point cloud comparison divider">
    <div class="wipe-divider" aria-hidden="true"><span class="wipe-grip"></span></div>
    <span class="wipe-message" role="status" hidden></span>`;
  host.append(frame);

  const oursSide = frame.querySelector(".wipe-ours");
  const theirsSide = frame.querySelector(".wipe-theirs");
  const methodLabel = theirsSide.querySelector(".wipe-label");
  const range = frame.querySelector(".wipe-range");
  const message = frame.querySelector(".wipe-message");
  let label = "";
  let revision = 0;
  let pointer = null;

  function updateDivider() {
    frame.style.setProperty("--wipe-position", range.value + "%");
    range.setAttribute("aria-valuetext", `ConsCa ${range.value}%, ${label} ${100 - range.valueAsNumber}%`);
  }
  range.addEventListener("input", updateDivider);

  // The native range handles keyboard and assistive input. Pointer coordinates
  // use the entire image so the split aligns with the exact pixel under the grip.
  function moveTo(clientX) {
    const bounds = frame.getBoundingClientRect();
    range.valueAsNumber = Math.round(100 * (clientX - bounds.left) / bounds.width);
    updateDivider();
  }
  frame.addEventListener("pointerdown", event => {
    if (pointer || !event.isPrimary || event.button !== 0 || range.disabled) return;
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, active: event.pointerType !== "touch" };
    if (pointer.active) {
      range.focus({ preventScroll: true });
      frame.setPointerCapture(event.pointerId);
      moveTo(event.clientX);
    }
  });
  frame.addEventListener("pointermove", event => {
    if (pointer?.id !== event.pointerId) return;
    if (!pointer.active) {
      const dx = Math.abs(event.clientX - pointer.x), dy = Math.abs(event.clientY - pointer.y);
      if (Math.max(dx, dy) < 5) return;
      if (dy > dx) { pointer = null; return; }
      pointer.active = true;
      frame.setPointerCapture(event.pointerId);
    }
    moveTo(event.clientX);
  });
  frame.addEventListener("pointerup", event => {
    if (pointer?.id !== event.pointerId) return;
    moveTo(event.clientX);
    pointer = null;
  });
  for (const name of ["pointercancel", "lostpointercapture"]) {
    frame.addEventListener(name, event => {
      if (pointer?.id === event.pointerId) pointer = null;
    });
  }

  async function loadImage(side, url) {
    const current = side.querySelector("img");
    if (current?.getAttribute("src") === url) return current;
    const img = new Image();
    img.draggable = false;
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return img;
  }
  function installImage(side, img) {
    const current = side.querySelector("img");
    if (current === img) return;
    if (current) current.replaceWith(img);
    else side.prepend(img);
  }

  return {
    async setImages({ ours, baseline, label: nextLabel, subject }) {
      const selection = ++revision;
      frame.dataset.ready = "false";
      range.disabled = true;
      message.hidden = false;
      message.textContent = "Loading comparison…";
      try {
        const [left, right] = await Promise.all([loadImage(oursSide, ours), loadImage(theirsSide, baseline)]);
        if (selection !== revision) return;
        if (left.naturalWidth !== right.naturalWidth || left.naturalHeight !== right.naturalHeight) {
          throw new Error("Mismatched image dimensions");
        }
        left.alt = subject + ", reconstructed by ConsCa.";
        right.alt = subject + ", reconstructed by " + nextLabel + ".";
        installImage(oursSide, left);
        installImage(theirsSide, right);
        label = nextLabel;
        methodLabel.textContent = label;
        frame.style.aspectRatio = left.naturalWidth + " / " + left.naturalHeight;
        range.setAttribute("aria-label", `Drag to compare ConsCa on the left with ${label} on the right`);
        updateDivider();
        range.disabled = false;
        frame.dataset.ready = "true";
        message.hidden = true;
      } catch {
        if (selection === revision) message.textContent = "The comparison images could not load.";
      }
    }
  };
}
