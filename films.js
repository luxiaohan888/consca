(() => {
  const scenes = [
    { path: "kitti-08", dataset: "KITTI", name: "Sequence 08", frames: "4,071" },
    { path: "kimera-hathor", dataset: "Kimera-Multi", name: "Hathor", frames: "22,789" },
    { path: "oxford-keble-02", dataset: "Oxford Spires", name: "Keble College 02", frames: "781 selected" },
    { path: "vbr-ciampino", dataset: "VBR", name: "Ciampino Train 1", frames: "18,846" },
    { path: "kimera-thoth", dataset: "Kimera-Multi", name: "Thoth", frames: "13,619" }
  ];
  const gallery = document.querySelector("#film-gallery");
  const deck = gallery.querySelector(".film-deck");
  const expand = document.querySelector(".film-expand");
  const capDataset = gallery.querySelector(".film-dataset");
  const capTitle = gallery.querySelector(".film-title");
  const capFrames = gallery.querySelector(".film-frames");
  const sceneIndex = gallery.querySelector(".film-index");
  const mediaRoot = "assets/media/reconstruction/";
  let active = 0;
  let player;

  function closePlayer() {
    if (!player) return;
    const card = player.parentElement;
    const hadFocus = document.activeElement === player;
    player.pause();
    player.removeAttribute("src");
    player.load();
    player.remove();
    player = null;
    card.firstElementChild.hidden = false;
    if (hadFocus) deck.focus({ preventScroll: true });
  }

  function playCard() {
    if (player) return;
    const scene = scenes[active];
    const card = cards[active];
    player = document.createElement("video");
    player.controls = true;
    player.playsInline = true;
    player.preload = "none";
    player.poster = card.querySelector("img").src;
    player.src = expand.href;
    player.setAttribute("aria-label", scene.dataset + " " + scene.name + " split-screen reconstruction");
    player.addEventListener("ended", closePlayer, { once: true });
    card.append(player);
    card.firstElementChild.hidden = true;
    player.focus({ preventScroll: true });
    player.play().catch(() => { /* The native controls also support manual playback. */ });
  }

  const cards = scenes.map((scene, index) => {
    const card = document.createElement("div");
    card.className = "film-card";
    card.innerHTML = '<button type="button" class="film-face"><img alt="" draggable="false" loading="lazy"><span class="film-play" aria-hidden="true"><svg><use href="#play"/></svg></span></button>';
    const poster = card.querySelector("img");
    if (index === 0) {
      poster.loading = "eager";
      poster.fetchPriority = "high";
    }
    poster.src = mediaRoot + scene.path + "/split.jpg";
    card.firstElementChild.addEventListener("click", () => {
      if (index === active) playCard();
      else selectScene(index);
    });
    deck.append(card);
    return card;
  });

  const sceneButtons = scenes.map((scene, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.title = scene.dataset + " · " + scene.name;
    button.setAttribute("aria-label", "Show " + button.title);
    button.addEventListener("click", () => {
      if (index !== active) selectScene(index);
    });
    sceneIndex.append(button);
    return button;
  });

  function updateCards() {
    cards.forEach((card, index) => {
      const scene = scenes[index];
      const offset = (index - active + scenes.length) % scenes.length;
      const position = offset > scenes.length / 2 ? offset - scenes.length : offset;
      card.dataset.position = position;
      const button = card.firstElementChild;
      const current = position === 0;
      sceneButtons[index].setAttribute("aria-pressed", String(current));
      button.tabIndex = current ? 0 : -1;
      card.setAttribute("aria-hidden", String(!current));
      button.setAttribute("aria-label", current ? "Play " + scene.dataset + " " + scene.name + " split-screen reconstruction" : "Show " + scene.name);
    });
  }

  function selectScene(index) {
    const restoreFocus = deck.contains(document.activeElement) && document.activeElement !== deck;
    closePlayer();
    active = (index + scenes.length) % scenes.length;
    const scene = scenes[active];
    expand.href = mediaRoot + scene.path + "/reconstruction_split_1080p.mp4";
    if (restoreFocus) deck.focus({ preventScroll: true });
    updateCards();
    capDataset.textContent = scene.dataset;
    capTitle.textContent = scene.name.replace(/ (\d+)$/, "\u00a0$1");
    capFrames.textContent = scene.frames + " input frames";
  }

  for (const arrow of gallery.querySelectorAll("[data-step]")) {
    arrow.addEventListener("click", () => selectScene(active + Number(arrow.dataset.step)));
  }
  deck.addEventListener("keydown", event => {
    if (event.target === player) return;
    const destination = { ArrowLeft: active - 1, ArrowRight: active + 1, Home: 0, End: scenes.length - 1 };
    if (!Object.hasOwn(destination, event.key)) return;
    event.preventDefault();
    selectScene(destination[event.key]);
  });

  let gesture = null;
  let ignoreClickUntil = 0;
  deck.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return;
    if (event.target === player && event.clientY >= player.getBoundingClientRect().bottom - 54) return;
    gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
  });
  deck.addEventListener("pointermove", event => {
    if (!gesture || gesture.id !== event.pointerId) return;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    if (!gesture.moved) {
      if (Math.abs(dy) > 9 && Math.abs(dy) > Math.abs(dx)) {
        gesture = null;
        return;
      }
      if (Math.abs(dx) < 7) return;
      gesture.moved = true;
      deck.setPointerCapture(event.pointerId);
      deck.classList.add("is-dragging");
    }
    deck.style.setProperty("--drag", Math.max(-65, Math.min(65, dx * .42)) + "px");
  });
  function finishGesture(event) {
    if (!gesture || gesture.id !== event.pointerId) return;
    const dx = event.clientX - gesture.x;
    if (gesture.moved) {
      ignoreClickUntil = performance.now() + 350;
      deck.classList.remove("is-dragging");
      deck.style.removeProperty("--drag");
      if (event.type === "pointerup" && Math.abs(dx) >= Math.min(48, deck.clientWidth * .09)) {
        selectScene(active + (dx < 0 ? 1 : -1));
      }
    }
    gesture = null;
  }
  window.addEventListener("pointerup", finishGesture);
  window.addEventListener("pointercancel", finishGesture);
  deck.addEventListener("click", event => {
    if (event.detail && performance.now() < ignoreClickUntil) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);

  let wheelDistance = 0;
  let lastWheel = 0;
  let wheelChanged = false;
  deck.addEventListener("wheel", event => {
    if (event.ctrlKey || Math.abs(event.deltaX) < Math.abs(event.deltaY) || event.deltaX === 0) return;
    event.preventDefault();
    const now = performance.now();
    if (now - lastWheel > 180) {
      wheelDistance = 0;
      wheelChanged = false;
    }
    lastWheel = now;
    wheelDistance += event.deltaX * (event.deltaMode === 1 ? 16 : 1);
    if (!wheelChanged && Math.abs(wheelDistance) >= 35) {
      selectScene(active + Math.sign(wheelDistance));
      wheelChanged = true;
    }
  }, { passive: false });

  expand.addEventListener("click", () => player?.pause());
  selectScene(0);
  gallery.hidden = false;
})();
