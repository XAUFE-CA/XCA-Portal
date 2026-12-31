<script setup lang="ts">
import { UiAction, UiButton, UiField, UiInput, UiNotice, UiSurface } from "@neoverse-ui/vue";
import { computed, nextTick, reactive, ref, shallowRef, useId, useTemplateRef, watch } from "vue";
import { NuxtLink } from "#components";
import { SITE } from "~/config/site";
import { accountLink } from "~/features/account/sections";
import { ContextMenuHost, useCoverMenu } from "~/features/context-menu";
import CoverPicker from "~/features/media/CoverPicker.vue";
import CoverPickerSkeleton from "~/features/media/CoverPickerSkeleton.vue";
import { coverUploadMessage, useCoverUpload } from "~/features/media/useCoverUpload";
import type { MessageKey } from "~/i18n";
import type { GalleryProject, GallerySession } from "./gallery";
import { galleryDraft, limits, revisionHistory } from "./galleryDraft";
import ProjectField from "./ProjectField.vue";
import ProjectTags from "./ProjectTags.vue";
import {
  authorHandle,
  categoryOptions,
  type ProjectCategory,
  parsePreviewUrl,
  parseTags,
  previewSources,
} from "./projects";
import type { GalleryAccount } from "./useGalleryAccount";
import VibeSubmitPreview from "./VibeSubmitPreview.vue";

const props = defineProps<{
  categories: readonly ProjectCategory[];
  account: GalleryAccount;
  editId?: string;
}>();
const emit = defineEmits<{ refresh: [] }>();
const { locale, t } = useSiteLocale();
const router = useRouter();
const submissions = accountLink("submissions");
const menu = useCoverMenu("gallery");
const mine = computed(() => props.account.mine);
const canSubmit = computed(() => mine.value?.member);
let requestId = "";
let lastContent = "";
const form = reactive(galleryDraft(props.account.session?.username));
const editing = shallowRef<GalleryProject>();
const picker = useTemplateRef<InstanceType<typeof CoverPicker>>("picker");
const history = computed(() => revisionHistory(mine.value?.projects ?? []));
const stale = computed(() => editing.value && !history.value.current(editing.value));
const revision = computed(() => (editing.value?.status === "rejected" ? undefined : editing.value));
const original = computed(() => (revision.value?.authorWithdrawn ? undefined : revision.value));
const editHint = computed(() => {
  if (stale.value) return "vibe.stale";
  if (!revision.value) return "vibe.newSubmission";
  return original.value ? "vibe.editing" : "vibe.restoring";
});
const tagsId = useId();
const tagDraft = ref("");
const previewId = useId();
const tagField = useTemplateRef<HTMLDivElement>("tagField");
const cover = shallowRef<File>();
const coverUrl = ref<string>();
const coverBlocked = ref(false);
const coverProcessing = ref(false);
const { enabled, checkingUpload, uploading, upload, boundResource, committed } = useCoverUpload(
  "gallery-thumbnail",
  cover,
);
const saving = ref(false);
const saved = ref(false);
const receipt = useTemplateRef<HTMLElement>("receipt");
const saveError = ref<MessageKey>();
const blocked = computed(
  () => !canSubmit.value || saving.value || saved.value || coverBlocked.value || stale.value,
);
watch(cover, () => {
  saveError.value = undefined;
});

