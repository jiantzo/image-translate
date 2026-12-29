import { fetchWithTimeout, parseApiResponse } from "./http.js";
import { mergeVerticalColumns } from "./columns.js";

const ENDPOINT = "https://vision.googleapis.com/v1/images:annotate";
const BREAKS_AS_SPACE = new Set(["SPACE", "EOL_SURE_SPACE", "LINE_BREAK"]);

function paragraphText(paragraph) {
  let text = "";
  for (const word of paragraph.words ?? []) {
    for (const symbol of word.symbols ?? []) {
      text += symbol.text ?? "";
      if (BREAKS_AS_SPACE.has(symbol.property?.detectedBreak?.type)) {
        text += " ";
      }
    }
  }
  return text.trim();
}

function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

// Returns a box normalized to 0..1 relative to the image dimensions.
function normalizedBox(vertices, pageWidth, pageHeight) {
  if (!Array.isArray(vertices) || vertices.length === 0) {
    return null;
  }
  const xs = vertices.map((v) => v.x ?? 0);
  const ys = vertices.map((v) => v.y ?? 0);
  const left = clamp01(Math.min(...xs) / pageWidth);
  const top = clamp01(Math.min(...ys) / pageHeight);
  const right = clamp01(Math.max(...xs) / pageWidth);
  const bottom = clamp01(Math.max(...ys) / pageHeight);
  const width = right - left;
  const height = bottom - top;
  if (width <= 0 || height <= 0) {
    return null;
  }
  return { x: left, y: top, w: width, h: height };
}

function distance(a, b) {
  return Math.hypot((a.x ?? 0) - (b.x ?? 0), (a.y ?? 0) - (b.y ?? 0));
}

// Median glyph height of a block, normalized to the image height. Vision
// orders vertices clockwise from the text's top-left, so v0 -> v3 is the
// glyph height even for rotated text.
function medianGlyphHeight(block, pageHeight) {
  const heights = [];
  for (const paragraph of block.paragraphs ?? []) {
    for (const word of paragraph.words ?? []) {
      for (const symbol of word.symbols ?? []) {
        const v = symbol.boundingBox?.vertices;
        if (Array.isArray(v) && v.length === 4) {
          heights.push(distance(v[0], v[3]));
        }
      }
    }
  }
  if (heights.length === 0) {
    return null;
  }
  heights.sort((a, b) => a - b);
  return heights[Math.floor(heights.length / 2)] / pageHeight;
}

function center(vertices) {
  return {
    x: vertices.reduce((sum, v) => sum + (v.x ?? 0), 0) / vertices.length,
    y: vertices.reduce((sum, v) => sum + (v.y ?? 0), 0) / vertices.length,
  };
}

// True when most characters sit below, not beside, the one before them.
function isVertical(block) {
  let down = 0;
  let across = 0;
  for (const paragraph of block.paragraphs ?? []) {
    let previous = null;
    for (const word of paragraph.words ?? []) {
      for (const symbol of word.symbols ?? []) {
        const vertices = symbol.boundingBox?.vertices;
        if (!Array.isArray(vertices) || vertices.length === 0) {
          continue;
        }
        const current = center(vertices);
        if (previous) {
          const dx = Math.abs(current.x - previous.x);
          const dy = Math.abs(current.y - previous.y);
          if (dy > dx) {
            down += 1;
          } else {
            across += 1;
          }
        }
        previous = current;
      }
    }
  }
  return down > across;
}

export function extractRegions(annotation) {
  const page = annotation?.pages?.[0];
  if (!page || !page.width || !page.height) {
    return [];
  }

  const regions = [];
  for (const block of page.blocks ?? []) {
    if (block.blockType && block.blockType !== "TEXT") {
      continue;
    }
    const text = (block.paragraphs ?? [])
      .map(paragraphText)
      .filter(Boolean)
      .join(" ");
    if (!/[\p{L}\p{N}]/u.test(text)) {
      continue;
    }
    const box = normalizedBox(
      block.boundingBox?.vertices,
      page.width,
      page.height
    );
    if (box) {
      const languages = block.property?.detectedLanguages ?? [];
      const topLanguage = languages.reduce(
        (best, lang) =>
          (lang.confidence ?? 0) > (best?.confidence ?? 0) ? lang : best,
        null
      );
      regions.push({
        text,
        box,
        textHeight: medianGlyphHeight(block, page.height),
        vertical: isVertical(block),
        languageCode: topLanguage?.languageCode ?? null,
        languageConfidence: topLanguage?.confidence ?? 0,
      });
    }
  }
  return mergeVerticalColumns(regions, page.width, page.height);
}

export async function detectText(imageBase64, apiKey) {
  const response = await fetchWithTimeout(
    ENDPOINT,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
      },
      body: JSON.stringify({
        requests: [
          {
            image: { content: imageBase64 },
            features: [{ type: "DOCUMENT_TEXT_DETECTION" }],
          },
        ],
      }),
    },
    "Vision"
  );
  const data = await parseApiResponse(response, "Vision");
  const result = data.responses?.[0];
  if (!result) {
    throw new Error("Vision returned an empty response.");
  }
  if (result.error) {
    throw new Error(`Vision error: ${result.error.message}`);
  }
  return extractRegions(result.fullTextAnnotation);
}
