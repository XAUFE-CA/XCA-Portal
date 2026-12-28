import type { VibeCatalogue } from "#shared/types/portal-documents";
import type { SiteLocale } from "~/i18n";
import type { components } from "../../../backend/api/openapi.generated";

export const authorLimit = 40;

export function authorHandle(value: string) {
  return value.length <= authorLimit && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value) ? value : "";
}

export const previewSources = ["club", "author", "other"] as const;
export type PreviewSource = (typeof previewSources)[number];

export type ProjectCategory = VibeCatalogue["categories"][number];

export interface ExhibitionProject {
  id: string;
  name: string;
  author: string;
  category: string;
  thumbnail?: string;
  thumbnailImage?: components["schemas"]["MediaImage"];
  description: string;
  repository?: string;
  tags: readonly string[];
  releaseDate?: string;
  version?: string;
  changelog?: string;
  preview?: { source: PreviewSource; url: string };
  minimum?: string;
  recommended?: string;
}

export function categoryOptions(categories: readonly ProjectCategory[], locale: SiteLocale) {
  return categories.map(({ id, labels }) => ({ value: id, label: labels[locale] }));
}

export function matchesProject(project: ExhibitionProject, term: string) {
  if (!term) return true;
  return [project.name, project.id, project.author, project.description, ...project.tags].some(
    (value) => normalizeSearch(value).includes(term),
  );
}

export function normalizeSearch(value: string): string {
  return value.trim().normalize("NFKC").toLowerCase();
}

export function parseTags(value: string): string[] {
  const labels = new Map<string, string>();
  for (const part of value.split(/[,，]/)) {
    const label = part.trim().replace(/\s+/g, " ");
    const key = normalizeSearch(label);
    if (key && !labels.has(key)) labels.set(key, label);
  }
  return [...labels.values()];
}

export function parsePreviewUrl(value: string): URL | undefined {
  try {
    const url = new URL(value.trim());
    if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password) {
      return url;
    }
  } catch {
    return;
  }
}