const options = computed(() => categoryOptions(props.categories, locale.value));
const categoryLabel = computed(
  () => options.value.find(({ value }) => value === form.category)?.label,
);
const sourceOptions = computed(() =>
  previewSources.map((value) => ({ value, label: t(`vibe.previewSource.${value}`) })),
);
const source = computed(() => previewSources.find((value) => value === form.source));
const url = computed(() => parsePreviewUrl(form.url));
const repository = computed(() => parsePreviewUrl(form.repository));
const project = computed(() => ({
  name: form.name.trim(),
  repository: repository.value?.href,
  author: authorHandle(form.author.trim()),
  category: form.category,
  tags: [...form.tags],
  description: form.description.trim(),
  releaseDate: form.releaseDate,
  version: form.version.trim(),
  changelog: form.changelog.trim(),
  minimum: form.minimum.trim(),
  recommended: form.recommended.trim(),
  preview: source.value && url.value ? { source: source.value, url: url.value.href } : undefined,
}));
const previewProject = computed(() => ({
  ...project.value,
  thumbnail: coverUrl.value ?? original.value?.thumbnail,
  thumbnailImage: coverUrl.value ? undefined : original.value?.thumbnailImage,
}));
const fieldErrors = computed(
  () =>
    ({
      repository:
        form.repository.trim() && (!repository.value || repository.value.href.length > limits.url)
          ? "vibe.invalidRepository"
          : undefined,
      tags:
        form.tags.length > 30 || form.tags.some((tag) => [...tag].length > 120)
          ? "vibe.tooManyTags"
          : undefined,
      name: !project.value.name ? "vibe.requiredField" : undefined,
      author: !project.value.author ? "vibe.invalidAuthor" : undefined,
      category: !categoryLabel.value ? "vibe.selectCategory" : undefined,
      description: !project.value.description ? "vibe.requiredField" : undefined,
      source: !source.value ? "vibe.selectSource" : undefined,
      url: !url.value || url.value.href.length > limits.url ? "vibe.invalidPreviewUrl" : undefined,
      releaseDate: !project.value.releaseDate ? "vibe.selectDate" : undefined,
      version: !project.value.version ? "vibe.requiredField" : undefined,
    }) as const,
);
type RequiredField = keyof typeof fieldErrors.value;
const invalidField = ref<RequiredField>();

function clearCover() {
  picker.value?.clear();
  cover.value = undefined;
  coverUrl.value = undefined;
  coverBlocked.value = false;
  coverProcessing.value = false;
  saveError.value = undefined;
}

function resetDraft(item?: GalleryProject) {
  clearCover();
  invalidField.value = undefined;
  tagDraft.value = "";
  saved.value = false;
  lastContent = "";
  editing.value = item;
  Object.assign(form, galleryDraft(props.account.session?.username, item));
}

watch(
  canSubmit,
  (member) => {
    if (member && props.editId !== undefined) {
      const item = mine.value?.projects.find(({ id }) => id === props.editId);
      if (item && history.value.current(item)) resetDraft(item);
    } else if (member === false) {
      if (editing.value || saved.value) resetDraft();
      else clearCover();
    }
  },
  { immediate: true },
);

async function startNew() {
  if (props.editId !== undefined) await router.replace(SITE.routes.vibeSubmit);
  else saved.value = false;
  await nextTick();
  document.querySelector<HTMLElement>('[data-vibe-field="name"]')?.focus();
}

function addTags() {
  if (!tagDraft.value.trim()) return;
  form.tags = parseTags([...form.tags, tagDraft.value].join(","));
  tagDraft.value = "";
}

function addTagsOnEnter(event: KeyboardEvent) {
  if (event.isComposing) return;
  event.preventDefault();
  addTags();
}

function removeTag(tag: string) {
  document.getElementById(tagsId)?.focus();
  form.tags = form.tags.filter((value) => value !== tag);
}

function warningFor(field: RequiredField) {
  const key = invalidField.value === field ? fieldErrors.value[field] : undefined;
  return key ? t(key) : undefined;
}

async function submitToGallery(session: GallerySession) {
  const { preview, category } = project.value;
  if (
    !preview ||
    (category !== "web" && category !== "tools" && category !== "ai" && category !== "creative")
  )
    throw new Error("Invalid project");
  const content = { ...project.value, category, preview } as const;
  const revisionOf = revision.value?.id;
  let thumbnailImageId: string | undefined;
  try {
    thumbnailImageId = await upload(session.userId);
  } catch (error) {
    saveError.value = coverUploadMessage(error);
    return false;
  }
  if (session.signal.aborted || !canSubmit.value || stale.value) return false;
  const submission = { project: content, thumbnailImageId, revisionOf };
  const serialized = JSON.stringify(submission);
  if (lastContent !== serialized) {
    requestId = crypto.randomUUID();
    lastContent = serialized;
  }
  try {
    await session.submit({ requestId, ...submission });
  } catch (error) {
    if (session.signal.aborted || !canSubmit.value) return false;
    if (!thumbnailImageId) throw error;
    // Only this attempt can bind this upload, even if the response was lost.
    // 同一张已上传的封面只能绑定一次，响应丢失时可据此核对投稿结果。
    try {
      if (!(await boundResource(session.userId))) saveError.value = "vibe.saveFailed";
    } catch {
      saveError.value = "vibe.saveUnknown";
    }
    if (saveError.value) return false;
  }
  if (session.signal.aborted) return false;
  committed();
  resetDraft();
  return true;
}

