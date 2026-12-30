import { shallowRef } from "vue";
import { type OAuthProvider, opaqueHandle } from "~/features/auth/session/oauth";

type OAuthReturn = { provider: OAuthProvider; purpose: "login" | "bind" } & (
  | { error: "denied" | "unavailable" | "invalid" }
  | { handle: string }
);

function capture(): OAuthReturn | undefined {
  const { hash, origin, pathname, search } = window.location;
  const key = /^#(github|qq)(?:=|%3d|&|$)/i.exec(hash)?.[1]?.toLowerCase();
  if (key !== "github" && key !== "qq") return;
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
  const prefix = `#${key}=`;
  const value = hash.startsWith(prefix) ? hash.slice(prefix.length) : "";
  if (opaqueHandle.test(value)) return { provider: key, purpose, handle: value };
  return {
    provider: key,
    purpose,
    error: value === "denied" || value === "unavailable" ? value : "invalid",
  };
}

export default defineNuxtPlugin({
  name: "oauth-return",
  // Strip the OAuth callback handle before router history starts.
  // 在路由记录历史之前移除 OAuth 回调句柄。
  order: -59,
  setup(app) {
    const oauthReturn = shallowRef(capture());
    if (oauthReturn.value) {
      const clear = () => {
        oauthReturn.value = undefined;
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
    return { provide: { oauthReturn } };
  },
});
