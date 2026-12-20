// Service worker: applies the saved rules, keeps the badge current, records
// activity, and opens the manager page when the icon is clicked.
import { applyRules, matchDomain } from "./rules.js";
import { applyBadge } from "./badge.js";
import { startEntry, endEntry, endAll } from "./history.js";

const MANAGER = chrome.runtime.getURL("manager.html");

// ---- rules ---------------------------------------------------------------
let settingsCache = null;
async function settings() {
  if (!settingsCache) settingsCache = (await chrome.storage.local.get("settings")).settings || {};
  return settingsCache;
}
let applying = Promise.resolve();
function sync() {
  const run = async () => {
    const s = await settings();
    let result;
    try { result = await applyRules(s); } catch (e) { console.error(e); result = { state: "error" }; }
    if (!s.password && result.state !== "error") result = { state: "setup" };
    await applyBadge(result);
    await chrome.storage.session.set({ status: result });
  };
  applying = applying.then(run, run);
  return applying;
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.settings) { settingsCache = changes.settings.newValue || {}; sync(); }
});
chrome.runtime.onStartup.addListener(() => {
  // pages still loading when Chrome closed are over
  queue(async () => {
    const { history = [] } = await chrome.storage.local.get("history");
    if (history.some(e => !e.ended)) await chrome.storage.local.set({ history: endAll(history, Date.now()) });
    await chrome.storage.session.set({ open: {} });
  });
});
chrome.runtime.onInstalled.addListener(({ reason }) => { if (reason === "install") openManager(); });
chrome.alarms.create("resync", { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener(a => { if (a.name === "resync") sync(); });
sync();

// ---- manager page ----------------------------------------------------------
async function openManager() {
  try {
    const open = await chrome.runtime.getContexts({ contextTypes: ["TAB"], documentUrls: [MANAGER] });
    if (open.length) {
      await chrome.tabs.update(open[0].tabId, { active: true });
      if (open[0].windowId >= 0) await chrome.windows.update(open[0].windowId, { focused: true });
      return;
    }
  } catch { /* fall through and open a new tab */ }
  await chrome.tabs.create({ url: MANAGER });
}
chrome.action.onClicked.addListener(() => openManager());

// ---- activity ----------------------------------------------------------------
// Page and frame loads only (not images or scripts). Kept: host name, mode,
// start and end time. Navigations still loading are tracked per tab and frame.
let chain = Promise.resolve();
function queue(job) { chain = chain.then(job, job).catch(e => console.error(e)); return chain; }
const key = d => d.tabId + ":" + d.frameId;

async function finish(keys, time) {
  const { open = {} } = await chrome.storage.session.get("open");
  const ids = keys.filter(k => open[k]).map(k => open[k]);
  if (!ids.length) return;
  for (const k of keys) delete open[k];
  let { history = [] } = await chrome.storage.local.get("history");
  for (const id of ids) history = endEntry(history, id, time);
  await chrome.storage.local.set({ history });
  await chrome.storage.session.set({ open });
}
chrome.webNavigation.onBeforeNavigate.addListener(d => queue(async () => {
  let host;
  try { const u = new URL(d.url); if (!/^https?:$/.test(u.protocol)) return; host = u.hostname; } catch { return; }
  const s = await settings();
  const domains = Array.isArray(s.domains) ? s.domains : [];
  await finish([key(d)], d.timeStamp);
  if (!matchDomain(host, domains)) return;
  const { history = [] } = await chrome.storage.local.get("history");
  const { list, entry } = startEntry(history, { host, mode: s.mode, time: d.timeStamp });
  if (entry.mode === "block") entry.ended = d.timeStamp; // blocked at once
  const { open = {} } = await chrome.storage.session.get("open");
  if (entry.mode !== "block") open[key(d)] = entry.id;
  await chrome.storage.local.set({ history: list });
  await chrome.storage.session.set({ open });
}));
chrome.webNavigation.onErrorOccurred.addListener(d => queue(() => finish([key(d)], d.timeStamp)));
chrome.webNavigation.onCommitted.addListener(d => queue(() => finish([key(d)], d.timeStamp)));
chrome.tabs.onRemoved.addListener(tabId => queue(async () => {
  const { open = {} } = await chrome.storage.session.get("open");
  await finish(Object.keys(open).filter(k => k.startsWith(tabId + ":")), Date.now());
}));
