import { computed, onMounted, onScopeDispose, type Ref, ref, watch } from "vue";
import type { MessageKey } from "~/i18n";
import { deferred } from "../../utils/deferred";
import { isUUID } from "../../utils/uuid";
import { getAuthClient } from "../auth/session/client";
import { requestWithTimeout } from "../auth/session/http";

const base = "/api/v1/media";
type Purpose = "gallery-thumbnail" | "activity-cover";

export class CoverUploadError extends Error {
  constructor(readonly status: number) {
    super(`Cover upload: ${status}`);
  }
}

export function coverUploadMessage(error: unknown): MessageKey {
  const status = error instanceof CoverUploadError ? error.status : 0;
  switch (status) {
    case 401:
    case 403:
      return "media.uploadDenied";
    case 409:
      return "media.uploadConflict";
    case 400:
    case 413:
    case 415:
    case 422:
      return "media.uploadInvalid";
    case 429:
      return "media.uploadLimited";
    default:
      return "media.uploadFailed";
  }
}

// A file revision belongs to one user and one destination. Losing a response never triggers another PUT.
// 选图版本绑定账户和目标。响应丢失时只查询结果，不自动重发文件。
class Transfer {
  private readonly id = crypto.randomUUID();
  private readonly life = new AbortController();
  private readonly statusURL = `${base}/uploads/${this.id}`;
  private sent = false;
  private imageId?: string;
  private resourceId?: string;
  readonly signal = this.life.signal;

  constructor(
    readonly user: string,
    readonly target?: string,
  ) {}

  private async request(url: string, file?: File) {
    return requestWithTimeout(this.signal, 15_000, async (signal) => {
      const response = await fetch(url, {
        method: file ? "PUT" : "GET",
        credentials: "same-origin",
        redirect: "error",
        cache: "no-store",
        headers: { "X-XCA-Expected-User": this.user },
        body: file,
        signal,
      });
      if (!response.ok) {
        if (response.status === 404 || (file && response.status < 500 && response.status !== 409))
          this.sent = false;
        throw new CoverUploadError(response.status);
      }
      const result: unknown = await response.json();
      signal.throwIfAborted();
      if (response.status === 202) {
        const wait = Number(response.headers.get("Retry-After"));
        if (file && wait > 0 && wait <= 5) {
          const { promise, resolve } = deferred<void>();
          const finish = () => resolve();
          const timer = setTimeout(finish, wait * 1000);
          signal.addEventListener("abort", finish, { once: true });
          await promise;
          clearTimeout(timer);
          signal.removeEventListener("abort", finish);
          signal.throwIfAborted();
        }
        throw new CoverUploadError(202);
      }
      if (
        !result ||
        typeof result !== "object" ||
        !("image_id" in result) ||
        !isUUID(result.image_id) ||
        !("state" in result)
      )
        throw new CoverUploadError(0);
      if (result.state === "bound" && "resource_id" in result && isUUID(result.resource_id)) {
        this.resourceId = result.resource_id;
      } else if (result.state !== "ready") throw new CoverUploadError(0);
      this.imageId = result.image_id;
    });
  }

  async send(purpose: Purpose, file: File) {
    if (!this.sent) {
      const path = this.target ? `${purpose}/${this.target}` : purpose;
      this.sent = true;
      try {
        await this.request(`${base}/uploads/${path}/${this.id}`, file);
      } catch (error) {
        this.signal.throwIfAborted();
        if (error instanceof CoverUploadError && error.status >= 400 && error.status < 500)
          throw error;
        await this.request(this.statusURL);
      }
    } else {
      await this.request(this.statusURL);
    }
    this.signal.throwIfAborted();
    if (this.resourceId || !this.imageId) throw new CoverUploadError(409);
    return this.imageId;
  }

  async boundResource() {
    if (this.sent && !this.resourceId) await this.request(this.statusURL);
    this.signal.throwIfAborted();
    return this.resourceId;
  }

