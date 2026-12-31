import type { Page } from "@playwright/test";

const categories = [
  { code: "tech_talk", name_zh: "技术分享", name_en: "Tech Talk" },
  { code: "workshop", name_zh: "工作坊", name_en: "Workshop" },
];

export function installActivityCategories(page: Page) {
  return page.route("**/api/v1/activity-categories", (route) =>
    route.fulfill({ json: { categories } }),
  );
}
