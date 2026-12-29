import { getSettings } from "./settings.js";
import { fetchImageAsBase64, MAX_IMAGE_BYTES } from "./imageFetcher.js";
import { detectText } from "./vision.js";
import { translateTexts } from "./claude.js";
import { isAlreadyTargetLanguage, isUnchanged } from "./languages.js";

export async function translateImage({ srcUrl, imageBase64 }) {
  console.debug("[image-translate] start", srcUrl?.slice(0, 100));
  const settings = await getSettings();
  console.debug("[image-translate] settings loaded", settings.claudeModel);

  let content;
  if (typeof imageBase64 === "string" && imageBase64.length > 0) {
    if (imageBase64.length > MAX_IMAGE_BYTES * 1.4) {
      throw new Error("The image is too large to translate (limit is 7 MB).");
    }
    content = imageBase64;
  } else if (typeof srcUrl === "string" && srcUrl.length > 0) {
    content = await fetchImageAsBase64(srcUrl);
  } else {
    throw new Error("No image was provided.");
  }
  console.debug("[image-translate] image ready, base64 length", content.length);

  const detected = await detectText(content, settings.visionApiKey);
  const regions = detected.filter(
    (region) => !isAlreadyTargetLanguage(region, settings.targetLanguage)
  );
  console.debug(
    "[image-translate] OCR regions",
    detected.length,
    "to translate",
    regions.length
  );
  if (regions.length === 0) {
    return [];
  }

  const translations = await translateTexts(
    regions.map((region) => region.text),
    settings
  );
  console.debug("[image-translate] translated", translations.length);
  return regions
    .map((region, index) => ({
      text: region.text,
      translated: translations[index],
      box: region.box,
      textHeight: region.textHeight,
      vertical: region.vertical,
    }))
    .filter((block) => !isUnchanged(block.text, block.translated));
}