  dispose(committed: boolean) {
    this.life.abort();
    if (!this.sent || this.resourceId || committed) return;
    // The server also expires abandoned tasks when navigation prevents delivery.
    // 离开页面导致请求未送达时，服务端仍会清理过期任务。
    void fetch(this.statusURL, {
      method: "DELETE",
      headers: { "X-XCA-Expected-User": this.user },
      credentials: "same-origin",
      redirect: "error",
      keepalive: true,
    }).catch(() => undefined);
  }
}

type Availability = "checking" | "unsupported" | "unavailable" | "enabled" | "disabled";

async function availabilityFor(purpose: Purpose, signal: AbortSignal): Promise<Availability> {
  const response = await fetch(`${base}/capabilities`, {
    cache: "no-store",
    redirect: "error",
    signal,
  });
  if (response.status === 404) return "unsupported";
  if (!response.ok) return "unavailable";
  const flags: unknown = await response.json();
  if (
    !flags ||
    typeof flags !== "object" ||
    !("gallery_thumbnail" in flags) ||
    typeof flags.gallery_thumbnail !== "boolean" ||
    !("activity_cover" in flags) ||
    typeof flags.activity_cover !== "boolean"
  )
    return "unavailable";
  const active = purpose === "gallery-thumbnail" ? flags.gallery_thumbnail : flags.activity_cover;
  return active ? "enabled" : "disabled";
}

export function useCoverUpload(purpose: Purpose, file: Ref<File | undefined>) {
  const availability = ref<Availability>("checking");
  const enabled = computed(() => availability.value === "enabled");
  const supported = computed(() => enabled.value || availability.value === "disabled");
  const checkingUpload = computed(() => availability.value === "checking");
  const uploading = ref(false);
  const life = new AbortController();
  let current: Transfer | undefined;

  onMounted(async () => {
    const active = await requestWithTimeout(life.signal, 15_000, (signal) =>
      availabilityFor(purpose, signal),
    ).catch(() => "unavailable" as const);
    if (life.signal.aborted) return;
    availability.value = active;
  });

  function release(saved: boolean) {
    current?.dispose(saved);
    current = undefined;
    uploading.value = false;
  }
  const reset = () => release(false);
  watch(file, reset, { flush: "sync" });
  onScopeDispose(() => {
    life.abort();
    reset();
  });

  async function upload(userId: string, targetActivityId?: string) {
    const selected = file.value;
    if (!selected) return;
    if (!enabled.value || uploading.value || life.signal.aborted) throw new CoverUploadError(409);
    if (
      !isUUID(userId) ||
      (targetActivityId !== undefined &&
        (purpose !== "activity-cover" || !isUUID(targetActivityId)))
    )
      throw new CoverUploadError(400);
    if (current && (current.user !== userId || current.target !== targetActivityId)) {
      reset();
      throw new CoverUploadError(403);
    }
    current ??= new Transfer(userId, targetActivityId);
    const transfer = current;
    uploading.value = true;
    try {
      const auth = getAuthClient();
      const result = await auth.coordinateSensitive(async () => {
        const session = await auth.getSession(transfer.signal);
        transfer.signal.throwIfAborted();
        if (!session.ok) throw new CoverUploadError(503);
        if (session.value?.user_id !== userId) throw new CoverUploadError(401);
        return transfer.send(purpose, selected);
      }, transfer.signal);
      transfer.signal.throwIfAborted();
      if (!result.ok) throw new CoverUploadError(503);
      return result.value;
    } finally {
      if (current === transfer) uploading.value = false;
    }
  }

  async function boundResource(userId: string) {
    if (!current) return;
    if (current.user !== userId) throw new CoverUploadError(401);
    return current.boundResource();
  }
  return {
    enabled,
    checkingUpload,
    supported,
    availability,
    uploading,
    upload,
    boundResource,
    reset,
    committed: () => release(true),
  };
}
