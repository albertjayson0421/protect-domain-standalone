// Manager page: password setup, unlock, domain list, mode, activity, password change.
import { parseDomains, MAX_DOMAINS } from "./rules.js";
import { makeVerifier, checkPassword, validPassword, lockWait, afterFailure } from "./password.js";
import { viewRows, relTime, clearEnded } from "./history.js";

const $ = id => document.getElementById(id);
const IDLE_LOCK_MS = 15 * 60 * 1000;
let unlocked = false, idleTimer = 0;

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
  const focus = { setup: "setup-pw1", lock: "unlock-pw", app: "domains" }[view];
  setTimeout(() => $(focus)?.focus(), 0);
}

// ---- header state ------------------------------------------------------------
async function renderState() {
  const s = await load();
  const { status } = await chrome.storage.session.get("status");
  const n = (s.domains || []).length, block = s.mode === "block";
  const pill = $("state");
  pill.className = "pill" + (block ? " block" : "");
  if (!s.password) pill.textContent = "Not set up";
  else if (status?.state === "policy") { pill.textContent = "Proxy controlled elsewhere: use Block mode"; pill.className = "pill warn"; }
  else if (status?.state === "unverified" || status?.state === "error") { pill.textContent = "Rules not confirmed"; pill.className = "pill warn"; }
  else pill.textContent = n ? plural(n) + (block ? " blocked" : " held") : "No domains listed";
}

// ---- lock / unlock -------------------------------------------------------------
function resetIdle() {
  clearTimeout(idleTimer);
  if (unlocked) idleTimer = setTimeout(() => lock("Locked after 15 minutes without activity."), IDLE_LOCK_MS);
}
async function enter() {
  const s = await load();
  unlocked = true;
  $("domains").value = (s.domains || []).join("\n");
  for (const r of document.querySelectorAll("input[name=mode]")) r.checked = r.value === (s.mode === "block" ? "block" : "hold");
  for (const id of ["rules-msg", "mode-msg", "pw-msg"]) say(id, "");
  $("confirm").hidden = true;
  show("app");
  renderActivity();
  resetIdle();
}
function lock(note = "") {
  unlocked = false;
  clearTimeout(idleTimer);
  $("domains").value = "";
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
  say("rules-msg", "Password set. Now list the domains and click Save rules.", "ok");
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
$("save").addEventListener("click", async () => {
  if (!unlocked) return;
  let domains;
  try { domains = parseDomains($("domains").value); } catch (e) { return say("rules-msg", e.message, "error"); }
  const s = await load();
  if (!domains.length && (s.domains || []).length) return say("rules-msg", "The list is empty. To remove every domain, use Remove saved rules.", "error");
  await save({ domains });
  $("domains").value = domains.join("\n");
  say("rules-msg", domains.length ? `Saved: ${plural(domains.length)}. Reload open tabs of listed sites.` : "Saved: no domains.", "ok");
});
$("remove").addEventListener("click", async () => {
  if (!unlocked) return;
  const n = ((await load()).domains || []).length;
  if (!n) return say("rules-msg", "No saved domains to remove.");
  $("confirm-text").textContent = `Remove all ${plural(n)}? Listed sites open normally again.`;
  $("confirm").hidden = false;
});
$("confirm-no").addEventListener("click", () => { $("confirm").hidden = true; });
$("confirm-yes").addEventListener("click", async () => {
  $("confirm").hidden = true;
  if (!unlocked) return;
  await save({ domains: [] });
  $("domains").value = "";
  say("rules-msg", "All domains removed.", "ok");
});
$("import").addEventListener("click", () => { if (unlocked) $("import-file").click(); });
$("import-file").addEventListener("change", async () => {
  const file = $("import-file").files[0];
  $("import-file").value = "";
  if (!file || !unlocked) return;
  if (file.size > 65536) return say("rules-msg", "The file is larger than 64 KB.", "error");
  const lines = (await file.text()).replace(/^\uFEFF/, "").split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (lines.length > MAX_DOMAINS) return say("rules-msg", `The file has ${lines.length} lines; at most ${MAX_DOMAINS} are allowed.`, "error");
  $("domains").value = lines.join("\n");
  say("rules-msg", `Imported ${lines.length} ${lines.length === 1 ? "line" : "lines"}. Review them, then click Save rules.`, "ok");
});
$("export").addEventListener("click", () => {
  if (!unlocked) return;
  const lines = $("domains").value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const url = URL.createObjectURL(new Blob([lines.join("\r\n") + (lines.length ? "\r\n" : "")], { type: "text/plain;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: "protect-domain-domains.txt" });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  say("rules-msg", `Exported ${lines.length} ${lines.length === 1 ? "line" : "lines"}.`, "ok");
});

// ---- mode ------------------------------------------------------------------------
for (const r of document.querySelectorAll("input[name=mode]")) {
  r.addEventListener("change", async () => {
    if (!unlocked || !r.checked) return;
    await save({ mode: r.value });
    say("mode-msg", r.value === "block" ? "Block mode on: listed sites fail at once." : "Hold mode on: listed sites keep loading.", "ok");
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
  if ((area === "local" && changes.settings) || (area === "session" && changes.status)) renderState();
});
(async () => {
  const s = await load();
  show(s.password ? "lock" : "setup");
  renderState();
})();
