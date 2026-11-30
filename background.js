// ================== কনফিগ (সময় বদলাতে শুধু এখানে) ==================
const LOCK_INTERVAL_MS = 10 * 60 * 1000; // আনলকের কতক্ষণ পরে আবার লক হবে (১0 মিনিট)
const ALARM_NAME = "relockCheck";
const ALARM_PERIOD_MIN = 0.5; // alarm প্রতি ৩০ সেকেন্ডে চেক করবে

// true দিলে আনলক থাকা অবস্থাতেও chrome://extensions ট্যাব বন্ধ হয়ে যাবে।
// সতর্কতা: true করলে আপনি নিজেও এক্সটেনশন Reload/Remove করতে পারবেন না।
const PROTECT_EXTENSIONS_PAGE = false;
// ====================================================================

const LOCK_PAGE_URL = chrome.runtime.getURL("lock.html");
const urlKey = (tabId) => `lockedUrl_${tabId}`;

function isLockPage(url) {
  return !!url && url.startsWith(LOCK_PAGE_URL);
}

async function isLocked() {
  const { unlocked, lastUnlockTime } = await chrome.storage.local.get([
    "unlocked",
    "lastUnlockTime",
  ]);
  return !unlocked || Date.now() - (lastUnlockTime || 0) > LOCK_INTERVAL_MS;
}

async function lockTab(tab) {
  if (!tab || tab.id === undefined) return;
  if (isLockPage(tab.url) || isLockPage(tab.pendingUrl)) return;

  const url = tab.url || tab.pendingUrl || "";
  if (url.startsWith("devtools://")) return;

  try {
    await chrome.storage.local.set({
      unlocked: false,
      [urlKey(tab.id)]: url,
    });
    await chrome.tabs.update(tab.id, { url: LOCK_PAGE_URL });
  } catch (err) {
    console.warn("lockTab failed:", err);
  }
}

async function lockAllTabs() {
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map(lockTab));
}

// আনলকের পর লক পেজে থাকা সব ট্যাবকে আসল URL-এ ফেরত পাঠায়
async function restoreTabs() {
  if (await isLocked()) return;

  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (!isLockPage(tab.url)) continue;
    const key = urlKey(tab.id);
    const data = await chrome.storage.local.get(key);
    const target = data[key] || "chrome://newtab/";
    await chrome.storage.local.remove(key);
    try {
      await chrome.tabs.update(tab.id, { url: target });
    } catch (err) {
      console.warn("restore failed:", err);
    }
  }
  await chrome.storage.local.remove("roundStart");
}

function guardExtensionsPage(tab) {
  if (!PROTECT_EXTENSIONS_PAGE || !tab) return;
  const url = tab.url || tab.pendingUrl || "";
  if (url.startsWith("chrome://extensions")) {
    chrome.tabs.remove(tab.id).catch(() => {});
  }
}

async function ensureAlarm() {
  const existing = await chrome.alarms.get(ALARM_NAME);
  if (!existing) {
    chrome.alarms.create(ALARM_NAME, { periodInMinutes: ALARM_PERIOD_MIN });
  }
}

// ---------- ইভেন্ট ----------

chrome.runtime.onInstalled.addListener(async (details) => {
  const cur = await chrome.storage.local.get(["attemptCount"]);
  await chrome.storage.local.set({
    attemptCount: cur.attemptCount ?? 0,
    // শুধু প্রথম ইনস্টলে রিসেট; dev-এ Reload দিলে আনলক অবস্থা থাকবে
    ...(details.reason === "install"
      ? { unlocked: false, lastUnlockTime: 0 }
      : {}),
  });
  await ensureAlarm();
  if (await isLocked()) lockAllTabs();
});

chrome.runtime.onStartup.addListener(async () => {
  await chrome.storage.local.set({ unlocked: false });
  await ensureAlarm();
  lockAllTabs();
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== ALARM_NAME) return;
  if (await isLocked()) lockAllTabs();
});

chrome.tabs.onCreated.addListener(async (tab) => {
  guardExtensionsPage(tab);
  if (await isLocked()) lockTab(tab);
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (!changeInfo.url && changeInfo.status !== "loading") return;
  guardExtensionsPage(tab);
  if (await isLocked()) lockTab(tab);
});

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  if (!(await isLocked())) return;
  try {
    lockTab(await chrome.tabs.get(tabId));
  } catch (err) {
    /* ট্যাব ইতিমধ্যে বন্ধ */
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.storage.local.remove(urlKey(tabId));
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // content.js প্রতি ৫ সেকেন্ডে জিজ্ঞেস করে
  if (msg.type === "CHECK_LOCK" && sender.tab) {
    isLocked().then((locked) => {
      if (locked) lockTab(sender.tab);
      sendResponse({ locked });
    });
    return true;
  }

  // শুধু lock.html থেকে আসা বার্তা গ্রহণ
  if (msg.type === "UNLOCKED" && isLockPage(sender.url)) {
    restoreTabs().then(() => sendResponse({ ok: true }));
    return true;
  }
});

// service worker যতবার চালু হবে alarm আছে কিনা নিশ্চিত করবে
ensureAlarm();