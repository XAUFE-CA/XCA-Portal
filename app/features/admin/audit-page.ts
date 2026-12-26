import { computed, shallowRef } from "vue";
import { useAdminQuery } from "./query";

export function useAuditPage<T extends { next_cursor: string | null }>(
  endpoint: () => string | undefined,
  initialQuery: string,
  parse?: (raw: unknown) => T | undefined,
) {
  // Replace the filters and their cursor history together before the synchronous query watcher runs.
  // 筛选条件和游标历史一起替换，避免同步监听器用旧游标请求新结果。
  const selection = shallowRef({ query: initialQuery, cursors: [""] });
  const page = computed(() => selection.value.cursors.length);
  const result = useAdminQuery<T>(() => {
    const path = endpoint();
    if (!path) return;
    const { query, cursors } = selection.value;
    const cursor = cursors.at(-1);
    const base = query ? `${path}?${query}` : path;
    return cursor ? `${base}${query ? "&" : "?"}cursor=${encodeURIComponent(cursor)}` : base;
  }, parse);
  function apply(query: string) {
    if (query === selection.value.query && page.value === 1) {
      void result.refresh();
      return;
    }
    selection.value = { query, cursors: [""] };
  }
  function next() {
    const cursor = result.data.value?.next_cursor;
    const { query, cursors } = selection.value;
    if (cursor && !cursors.includes(cursor))
      selection.value = { query, cursors: [...cursors, cursor] };
  }
  function previous() {
    const { query, cursors } = selection.value;
    if (cursors.length > 1) selection.value = { query, cursors: cursors.slice(0, -1) };
  }
  return { ...result, page, apply, next, previous };
}
