globalThis.ImageTranslate = globalThis.ImageTranslate || {};

globalThis.ImageTranslate.createOverlay = function createOverlay(
  target,
  { clickThrough = false } = {}
) {
  const MIN_FONT_PX = 8;
  const MAX_FONT_PX = 96;
  // Converts the measured original glyph height into a font-size ceiling.
  const FONT_PER_GLYPH_HEIGHT = 0.85;
  // The eraser's blur must scale with the original glyph size, or large
  // lettering stays readable through it.
  const BLUR_PER_GLYPH_HEIGHT = 0.3;
  const MIN_BLUR_PX = 6;
  const MAX_BLUR_PX = 28;
  const PILL_PAD_X = 6;
  const PILL_PAD_Y = 3;
  // Translations are often longer than the source, so let each region grow
  // past the OCR box by these fractions of its own size (per side).
  const GROW_X = 0.15;
  const GROW_Y = 0.1;
  // Vertical text is narrow but sits in a wider bubble. Horizontal lettering
  // may use this much of that margin per side, in original glyph sizes.
  const VERTICAL_GROW_GLYPHS = 1.2;

  const host = document.createElement("div");
  host.style.cssText =
    "all: initial; position: fixed; z-index: 2147483647; pointer-events: none; overflow: hidden; display: none;";
  const shadow = host.attachShadow({ mode: "closed" });

  const style = document.createElement("style");
  style.textContent = `
    .eraser {
      position: absolute;
      z-index: 0;
      background: rgba(255, 255, 255, 0.35);
      border-radius: 6px;
      pointer-events: none;
    }
    .label {
      position: absolute;
      z-index: 1;
      box-sizing: border-box;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      background: rgba(255, 255, 255, 0.82);
      color: #111;
      border-radius: 6px;
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.25);
      font-family: system-ui, sans-serif;
      line-height: 1.1;
      text-align: center;
      pointer-events: ${clickThrough ? "none" : "auto"};
    }
    .label > span {
      display: block;
      box-sizing: border-box;
      width: 100%;
      padding: 1px 2px;
      overflow-wrap: normal;
    }
    .status {
      position: absolute;
      top: 6px;
      left: 6px;
      max-width: calc(100% - 48px);
      padding: 4px 8px;
      border-radius: 4px;
      background: rgba(0, 0, 0, 0.8);
      color: #fff;
      font: 12px system-ui, sans-serif;
    }
    .status.error { background: #b00020; }
    .status[hidden] { display: none; }
    .close {
      position: absolute;
      top: 6px;
      right: 6px;
      width: 24px;
      height: 24px;
      padding: 0;
      border: 0;
      border-radius: 50%;
      background: rgba(0, 0, 0, 0.8);
      color: #fff;
      font: 16px/24px system-ui, sans-serif;
      cursor: pointer;
      pointer-events: auto;
    }
  `;

  const status = document.createElement("div");
  status.className = "status";
  status.hidden = true;

  const closeButton = document.createElement("button");
  closeButton.className = "close";
  closeButton.type = "button";
  closeButton.textContent = "\u00d7";
  closeButton.title = "Remove translation";
  closeButton.setAttribute("aria-label", "Remove translation");

  shadow.append(style, status, closeButton);

  let items = [];
  let lastWidth = -1;
  let lastHeight = -1;
  let frame = 0;
  let statusTimer = 0;
  let destroyed = false;
  // Assume visible until the observer first reports.
  const onScreen = new Set(target.images);

  // The box to fit text into, in pixels, before the pill shrinks around it.
  function labelArea({ box, textHeight, vertical }, rect) {
    let growLeft = box.w * GROW_X * rect.width;
    let growRight = growLeft;
    if (vertical && textHeight) {
      const wanted = Math.max(
        growLeft,
        textHeight * rect.height * VERTICAL_GROW_GLYPHS
      );
      growLeft = wanted;
      growRight = wanted;
      // Share the space with regions beside this one instead of covering them.
      for (const { box: other } of items) {
        if (
          other === box ||
          other.y >= box.y + box.h ||
          other.y + other.h <= box.y
        ) {
          continue;
        }
        const gapLeft = (box.x - other.x - other.w) * rect.width;
        const gapRight = (other.x - box.x - box.w) * rect.width;
        if (gapLeft >= 0) {
          growLeft = Math.min(growLeft, gapLeft / 2);
        }
        if (gapRight >= 0) {
          growRight = Math.min(growRight, gapRight / 2);
        }
      }
    }
    const left = Math.max(0, box.x * rect.width - growLeft);
    const right = Math.min(rect.width, (box.x + box.w) * rect.width + growRight);
    const top = Math.max(0, box.y - box.h * GROW_Y) * rect.height;
    const bottom = Math.min(1, box.y + box.h * (1 + GROW_Y)) * rect.height;
    return { left, top, width: right - left, height: bottom - top };
  }

  function fitText(label, span, width, height, preferredFont) {
    span.style.overflowWrap = "normal";
    let fits = false;
    let low = MIN_FONT_PX;
    let high = Math.min(MAX_FONT_PX, Math.floor(height));
    if (preferredFont) {
      high = Math.min(high, Math.ceil(preferredFont));
    }
    high = Math.max(MIN_FONT_PX, high);
    let best = MIN_FONT_PX;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      label.style.fontSize = `${mid}px`;
      // Tolerance of 1px: layout sizes are fractional but scroll sizes are rounded.
      if (span.offsetHeight <= height + 1 && span.scrollWidth <= width + 1) {
        best = mid;
        fits = true;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    label.style.fontSize = `${best}px`;
    if (!fits) {
      // Split words only when they are too wide even at the smallest size.
      span.style.overflowWrap = "anywhere";
    }
  }

  function layout() {
    if (destroyed) {
      return;
    }
    const rect = target.getRect();
    if (
      onScreen.size === 0 ||
      !target.isConnected() ||
      rect.width === 0 ||
      rect.height === 0
    ) {
      host.style.display = "none";
      return;
    }

    host.style.display = "block";
    host.style.left = `${rect.left}px`;
    host.style.top = `${rect.top}px`;
    host.style.width = `${rect.width}px`;
    host.style.height = `${rect.height}px`;

    if (rect.width === lastWidth && rect.height === lastHeight) {
      return;
    }
    lastWidth = rect.width;
    lastHeight = rect.height;

    for (const item of items) {
      const { eraser, label, span, box, textHeight } = item;
      const left = Math.max(0, box.x - box.w * GROW_X) * rect.width;
      const top = Math.max(0, box.y - box.h * GROW_Y) * rect.height;
      const right = Math.min(1, box.x + box.w * (1 + GROW_X)) * rect.width;
      const bottom = Math.min(1, box.y + box.h * (1 + GROW_Y)) * rect.height;
      const width = right - left;
      const height = bottom - top;

      const blur = textHeight
        ? Math.min(
            MAX_BLUR_PX,
            Math.max(
              MIN_BLUR_PX,
              textHeight * rect.height * BLUR_PER_GLYPH_HEIGHT
            )
          )
        : MIN_BLUR_PX;
      eraser.style.left = `${left}px`;
      eraser.style.top = `${top}px`;
      eraser.style.width = `${width}px`;
      eraser.style.height = `${height}px`;
      eraser.style.backdropFilter = `blur(${blur}px)`;
      eraser.style.webkitBackdropFilter = `blur(${blur}px)`;

      // Fit the text inside the full region, then shrink the pill around it.
      const area = labelArea(item, rect);
      label.style.left = `${area.left}px`;
      label.style.top = `${area.top}px`;
      label.style.width = `${area.width}px`;
      label.style.height = `${area.height}px`;
      fitText(
        label,
        span,
        area.width,
        area.height,
        textHeight ? textHeight * rect.height * FONT_PER_GLYPH_HEIGHT : 0
      );

      const range = document.createRange();
      range.selectNodeContents(span);
      const textRect = range.getBoundingClientRect();
      const pillWidth = Math.min(
        area.width,
        Math.ceil(textRect.width) + PILL_PAD_X * 2 + 2
      );
      const pillHeight = Math.min(
        area.height,
        Math.ceil(textRect.height) + PILL_PAD_Y * 2
      );
      label.style.left = `${area.left + (area.width - pillWidth) / 2}px`;
      label.style.top = `${area.top + (area.height - pillHeight) / 2}px`;
      label.style.width = `${pillWidth}px`;
      label.style.height = `${pillHeight}px`;
    }
  }

  // Viewers turn pages with transforms, which fire no scroll or resize event,
  // so follow the target every frame. Browsers pause this in hidden tabs.
  function track() {
    layout();
    if (!destroyed) {
      frame = requestAnimationFrame(track);
    }
  }

  function setStatus(text, options = {}) {
    clearTimeout(statusTimer);
    status.textContent = text;
    status.classList.toggle("error", Boolean(options.isError));
    status.hidden = false;
    if (options.autoHideMs) {
      statusTimer = setTimeout(() => {
        status.hidden = true;
      }, options.autoHideMs);
    }
  }

  function setBlocks(blocks) {
    for (const { eraser, label } of items) {
      eraser.remove();
      label.remove();
    }
    clearTimeout(statusTimer);
    status.hidden = true;

    items = blocks.map((block) => {
      const eraser = document.createElement("div");
      eraser.className = "eraser";
      const label = document.createElement("div");
      label.className = "label";
      label.title = block.text;
      const span = document.createElement("span");
      span.textContent = block.translated;
      label.append(span);
      shadow.append(eraser, label);
      return {
        eraser,
        label,
        span,
        box: block.box,
        textHeight: block.textHeight,
        vertical: block.vertical,
      };
    });

    lastWidth = -1;
    lastHeight = -1;
    layout();
  }

  function destroy() {
    if (destroyed) {
      return;
    }
    destroyed = true;
    clearTimeout(statusTimer);
    cancelAnimationFrame(frame);
    visibilityObserver.disconnect();
    host.remove();
  }

  // Hides the overlay when a scrolling or clipping ancestor hides the target.
  const visibilityObserver = new IntersectionObserver((changes) => {
    for (const change of changes) {
      if (change.isIntersecting) {
        onScreen.add(change.target);
      } else {
        onScreen.delete(change.target);
      }
    }
  });
  target.images.forEach((image) => visibilityObserver.observe(image));
  closeButton.addEventListener("click", destroy);

  document.documentElement.append(host);
  track();

  return { setStatus, setBlocks, destroy };
};
