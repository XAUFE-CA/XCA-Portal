<script setup lang="ts">
import { UiButton, UiInput, UiTerminalLine } from "@neoverse-ui/vue";
import { computed, ref, watch } from "vue";
import type { TerminalInteraction } from "../core/types";

const props = defineProps<{
  interaction: TerminalInteraction;
  pending: boolean;
  cancel: () => void;
}>();
const { t } = useSiteLocale();
const value = ref("");
const error = computed(() =>
  props.interaction.type === "prompt" && !props.pending && !value.value
    ? props.interaction.error
    : undefined,
);
const selected = ref(0);
const region = ref<HTMLElement>();
watch(
  () => props.interaction,
  () => {
    value.value = "";
    selected.value = 0;
  },
);
function submit() {
  if (props.pending || props.interaction.type !== "prompt") return;
  const answer = value.value;
  value.value = "";
  props.interaction.submit(answer);
}
function keydown(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key === "Enter" && event.repeat) event.preventDefault();
  if (event.key !== "Escape" && !(event.ctrlKey && event.key.toLowerCase() === "c")) return;
  event.preventDefault();
  event.stopPropagation();
  value.value = "";
  props.cancel();
}
function menuKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
  if (props.interaction.type !== "menu") return;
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
  >
    <form autocomplete="off" @submit.prevent="submit">
      <UiTerminalLine class="xca-terminal-interaction__title" kind="command">
        <span v-if="interaction.type === 'menu'">{{ interaction.title }}</span>
        <label v-else for="xca-interaction-input">{{ interaction.label }}</label>
      </UiTerminalLine>
      <template v-if="interaction.type === 'menu'">
        <div
          class="xca-terminal-menu"
          role="menu"
          :aria-label="interaction.title"
          @keydown="menuKeydown"
        >
          <UiButton
            v-for="(item, index) in interaction.items"
            :key="item.id"
            role="menuitem"
            :tabindex="selected === index ? 0 : -1"
            data-menu-item
            class="xca-terminal-menu__item"
            :aria-keyshortcuts="index < 9 ? String(index + 1) : undefined"
            variant="ghost"
            size="sm"
            @focus="selected = index"
            @click="interaction.type === 'menu' && interaction.select(item.id)"
          >
            <span class="xca-terminal-menu__cursor" aria-hidden="true">❯</span>
            <img
              v-if="item.id === 'qq'"
              src="/brand/qq-login.png"
              width="16"
              height="16"
              alt=""
              aria-hidden="true"
            >
            <span class="xca-terminal-menu__label">{{ item.label }}</span>
            <UiTerminalLine
              v-if="item.description"
              class="xca-terminal-menu__description"
              tone="muted"
              :text="item.description"
            />
            <template v-if="index < 9" #trailing>
              <kbd aria-hidden="true">{{ index + 1 }}</kbd>
            </template>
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
          <UiInput
            id="xca-interaction-input"
            v-model="value"
            :readonly="pending"
            :aria-busy="pending"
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
      <div class="xca-terminal-interaction__footer" data-neoverse-locale-group>
        <UiTerminalLine
          v-if="interaction.type === 'menu'"
          data-neoverse-layout-static
          tone="muted"
          :text="t('interaction.choose')"
        />
        <UiButton v-else variant="secondary" type="submit" size="sm" :loading="pending">
          {{ interaction.submitLabel ?? t("interaction.continue") }}
          <template #trailing><kbd aria-hidden="true">Enter</kbd></template>
        </UiButton>
        <UiButton variant="ghost" size="sm" @click="cancel()">
          {{ t("interaction.cancel") }}
          <template #trailing><kbd aria-hidden="true">Esc</kbd></template>
        </UiButton>
      </div>
    </form>
  </section>
</template>
