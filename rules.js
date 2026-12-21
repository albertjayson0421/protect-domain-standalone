// Domain rules of the standalone extension: parsing, the modes and applying
// them to Chrome. Each listed domain has its own mode:
//  hold:  a PAC script sends listed domains through a chain of addresses that
//         never answer, so the page keeps loading until Chrome gives up on
//         every one of them (about 30 s each), then shows a connection error.
//  block: a declarativeNetRequest rule blocks listed domains at once.
//  none:  the domain stays in the list but opens normally.

export const MAX_DOMAINS = 100;
export const MODES = ["hold", "block"];                 // default mode of new domains
export const DOMAIN_MODES = ["hold", "block", "none"];  // mode of one domain

// RFC 5737 documentation ranges (TEST-NET-1/2/3): never assigned to a real
// host, so a connection there is dropped or left unanswered. Port 9 (discard).
const NETS = ["192.0.2.", "198.51.100.", "203.0.113."];
export const HOLD_HOPS = 20;
export const HOLD_CHAIN = Array.from({ length: HOLD_HOPS },
  (_, i) => "PROXY " + NETS[i % 3] + (1 + Math.floor(i / 3)) + ":9").join("; ");
const MARKER = "// ProtectDomainStandalone domains: ";

export const RESOURCE_TYPES = ["main_frame", "sub_frame", "stylesheet", "script", "image", "font", "object",
  "xmlhttprequest", "ping", "csp_report", "media", "websocket", "webtransport", "webbundle", "other"];
export const BLOCK_RULE_ID = 1;

// One domain per line; http(s)://, paths, ports and duplicates are dropped.
// Internationalized names come back in punycode (the URL parser converts them).
export function parseDomains(text) {
  const lines = String(text).split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (lines.length > MAX_DOMAINS) throw new Error("Enter at most " + MAX_DOMAINS + " domains.");
  const hosts = lines.map(line => {
    let url;
    try {
      if (/\s/.test(line)) throw new Error();
      url = new URL(/^https?:\/\//i.test(line) ? line : "https://" + line);
    } catch {
      throw new Error("Invalid domain: " + line);
    }
    const host = url.hostname.toLowerCase().replace(/\.$/, "");
    if (url.username || url.password ||
        host.length > 253 || !host.includes(".") ||
        !host.split(".").every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
        /^\d+(?:\.\d+){3}$/.test(host) ||
        host === "localhost" || host.endsWith(".localhost")) {
      throw new Error("Enter an internet domain, not an IP address or local hostname: " + line);
    }
    return host;
  });
  return [...new Set(hosts)];
}

// The listed domain covering host (itself or a parent), or undefined.
export function matchDomain(host, domains) {
  host = String(host).toLowerCase().replace(/\.$/, "");
  return domains.find(d => host === d || host.endsWith("." + d));
}

// The mode of one listed domain: its own setting, else the default mode
// (lists saved before per-domain modes existed have only the default).
export function modeOf(settings, domain) {
  const own = settings?.modes?.[domain];
  return DOMAIN_MODES.includes(own) ? own : settings?.mode === "block" ? "block" : "hold";
}

// The listed domains by mode: {hold: [...], block: [...], none: [...]}.
export function splitModes(settings) {
  const out = { hold: [], block: [], none: [] };
  for (const d of Array.isArray(settings?.domains) ? settings.domains : []) out[modeOf(settings, d)].push(d);
  return out;
}

// What happens to a host: "block", "hold" or undefined (opens normally).
// When listed domains overlap (a domain and its subdomain), block wins over
// hold and hold over none, which is how Chrome applies the two rule kinds.
export function hostMode(host, settings) {
  const { hold, block } = splitModes(settings);
  return matchDomain(host, block) ? "block" : matchDomain(host, hold) ? "hold" : undefined;
}

export function holdPac(domains) {
  // Inputs are normalized and serialised as JSON; no executable user input.
  const list = JSON.stringify(domains);
  return MARKER + list + "\n" +
    "function FindProxyForURL(url, host) {\n" +
    "  var domains = " + list + ";\n" +
    "  host = host.toLowerCase().replace(/\\.$/, '');\n" +
    "  for (var i = 0; i < domains.length; i++) {\n" +
    "    var d = domains[i];\n" +
    "    if (host === d || host.slice(-(d.length + 1)) === '.' + d) {\n" +
    '      return "' + HOLD_CHAIN + '";\n' +
    "    }\n" +
    "  }\n" +
    '  return "DIRECT";\n' +
    "}\n";
}

// The domains of a proxy setting made by holdPac, or null when it is another setting.
export function readHoldPac(config) {
  const data = config?.pacScript?.data;
  if (config?.mode !== "pac_script" || typeof data !== "string" || !data.startsWith(MARKER)) return null;
  const parsed = JSON.parse(data.split("\n")[0].slice(MARKER.length));
  if (!Array.isArray(parsed) || !parsed.every(x => typeof x === "string")) throw new Error("Invalid saved rules.");
  const domains = parseDomains(parsed.join("\n"));
  if (data !== holdPac(domains) || config.pacScript.mandatory !== true) throw new Error("Proxy setting differs from the saved rules.");
  return domains;
}

export function blockRules(domains) {
  return domains.length ? [{ id: BLOCK_RULE_ID, priority: 1, action: { type: "block" },
    condition: { requestDomains: [...domains], resourceTypes: [...RESOURCE_TYPES] } }] : [];
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Makes Chrome match the saved settings. Returns the state for the badge:
// active, empty, policy (another extension or a policy controls the proxy)
// or unverified (Chrome did not confirm the hold rules).
export async function applyRules(settings, api = chrome) {
  const { hold, block } = splitModes(settings);
  const count = hold.length + block.length;   // domains in force; "none" ones are not counted
  const mode = hold.length ? "hold" : "block";
  const result = (state) => ({ state, count, mode, hold: hold.length, block: block.length });

  // Blocked domains: one dynamic rule; removed when there are none.
  const old = await api.declarativeNetRequest.getDynamicRules();
  const wanted = blockRules(block);
  await api.declarativeNetRequest.updateDynamicRules({ removeRuleIds: old.map(r => r.id), addRules: wanted });

  // Held domains: the PAC script, in normal windows and, when the extension is
  // allowed there, in incognito windows. Released when no domain is held.
  const scopes = [["regular", false]];
  try { if (await api.extension?.isAllowedIncognitoAccess?.()) scopes.push(["incognito_persistent", true]); } catch { /* not available */ }
  let state = "active";
  for (const [scope, incognito] of scopes) {
    const proxy = api.proxy.settings;
    const current = await proxy.get({ incognito });
    const owned = current.levelOfControl === "controlled_by_this_extension";
    if (!hold.length) {
      if (owned) await proxy.clear({ scope });
      continue;
    }
    if (!owned && current.levelOfControl !== "controllable_by_this_extension") { state = "policy"; continue; }
    if (owned) {
      try { if (same(readHoldPac(current.value), hold)) continue; } catch { /* reapply below */ }
    }
    await proxy.set({ value: { mode: "pac_script", pacScript: { data: holdPac(hold), mandatory: true } }, scope });
    const actual = await proxy.get({ incognito });
    let ok = false;
    try { ok = actual.levelOfControl === "controlled_by_this_extension" && same(readHoldPac(actual.value), hold); } catch { /* not ours */ }
    if (!ok && state === "active") state = "unverified";
  }
  return result(count ? state : "empty");
}
