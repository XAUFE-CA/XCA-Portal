const SESSION_KEY = "xca-intro-session";
const LEGACY_KEY = "xca-intro-seen";
let entryResolved = false;
let entryIsHome = false;
let homeIntroClaimed = false;

// Records the document as the session entry; only a home entry keeps the full intro.
// 将本次文档加载记为会话入口。只有从首页进入才保留完整入场。
export function markSessionEntry(pathname: string): void {
  if (entryResolved) return;
  entryResolved = true;
  let first = true;
  try {
    first = sessionStorage.getItem(SESSION_KEY) !== "1";
    sessionStorage.setItem(SESSION_KEY, "1");
    // The previous permanent visit record is superseded by the session entry.
    // 先前的永久访问记录由按会话的入口记录取代。
    localStorage.removeItem(LEGACY_KEY);
  } catch {
    // Unavailable storage keeps the decision for this document only.
    // 存储不可用时的判定只在本文档内有效。
  }
  entryIsHome = first && pathname === "/";
}

// Grants the full intro to the session's home entry, once per document.
// 完整入场只授予会话的首页入口，每个文档仅一次。
export function claimHomeIntro(): boolean {
  if (homeIntroClaimed) return false;
  homeIntroClaimed = true;
  // On a slow device the presentation can mount before the client plugin records the entry,
  // and waiting for it would silently downgrade the first visit to the brief entry.
  // 在慢速设备上，展示层可能先于客户端插件记录入口而挂载；等它就会把首次访问静默降级为短入场。
  if (!entryResolved && typeof window !== "undefined") markSessionEntry(window.location.pathname);
  return entryIsHome;
}
