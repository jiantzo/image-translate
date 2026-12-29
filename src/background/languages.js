const LANGUAGE_CODES = {
  english: "en",
  spanish: "es",
  french: "fr",
  german: "de",
  italian: "it",
  portuguese: "pt",
  japanese: "ja",
  korean: "ko",
  chinese: "zh",
  russian: "ru",
};

const MIN_CONFIDENCE = 0.8;

// Maps a free-text language name such as "Chinese (Simplified)" to a code.
function targetLanguageCode(targetLanguage) {
  const name = targetLanguage.toLowerCase().trim();
  const first = name.split(/[\s(,]/)[0];
  return LANGUAGE_CODES[first] ?? null;
}

function normalize(text) {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

export function isAlreadyTargetLanguage(region, targetLanguage) {
  const code = targetLanguageCode(targetLanguage);
  if (!code || !region.languageCode) {
    return false;
  }
  return (
    region.languageCode.toLowerCase().split("-")[0] === code &&
    region.languageConfidence >= MIN_CONFIDENCE
  );
}

export function isUnchanged(original, translated) {
  return normalize(original) === normalize(translated);
}
