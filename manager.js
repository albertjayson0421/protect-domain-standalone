// Manager page: password setup, unlock, domain list, mode, activity, password change.
import { parseDomains, MAX_DOMAINS, DOMAIN_MODES, modeOf, splitModes } from "./rules.js";
import { makeVerifier, checkPassword, validPassword, lockWait, afterFailure } from "./password.js";
import { viewRows, relTime, clearEnded } from "./history.js";

const $ = id => document.getElementById(id);
const IDLE_LOCK_MS = 15 * 60 * 1000;
let unlocked = false, idleTimer = 0;
let list = [];   // the saved domains, as shown
let modes = {};  // domain -> "hold" | "block" | "none"
let defaultMode = "hold";   // mode given to a newly added domain

const load = async () => (await chrome.storage.local.get("settings")).settings || {};
async function save(patch) {
  const s = await load();
  await chrome.storage.local.set({ settings: { ...s, ...patch } });
}
function say(id, text, kind = "") { const m = $(id); m.textContent = text; m.className = "msg" + (kind ? " " + kind : ""); }
const plural = n => n + " " + (n === 1 ? "domain" : "domains");

function show(view) {
  for (const v of ["setup", "lock", "app"]) $(v).hidden = v !== view;
  $("lock-btn").hidden = view !== "app";
  const focus = { setup: "setup-pw1", lock: "unlock-pw", app: "domain-input" }[view];
  setTimeout(() => $(focus)?.focus(), 0);
}

// ---- header state ------------------------------------------------------------
async function renderState() {
  const s = await load();
  const { status } = await chrome.storage.session.get("status");
  const { hold, block: blocked } = splitModes(s);
  const n = (s.domains || []).length, block = !hold.length && blocked.length > 0;
  const active = [hold.length && hold.length + " held", blocked.length && blocked.length + " blocked"].filter(Boolean).join(" · ");
  const pill = $("state");
  pill.className = "pill" + (block ? " block" : "");
  if (!s.password) pill.textContent = "Not set up";
  else if (status?.state === "policy") { pill.textContent = "Proxy controlled elsewhere: use Block"; pill.className = "pill warn"; }
  else if (status?.state === "unverified" || status?.state === "error") { pill.textContent = "Rules not confirmed"; pill.className = "pill warn"; }
  else pill.textContent = active || (n ? "No domains active" : "No domains listed");
}

// ---- lock / unlock -------------------------------------------------------------
function resetIdle() {
  clearTimeout(idleTimer);
  if (unlocked) idleTimer = setTimeout(() => lock("Locked after 15 minutes without activity."), IDLE_LOCK_MS);
}
async function enter() {
  const s = await load();
  unlocked = true;
  readSettings(s);
  $("domain-input").value = "";
  renderDomains();
  for (const r of document.querySelectorAll("input[name=mode]")) r.checked = r.value === defaultMode;
  for (const id of ["rules-msg", "mode-msg", "pw-msg"]) say(id, "");
  $("confirm").hidden = true;
  show("app");
  renderActivity();
  resetIdle();
}
function lock(note = "") {
  unlocked = false;
  clearTimeout(idleTimer);
  list = []; modes = {};
  $("domain-input").value = "";
  $("domain-list").textContent = "";
  $("domain-count").textContent = "";
  $("activity").textContent = "";
  for (const id of ["unlock-pw", "pw-cur", "pw-new1", "pw-new2"]) $(id).value = "";
  say("unlock-msg", note, note ? "ok" : "");
  show("lock");
}
$("lock-btn").addEventListener("click", () => lock());
for (const ev of ["keydown", "pointerdown", "input"]) document.addEventListener(ev, resetIdle, true);

async function busy(button, text, job) {
  const old = button.textContent;
  button.disabled = true; button.textContent = text;
  try { return await job(); } finally { button.disabled = false; button.textContent = old; }
}

