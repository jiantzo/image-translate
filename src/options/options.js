import { DEFAULT_SETTINGS as DEFAULTS } from "../background/settings.js";

const form = document.getElementById("form");
const status = document.getElementById("status");
const fields = Object.keys(DEFAULTS).map((key) => [
  key,
  document.getElementById(key),
]);

function showStatus(text, isError = false) {
  status.textContent = text;
  status.classList.toggle("error", isError);
}

async function load() {
  try {
    const stored = await browser.storage.local.get(DEFAULTS);
    for (const [key, input] of fields) {
      input.value = stored[key] ?? DEFAULTS[key];
    }
  } catch (error) {
    console.error("Failed to load settings:", error);
    showStatus(`Could not load settings: ${error.message}`, true);
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const values = {};
    for (const [key, input] of fields) {
      values[key] = input.value.trim() || DEFAULTS[key];
    }
    await browser.storage.local.set(values);
    showStatus("Saved.");
  } catch (error) {
    console.error("Failed to save settings:", error);
    showStatus(`Could not save settings: ${error.message}`, true);
  }
});

load();
