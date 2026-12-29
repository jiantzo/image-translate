// Vision often reports each column of vertical Japanese or Chinese text as its
// own block. Joining the columns of a speech bubble gives the translator whole
// sentences and the overlay a usable area.

// Distances are multiples of the glyph size.
const MAX_COLUMN_GAP = 0.9;
const MAX_COLUMN_OVERLAP = 0.4;
const MAX_FURIGANA_GAP = 0.5;
const MAX_GLYPH_RATIO = 1.5;
const FURIGANA_RATIO = 0.65;
// Share of the shorter column that must lie beside the other one.
const MIN_SHARED_HEIGHT = 0.5;

function sharedHeight(a, b) {
  const shared =
    Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  return shared / Math.min(a.height, b.height);
}

function horizontalGap(a, b) {
  return Math.max(a.left, b.left) - Math.min(a.left + a.width, b.left + b.width);
}

function areNeighbours(a, b) {
  const small = Math.min(a.glyph, b.glyph);
  const gap = horizontalGap(a, b);
  return (
    Math.max(a.glyph, b.glyph) <= small * MAX_GLYPH_RATIO &&
    gap <= small * MAX_COLUMN_GAP &&
    gap >= -small * MAX_COLUMN_OVERLAP &&
    sharedHeight(a, b) >= MIN_SHARED_HEIGHT
  );
}

// Furigana: small kana directly to the right of a larger column with kanji.
// Checking the scripts keeps dialogue that sits beside a big sound effect.
function isFuriganaOf(small, large) {
  return (
    /^[\p{Script=Hiragana}\p{Script=Katakana}ー・\s]+$/u.test(small.region.text) &&
    /\p{Script=Han}/u.test(large.region.text) &&
    small.glyph <= large.glyph * FURIGANA_RATIO &&
    small.left > large.left + large.width / 2 &&
    horizontalGap(small, large) <= large.glyph * MAX_FURIGANA_GAP &&
    sharedHeight(small, large) >= 0.8 &&
    small.height <= large.height
  );
}

function mergeGroup(group) {
  if (group.length === 1) {
    return group[0].region;
  }
  const columns = [...group].sort(
    (a, b) => b.left + b.width / 2 - (a.left + a.width / 2)
  );
  const regions = columns.map((column) => column.region);
  const x = Math.min(...regions.map(({ box }) => box.x));
  const y = Math.min(...regions.map(({ box }) => box.y));
  const right = Math.max(...regions.map(({ box }) => box.x + box.w));
  const bottom = Math.max(...regions.map(({ box }) => box.y + box.h));
  const surest = regions.reduce((best, region) =>
    region.languageConfidence > best.languageConfidence ? region : best
  );
  const heights = regions.map((region) => region.textHeight).sort((a, b) => a - b);
  return {
    ...surest,
    text: regions.map((region) => region.text).join(""),
    box: { x, y, w: right - x, h: bottom - y },
    textHeight: heights[Math.floor(heights.length / 2)],
  };
}

export function mergeVerticalColumns(regions, pageWidth, pageHeight) {
  // Compare in pixels: normalized x and y have different scales.
  const all = regions
    .filter((region) => region.vertical && region.textHeight)
    .map((region) => ({
      region,
      left: region.box.x * pageWidth,
      top: region.box.y * pageHeight,
      width: region.box.w * pageWidth,
      height: region.box.h * pageHeight,
      glyph: region.textHeight * pageHeight,
    }));
  const furigana = new Set(
    all.filter((small) => all.some((large) => isFuriganaOf(small, large)))
  );
  const waiting = new Set(all.filter((column) => !furigana.has(column)));

  // Maps the first column of each bubble to the merged region.
  const merged = new Map();
  const absorbed = new Set([...furigana].map((column) => column.region));
  for (const start of waiting) {
    waiting.delete(start);
    const group = [start];
    for (const column of group) {
      for (const other of waiting) {
        if (areNeighbours(column, other)) {
          waiting.delete(other);
          group.push(other);
          absorbed.add(other.region);
        }
      }
    }
    merged.set(start.region, mergeGroup(group));
  }
  return regions
    .filter((region) => !absorbed.has(region))
    .map((region) => merged.get(region) ?? region);
}
