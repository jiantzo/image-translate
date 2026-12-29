import { fetchWithTimeout, parseApiResponse } from "./http.js";

const ENDPOINT = "https://api.anthropic.com/v1/messages";
const MAX_OUTPUT_TOKENS = 8192;

const MAX_HINTS_CHARS = 4000;

function systemPrompt(targetLanguage, contextHints) {
  const lines = [
    `Translate every string in the JSON array provided by the user into ${targetLanguage}.`,
    "The strings are text regions OCR'd from one image (speech bubbles, signs, UI, captions), so use neighbouring strings as context and keep the original tone.",
    "Return a JSON array of strings with exactly the same length and order as the input.",
    `If a string is already in ${targetLanguage}, or is not translatable (numbers, symbols), return it unchanged.`,
    "Output only the JSON array, with no commentary and no code fences.",
  ];
  const hints = contextHints.slice(0, MAX_HINTS_CHARS).trim();
  if (hints) {
    lines.push(
      "The user supplied the following glossary and context hints. Always use the translations given for names and terms, and apply any context they describe:",
      hints
    );
  }
  return lines.join("\n");
}

function extractJsonArray(text) {
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start === -1 || end <= start) {
    return null;
  }
  return text.slice(start, end + 1);
}

function parseTranslations(data, expectedLength) {
  if (data.stop_reason === "max_tokens") {
    throw new Error("Claude's translation was cut off. Try a smaller image.");
  }

  const text = (data.content ?? [])
    .filter((block) => block.type === "text")
    .map((block) => block.text ?? "")
    .join("");
  if (!text) {
    throw new Error(
      `Claude returned no translation (${data.stop_reason ?? "no content"}).`
    );
  }

  const json = extractJsonArray(text);
  let parsed;
  try {
    parsed = JSON.parse(json ?? "");
  } catch {
    throw new Error("Claude returned a translation that was not valid JSON.");
  }

  if (
    !Array.isArray(parsed) ||
    parsed.length !== expectedLength ||
    !parsed.every((item) => typeof item === "string")
  ) {
    throw new Error("Claude returned an unexpected translation format.");
  }
  return parsed;
}

export async function translateTexts(texts, settings) {
  const response = await fetchWithTimeout(
    ENDPOINT,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": settings.claudeApiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
      body: JSON.stringify({
        model: settings.claudeModel,
        max_tokens: MAX_OUTPUT_TOKENS,
        system: systemPrompt(settings.targetLanguage, settings.contextHints),
        messages: [{ role: "user", content: JSON.stringify(texts) }],
      }),
    },
    "Claude"
  );

  const data = await parseApiResponse(response, "Claude");
  return parseTranslations(data, texts.length);
}
