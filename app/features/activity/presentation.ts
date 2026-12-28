import { isUUID } from "../../utils/uuid";
import type { ActivitySummary } from "./types";

const staticCover = /^\/(?:activities|brand)\/(?:[\w.-]+\/)*[\w.-]+$/;

export function activityCoverSource(activity?: Pick<ActivitySummary, "cover_image" | "cover_url">) {
  const image = activity?.cover_image;
  if (image) {
    if (isUUID(image.image_id) && image.url === `/api/v1/media/images/${image.image_id}`) {
      return image.url;
    }
    return;
  }
  const path = activity?.cover_url;
  if (
    path &&
    path.length <= 500 &&
    !path.includes("..") &&
    !/\/\.(?:\/|$)/.test(path) &&
    staticCover.test(path)
  ) {
    return path;
  }
}

export function speakerFallback(name: string) {
  const trimmed = name.trim();
  const masked = /^(\p{Script=Han}{1,2})\*\*$/u.exec(trimmed);
  if (masked) return masked[1];
  if (/^\p{Script=Han}{1,4}$/u.test(trimmed)) return [...trimmed].slice(-2).join("");
}