$("setup-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  const p1 = $("setup-pw1").value, p2 = $("setup-pw2").value;
  if (!validPassword(p1)) return say("setup-msg", "Use 8 to 128 characters.", "error");
  if (p1 !== p2) return say("setup-msg", "The passwords do not match.", "error");
  if ((await load()).password) return location.reload(); // set up in another tab meanwhile
  await busy($("setup-btn"), "Saving…", async () => {
    const s = await load();
    await save({ password: await makeVerifier(p1), failures: { count: 0, until: 0 },
      domains: s.domains || [], mode: s.mode === "block" ? "block" : "hold" });
  });
  $("setup-pw1").value = $("setup-pw2").value = "";
  await enter();
  say("rules-msg", "Password set. Now add your domains.", "ok");
});

// Checks a password with the lockout; returns true, or shows why not in msgId.
async function verify(password, msgId) {
  let s = await load();
  const wait = lockWait(s.failures, Date.now());
  if (wait) { say(msgId, `Too many wrong passwords. Try again in ${wait} seconds.`, "error"); return false; }
  if (await checkPassword(password, s.password)) {
    if (s.failures?.count) await save({ failures: { count: 0, until: 0 } });
    return true;
  }
  s = await load();
  const failures = afterFailure(s.failures, Date.now());
  await save({ failures });
  say(msgId, failures.until ? "Wrong password. Locked for 30 seconds." : "Wrong password.", "error");
  return false;
}

$("unlock-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  const ok = await busy($("unlock-btn"), "Checking…", () => verify($("unlock-pw").value, "unlock-msg"));
  $("unlock-pw").value = "";
  if (ok) await enter(); else $("unlock-pw").focus();
});

