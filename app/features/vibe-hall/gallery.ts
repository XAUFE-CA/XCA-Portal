import type { components } from "../../../backend/api/openapi.generated";
import { getAuthClient } from "../auth/session/client";
import { authorHandle } from "./projects";

type Schemas = components["schemas"];
export type GalleryProject = Schemas["GalleryProject"];
export type GalleryMine = Schemas["GalleryMine"];
export type Decision = Schemas["GalleryReview"]["decision"];
export type AuthorDecision = Extract<
  Decision,
  "author_withdrawn" | "trash" | "restore" | "purge" | "cancel_submission"
>;

const base = "/api/v1/gallery";

export async function galleryProjects(signal?: AbortSignal) {
  const projects = await $fetch<GalleryProject[]>(`${base}/projects`, { retry: 0, signal });
  // Keep legacy names out of both the catalogue and its search index.
  // 展示和搜索都只使用符合规则的署名。
  for (const project of projects) project.author = authorHandle(project.author);
  return projects;
}

export class GallerySession {
  private readonly life = new AbortController();
  readonly signal = this.life.signal;

  constructor(
    readonly userId: string,
    public username: string,
  ) {}

  dispose() {
    this.life.abort();
  }

  mine() {
    return $fetch<GalleryMine>(`${base}/mine`, { retry: 0, signal: this.signal });
  }

  pending() {
    return $fetch<GalleryProject[]>(`${base}/reviews`, { retry: 0, signal: this.signal });
  }

  submit(submission: Schemas["GallerySubmission"]) {
    return this.write("projects", submission);
  }

  authorAction(projectId: string, decision: AuthorDecision, confirmationName?: string) {
    return this.write("reviews", { projectId, decision, confirmationName });
  }

  review(projectId: string, decision: Decision, reason: string) {
    return this.write("reviews", {
      projectId,
      decision,
      reason,
    } satisfies Schemas["GalleryReview"]);
  }

  // A peer can change the cookie before its session notification arrives.
  // 其他标签页可能在会话通知到达前就已切换账户。
  private async write(
    path: "projects" | "reviews",
    body: Schemas["GallerySubmission"] | Schemas["GalleryReview"],
  ) {
    const auth = getAuthClient();
    const result = await auth.coordinateSensitive(async () => {
      const session = await auth.getSession(this.signal);
      this.signal.throwIfAborted();
      if (!session.ok || session.value?.user_id !== this.userId)
        throw new Error("Gallery account changed");
      await $fetch(`${base}/${path}`, {
        method: "POST",
        headers: { "X-XCA-Expected-User": this.userId },
        retry: 0,
        body,
        signal: this.signal,
        timeout: 15_000,
      });
    }, this.signal);
    if (!result.ok) throw new Error(result.code);
  }
}
