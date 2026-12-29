export const DEFAULT_SETTINGS = {
  visionApiKey: "",
  claudeApiKey: "",
  claudeModel: "claude-haiku-5-5",
  targetLanguage: "English",
  contextHints: "",
};

export class MissingSettingsError extends Error {
  constructor(message) {
    super(message);
    this.name = "MissingSettingsError";
  }
}

export async function getSettings() {
  const stored = await browser.storage.local.get(DEFAULT_SETTINGS);
  const settings = {
    visionApiKey: String(stored.visionApiKey ?? "").trim(),
    claudeApiKey: String(stored.claudeApiKey ?? "").trim(),
    claudeModel:
      String(stored.claudeModel ?? "").trim() || DEFAULT_SETTINGS.claudeModel,
    targetLanguage:
      String(stored.targetLanguage ?? "").trim() ||
      DEFAULT_SETTINGS.targetLanguage,
    contextHints: String(stored.contextHints ?? "").trim(),
  };

  if (!settings.visionApiKey || !settings.claudeApiKey) {
    throw new MissingSettingsError(
      "Add your Google Cloud Vision and Claude API keys in the extension options."
    );
  }
  return settings;
}
