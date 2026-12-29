// Sites (by hostname of the tab's page) where images are translated
// automatically. Stored so the choice survives page turns, reloads and restarts.
const KEY = "autoSites";

export function siteOf(url) {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "http:" || protocol === "https:" ? hostname : null;
  } catch {
    return null;
  }
}

async function readSites() {
  const stored = await browser.storage.local.get({ [KEY]: {} });
  return stored[KEY] ?? {};
}

export async function isAutoSite(site) {
  return Boolean(site) && Object.hasOwn(await readSites(), site);
}

export async function setAutoSite(site, enabled) {
  const sites = await readSites();
  if (enabled) {
    sites[site] = true;
  } else {
    delete sites[site];
  }
  await browser.storage.local.set({ [KEY]: sites });
}

export async function showAutoState(tabId, enabled) {
  await browser.action.setBadgeBackgroundColor({ tabId, color: "#1a7f37" });
  await browser.action.setBadgeText({ tabId, text: enabled ? "ON" : "" });
  await browser.action.setTitle({
    tabId,
    title: enabled
      ? "Auto-translate is on for this site. Click to turn it off."
      : "Auto-translate images on this site",
  });
}
