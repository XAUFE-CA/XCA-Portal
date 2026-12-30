import { shallowRef } from "vue";
import { opaqueHandle } from "~/features/auth/session/github";

type GitHubReturn = { purpose: "login" | "bind" } & (
  | { error: "denied" | "unavailable" | "invalid" }
  | { handle: string }
);

function capture(): GitHubReturn | undefined {
  const { hash, origin, pathname, search } = window.location;
  if (!/^#github(?:=|%3d|&|$)/i.test(hash)) return;
  const target = origin + pathname + search;
  try {
    window.history.replaceState(null, "", target);
  } catch {
    window.location.replace(target);
    return;
  }
  const login = pathname === "/" && !search;
  if (!login && !(pathname === "/account" && search === "?section=security")) return;
  const purpose = login ? "login" : "bind";
  const value = hash.slice("#github=".length);
  if (hash.startsWith("#github=") && opaqueHandle.test(value)) return { purpose, handle: value };
  return { purpose, error: value === "denied" || value === "unavailable" ? value : "invalid" };
}

export default defineNuxtPlugin({
  name: "github-return",
  // A GitHub callback always creates a document. Strip its handle before router history starts.
  // GitHub 回调总会打开新文档，须在路由记录历史之前移除句柄。
  order: -59,
  setup(app) {
    const githubReturn = shallowRef(capture());
    if (githubReturn.value) {
      const clear = () => {
        githubReturn.value = undefined;
      };
      window.addEventListener("pagehide", clear, { once: true });
      app.hook("app:mounted", () => {
        const stop = useRouter().afterEach((_to, _from, failure) => {
          if (!failure) clear();
        });
        app.vueApp.onUnmount(stop);
      });
      app.vueApp.onUnmount(() => window.removeEventListener("pagehide", clear));
    }
    return { provide: { githubReturn } };
  },
});
