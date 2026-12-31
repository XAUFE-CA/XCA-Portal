import { getAuthClient } from "../auth/session/client";
import { type ApiResult, getAdminActivity, listAdminActivities, saveAdminActivity } from "./api";
import type { ActivityDetail, ActivityInput } from "./types";

export async function writeActivity(
  input: ActivityInput,
  edit: ActivityDetail | undefined,
  owner: string,
  lifetime: AbortSignal,
): Promise<ApiResult<ActivityDetail>> {
  const auth = getAuthClient();
  const result = await auth
    .coordinateSensitive(async (): Promise<ApiResult<ActivityDetail>> => {
      const session = await auth.getSession(lifetime);
      lifetime.throwIfAborted();
      if (!session.ok) return { ok: false, status: 0, code: "session_unavailable" };
      if (session.value?.user_id !== owner) {
        return { ok: false, status: 401, code: "authentication_required" };
      }
      const signal = AbortSignal.any([lifetime, AbortSignal.timeout(15_000)]);
      return saveAdminActivity(input, owner, signal, edit);
    }, lifetime)
    .catch((error: unknown) => {
      if (!lifetime.aborted) throw error;
    });
  return result?.ok ? result.value : { ok: false, status: 0, code: "session_unavailable" };
}

export function unknownSave(result: { status: number; code: string }) {
  return (
    result.code !== "session_unavailable" &&
    (result.status < 400 || result.status === 408 || result.status >= 500)
  );
}

function matchesField(input: ActivityInput, detail: ActivityDetail, key: keyof ActivityInput) {
  if (key === "cover_change" || key === "cover_url") return true;
  if (key === "starts_at" || key === "ends_at")
    return Date.parse(input[key]) === Date.parse(detail[key]);
  if (Array.isArray(input[key])) return JSON.stringify(input[key]) === JSON.stringify(detail[key]);
  return (input[key] ?? null) === (detail[key] ?? null);
}

export function matchesActivitySave(
  input: ActivityInput,
  detail: ActivityDetail,
  edit?: ActivityDetail,
) {
  if (edit && (detail.id !== edit.id || detail.version <= edit.version)) return false;
  if (input.cover_change?.action === "set") {
    return detail.cover_image?.image_id === input.cover_change.image_id;
  }
  if (input.cover_change?.action === "remove" && (detail.cover_url || detail.cover_image))
    return false;
  for (const key of Object.keys(input) as (keyof ActivityInput)[]) {
    if (!matchesField(input, detail, key)) return false;
  }
  return true;
}

// A lost response can hide a committed write, including after the creation dialog remounts.
// 保存响应丢失时写入可能已提交，重新打开新建弹窗后也要先核对。
export async function readActivitySave(
  input: ActivityInput,
  edit: ActivityDetail | undefined,
  owner: string,
  lifetime: AbortSignal,
  boundId?: string,
) {
  const signal = AbortSignal.any([lifetime, AbortSignal.timeout(15_000)]);
  let id = edit?.id ?? boundId;
  if (!id) {
    const list = await listAdminActivities(owner, undefined, signal);
    if (!list.ok) return list;
    id = list.data.find((item) => item.slug === input.slug)?.id;
  }
  if (!id) return;
  const result = await getAdminActivity(id, owner, signal);
  if (!result.ok || matchesActivitySave(input, result.data, edit)) return result;
}
