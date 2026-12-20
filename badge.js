// Toolbar badge. badgeFor() is pure and unit-tested; applyBadge() shows it.
const COLORS = {
  hold:  "#c2557f",   // domains held (rose)
  block: "#6e55d9",   // domains blocked (violet)
  idle:  "#5d5563",   // nothing listed, or not set up
  warn:  "#b4791f"    // not confirmed, or controlled elsewhere
};
const plural = n => n + " " + (n === 1 ? "domain" : "domains");

// result: an applyRules() result, or {state:"setup"} before a password exists.
export function badgeFor(result) {
  const count = Number.isFinite(result?.count) ? result.count : 0;
  const block = result?.mode === "block";
  switch (result?.state) {
    case "active":
      return { text: String(count), color: block ? COLORS.block : COLORS.hold,
        title: `Protect Domain — ${plural(count)} ${block ? "blocked" : "held"} (${block ? "Block" : "Hold"} mode)` };
    case "empty":
      return { text: "0", color: COLORS.idle, title: "Protect Domain — no domains listed. Click to manage." };
    case "unverified":
      return { text: String(count), color: COLORS.warn, title: "Protect Domain — rules saved, but Chrome did not confirm them active" };
    case "policy":
      return { text: "!", color: COLORS.warn, title: "Protect Domain — proxy settings are controlled by another extension or policy, so Hold mode cannot work. Use Block mode." };
    case "error":
      return { text: "!", color: COLORS.warn, title: "Protect Domain — the rules could not be applied. Click to open." };
    case "setup":
    default:
      return { text: "", color: COLORS.idle, title: "Protect Domain — click to set up a password and your domains" };
  }
}

export async function applyBadge(result) {
  const { text, color, title } = badgeFor(result);
  try {
    await chrome.action.setBadgeText({ text });
    await chrome.action.setBadgeBackgroundColor({ color });
    if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ color: "#ffffff" });
    await chrome.action.setTitle({ title });
  } catch { /* the action API may be briefly unavailable during startup */ }
}