// ---- domains -------------------------------------------------------------------
// A to-do style list: add one domain at a time, remove with the x button.
// Each row has its own mode: Hold, Block or None (listed but not in force).
// Every add, remove and mode change is saved, and so applied, at once.
function readSettings(s) {
  list = Array.isArray(s.domains) ? s.domains : [];
  defaultMode = s.mode === "block" ? "block" : "hold";
  modes = Object.fromEntries(list.map(d => [d, modeOf(s, d)]));
}
const MODE_TEXT = {
  hold:  ["Hold", "Keeps loading for several minutes, then a connection error"],
  block: ["Block", "Fails at once with \u201cblocked\u201d"],
  none:  ["None", "Stays in the list but opens normally"]
};
function modeSwitch(d) {
  const box = document.createElement("span"); box.className = "seg";
  box.setAttribute("role", "group"); box.setAttribute("aria-label", "Mode for " + d);
  for (const m of DOMAIN_MODES) {
    const b = document.createElement("button"); b.type = "button"; b.className = "seg-btn " + m;
    b.textContent = MODE_TEXT[m][0]; b.title = MODE_TEXT[m][1];
    b.dataset.domain = d; b.dataset.mode = m;
    b.setAttribute("aria-pressed", String(modes[d] === m));
    b.addEventListener("click", async () => {
      if (!unlocked || !list.includes(d) || modes[d] === m) return;
      $("confirm").hidden = true;
      modes = { ...modes, [d]: m };
      renderDomains();
      for (const x of $("domain-list").querySelectorAll(".seg-btn")) if (x.dataset.domain === d && x.dataset.mode === m) x.focus();
      await persist();
      say("rules-msg", `${d} set to ${MODE_TEXT[m][0]}. Reload its open tabs.`, "ok");
    });
    box.append(b);
  }
  return box;
}
function renderDomains() {
  const box = $("domain-list");
  box.textContent = "";
  if (!list.length) {
    const e = document.createElement("li"); e.className = "empty";
    e.textContent = "No domains yet. Add one above.";
    box.append(e);
  }
  for (const d of list) {
    const li = document.createElement("li"); li.className = "domain-item " + modes[d];
    const name = document.createElement("span"); name.className = "name"; name.textContent = d;
    const x = document.createElement("button"); x.type = "button"; x.className = "remove";
    x.textContent = "\u2715"; x.title = "Remove " + d; x.setAttribute("aria-label", "Remove " + d);
    x.addEventListener("click", async () => {
      if (!unlocked || !list.includes(d)) return;
      $("confirm").hidden = true;
      await setDomains(list.filter(v => v !== d));
      say("rules-msg", `Removed ${d}. Reload its open tabs.`, "ok");
      $("domain-input").focus();
    });
    li.append(name, modeSwitch(d), x);
    box.append(li);
  }
  $("domain-count").textContent = list.length + " of " + MAX_DOMAINS;
}
// Shows and saves the list; saves run one after another so quick clicks keep their order.
let saving = Promise.resolve();
function setDomains(domains) {
  list = domains;
  modes = Object.fromEntries(domains.map(d => [d, modes[d] || defaultMode]));   // new domains get the default
  renderDomains();
  return persist();
}
function persist(extra = {}) {
  const patch = { domains: list, modes, ...extra };
  const job = () => save(patch);
  saving = saving.then(job, job);
  return saving;
}
// Adds parsed domains to the list. Returns how many were new, or -1 when they do not fit.
async function addDomains(domains) {
  const fresh = domains.filter(d => !list.includes(d));
  if (list.length + fresh.length > MAX_DOMAINS) return -1;
  if (fresh.length) await setDomains([...list, ...fresh]);
  return fresh.length;
}
const full = () => say("rules-msg", "The list can hold at most " + MAX_DOMAINS + " domains.", "error");
$("add-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  if (!unlocked) return;
  const input = $("domain-input");
  // several domains can be pasted at once, separated by spaces or commas
  const parts = input.value.split(/[\s,;]+/).filter(Boolean);
  if (!parts.length) return;
  $("confirm").hidden = true;
  let domains;
  try { domains = parseDomains(parts.join("\n")); } catch (e) { return say("rules-msg", e.message, "error"); }
  const n = await addDomains(domains);
  if (n < 0) return full();
  if (!n) { input.select(); return say("rules-msg", "Already in the list."); }
  input.value = "";
  $("domain-list").scrollTop = $("domain-list").scrollHeight;
  say("rules-msg", `Added ${plural(n)}. Reload open tabs of listed sites.`, "ok");
});
$("remove").addEventListener("click", () => {
  if (!unlocked) return;
  if (!list.length) return say("rules-msg", "No domains to remove.");
  $("confirm-text").textContent = `Remove all ${plural(list.length)}? Listed sites open normally again.`;
  $("confirm").hidden = false;
});
$("confirm-no").addEventListener("click", () => { $("confirm").hidden = true; });
$("confirm-yes").addEventListener("click", async () => {
  $("confirm").hidden = true;
  if (!unlocked) return;
  await setDomains([]);
  say("rules-msg", "All domains removed.", "ok");
});
$("import").addEventListener("click", () => { if (unlocked) $("import-file").click(); });
$("import-file").addEventListener("change", async () => {
  const file = $("import-file").files[0];
  $("import-file").value = "";
  if (!file || !unlocked) return;
  if (file.size > 65536) return say("rules-msg", "The file is larger than 64 KB.", "error");
  const lines = (await file.text()).replace(/^\uFEFF/, "").split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const good = []; let bad = 0;
  for (const line of lines) { try { good.push(...parseDomains(line)); } catch { bad++; } }
  if (!unlocked) return;
  const n = await addDomains([...new Set(good)]);
  if (n < 0) return full();
  say("rules-msg", `Imported and saved ${plural(n)}` + (bad ? `, skipped ${bad} invalid ${bad === 1 ? "line" : "lines"}` : "") + ".", bad ? "error" : "ok");
});
$("export").addEventListener("click", () => {
  if (!unlocked) return;
  const url = URL.createObjectURL(new Blob([list.join("\r\n") + (list.length ? "\r\n" : "")], { type: "text/plain;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: "protect-domain-domains.txt" });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  say("rules-msg", `Exported ${plural(list.length)}.`, "ok");
});

// ---- mode ------------------------------------------------------------------------
for (const r of document.querySelectorAll("input[name=mode]")) {
  r.addEventListener("change", async () => {
    if (!unlocked || !r.checked) return;
    defaultMode = r.value;
    await persist({ mode: r.value });   // the listed domains keep the modes they have
    say("mode-msg", r.value === "block" ? "New domains will be blocked." : "New domains will be held.", "ok");
  });
}

// ---- activity ----------------------------------------------------------------------
async function renderActivity() {
  if (!unlocked) return;
  const { history = [] } = await chrome.storage.local.get("history");
  const rows = viewRows(history, { filter: $("filter").value, sort: $("sort").value, group: $("group").checked });
  const box = $("activity"), now = Date.now();
  box.textContent = "";
  if (!rows.length) {
    const e = document.createElement("div"); e.className = "empty";
    e.textContent = history.length ? "No entries match the filter." : "No listed domain has been opened yet.";
    return box.append(e);
  }
  const grouped = $("group").checked;
  for (const r of rows) {
    const el = document.createElement("div"); el.className = "entry";
    const d = document.createElement("span"); d.className = "domain"; d.textContent = r.domain;
    const b = document.createElement("span");
    const detail = document.createElement("span"); detail.className = "detail";
    const when = relTime(r.time, now) + " · " + new Date(r.time).toLocaleString();
    if (grouped) {
      b.className = "badge" + (r.pending ? " live" : r.mode === "block" ? " block" : "");
      b.textContent = r.attempts + (r.attempts === 1 ? " attempt" : " attempts");
      detail.textContent = (r.pending ? r.pending + " loading now · " : "") + "last " + when;
    } else {
      b.className = "badge" + (r.pending ? " live" : r.mode === "block" ? " block" : "");
      b.textContent = r.status;
      detail.textContent = when;
    }
    el.append(d, b, detail);
    box.append(el);
  }
}
for (const id of ["filter", "sort", "group"]) $(id).addEventListener("input", renderActivity);
$("clear").addEventListener("click", async () => {
  if (!unlocked) return;
  const { history = [] } = await chrome.storage.local.get("history");
  await chrome.storage.local.set({ history: clearEnded(history) });
});
setInterval(renderActivity, 15000); // relative times

// ---- password change -----------------------------------------------------------------
$("pw-form").addEventListener("submit", async ev => {
  ev.preventDefault();
  if (!unlocked) return;
  const cur = $("pw-cur").value, p1 = $("pw-new1").value, p2 = $("pw-new2").value;
  if (!validPassword(p1)) return say("pw-msg", "Use 8 to 128 characters for the new password.", "error");
  if (p1 !== p2) return say("pw-msg", "The new passwords do not match.", "error");
  const ok = await busy($("pw-btn"), "Checking…", async () => {
    if (!await verify(cur, "pw-msg")) return false;
    await save({ password: await makeVerifier(p1), failures: { count: 0, until: 0 } });
    return true;
  });
  $("pw-cur").value = "";
  if (ok) lock("Password updated. Unlock with the new password.");
});

// ---- start ---------------------------------------------------------------------------
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.history) renderActivity();
  if (area === "local" && changes.settings && unlocked) {
    const before = JSON.stringify([list, modes, defaultMode]);
    readSettings(changes.settings.newValue || {});
    if (JSON.stringify([list, modes, defaultMode]) !== before) {
      renderDomains();
      for (const r of document.querySelectorAll("input[name=mode]")) r.checked = r.value === defaultMode;
    }
  }
  if ((area === "local" && changes.settings) || (area === "session" && changes.status)) renderState();
});
(async () => {
  const s = await load();
  show(s.password ? "lock" : "setup");
  renderState();
})();