async function submit(event: SubmitEvent) {
  if (blocked.value) return;
  saveError.value = undefined;
  addTags();
  const errors = fieldErrors.value;
  const field = (Object.keys(errors) as RequiredField[]).find((key) => errors[key]);
  invalidField.value = field;
  if (field) {
    const formElement = event.currentTarget;
    await nextTick();
    if (formElement instanceof HTMLFormElement) {
      formElement.querySelector<HTMLElement>(`[data-vibe-field="${field}"]`)?.focus();
    }
    return;
  }
  const session = props.account.session;
  saving.value = true;
  try {
    if (session) saved.value = await submitToGallery(session);
  } catch {
    saveError.value = "vibe.saveFailed";
  } finally {
    saving.value = false;
  }
  if (saved.value) {
    await nextTick();
    receipt.value?.focus({ preventScroll: true });
    receipt.value?.scrollIntoView({ block: "center", behavior: "instant" });
  } else if (session && !session.signal.aborted) emit("refresh");
}
</script>

<template>
  <div :ref="menu.regionRef">
    <ContextMenuHost :menu="menu" />
    <UiNotice v-if="saved" variant="success" role="status">
      <div ref="receipt" class="vibe-submission__receipt" tabindex="-1" data-neoverse-locale-group>
        <span>{{ t("vibe.received") }}</span>
        <UiAction :as="NuxtLink" :to="submissions" variant="secondary" replace>
          {{ t("vibe.viewMine") }}
        </UiAction>
        <UiButton variant="ghost" @click="startNew">{{ t("vibe.submitAnother") }}</UiButton>
      </div>
    </UiNotice>
    <UiNotice v-else-if="account.state === 'guest'">
      {{ t("vibe.loginHint") }}
      <UiAction :as="NuxtLink" :to="SITE.routes.home" variant="ghost" size="sm">
        {{ t("nav.home") }}
      </UiAction>
    </UiNotice>
    <UiNotice v-else-if="account.state === 'error'" variant="warning" role="alert">
      {{ t("vibe.accountError") }}
      <UiButton variant="ghost" size="sm" @click="emit('refresh')">{{ t("vibe.retry") }}</UiButton>
    </UiNotice>
    <UiNotice v-else-if="!canSubmit">{{ t("vibe.membersOnly") }}</UiNotice>
    <UiNotice v-else-if="editId !== undefined && !editing" variant="warning" role="alert">
      {{ t("vibe.editUnavailable") }}
      <UiAction :as="NuxtLink" :to="submissions" variant="ghost" size="sm" replace>
        {{ t("vibe.backToMine") }}
      </UiAction>
    </UiNotice>
    <div v-else class="vibe-submission__layout">
      <UiSurface
        as="form"
        surface="auto"
        class="vibe-submission__form"
        :aria-label="t('vibe.projectInformation')"
        novalidate
        @submit.prevent="submit"
      >
        <section class="vibe-submission__section" :inert="saving">
          <h2>{{ t("vibe.projectInformation") }}</h2>
          <UiNotice v-if="editing" :variant="stale ? 'warning' : 'info'">
            {{ t(editHint, { name: editing.name }) }}
            <UiAction :as="NuxtLink" :to="submissions" variant="ghost" size="sm" replace>
              {{ t("vibe.cancelEdit") }}
            </UiAction>
          </UiNotice>
          <div class="vibe-submission__row vibe-submission__identity">
            <ProjectField
              v-model="form.name"
              field="name"
              :label="t('vibe.name')"
              :max-length="limits.name"
              :warning="warningFor('name')"
              required
            />
            <ProjectField
              v-model="form.author"
              field="author"
              autocomplete="off"
              :label="t('vibe.author')"
              :description="t('vibe.authorHint')"
              :max-length="limits.author"
              :warning="warningFor('author')"
              required
            />
            <ProjectField
              v-model="form.category"
              field="category"
              :label="t('vibe.primaryCategory')"
              :placeholder="t('vibe.selectCategory')"
              :options="options"
              :warning="warningFor('category')"
              required
            />
          </div>
          <UiField
            :control-id="tagsId"
            :label="t('vibe.tags')"
            :description="t('vibe.tagsHint', { count: limits.tags })"
            :disabled="saving"
            v-slot="{ controlAttrs }"
          >
            <div ref="tagField" class="vibe-submission__tags">
              <ProjectTags
                :tags="form.tags"
                :reflow-root="tagField"
                removable
                :disabled="saving"
                @remove="removeTag"
              />
              <UiInput
                v-bind="controlAttrs"
                v-model="tagDraft"
                data-vibe-field="tags"
                :placeholder="t('vibe.tagPlaceholder')"
                :maxlength="limits.tags"
                autocomplete="off"
                @keydown.enter="addTagsOnEnter"
              />
            </div>
          </UiField>
          <UiNotice v-if="warningFor('tags')" variant="warning">{{ warningFor("tags") }}</UiNotice>
          <ProjectField
            v-model="form.description"
            field="description"
            :label="t('vibe.description')"
            :rows="2"
            :max-length="limits.description"
            :warning="warningFor('description')"
            required
          />
          <p v-if="original?.thumbnail || original?.thumbnailImage" class="vibe-submission__hint">
            {{ t("vibe.keepCover") }}
          </p>
          <CoverPickerSkeleton v-if="checkingUpload" />
          <CoverPicker
            v-else-if="enabled"
            ref="picker"
            v-model="cover"
            v-model:blocked="coverBlocked"
            purpose="gallery-thumbnail"
            :disabled="saving"
            @preview="coverUrl = $event"
            @processing="coverProcessing = $event"
          />
        </section>

        <section class="vibe-submission__section" :inert="saving">
          <h2>{{ t("vibe.previewAndDevices") }}</h2>
          <div class="vibe-submission__row vibe-submission__links">
            <ProjectField
              v-model="form.source"
              field="source"
              :label="t('vibe.previewSource')"
              :placeholder="t('vibe.selectSource')"
              :options="sourceOptions"
              :warning="warningFor('source')"
              required
            />
            <ProjectField
              v-model="form.url"
              field="url"
              :label="t('vibe.previewUrl')"
              input-type="url"
              :max-length="limits.url"
              :warning="warningFor('url')"
              required
            />
            <ProjectField
              v-model="form.repository"
              field="repository"
              :label="t('vibe.repository')"
              input-type="url"
              :max-length="limits.url"
              :warning="warningFor('repository')"
            />
          </div>
          <div class="vibe-submission__row">
            <ProjectField
              v-model="form.minimum"
              :label="t('vibe.minimum')"
              :max-length="limits.minimum"
            />
            <ProjectField
              v-model="form.recommended"
              :label="t('vibe.recommended')"
              :max-length="limits.recommended"
            />
          </div>
        </section>

        <section class="vibe-submission__section" :inert="saving">
          <h2>{{ t("vibe.releaseAndUpdates") }}</h2>
          <div class="vibe-submission__row">
            <ProjectField
              v-model="form.releaseDate"
              field="releaseDate"
              :label="t('vibe.releaseDate')"
              input-type="date"
              :placeholder="t('vibe.selectDate')"
              :warning="warningFor('releaseDate')"
              required
            />
            <ProjectField
              v-model="form.version"
              field="version"
              :label="t('vibe.version')"
              :max-length="limits.version"
              :warning="warningFor('version')"
              required
            />
          </div>
          <ProjectField
            v-model="form.changelog"
            :label="t('vibe.changelog')"
            :rows="2"
            :max-length="limits.changelog"
          />
        </section>

        <UiNotice v-if="saveError" variant="danger" role="alert">{{ t(saveError) }}</UiNotice>
        <div class="vibe-submission__actions">
          <p class="vibe-submission__hint">
            {{ t(original ? "vibe.revisionHint" : "vibe.pendingHint") }}
          </p>
          <UiButton type="submit" variant="primary" :disabled="blocked" aria-live="polite">
            {{
              t(
                uploading
                  ? "vibe.uploading"
                  : saving
                    ? "vibe.saving"
                    : revision
                      ? "vibe.submitRevision"
                      : "vibe.submit",
              )
            }}
          </UiButton>
        </div>
      </UiSurface>

      <aside class="vibe-submission__preview" :aria-labelledby="previewId">
        <h2 :id="previewId">{{ t("vibe.livePreview") }}</h2>
        <VibeSubmitPreview
          :project="previewProject"
          :category-label="categoryLabel"
          :processing="coverProcessing"
        />
      </aside>
    </div>
  </div>
</template>

<style scoped src="./vibe-submission-layout.css"></style>
