<script setup lang="ts">
import { UiButton, UiInput, UiTerminalLine } from "@neoverse-ui/vue";
import { computed, nextTick, ref, watch } from "vue";
import type { TerminalInteraction } from "../core/types";

const props = defineProps<{ interaction: TerminalInteraction; cancel: () => void }>();
const { t } = useSiteLocale();
const value = ref("");
const error = computed(() =>
  props.interaction.type === "prompt" && !value.value ? props.interaction.error : undefined,
);
const selected = ref(0);
const region = ref<HTMLElement>();
watch(
  () => props.interaction,
  async () => {
    value.value = "";
    selected.value = 0;
    await nextTick();
    region.value?.querySelector<HTMLElement>("input, button")?.focus({ preventScroll: true });
  },
  { immediate: true },
);
// A browser fill can emit change without input. Keep the field in sync across focus changes.
// 浏览器自动填充可能只触发 change，在焦点切换时也要保留填入的值。
function syncField(event: Event) {
  if (event.target instanceof HTMLInputElement) value.value = event.target.value;
}
function submit() {
  if (props.interaction.type !== "prompt") return;
  const field = region.value?.querySelector("input");
  if (!field) return;
  const answer = field.value;
  value.value = "";
  props.interaction.submit(answer);
}
function keydown(event: KeyboardEvent) {
  if (event.isComposing) return;
  if (event.key === "Escape" || (event.ctrlKey && event.key.toLowerCase() === "c")) {
    event.preventDefault();
    event.stopPropagation();
    value.value = "";
    props.cancel();
    return;
  }
  if (props.interaction.type !== "menu" || event.ctrlKey || event.altKey || event.metaKey) return;
  if (/^[1-9]$/.test(event.key) && !event.repeat) {
    const item = props.interaction.items[Number(event.key) - 1];
    if (item) {
      event.preventDefault();
      props.interaction.select(item.id);
    }
    return;
  }
  if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  const length = props.interaction.items.length;
  selected.value =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? length - 1
        : (selected.value + (event.key === "ArrowDown" ? 1 : -1) + length) % length;
  region.value
    ?.querySelectorAll<HTMLButtonElement>("button[data-menu-item]")
    [selected.value]?.focus();
}
</script>
<template>
  <section
    ref="region"
    :aria-label="interaction.type === 'menu' ? interaction.title : interaction.label"
    class="xca-terminal-interaction"
    @keydown="keydown"
    @click.stop
  >
    <form
      autocomplete="off"
      @input.capture="syncField"
      @change="syncField"
      @submit.prevent="submit"
    >
      <UiTerminalLine class="xca-terminal-interaction__title" kind="command">
        <span class="xca-terminal-interaction__marker" aria-hidden="true">?</span>
        <span v-if="interaction.type === 'menu'">{{ interaction.title }}</span>
        <label v-else for="xca-interaction-input">{{ interaction.label }}</label>
      </UiTerminalLine>
      <template v-if="interaction.type === 'menu'">
        <div class="xca-terminal-menu" role="menu" :aria-label="interaction.title">
          <UiButton
            v-for="(item, index) in interaction.items"
            :key="item.id"
            role="menuitem"
            :tabindex="selected === index ? 0 : -1"
            data-menu-item
            :class="[
              'xca-terminal-menu__item',
              { 'xca-terminal-menu__item--selected': selected === index },
            ]"
            variant="ghost"
            size="sm"
            @focus="selected = index"
            @click="interaction.type === 'menu' && interaction.select(item.id)"
          >
            <span class="xca-terminal-interaction__marker" aria-hidden="true">{{
              selected === index ? "❯" : ""
            }}</span>
            <span v-if="index < 9" class="xca-terminal-menu__key" aria-hidden="true"
              >[{{ index + 1 }}]</span
            >
            <span class="xca-terminal-menu__label">{{ item.label }}</span>
            <UiTerminalLine
              v-if="item.description"
              class="xca-terminal-menu__description"
              tone="muted"
              :text="item.description"
            />
          </UiButton>
        </div>
      </template>
      <template v-else>
        <UiTerminalLine
          v-if="interaction.description"
          id="xca-interaction-hint"
          class="xca-terminal-interaction__hint"
          tone="muted"
          :text="interaction.description"
        />
        <div class="xca-terminal-interaction__input" :data-kind="interaction.kind">
          <span class="xca-terminal-interaction__marker" aria-hidden="true">❯</span>
          <UiInput
            id="xca-interaction-input"
            class="xca-terminal-interaction__field"
            :model-value="value"
            :validation="error ? 'error' : 'none'"
            :aria-describedby="
              error
                ? 'xca-interaction-error'
                : interaction.description
                  ? 'xca-interaction-hint'
                  : undefined
            "
            :type="
              interaction.kind === 'secret'
                ? 'password'
                : interaction.kind === 'email'
                  ? 'email'
                  : 'text'
            "
            :inputmode="interaction.kind === 'otp' ? 'numeric' : undefined"
            autocapitalize="none"
            autocorrect="off"
            :spellcheck="false"
            :autocomplete="interaction.kind === 'otp' ? 'one-time-code' : 'off'"
            :pattern="interaction.kind === 'otp' ? '[0-9]{6}' : undefined"
            :required="interaction.kind !== 'text'"
          />
        </div>
        <UiTerminalLine
          v-if="error"
          id="xca-interaction-error"
          role="alert"
          tone="error"
          class="xca-terminal-interaction__hint"
          :text="error"
        />
      </template>
      <div class="xca-terminal-interaction__footer">
        <UiTerminalLine
          v-if="interaction.type === 'menu'"
          tone="muted"
          :text="t('interaction.choose')"
        />
        <UiButton v-else variant="ghost" type="submit" size="sm">
          <span aria-hidden="true">[Enter]&nbsp;</span>
          {{ interaction.submitLabel ?? t("interaction.continue") }}
        </UiButton>
        <UiButton variant="ghost" size="sm" @click="cancel()">
          <span aria-hidden="true">[Esc]&nbsp;</span>
          {{ t("interaction.cancel") }}
        </UiButton>
      </div>
    </form>
  </section>
</template>
