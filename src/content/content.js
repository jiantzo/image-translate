(() => {
  const { createTarget, createOverlay, isLoaded } = globalThis.ImageTranslate;

  const SCAN_INTERVAL_MS = 250;
  // A picture must stay in view this long, so skimmed pages cost nothing.
  const SETTLE_MS = 500;
  const MAX_CONCURRENT = 2;
  // Smaller pictures are icons, avatars and thumbnails.
  const MIN_SHOWN_PX = 200;
  const MIN_NATURAL_PX = 300;
  const MAX_CACHED_RESULTS = 200;
  const RESPONSE_TIMEOUT_MS = 90000;

  // First image of a target -> { target, overlay, auto }
  const entries = new Map();
  // First image of a target -> { key, since }, while waiting to settle
  const settling = new Map();
  // Picture -> translated blocks, so turning back is instant and free
  const results = new Map();
  let scanTimer = 0;
  let activeAuto = 0;

  function findImage(message) {
    if (
      message.targetElementId !== undefined &&
      typeof browser.menus?.getTargetElement === "function"
    ) {
      const element = browser.menus.getTargetElement(message.targetElementId);
      if (element instanceof HTMLImageElement) {
        return element;
      }
    }
    return (
      Array.from(document.images).find(
        (image) =>
          image.currentSrc === message.srcUrl || image.src === message.srcUrl
      ) ?? null
    );
  }

  // cyrb53: a small non-cryptographic hash (crypto.subtle needs HTTPS).
  function hash(text) {
    let a = 0xdeadbeef;
    let b = 0x41c6ce57;
    for (let i = 0; i < text.length; i += 1) {
      const code = text.charCodeAt(i);
      a = Math.imul(a ^ code, 2654435761);
      b = Math.imul(b ^ code, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return 4294967296 * (2097151 & b) + (a >>> 0);
  }

  function resultKey(payload) {
    return payload.imageBase64
      ? `${payload.imageBase64.length}:${hash(payload.imageBase64)}`
      : payload.srcUrl;
  }

  function rememberResult(key, blocks) {
    results.delete(key);
    results.set(key, blocks);
    if (results.size > MAX_CACHED_RESULTS) {
      results.delete(results.keys().next().value);
    }
  }

  async function requestBlocks(payload, auto) {
    let timer = 0;
    try {
      const response = await Promise.race([
        browser.runtime.sendMessage({ type: "translate-image", auto, ...payload }),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("The extension did not respond in time.")),
            RESPONSE_TIMEOUT_MS
          );
        }),
      ]);
      if (!response?.ok) {
        throw new Error(response?.error ?? "No response from the extension.");
      }
      return response.blocks;
    } finally {
      clearTimeout(timer);
    }
  }

  function removeEntry(image) {
    entries.get(image)?.overlay.destroy();
    entries.delete(image);
  }

  async function translateTarget(target, { auto }) {
    // Also replaces translations of single strips that now form one page.
    target.images.forEach(removeEntry);
    // In auto mode clicks must reach the page, or labels would block page turns.
    const overlay = createOverlay(target, { clickThrough: auto });
    entries.set(target.images[0], { target, overlay, auto });
    overlay.setStatus("Translating\u2026");

    try {
      const payload = await target.capture();
      const key = resultKey(payload);
      // A manual request always asks again, so it can be used to retry.
      let blocks = auto ? results.get(key) : undefined;
      if (!blocks) {
        blocks = await requestBlocks(payload, auto);
        rememberResult(key, blocks);
      }
      if (blocks.length > 0) {
        overlay.setBlocks(blocks);
      } else if (auto) {
        overlay.destroy();
      } else {
        overlay.setStatus("No text to translate in this image.", {
          autoHideMs: 3000,
        });
      }
    } catch (error) {
      console.error("Image translation failed:", error);
      // After an extension reload, the old content script stays in open tabs
      // but can no longer reach the background script.
      const disconnected =
        /Receiving end does not exist|context invalidated/i.test(
          String(error?.message)
        );
      if (disconnected) {
        clearInterval(scanTimer);
        scanTimer = 0;
      }
      overlay.setStatus(
        disconnected
          ? "Image Translate was reloaded or updated. Reload this page and try again."
          : `Translation failed: ${error.message}`,
        { isError: true }
      );
    }
  }

  // Area of the image that is inside the viewport and not cut off by a
  // scrolling or clipping ancestor.
  function visibleArea(element) {
    const rect = element.getBoundingClientRect();
    let left = Math.max(0, rect.left);
    let top = Math.max(0, rect.top);
    let right = Math.min(window.innerWidth, rect.right);
    let bottom = Math.min(window.innerHeight, rect.bottom);
    for (
      let node = element.parentElement;
      node && node !== document.body && right > left && bottom > top;
      node = node.parentElement
    ) {
      if (getComputedStyle(node).overflow !== "visible") {
        const clip = node.getBoundingClientRect();
        left = Math.max(left, clip.left);
        top = Math.max(top, clip.top);
        right = Math.min(right, clip.right);
        bottom = Math.min(bottom, clip.bottom);
      }
    }
    return Math.max(0, right - left) * Math.max(0, bottom - top);
  }

  function isWorthTranslating(target) {
    const rect = target.getRect();
    if (rect.width < MIN_SHOWN_PX || rect.height < MIN_SHOWN_PX) {
      return false;
    }
    const naturalWidth = target.images[0].naturalWidth;
    if (
      naturalWidth < MIN_NATURAL_PX ||
      (naturalWidth * rect.height) / rect.width < MIN_NATURAL_PX
    ) {
      return false;
    }
    if (
      !target.images[0].checkVisibility({
        opacityProperty: true,
        visibilityProperty: true,
      })
    ) {
      return false;
    }
    // Measure each strip by itself: viewers may clip every strip to its own box.
    const visible = target.images.reduce(
      (sum, image) => sum + visibleArea(image),
      0
    );
    return (
      visible >= 0.5 * rect.width * rect.height ||
      visible >= 0.4 * window.innerWidth * window.innerHeight
    );
  }

  function isOnScreen(img) {
    const rect = img.getBoundingClientRect();
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      rect.right > 0 &&
      rect.bottom > 0 &&
      rect.left < window.innerWidth &&
      rect.top < window.innerHeight
    );
  }

  // Viewers keep help pages and dialogs in hidden or off-screen frames.
  let frameOnScreen = window === window.top;
  if (!frameOnScreen) {
    new IntersectionObserver((changes) => {
      frameOnScreen = changes[changes.length - 1].isIntersecting;
    }).observe(document.documentElement);
  }

  function isFrameVisible() {
    // frameElement is null for cross-origin parents; the observer covers those.
    return (
      frameOnScreen &&
      (window.frameElement?.checkVisibility({
        opacityProperty: true,
        visibilityProperty: true,
      }) ??
        true)
    );
  }

  // Page turns happen through transforms, swapped sources or new elements.
  // Polling the layout covers all of them; no single DOM event does.
  function scan() {
    if (document.hidden || !isFrameVisible()) {
      return;
    }
    for (const [image, entry] of entries) {
      if (
        entry.auto &&
        (!entry.target.isConnected() ||
          createTarget(image).key !== entry.target.key)
      ) {
        removeEntry(image);
      }
    }

    const now = performance.now();
    const seen = new Set();
    for (const image of document.images) {
      if (seen.has(image) || !isLoaded(image) || !isOnScreen(image)) {
        continue;
      }
      const target = createTarget(image);
      target.images.forEach((member) => seen.add(member));
      const first = target.images[0];
      if (entries.has(first) || !isWorthTranslating(target)) {
        settling.delete(first);
        continue;
      }
      const wait = settling.get(first);
      if (wait?.key !== target.key) {
        settling.set(first, { key: target.key, since: now });
      } else if (now - wait.since >= SETTLE_MS && activeAuto < MAX_CONCURRENT) {
        settling.delete(first);
        activeAuto += 1;
        translateTarget(target, { auto: true }).finally(() => {
          activeAuto -= 1;
        });
      }
    }
    for (const image of settling.keys()) {
      if (!seen.has(image)) {
        settling.delete(image);
      }
    }
  }

  function setAuto(enabled) {
    if (enabled === Boolean(scanTimer)) {
      return;
    }
    if (enabled) {
      scanTimer = setInterval(scan, SCAN_INTERVAL_MS);
      return;
    }
    clearInterval(scanTimer);
    scanTimer = 0;
    settling.clear();
    for (const [image, entry] of entries) {
      if (entry.auto) {
        removeEntry(image);
      }
    }
  }

  // The background script answers, because a frame cannot see the tab's site.
  async function refreshAuto() {
    try {
      setAuto(
        Boolean(await browser.runtime.sendMessage({ type: "get-auto-state" }))
      );
    } catch (error) {
      console.error("Could not read the auto-translate state:", error);
    }
  }

  async function initAuto() {
    try {
      const { autoSites } = await browser.storage.local.get({ autoSites: {} });
      if (Object.keys(autoSites).length > 0) {
        await refreshAuto();
      }
    } catch (error) {
      console.error("Could not read the auto-translate state:", error);
    }
  }

  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") {
      return;
    }
    if (changes.autoSites) {
      refreshAuto();
    }
    if (Object.keys(changes).some((key) => key !== "autoSites")) {
      results.clear(); // The language, model or hints may have changed.
    }
  });

  window.addEventListener("pageshow", (event) => {
    if (event.persisted) {
      initAuto();
    }
  });

  browser.runtime.onMessage.addListener((message) => {
    if (message?.type !== "start-translation") {
      return undefined;
    }
    const img = findImage(message);
    if (!img || !(img.currentSrc || img.src)) {
      console.error("Image Translate: could not locate the clicked image.");
      return undefined;
    }
    translateTarget(createTarget(img), { auto: false });
    return undefined;
  });

  initAuto();
})();
