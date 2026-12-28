import { onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import type { MessageKey } from "../../i18n";
import { type AuthSnapshot, getAuthClient } from "../auth/session/client";
import type { ApiResult } from "./api";
import { activityErrorKey } from "./types";

export function useActivityQuery<T>(read: (signal: AbortSignal) => Promise<ApiResult<T>>) {
  const data = shallowRef<T>();
  const failure = ref<MessageKey>();
  const loading = ref(true);
  let request: AbortController | undefined;

  function clear() {
    request?.abort();
    request = undefined;
    data.value = undefined;
    loading.value = false;
    failure.value = "activity.unavailable";
  }

  async function refresh() {
    request?.abort();
    request = new AbortController();
    const { signal } = request;
    if (!data.value) loading.value = true;
    failure.value = undefined;
    const result = await read(AbortSignal.any([signal, AbortSignal.timeout(12_000)]));
    if (signal.aborted) return;
    request = undefined;
    loading.value = false;
    if (result.ok) data.value = result.data;
    else {
      data.value = undefined;
      failure.value = result.status === 404 ? "activity.notFound" : activityErrorKey(result.code);
    }
  }

  function reload() {
    loading.value = true;
    return refresh();
  }

  onBeforeUnmount(() => request?.abort());
  return { data, failure, loading, clear, refresh, reload };
}

interface PublicQuery {
  clear(): void;
  refresh(): Promise<void>;
  reload(): Promise<void>;
}

export function useActivityViewer(reset: () => void, query?: PublicQuery) {
  const actor = ref<string>();
  const auth = getAuthClient();
  let unsubscribe: (() => void) | undefined;
  let stop: (() => void) | undefined;
  let timer: number | undefined;
  let initialized = false;
  let disposed = false;

  function foreground() {
    if (document.visibilityState === "visible") void query?.refresh();
  }

  function reconcile(snapshot: AuthSnapshot) {
    const next = snapshot.status === "authenticated" ? snapshot.identity?.user_id : undefined;
    const pending = query && (snapshot.needsReconciliation || snapshot.status === "checking");
    const settled = !query || (!pending && snapshot.status !== "error");
    window.clearInterval(timer);
    // A failed session probe does not mean the activity endpoint received a guest cookie.
    // 会话查询失败时，活动接口仍可能收到有效的登录凭据。
    if (query && !pending && (next || snapshot.status === "error")) {
      timer = window.setInterval(foreground, 30_000);
    }

    // A stable account ID says nothing about current membership.
    // 账户编号不变不代表成员资格仍然有效。
    if (initialized && settled && next === actor.value) {
      if (next) foreground();
      return;
    }
    initialized = settled;
    actor.value = pending ? undefined : next;
    reset();
    query?.clear();
    if (!pending) void query?.reload();
  }

  function restore(event: PageTransitionEvent) {
    if (event.persisted) void auth.revalidateSession();
  }

  onMounted(async () => {
    stop = auth.start();
    await auth.revalidateSession();
    if (disposed) return;
    unsubscribe = auth.subscribe(reconcile);
    reconcile(auth.getSnapshot());
    if (query) window.addEventListener("pageshow", restore);
  });
  onBeforeUnmount(() => {
    disposed = true;
    window.clearInterval(timer);
    if (query) window.removeEventListener("pageshow", restore);
    unsubscribe?.();
    stop?.();
  });
  return actor;
}
