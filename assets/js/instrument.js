/**
 * Short synthesized sounds on native Web Audio nodes, after Spaceship's sound engine: the hand clicks (filtered-noise transients),
 * results answer in soft pentatonic pips, nothing found answers low. Each sound pans to where it happens.
 * Browsers start audio only after a click or key press, so nothing sounds before the visitor's first one.
 */
window.siteSound = (() => {
  const STORAGE_KEY = "site-sound";
  const MASTER_VOLUME = 0.7;
  const MAX_VOICES = 32;
  const PAN_WIDTH = 0.8;
  const SILENCE = 1e-4;
  const PENTATONIC = [1, 9 / 8, 5 / 4, 3 / 2, 5 / 3];
  /** note(0) = E4, note(5) = E5. */
  const note = (degree) => 329.63 * 2 ** Math.floor(degree / 5) * PENTATONIC[((degree % 5) + 5) % 5];
  let isOn = read() !== "off";
  let graph;
  let voices = 0;
  /** Set from a click or key press until the audio context resumes, so the sound that gesture triggers is not lost. */
  let isUnlocking = false;
  /** The link or button the pointer went down on, so lifting it there sounds the release. */
  let pressed;
  /** Every sound toggle on the page; all show the same state. */
  const toggles = [...document.querySelectorAll(".sound-toggle")];

  for (const type of ["pointerdown", "keydown"]) addEventListener(type, unlock, { capture: true });
  addEventListener("pointerdown", (event) => {
    if (event.pointerType === "touch" && !isOn) return;
    const target = event.target instanceof Element ? event.target.closest("a[href], button") : null;
    if (!target || toggles.includes(target)) return;
    pressed = target;
    if (target.matches("[data-tab]")) tab(event.clientX);
    else press(event.clientX);
  });
  addEventListener("pointerup", (event) => {
    const target = event.target instanceof Element ? event.target.closest("a[href], button") : null;
    if (pressed && target === pressed) release(event.clientX);
    pressed = undefined;
  });
  for (const toggle of toggles) toggle.addEventListener("click", (event) => setOn(!isOn, event.clientX));
  render();

  return { near, word, links, isOn: () => isOn };

  /** A press on a link or button: a two-step latch, rising. Levels as Spaceship's knob grab. */
  function press(x) {
    play(x, [click(2200, 0.35), click(3200, 0.25, 0.012)]);
  }

  /** Lifting off the same link or button: the latch falling back, as Spaceship's knob release. */
  function release(x) {
    play(x, [click(3200, 0.25), click(2200, 0.3, 0.012)]);
  }

  /** Switching tabs: the latch, then a soft tone. */
  function tab(x) {
    play(x, [click(2200, 0.35), click(3200, 0.25, 0.012), { f: note(7), decay: 0.12, gain: 0.05, wet: 0.2, delay: 0.02 }]);
  }

  /** The guide finds a new nearest target: a faint airy tick. */
  function near(x) {
    play(x, [{ noise: "highpass", f: 6500, q: 0.7, decay: 0.008, gain: 0.06 }]);
  }

  /** A word joins a selection: the quietest tick. */
  function word(x) {
    play(x, [{ noise: "bandpass", f: 2400, q: 2, decay: 0.003, gain: 0.07 }]);
  }

  /** A skill traced to `count` projects: one rising pip per project, so the count can be heard; none found sounds low and short. */
  function links(x, count) {
    if (!count) return play(x, [{ f: 196, to: 147, decay: 0.12, gain: 0.07 }]);
    play(x, Array.from({ length: count }, (_, i) => ({ f: note(5 + i), wave: "sine", decay: 0.06, gain: 0.04 + i * 0.006, wet: 0.2, delay: 0.06 + i * 0.045 })));
  }

  function click(f, gain, delay = 0) {
    return { noise: "bandpass", f, q: 3, decay: 0.005, gain, delay };
  }

  function setOn(on, x) {
    isOn = on;
    write(on ? "on" : "off");
    render();
    if (on) {
      unlock();
      play(x, [{ f: note(5), decay: 0.06, gain: 0.05 }, { f: note(7), decay: 0.08, gain: 0.05, delay: 0.07 }]);
    } else graph?.context.suspend();
  }

  /** Until the first click or key press lets the browser start audio, "on" says it is waiting for one. */
  function render() {
    const isRunning = graph?.context.state === "running";
    for (const toggle of toggles) {
      toggle.setAttribute("aria-pressed", String(isOn));
      toggle.textContent = !isOn ? "Sound off" : isRunning ? "Sound on" : "Sound on · click to start";
    }
  }

  function unlock() {
    if (!isOn || typeof AudioContext === "undefined") return;
    if (!graph) {
      graph = createGraph();
      graph.context.addEventListener("statechange", render);
    }
    render();
    if (graph.context.state === "running") return;
    isUnlocking = true;
    graph.context.resume().finally(() => {
      isUnlocking = false;
    });
  }

  /** Sound is feedback, never control: a failure is logged and the interaction carries on. */
  function play(x, list) {
    if (!isOn || !graph || (graph.context.state !== "running" && !isUnlocking)) return;
    const pan = Math.max(-1, Math.min(1, (x / innerWidth) * 2 - 1)) * PAN_WIDTH;
    for (const voice of list) {
      if (voices >= MAX_VOICES) return;
      try {
        start(voice, pan);
      } catch (error) {
        console.error(error);
      }
    }
  }

  function start({ f, to, wave = "sine", noise, q = 2, delay = 0, attack = noise ? 0.001 : 0.003, decay, gain, wet = 0 }, pan) {
    const { context, master, reverb, buffer } = graph;
    const t0 = context.currentTime + delay;
    const end = t0 + attack + decay;
    const nodes = [];
    let source;
    let head;
    if (noise) {
      source = new AudioBufferSourceNode(context, { buffer });
      head = new BiquadFilterNode(context, { type: noise, frequency: f, Q: q });
      source.connect(head);
      nodes.push(source, head);
    } else {
      source = head = new OscillatorNode(context, { type: wave, frequency: f });
      if (to) source.frequency.exponentialRampToValueAtTime(to, end);
      nodes.push(source);
    }
    const level = new GainNode(context, { gain: 0 });
    level.gain.setValueAtTime(0, t0);
    level.gain.linearRampToValueAtTime(gain, t0 + attack);
    level.gain.exponentialRampToValueAtTime(SILENCE, end);
    const panner = new StereoPannerNode(context, { pan });
    head.connect(level).connect(panner).connect(master);
    nodes.push(level, panner);
    if (wet > 0) {
      const send = new GainNode(context, { gain: wet });
      panner.connect(send).connect(reverb);
      nodes.push(send);
    }
    source.start(t0, noise ? Math.random() * 1.5 : undefined);
    source.stop(end + 0.02);
    voices++;
    source.onended = () => {
      voices--;
      nodes.forEach((node) => node.disconnect());
    };
  }

  function createGraph() {
    const context = new AudioContext({ latencyHint: "interactive" });
    const master = new GainNode(context, { gain: MASTER_VOLUME });
    const limiter = new DynamicsCompressorNode(context, { threshold: -14, knee: 6, ratio: 6, attack: 0.001, release: 0.08 });
    const reverb = new ConvolverNode(context, { buffer: roomOf(context) });
    master.connect(limiter).connect(context.destination);
    reverb.connect(master);
    const buffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    return { context, master, reverb, buffer };
  }

  /** A small dark room: decaying noise whose highs die faster than its lows. */
  function roomOf(context) {
    const length = Math.floor(context.sampleRate * 0.9);
    const buffer = context.createBuffer(2, length, context.sampleRate);
    for (let channel = 0; channel < 2; channel++) {
      const samples = buffer.getChannelData(channel);
      let smoothed = 0;
      for (let i = 0; i < length; i++) {
        const progress = i / length;
        smoothed += (Math.random() * 2 - 1 - smoothed) * (0.9 - 0.75 * progress);
        samples[i] = smoothed * (1 - progress) ** 3;
      }
    }
    return buffer;
  }

  function read() {
    try {
      return localStorage.getItem(STORAGE_KEY);
    } catch {
      return null;
    }
  }

  function write(value) {
    try {
      localStorage.setItem(STORAGE_KEY, value);
    } catch {}
  }
})();
(() => {
  /** Brackets fade in within this distance of the pointer: not at all at its edge, fully when touched. */
  const RANGE_PX = 120;
  /** From empty space, a tether leads to the nearest target within this distance. */
  const TETHER_RANGE_PX = 260;
  /** Only the nearest target is labelled, and only this close. */
  const LABEL_NEAR = 0.6;
  /** The tether starts this far from the pointer, so it never covers it. */
  const INSET_PX = 9;
  /** Room around a target's text: wide at the sides, tight above and below, so stacked links' brackets do not overlap. */
  const PAD_X_PX = 4;
  const PAD_Y_PX = 1;
  const ARM_PX = 4;
  const LABEL_GAP_PX = 10;
  const layer = document.querySelector(".guide-marks");
  const label = document.querySelector(".guide-label");
  let placedKey;
  let placedAt;
  let lastSoundKey;
  const hand = { x: -1, y: -1 };
  let frame;

  addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch") return;
    hand.x = event.clientX;
    hand.y = event.clientY;
    schedule();
  }, { passive: true });
  document.documentElement.addEventListener("pointerleave", () => {
    hand.x = hand.y = -1;
    schedule();
  });
  addEventListener("scroll", () => ((placedKey = undefined), schedule()), { passive: true });
  addEventListener("resize", () => ((placedKey = undefined), schedule()));
  addEventListener("click", () => requestAnimationFrame(() => ((placedKey = undefined), schedule())));

  function schedule() {
    frame ??= requestAnimationFrame(draw);
  }

  /**
   * What can be used, each with its line boxes and what it does. `hasOwnEffect`: hovering it already selects text or draws links,
   * so once the pointer is on it the guide steps back.
   */
  function targets() {
    const list = [];
    /** `block`: the element holding the target's line of text, used to find where that line ends. */
    const add = (rects, text, hasOwnEffect = false, block = null) => {
      const lines = linesOf(rects);
      if (lines.length) list.push({ lines, text, hasOwnEffect, block });
    };
    for (const link of document.querySelectorAll("a[href]")) {
      if (!isShown(link)) continue;
      const href = link.getAttribute("href");
      const text = link.matches(".work-title") ? "open <b>repo ↗</b>"
        : link.matches(".back-link") ? `back to <b>${link.dataset.back ?? "portfolio"}</b>`
        : link.matches(".article-title") ? "read <b>article</b>"
        : link.matches(".writing-link") ? "read <b>writing</b>"
        : link.closest(".article-toc") ? "jump to <b>section</b>"
        : link.closest(".certification-body") && /\.pdf$/i.test(href) ? "open <b>PDF ↗</b>"
        : link.closest(".certification-body") ? "verify <b>credential ↗</b>"
        : link.matches(".tl-title") ? "open <b>site ↗</b>"
        : href.startsWith("mailto:") ? "send <b>email</b>"
        : link.matches(".credentials-link") ? "view <b>credentials</b>"
        : `open <b>${new URL(link.href).hostname.replace(/^www\./, "")} ↗</b>`;
      add(textRects(link), text, link.matches(".work-title, .tl-title, .article-title"), link.parentElement);
    }
    for (const button of document.querySelectorAll("button")) {
      if (!isShown(button) || button.disabled) continue;
      if (button.matches("[data-cert-group], [data-cert-year]")) {
        const name = (button.dataset.certGroup ?? button.dataset.certYear).toLowerCase();
        add(textRects(button), button.getAttribute("aria-pressed") === "true" ? "current <b>filter</b>" : `filter <b>${name}</b>`, false, button.parentElement);
        continue;
      }
      const text = button.matches(".sound-toggle")
        ? `${button.getAttribute("aria-pressed") === "true" ? "mute" : "unmute"} <b>sound</b>`
        : button.getAttribute("aria-selected") === "true" ? "current <b>tab</b>" : `show <b>${button.textContent.replace(/\s*\(.*\)/, "").toLowerCase()}</b>`;
      add(textRects(button), text, false, button.parentElement);
    }
    for (const element of document.querySelectorAll(".name-line, .bio [data-reveal]")) add(textRects(element), "hover <b>profile</b>", true, element.closest("p, .name-line"));
    for (const title of document.querySelectorAll(".certification-item:not(.is-filtered-out) .certification-title")) add(textRects(title), "hover <b>certificate</b>", true, title.parentElement);
    if (!document.querySelector(".skills")?.classList.contains("is-revealing")) {
      for (const dd of document.querySelectorAll(".skills-list dd")) {
        const node = dd.firstChild;
        if (!node || node.nodeType !== Node.TEXT_NODE) continue;
        for (const match of node.data.matchAll(/[^·]+/g)) {
          const name = match[0].trim();
          if (!name) continue;
          const start = match.index + match[0].indexOf(name);
          const range = document.createRange();
          range.setStart(node, start);
          range.setEnd(node, start + name.length);
          add([...range.getClientRects()], "hover <b>trace projects</b>", true, dd);
        }
      }
    }
    return list;
  }

  function draw() {
    frame = undefined;
    layer.innerHTML = "";
    label.innerHTML = "";
    if (hand.x < 0) return;
    const near = targets().map((target) => {
      const nearest = target.lines
        .map((box) => {
          const point = { x: clamp(hand.x, box.left - PAD_X_PX, box.right + PAD_X_PX), y: clamp(hand.y, box.top - PAD_Y_PX, box.bottom + PAD_Y_PX) };
          return { point, distance: Math.hypot(hand.x - point.x, hand.y - point.y) };
        })
        .reduce((a, b) => (b.distance < a.distance ? b : a));
      return { ...target, ...nearest };
    });
    const nearest = near.reduce((best, entry) => (!best || entry.distance < best.distance ? entry : best), undefined);
    if (!nearest) return;
    const isOnIt = nearest.distance === 0;
    if (isOnIt && nearest.hasOwnEffect) return;

    // Only the nearest target is framed: framing every target in reach crowds dense rows like the skills.
    const strength = eased(1 - nearest.distance / RANGE_PX);
    let html = strength > 0 ? `<path opacity="${strength.toFixed(3)}" d="${cornersOf(nearest.lines)}" />` : "";

    const tetherStrength = eased(1 - nearest.distance / TETHER_RANGE_PX);
    if (!isOnIt && tetherStrength > 0 && nearest.distance > INSET_PX && !isOverText()) {
      const { point, distance } = nearest;
      const ux = (point.x - hand.x) / distance;
      const uy = (point.y - hand.y) / distance;
      const opacity = (0.3 + 0.7 * tetherStrength).toFixed(3);
      html += `<path class="tether" opacity="${opacity}" d="M${hand.x + ux * INSET_PX},${hand.y + uy * INSET_PX}L${point.x},${point.y}" />`;
    }
    layer.innerHTML = html;

    if (strength > LABEL_NEAR) {
      label.innerHTML = nearest.text;
      const key = `${nearest.text}|${nearest.lines[0].left}|${nearest.lines[0].top}`;
      if (key !== placedKey) {
        placedKey = key;
        placedAt = placeLabel(nearest, label.offsetWidth, label.offsetHeight);
        if (key !== lastSoundKey) window.siteSound?.near(placedAt.x);
        lastSoundKey = key;
      }
      label.style.translate = `${placedAt.x}px ${placedAt.y}px`;
    } else placedKey = undefined;
  }

  /**
   * Where the label covers no text: beside the target, then before it, above, below, after the end of its line of text, then by the pointer.
   * If every place covers some, the one covering least.
   */
  function placeLabel({ lines, block }, width, height) {
    const [first, last] = [lines[0], lines.at(-1)];
    const middle = (first.top + first.bottom) / 2 - height / 2;
    const lineEnd = lineEndOf(block, first);
    const candidates = [
      { x: first.right + PAD_X_PX + LABEL_GAP_PX, y: middle },
      { x: first.left - PAD_X_PX - LABEL_GAP_PX - width, y: middle },
      { x: first.left - PAD_X_PX, y: first.top - PAD_Y_PX - height - 2 },
      { x: last.left - PAD_X_PX, y: last.bottom + PAD_Y_PX + 2 },
      ...(lineEnd ? [{ x: lineEnd + LABEL_GAP_PX * 1.5, y: middle }] : []),
      { x: hand.x + 14, y: hand.y + 12 },
    ].map(({ x, y }) => ({ x: clamp(x, 4, innerWidth - width - 4), y: clamp(y, 4, innerHeight - height - 4) }));
    let best;
    for (const candidate of candidates) {
      const covered = coveredBy({ ...candidate, width, height }, lines);
      if (covered === 0) return candidate;
      if (!best || covered < best.covered) best = { ...candidate, covered };
    }
    return best;
  }

  /** How many sample points of the box fall on text, on the target itself or on the skill count. */
  function coveredBy({ x, y, width, height }, lines) {
    const obstacles = [...lines, ...[...document.querySelectorAll(".link-marks text")].map((node) => node.getBoundingClientRect())];
    let count = 0;
    for (let px = x; px <= x + width; px += 6) {
      for (const py of [y + height * 0.25, y + height * 0.5, y + height * 0.75]) {
        if (obstacles.some((box) => px >= box.left - 2 && px <= box.right + 2 && py >= box.top - 2 && py <= box.bottom + 2) || isOverText(px, py)) count++;
      }
    }
    return count;
  }

  /** The right end of the line of text in `block` that holds `line`. */
  function lineEndOf(block, line) {
    if (!block) return;
    const middle = (line.top + line.bottom) / 2;
    const same = textRects(block).filter((box) => box.width > 0 && box.top <= middle && box.bottom >= middle);
    return same.length ? Math.max(...same.map((box) => box.right)) : undefined;
  }

  /** Whether the point rests on a character of text. */
  function isOverText(x = hand.x, y = hand.y) {
    const position = document.caretPositionFromPoint?.(x, y);
    const node = position?.offsetNode;
    if (!node || node.nodeType !== Node.TEXT_NODE) return false;
    const range = document.createRange();
    for (const offset of [position.offset - 1, position.offset]) {
      if (offset < 0 || offset >= node.length) continue;
      range.setStart(node, offset);
      range.setEnd(node, offset + 1);
      const box = range.getBoundingClientRect();
      if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) return true;
    }
    return false;
  }

  function isShown(element) {
    if (element.closest("[hidden]")) return false;
    const style = getComputedStyle(element);
    return style.visibility !== "hidden" && style.display !== "none";
  }

  function textRects(element) {
    const range = document.createRange();
    range.selectNodeContents(element);
    return [...range.getClientRects()];
  }

  /** One box per line, empty boxes dropped. */
  function linesOf(rects) {
    const lines = [];
    for (const rect of rects.filter(({ width, height }) => width > 0 && height > 0)) {
      const line = lines.find(({ top, bottom }) => Math.abs((top + bottom) / 2 - (rect.top + rect.bottom) / 2) < rect.height / 2);
      if (line) Object.assign(line, { left: Math.min(line.left, rect.left), right: Math.max(line.right, rect.right), top: Math.min(line.top, rect.top), bottom: Math.max(line.bottom, rect.bottom) });
      else lines.push({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom });
    }
    return lines.sort((a, b) => a.top - b.top);
  }

  /** Corner brackets around the whole block: where it starts, the first line's end, where it ends, the last line's start. */
  function cornersOf(lines) {
    const [first, last] = [lines[0], lines.at(-1)];
    const corner = (x, y, dx, dy) => `M${x + dx * ARM_PX},${y}H${x}V${y + dy * ARM_PX}`;
    return (
      corner(first.left - PAD_X_PX, first.top - PAD_Y_PX, 1, 1) +
      corner(first.right + PAD_X_PX, first.top - PAD_Y_PX, -1, 1) +
      corner(last.right + PAD_X_PX, last.bottom + PAD_Y_PX, -1, -1) +
      corner(last.left - PAD_X_PX, last.bottom + PAD_Y_PX, 1, -1)
    );
  }

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  /** 0 at or below 0, 1 at or above 1, smooth in between. */
  function eased(value) {
    const t = clamp(value, 0, 1);
    return t * t * (3 - 2 * t);
  }
})();
(() => {
  /** Links from a hovered skill to each mention of it in the work list, like attention links in Spaceship. */
  /** Other names a skill goes by in the work list. */
  const ALIASES = { Kubernetes: ["Kubernetes", "AKS"], "GitHub Actions": ["GitHub Actions"], "CI/CD": ["CI/CD"] };
  const HIT_PAD_PX = 2;
  /** Same as the hover selection. */
  const STEP_MS = 45;
  const PAD_PX = 3;
  const ARM_PX = 5;
  const SERIF_PX = 2.5;
  /** At most this many pips sound for one skill. */
  const MAX_PIPS = 8;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const layer = document.querySelector(".link-marks");
  if (!layer) return;
  const canHighlight = typeof Highlight !== "undefined" && "highlights" in CSS;
  const sources = skillsOf(document.querySelectorAll(".skills-list dd"));
  const hand = { x: -1, y: -1 };
  let shownWords = 0;
  let growTimer;
  let current;
  let frame;

  addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch") return;
    hand.x = event.clientX;
    hand.y = event.clientY;
    schedule();
  }, { passive: true });
  document.documentElement.addEventListener("pointerleave", () => {
    hand.x = hand.y = -1;
    schedule();
  });
  addEventListener("scroll", schedule, { passive: true });
  addEventListener("resize", schedule);
  addEventListener("click", () => requestAnimationFrame(() => {
    // A click can change what a skill points at (a tab): draw it afresh.
    current = undefined;
    schedule();
  }));

  function schedule() {
    frame ??= requestAnimationFrame(() => {
      frame = undefined;
      const hit = sources.find((source) => source.isAvailable() && isOn(source.range));
      const isNew = hit !== current;
      current = hit;
      if (isNew) grow();
      else draw(false);
    });
  }

  function draw(isNew) {
    if (!current) {
      layer.innerHTML = "";
      if (canHighlight) ["link-source", "link-target"].forEach((name) => CSS.highlights.delete(name));
      return;
    }
    const targets = current.targets();
    const selected = selectionOf(current);
    if (canHighlight) {
      CSS.highlights.set("link-source", new Highlight(selected));
      CSS.highlights.set("link-target", new Highlight(...targets));
    }
    const source = boxOf(selected);
    const isGrowing = shownWords < current.wordEnds.length;
    const ends = targets.map(boxOf).filter((box) => box.width > 0);
    const from = { x: source.right, y: source.bottom };
    const count = current.count?.();
    layer.classList.toggle("is-new", isNew);
    layer.innerHTML =
      `<path class="frame" d="${cornersOf(source)}" />` +
      `<path class="frame" d="${iBeam(source.left, source.top, source.bottom)}" />` +
      `<path class="frame${isGrowing ? "" : " caret"}" d="${iBeam(source.right, source.top, source.bottom)}" />` +
      ends.map((box) => `<path class="link" pathLength="1" d="M${from.x},${from.y}L${box.left},${box.bottom}" />`).join("") +
      (count ? `<text class="count" x="${count.x}" y="${count.y}">${count.text}</text>` : "");
  }

  /** The source's words selected so far, from its first. */
  function selectionOf(source) {
    const range = document.createRange();
    range.setStart(source.node, source.start);
    range.setEnd(source.node, source.wordEnds[Math.max(0, shownWords - 1)]);
    return range;
  }

  /** Like the hover selection: the source is selected word by word, then framed, its end caret blinking. */
  function grow() {
    clearTimeout(growTimer);
    if (!current) return draw(false);
    shownWords = reducedMotion.matches ? current.wordEnds.length : 1;
    draw(true);
    const box = current.range.getBoundingClientRect();
    window.siteSound?.word(box.left);
    window.siteSound?.links(box.right, Math.min(MAX_PIPS, current.soundCount()));
    const step = () => {
      if (!current || shownWords >= current.wordEnds.length) return;
      shownWords++;
      draw(false);
      window.siteSound?.word(box.left + box.width / 2);
      growTimer = setTimeout(step, STEP_MS);
    };
    growTimer = setTimeout(step, STEP_MS);
  }

  /** Corner brackets around a box, as on the hover selection. */
  function cornersOf({ left, top, right, bottom }) {
    const [l, r, t, b] = [left - PAD_PX, right + PAD_PX, top - PAD_PX, bottom + PAD_PX];
    const corner = (x, y, dx, dy) => `M${x + dx * ARM_PX},${y}H${x}V${y + dy * ARM_PX}`;
    return corner(l, t, 1, 1) + corner(r, t, -1, 1) + corner(r, b, -1, -1) + corner(l, b, 1, -1);
  }

  function iBeam(x, top, bottom) {
    return `M${x - SERIF_PX},${top}H${x + SERIF_PX}M${x},${top}V${bottom}M${x - SERIF_PX},${bottom}H${x + SERIF_PX}`;
  }

  /** One source per skill in the lists, split on the middots between them; each links to its mentions in the work list. */
  function skillsOf(lists) {
    return [...lists].flatMap((dd) => {
      const node = dd.firstChild;
      if (!node || node.nodeType !== Node.TEXT_NODE) return [];
      return [...node.data.matchAll(/[^·]+/g)].flatMap((match) => {
        const name = match[0].trim();
        if (!name) return [];
        const start = match.index + match[0].indexOf(name);
        const range = rangeOf(node, start, start + name.length);
        const names = ALIASES[name] ?? [name];
        const projectsOf = () => new Set(occurrencesOf(names).map((target) => target.startContainer.parentElement.closest(".work-item")));
        return [{
          range,
          node,
          start,
          wordEnds: wordEndsOf(name, start),
          // The skills list hides while a project's image or flow is shown in its place.
          isAvailable: () => !document.querySelector(".skills")?.classList.contains("is-revealing"),
          targets: () => occurrencesOf(names),
          soundCount: () => projectsOf().size,
          // The count sits after the last skill in the row, out of the links' way.
          count: () => {
            const rowText = [...rangeOf(node, 0, node.length).getClientRects()].at(-1) ?? range.getBoundingClientRect();
            const total = document.querySelectorAll("#work-panel .work-item").length;
            return { text: `${projectsOf().size}/${total}`, x: rowText.right + 12, y: rowText.bottom - 3 };
          },
        }];
      });
    });
  }

  /** Every mention of the skill in the visible work list: titles, descriptions and stacks. */
  function occurrencesOf(names) {
    const panel = document.querySelector("#work-panel");
    if (!panel || panel.hidden) return [];
    const pattern = new RegExp(`(?<![\\w-])(${names.map(escapeRegExp).join("|")})(?![\\w-])`, "g");
    const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => (node.parentElement.closest(".work-title, .field-value") ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
    });
    const ranges = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      for (const match of node.data.matchAll(pattern)) ranges.push(rangeOf(node, match.index, match.index + match[0].length));
    }
    return ranges;
  }

  function rangeOf(node, start, end) {
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, end);
    return range;
  }

  /** Where each word of `text` ends, counted from `start` in its text node. */
  function wordEndsOf(text, start) {
    return [...text.matchAll(/\S+/g)].map((word) => start + word.index + word[0].length);
  }

  function isOn(range) {
    if (hand.x < 0) return false;
    return [...range.getClientRects()].some(
      ({ left, right, top, bottom }) => hand.x >= left - HIT_PAD_PX && hand.x <= right + HIT_PAD_PX && hand.y >= top - HIT_PAD_PX && hand.y <= bottom + HIT_PAD_PX,
    );
  }

  /** The first line box of a range: where its underline starts. */
  function boxOf(range) {
    return [...range.getClientRects()].find(({ width }) => width > 0) ?? range.getBoundingClientRect();
  }

  function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
})();
(() => {
  /** One word joins the selection per step, so a title is selected left to right like a drag, but faster than a hand. */
  const STEP_MS = 45;
  const PAD_PX = 3;
  const ARM_PX = 5;
  const SERIF_PX = 2.5;
  const layer = document.querySelector(".select-marks");
  const canHighlight = typeof Highlight !== "undefined" && "highlights" in CSS;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let words = [];
  let count = 0;
  let timer;

  /** How far outside the glyphs still counts as on the text. */
  const HIT_PAD_PX = 2;
  const targets = [...document.querySelectorAll("[data-reveal], [data-certification], [data-article]")].map((element) => wordsOf(textOf(element))).filter((list) => list.length);
  const hand = { x: -1, y: -1 };
  let current;
  let frame;

  addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch") return;
    hand.x = event.clientX;
    hand.y = event.clientY;
    schedule();
  }, { passive: true });
  document.documentElement.addEventListener("pointerleave", () => {
    hand.x = hand.y = -1;
    schedule();
  });
  addEventListener("scroll", schedule, { passive: true });
  addEventListener("resize", schedule);
  addEventListener("pointerdown", () => {
    current = undefined;
    stop();
  });

  function schedule() {
    frame ??= requestAnimationFrame(() => {
      frame = undefined;
      const hit = targets.find((list) => isOnText(list));
      if (hit !== current) {
        current = hit;
        hit ? start(hit) : stop();
      } else draw();
    });
  }

  /** Whether the hand is on the words themselves: inside one of their line boxes, not just inside the row that holds them. */
  function isOnText(list) {
    if (hand.x < 0) return false;
    return linesOf([...spanOf(list[0], list.at(-1)).getClientRects()]).some(
      ({ left, right, top, bottom }) => hand.x >= left - HIT_PAD_PX && hand.x <= right + HIT_PAD_PX && hand.y >= top - HIT_PAD_PX && hand.y <= bottom + HIT_PAD_PX,
    );
  }

  function spanOf(first, last) {
    const range = document.createRange();
    range.setStart(first.startContainer, first.startOffset);
    range.setEnd(last.endContainer, last.endOffset);
    return range;
  }

  function start(list) {
    stop();
    words = list;
    if (reducedMotion.matches) {
      count = words.length;
      return draw();
    }
    const grow = () => {
      count++;
      draw();
      const box = words[count - 1].getBoundingClientRect();
      window.siteSound?.word(box.left + box.width / 2);
      if (count < words.length) timer = setTimeout(grow, STEP_MS);
    };
    grow();
  }

  function stop() {
    clearTimeout(timer);
    words = [];
    count = 0;
    draw();
  }

  /** The words to select: a row's or a certificate's title, the name in the name line, or the hovered text itself. */
  function textOf(element) {
    return element.querySelector(".work-title, .tl-title, .certification-title, .article-title") ?? (element.classList.contains("name-line") ? element.querySelector(".mono:last-of-type") : element);
  }

  /** A range per word of the element's own text, leaving out the external-link arrow. */
  function wordsOf(element) {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => (node.parentElement.closest(".ext-link") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    const ranges = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      for (const match of node.data.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        ranges.push(range);
      }
    }
    return ranges;
  }

  function draw() {
    const selected = words.slice(0, count);
    if (!selected.length) {
      if (canHighlight) CSS.highlights.delete("hover-select");
      return void (layer.innerHTML = "");
    }
    const span = spanOf(selected[0], selected.at(-1));
    if (canHighlight) CSS.highlights.set("hover-select", new Highlight(span));
    const lines = linesOf([...span.getClientRects()]);
    const { contour, corners } = outline(lines, PAD_PX);
    const first = lines[0];
    const last = lines.at(-1);
    const isGrowing = count < words.length;
    layer.innerHTML =
      `<path class="contour" d="${contour}" /><path d="${corners}" />` +
      `<path class="ends" d="${iBeam(first.left, first.top, first.bottom)}" />` +
      `<path class="ends${isGrowing ? "" : " caret"}" d="${iBeam(last.right, last.top, last.bottom)}" />`;
  }

  /** Merges the client rects of a range into one box per line. */
  function linesOf(rects) {
    const lines = [];
    for (const rect of rects.filter(({ width }) => width > 0).sort((a, b) => a.top - b.top || a.left - b.left)) {
      const line = lines.find(({ top, bottom }) => Math.abs((top + bottom) / 2 - (rect.top + rect.bottom) / 2) < rect.height / 2);
      if (line) Object.assign(line, { left: Math.min(line.left, rect.left), right: Math.max(line.right, rect.right), top: Math.min(line.top, rect.top), bottom: Math.max(line.bottom, rect.bottom) });
      else lines.push({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom });
    }
    return lines;
  }

  /** Corner brackets where the block starts, the first line ends, the block ends and the last line starts; around several lines, a faint contour too. */
  function outline(lines, pad) {
    const n = lines.length;
    const tops = lines.map((r, i) => (i === 0 ? r.top - pad : (lines[i - 1].bottom + r.top) / 2));
    const bottoms = lines.map((r, i) => (i === n - 1 ? r.bottom + pad : (r.bottom + lines[i + 1].top) / 2));
    const left = (r) => r.left - pad;
    const right = (r) => r.right + pad;
    const [first, last] = [lines[0], lines[n - 1]];
    const corner = (x, y, dx, dy) => `M${x + dx * ARM_PX},${y}H${x}V${y + dy * ARM_PX}`;
    const corners = corner(left(first), tops[0], 1, 1) + corner(right(first), tops[0], -1, 1) + corner(right(last), bottoms[n - 1], -1, -1) + corner(left(last), bottoms[n - 1], 1, -1);
    if (n === 1) return { contour: "", corners };
    const points = [[left(first), tops[0]]];
    lines.forEach((r, i) => points.push([right(r), tops[i]], [right(r), bottoms[i]]));
    for (let i = n - 1; i >= 0; i--) points.push([left(lines[i]), bottoms[i]], [left(lines[i]), tops[i]]);
    return { contour: `M${points.map(([x, y]) => `${x},${y}`).join("L")}Z`, corners };
  }

  /** A minimal I-beam at x: a line-high stroke with small serifs. */
  function iBeam(x, top, bottom) {
    return `M${x - SERIF_PX},${top}H${x + SERIF_PX}M${x},${top}V${bottom}M${x - SERIF_PX},${bottom}H${x + SERIF_PX}`;
  }
})();
(() => {
  const crosshair = document.querySelector(".crosshair");
  if (!crosshair) return;
  addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch") return crosshair.classList.remove("is-active");
    crosshair.style.setProperty("--x", `${event.clientX}px`);
    crosshair.style.setProperty("--y", `${event.clientY}px`);
    crosshair.classList.add("is-active");
  }, { passive: true });
  document.documentElement.addEventListener("pointerleave", () => crosshair.classList.remove("is-active"));
})();
