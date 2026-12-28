import { onBeforeUnmount, onMounted, shallowRef } from "vue";
import { type AuthSnapshot, getAuthClient } from "../auth/session/client";
import { type GalleryMine, GallerySession } from "./gallery";

export type GalleryAccount =
  | { state: "loading" | "guest" | "error"; session?: GallerySession; mine?: undefined }
  | { state: "ready"; session: GallerySession; mine: GalleryMine };

export function useGalleryAccount() {
  const account = shallowRef<GalleryAccount>({ state: "loading" });
  const refreshing = shallowRef(false);
  let revision = 0;
  let unsubscribe: (() => void) | undefined;
  let stop: (() => void) | undefined;

  function clear(state: "loading" | "guest" | "error") {
    ++revision;
    refreshing.value = false;
    account.value.session?.dispose();
    account.value = { state };
  }

  async function refresh() {
    const { session } = account.value;
    if (!session) {
      const auth = getAuthClient();
      if (auth.getSnapshot().needsReconciliation) {
        // An uncertain sign-out must be settled under the identity write lock.
        // 退出结果不确定时，需要先在身份写锁内核对结果。
        await auth.coordinateSensitive(() => auth.getSession());
      } else {
        await auth.revalidateSession();
      }
      return;
    }
    const attempt = ++revision;
    refreshing.value = !!account.value.mine;
    if (!account.value.mine) account.value = { state: "loading", session };
    try {
      const mine = await session.mine();
      if (attempt === revision) account.value = { state: "ready", session, mine };
    } catch (error) {
      if (attempt !== revision) return;
      if (error instanceof Error && "statusCode" in error && error.statusCode === 401) {
        clear("guest");
      } else {
        account.value = { state: "error", session };
      }
    } finally {
      if (attempt === revision) refreshing.value = false;
    }
  }

  function sessionChanged(snapshot: AuthSnapshot) {
    if (snapshot.status === "guest") return clear("guest");
    if (snapshot.status === "error") return clear("error");
    if (snapshot.status !== "authenticated" || !snapshot.identity) return clear("loading");
    if (snapshot.needsReconciliation) return clear("error");
    const { user_id: id, user } = snapshot.identity;
    if (account.value.session?.userId === id) {
      account.value.session.username = user;
      // A returning member can have lost submission or review access in another tab.
      // 返回页面时，同一账户的投稿或审核权限也可能已经失效。
      if (account.value.state === "ready") void refresh();
      return;
    }
    clear("loading");
    account.value = { state: "loading", session: new GallerySession(id, user) };
    void refresh();
  }

  onMounted(() => {
    const auth = getAuthClient();
    unsubscribe = auth.subscribe(sessionChanged);
    stop = auth.start();
    sessionChanged(auth.getSnapshot());
  });
  onBeforeUnmount(() => {
    unsubscribe?.();
    stop?.();
    clear("loading");
  });
  return { account, refreshing, refresh };
}
