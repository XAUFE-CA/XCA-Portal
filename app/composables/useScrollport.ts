import { bindElementScrollbars } from "@neoverse-ui/overlay-runtime";
import { useTemplateRef, watchPostEffect } from "vue";

export function useScrollport(name: string, orientation: "horizontal" | "vertical" = "vertical") {
  const port = useTemplateRef<HTMLElement>(name);
  watchPostEffect((onCleanup) => {
    if (port.value) onCleanup(bindElementScrollbars(port.value, orientation));
  });
  return port;
}
