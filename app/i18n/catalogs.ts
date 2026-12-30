import activityEn from "./activity/activity.en.json";
import activityZh from "./activity/activity.zh-CN.json";
import auditEn from "./admin/audit.en.json";
import auditZh from "./admin/audit.zh-CN.json";
import galleryEn from "./admin/gallery.en.json";
import galleryZh from "./admin/gallery.zh-CN.json";
import invitationsEn from "./admin/invitations.en.json";
import invitationsZh from "./admin/invitations.zh-CN.json";
import membersEn from "./admin/members.en.json";
import membersZh from "./admin/members.zh-CN.json";
import rolesEn from "./admin/roles.en.json";
import rolesZh from "./admin/roles.zh-CN.json";
import shellEn from "./admin/shell.en.json";
import shellZh from "./admin/shell.zh-CN.json";
import portalEn from "./locales/en.json";
import portalZh from "./locales/zh-CN.json";
import mediaEn from "./media/media.en.json";
import mediaZh from "./media/media.zh-CN.json";

export const zh = {
  ...portalZh,
  ...shellZh,
  ...membersZh,
  ...rolesZh,
  ...auditZh,
  ...galleryZh,
  ...invitationsZh,
  ...activityZh,
  ...mediaZh,
};
export const en = {
  ...portalEn,
  ...shellEn,
  ...membersEn,
  ...rolesEn,
  ...auditEn,
  ...galleryEn,
  ...invitationsEn,
  ...activityEn,
  ...mediaEn,
} satisfies Record<keyof typeof zh, string>;
