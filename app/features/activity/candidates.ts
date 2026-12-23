import type { ApiResult } from "./api";
import type { ActivityParticipantCandidatePage } from "./types";

export type ParticipantCandidateScope = "participant" | "organizer";

export interface ParticipantCandidateQuery {
  scope: ParticipantCandidateScope;
  q?: string;
  checkpointId?: string;
  cursor?: string;
  limit?: number;
}

// Keep candidate search URLs deterministic so pagination retains the exact filters.
// 保持候选人搜索 URL 参数确定一致，确保翻页沿用相同过滤条件。
export function participantCandidatesUrl(
  activityId: string,
  params: ParticipantCandidateQuery,
): string {
  const qs = new URLSearchParams({ scope: params.scope, limit: String(params.limit ?? 8) });
  if (params.q?.trim()) qs.set("q", params.q.trim());
  if (params.checkpointId) qs.set("checkpoint_id", params.checkpointId);
  if (params.cursor) qs.set("cursor", params.cursor);
  return `/api/v1/admin/activities/${encodeURIComponent(activityId)}/participant-candidates?${qs.toString()}`;
}

export async function listActivityParticipantCandidates(
  activityId: string,
  params: ParticipantCandidateQuery,
  expectedUser?: string,
  signal?: AbortSignal,
): Promise<ApiResult<ActivityParticipantCandidatePage>> {
  const headers: Record<string, string> = {};
  if (expectedUser) headers["X-XCA-Expected-User"] = expectedUser;
  try {
    const response = await fetch(participantCandidatesUrl(activityId, params), {
      headers,
      credentials: "same-origin",
      cache: "no-store",
      signal,
    });
    const body = (await response.json().catch(() => undefined)) as
      | (ActivityParticipantCandidatePage & { error?: { code?: string } })
      | undefined;
    if (response.ok && body && Array.isArray(body.candidates)) {
      return { ok: true, data: body };
    }
    return {
      ok: false,
      status: response.status,
      code: body?.error?.code ?? "service_unavailable",
    };
  } catch {
    if (signal?.aborted) return { ok: false, status: 0, code: "aborted" };
    return { ok: false, status: 0, code: "service_unavailable" };
  }
}
