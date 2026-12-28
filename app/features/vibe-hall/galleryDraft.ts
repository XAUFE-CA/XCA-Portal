import type { GalleryProject } from "./gallery";
import { authorHandle, authorLimit } from "./projects";

export const limits = {
  name: 60,
  author: authorLimit,
  tags: 120,
  description: 300,
  url: 2048,
  minimum: 200,
  recommended: 200,
  version: 32,
  changelog: 2000,
} as const;

export function galleryDraft(username = "", item?: GalleryProject) {
  return {
    name: item?.name ?? "",
    author: item?.author ?? authorHandle(username),
    category: item?.category ?? "",
    tags: item ? [...item.tags] : [],
    description: item?.description ?? "",
    source: item?.preview.source ?? "",
    url: item?.preview.url ?? "",
    repository: item?.repository ?? "",
    minimum: item?.minimum ?? "",
    recommended: item?.recommended ?? "",
    releaseDate: item?.releaseDate ?? "",
    version: item?.version ?? "",
    changelog: item?.changelog ?? "",
  };
}

export function revisionHistory(projects: GalleryProject[]) {
  const pending = new Set<string>();
  const replaced = new Set<string>();
  const byId = new Map<string, GalleryProject>();
  for (const item of projects) {
    const { revisionOf, status } = item;
    byId.set(item.id, item);
    if (item.replaced) replaced.add(item.id);
    if (!revisionOf) continue;
    if (status === "pending") pending.add(revisionOf);
    if (status === "approved" || status === "withdrawn") replaced.add(revisionOf);
  }
  function removable(item: GalleryProject) {
    return (
      !pending.has(item.id) &&
      !replaced.has(item.id) &&
      (item.status === "rejected" || (item.status === "withdrawn" && !!item.authorWithdrawn))
    );
  }
  function editable(item: GalleryProject) {
    return item.status === "approved"
      ? !pending.has(item.id) && !replaced.has(item.id)
      : removable(item);
  }
  function editTarget(item: GalleryProject) {
    if (item.status === "rejected" && item.revisionOf) {
      const base = byId.get(item.revisionOf);
      if (base && editable(base)) return base;
    }
    return item;
  }
  function current(draft: GalleryProject) {
    const item = byId.get(draft.id);
    return item?.status === draft.status && editable(item) && editTarget(item) === item;
  }
  return { pending, replaced, editable, removable, editTarget, current };
}
