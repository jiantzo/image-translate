globalThis.ImageTranslate = globalThis.ImageTranslate || {};

// A "target" is what the reader sees as one picture: a single <img>, or
// several <img> strips that a viewer has stacked to form one page.
(() => {
  const MAX_ANCESTOR_LEVELS = 4;
  const MAX_STRIPS = 20;
  // Taller stacks are continuous scrolls (webtoons), not one sliced page.
  const MAX_STACK_ASPECT = 2.2;
  const MAX_CANVAS_SIDE = 4096;
  const JPEG_QUALITY = 0.92;

  function isLoaded(img) {
    return img.complete && img.naturalWidth > 0 && img.naturalHeight > 0;
  }

  function unionRect(images) {
    const rects = images.map((img) => img.getBoundingClientRect());
    const left = Math.min(...rects.map((r) => r.left));
    const top = Math.min(...rects.map((r) => r.top));
    const right = Math.max(...rects.map((r) => r.right));
    const bottom = Math.max(...rects.map((r) => r.bottom));
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  }

  // Returns the images top to bottom if they form one sliced page, else null.
  function asStack(images) {
    if (images.length > MAX_STRIPS || !images.every(isLoaded)) {
      return null;
    }
    const strips = images
      .map((img) => ({ img, rect: img.getBoundingClientRect() }))
      .sort((a, b) => a.rect.top - b.rect.top);
    const first = strips[0].rect;
    const tolerance = Math.max(2, first.width * 0.01);

    for (const [index, { rect }] of strips.entries()) {
      if (
        rect.height === 0 ||
        rect.width <= rect.height ||
        Math.abs(rect.left - first.left) > tolerance ||
        Math.abs(rect.width - first.width) > tolerance
      ) {
        return null;
      }
      if (index > 0) {
        // Strips may overlap slightly but must not leave a visible gap.
        const previous = strips[index - 1].rect;
        const gap = rect.top - previous.bottom;
        if (gap > 2 || gap < -0.1 * previous.height) {
          return null;
        }
      }
    }
    const last = strips[strips.length - 1].rect;
    if (last.bottom - first.top > first.width * MAX_STACK_ASPECT) {
      return null;
    }
    return strips.map(({ img }) => img);
  }

  function findImages(img) {
    let node = img.parentElement;
    for (let level = 0; node && level < MAX_ANCESTOR_LEVELS; level += 1) {
      const images = node.getElementsByTagName("img");
      if (images.length > 1) {
        return asStack(Array.from(images)) ?? [img];
      }
      node = node.parentElement;
    }
    return [img];
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result);
        resolve(result.slice(result.indexOf(",") + 1));
      };
      reader.onerror = () => reject(new Error("Could not read the image data."));
      reader.readAsDataURL(blob);
    });
  }

  // blob: URLs belong to the page, so only a content script can read them.
  async function readBlobUrl(url) {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Could not read the image (HTTP ${response.status}).`);
    }
    return blobToBase64(await response.blob());
  }

  // Draws the images as laid out on screen, at their original resolution.
  // `sources` are the drawable versions of `images`, in the same order.
  async function drawToBase64(images, sources) {
    const area = unionRect(images);
    if (area.width === 0 || area.height === 0) {
      throw new Error("The image is not visible.");
    }
    const scale = Math.min(
      Math.max(
        ...images.map(
          (img) => img.naturalWidth / img.getBoundingClientRect().width
        )
      ),
      MAX_CANVAS_SIDE / area.width,
      MAX_CANVAS_SIDE / area.height
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(area.width * scale);
    canvas.height = Math.round(area.height * scale);
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    images.forEach((img, index) => {
      const rect = img.getBoundingClientRect();
      context.drawImage(
        sources[index],
        Math.round((rect.left - area.left) * scale),
        Math.round((rect.top - area.top) * scale),
        Math.round(rect.width * scale),
        Math.round(rect.height * scale)
      );
    });
    const blob = await new Promise((resolve, reject) => {
      // Throws a SecurityError when a cross-origin image was drawn.
      canvas.toBlob(
        (result) =>
          result
            ? resolve(result)
            : reject(new Error("Could not combine the image.")),
        "image/jpeg",
        JPEG_QUALITY
      );
    });
    return blobToBase64(blob);
  }

  async function downloadBitmap(img) {
    const response = await browser.runtime.sendMessage({
      type: "fetch-image",
      srcUrl: img.currentSrc || img.src,
    });
    if (!response?.ok) {
      throw new Error(response?.error ?? "Could not download the image.");
    }
    return createImageBitmap(response.blob);
  }

  async function captureDrawn(images) {
    try {
      return await drawToBase64(images, images);
    } catch (error) {
      if (error?.name !== "SecurityError") {
        throw error;
      }
      // Pages may not read cross-origin pixels, but the background script can.
      return drawToBase64(images, await Promise.all(images.map(downloadBitmap)));
    }
  }

  function sourceKey(images) {
    return images.map((img) => img.currentSrc || img.src).join("\n");
  }

  function createTarget(img) {
    const images = findImages(img);
    return {
      images,
      // Changes when the page swaps the picture or adds another strip.
      key: sourceKey(images),
      isConnected: () => images.every((image) => image.isConnected),
      getRect: () => unionRect(images),
      // Returns the message fields that describe this picture.
      async capture() {
        if (images.length > 1) {
          return { imageBase64: await captureDrawn(images) };
        }
        const srcUrl = img.currentSrc || img.src;
        if (!srcUrl.startsWith("blob:")) {
          return { srcUrl };
        }
        try {
          return { imageBase64: await readBlobUrl(srcUrl) };
        } catch {
          // The page may have revoked the URL, but the pixels are still there.
          return { imageBase64: await captureDrawn(images) };
        }
      },
    };
  }

  globalThis.ImageTranslate.createTarget = createTarget;
  globalThis.ImageTranslate.isLoaded = isLoaded;
})();
