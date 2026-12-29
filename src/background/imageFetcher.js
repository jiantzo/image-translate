import { fetchWithTimeout } from "./http.js";

// Vision accepts ~10 MB request bodies; base64 inflates data by ~4/3.
export const MAX_IMAGE_BYTES = 7 * 1024 * 1024;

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

export async function fetchImage(srcUrl) {
  let url;
  try {
    url = new URL(srcUrl);
  } catch {
    throw new Error("The image URL is invalid.");
  }
  if (!["http:", "https:", "data:"].includes(url.protocol)) {
    throw new Error(`Unsupported image URL scheme: ${url.protocol}`);
  }

  const response = await fetchWithTimeout(url.href, {}, "Image download");
  if (!response.ok) {
    throw new Error(`Could not download the image (HTTP ${response.status}).`);
  }

  const blob = await response.blob();
  if (blob.type && !blob.type.startsWith("image/")) {
    throw new Error(`The URL did not return an image (${blob.type}).`);
  }
  if (blob.size > MAX_IMAGE_BYTES) {
    throw new Error("The image is too large to translate (limit is 7 MB).");
  }
  return blob;
}

export async function fetchImageAsBase64(srcUrl) {
  return blobToBase64(await fetchImage(srcUrl));
}
