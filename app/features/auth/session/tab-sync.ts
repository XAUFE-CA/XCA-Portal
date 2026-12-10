const KEY = "xca-auth-invalidate-v1";

export interface TabSync {
  notify(uncertain: boolean): void;
  stop(): void;
}

export function startTabSync(
  createChannel: (() => BroadcastChannel) | undefined,
  browser: Pick<Window, "addEventListener" | "removeEventListener"> | undefined,
  storage: Pick<Storage, "setItem"> | undefined,
  reconcile: (uncertain: boolean) => void,
): TabSync {
  let channel: BroadcastChannel | undefined;
  const receiveMessage = (event: MessageEvent) => {
    const data: unknown = event.data;
    if (
      typeof data !== "object" ||
      data === null ||
      !("type" in data) ||
      data.type !== "invalidate"
    )
      return;
    reconcile("uncertain" in data && data.uncertain === true);
  };
  const receiveStorage = (event: StorageEvent) => {
    if (event.key === KEY && event.newValue) reconcile(event.newValue.startsWith("pending:"));
  };
  try {
    channel = createChannel?.();
    channel?.addEventListener("message", receiveMessage);
  } catch {
    channel = undefined;
  }
  browser?.addEventListener("storage", receiveStorage);
  return {
    notify(uncertain) {
      try {
        if (channel) {
          channel.postMessage({ type: "invalidate", uncertain });
          return;
        }
      } catch {
        // Fall through to the credential-free storage event.
        // 失败后改用不包含凭据的存储事件。
      }
      try {
        storage?.setItem(KEY, `${uncertain ? "pending" : "settled"}:${crypto.randomUUID()}`);
      } catch {
        // A tab can still refresh when it becomes visible again.
        // 标签页恢复可见时仍可刷新会话。
      }
    },
    stop() {
      browser?.removeEventListener("storage", receiveStorage);
      channel?.removeEventListener("message", receiveMessage);
      channel?.close();
    },
  };
}
