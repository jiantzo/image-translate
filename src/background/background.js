import { translateImage } from "./pipeline.js";
import { fetchImage } from "./imageFetcher.js";
import { getSettings, MissingSettingsError } from "./settings.js";
import {
  isAutoSite,
  setAutoSite,
  showAutoState,
  siteOf,
} from "./autoSites.js";

const MENU_ID = "translate-image";
const OPTIONS_MENU_ID = "open-options";

async function openOptions() {
  try {
    await browser.runtime.openOptionsPage();
  } catch (error) {
    console.error("Could not open the options page:", error);
  }
}

browser.runtime.onInstalled.addListener(async () => {
  try {
    await browser.contextMenus.removeAll();
    browser.contextMenus.create({
      id: MENU_ID,
      title: "Translate Image",
      contexts: ["image"],
    });
    browser.contextMenus.create({
      id: OPTIONS_MENU_ID,
      title: "Image Translate options",
      contexts: ["action"],
    });
  } catch (error) {
    console.error("Failed to create context menu:", error);
  }
});

browser.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === OPTIONS_MENU_ID) {
    await openOptions();
    return;
  }
  if (info.menuItemId !== MENU_ID || !tab || tab.id === undefined) {
    return;
  }
  try {
    await browser.tabs.sendMessage(
      tab.id,
      {
        type: "start-translation",
        srcUrl: info.srcUrl,
        targetElementId: info.targetElementId,
      },
      { frameId: info.frameId }
    );
  } catch (error) {
    console.error("Could not reach the page. Reload the tab and retry:", error);
  }
});

// Toggles auto-translate for the current site. Content scripts notice the
// change through storage.onChanged.
browser.action.onClicked.addListener(async (tab) => {
  try {
    const site = siteOf(tab.url);
    if (!site) {
      await openOptions();
      return;
    }
    const enable = !(await isAutoSite(site));
    if (enable) {
      await getSettings(); // Throws when the API keys are missing.
    }
    await setAutoSite(site, enable);
    await showAutoState(tab.id, enable);
  } catch (error) {
    console.error("Could not toggle auto-translate:", error);
    if (error instanceof MissingSettingsError) {
      await openOptions();
    }
  }
});

async function handleTranslateRequest(message) {
  try {
    const blocks = await translateImage({
      srcUrl: message.srcUrl,
      imageBase64: message.imageBase64,
    });
    return { ok: true, blocks };
  } catch (error) {
    console.error("Translation failed:", error);
    // Auto mode would otherwise reopen the options on every page turn.
    if (error instanceof MissingSettingsError && !message.auto) {
      openOptions();
    }
    return { ok: false, error: error.message };
  }
}

async function handleFetchRequest(message) {
  try {
    return { ok: true, blob: await fetchImage(message.srcUrl) };
  } catch (error) {
    console.error("Image download failed:", error);
    return { ok: false, error: error.message };
  }
}

async function handleAutoStateRequest(sender) {
  try {
    const enabled = await isAutoSite(siteOf(sender.tab?.url));
    if (sender.frameId === 0) {
      await showAutoState(sender.tab.id, enabled);
    }
    return enabled;
  } catch (error) {
    console.error("Could not read the auto-translate state:", error);
    return false;
  }
}

browser.runtime.onMessage.addListener((message, sender) => {
  switch (message?.type) {
    case "translate-image":
      return handleTranslateRequest(message);
    case "fetch-image":
      return handleFetchRequest(message);
    case "get-auto-state":
      return handleAutoStateRequest(sender);
    default:
      return undefined;
  }
});
