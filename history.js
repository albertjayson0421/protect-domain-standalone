// Activity history: page and frame loads of listed domains in this profile.
// Only the host name is kept, never paths or query strings.
export const MAX_ENTRIES = 200;

let seq = 0;
export function startEntry(list, { host, mode, time }) {
  const entry = { id: time.toString(36) + "-" + (seq++).toString(36) + "-" + Math.random().toString(36).slice(2, 6),
    domain: String(host).toLowerCase().replace(/\.$/, ""), mode: mode === "block" ? "block" : "hold", started: time, ended: 0 };
  return { list: [...list, entry].slice(-MAX_ENTRIES), entry };
}
export const endEntry = (list, id, time) => list.map(e => e.id === id && !e.ended ? { ...e, ended: time } : e);
export const endAll = (list, time) => list.map(e => e.ended ? e : { ...e, ended: time });
export const clearEnded = list => list.filter(e => !e.ended);

export function relTime(ms, now) {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 45) return "just now";
  if (s < 3600) return Math.round(s / 60) + "m ago";
  if (s < 86400) return Math.round(s / 3600) + "h ago";
  return Math.round(s / 86400) + "d ago";
}

export const statusOf = e => e.mode === "block" ? "Blocked" : e.ended ? "Held" : "Holding";

// sort: recent | domain | attempts. group: one row per domain.
export function viewRows(list, { filter = "", sort = "recent", group = false } = {}) {
  const f = filter.trim().toLowerCase();
  const items = list.filter(e => !f || e.domain.includes(f));
  if (!group) {
    const counts = {};
    for (const e of items) counts[e.domain] = (counts[e.domain] || 0) + 1;
    const rows = items.map(e => ({ domain: e.domain, status: statusOf(e), mode: e.mode, time: e.started, pending: !e.ended, attempts: counts[e.domain] }));
    if (sort === "domain") rows.sort((a, b) => a.domain.localeCompare(b.domain) || b.time - a.time);
    else if (sort === "attempts") rows.sort((a, b) => b.attempts - a.attempts || a.domain.localeCompare(b.domain) || b.time - a.time);
    else rows.sort((a, b) => b.time - a.time);
    return rows;
  }
  const by = new Map();
  for (const e of items) {
    const g = by.get(e.domain) || { domain: e.domain, attempts: 0, pending: 0, time: 0, mode: e.mode };
    g.attempts++; if (!e.ended) g.pending++;
    if (e.started >= g.time) { g.time = e.started; g.mode = e.mode; }
    by.set(e.domain, g);
  }
  const rows = [...by.values()];
  if (sort === "domain") rows.sort((a, b) => a.domain.localeCompare(b.domain));
  else if (sort === "attempts") rows.sort((a, b) => b.attempts - a.attempts || a.domain.localeCompare(b.domain));
  else rows.sort((a, b) => b.time - a.time);
  return rows;
}
