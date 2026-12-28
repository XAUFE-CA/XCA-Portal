import type { ProfileCardTone } from "@neoverse-ui/vue";
import type { AvatarStyle } from "~/features/account/profile";

export const avatarTone: Record<AvatarStyle, ProfileCardTone> = {
  default: "accent",
  ocean: "info",
  forest: "success",
  amber: "warning",
  slate: "neutral",
};
