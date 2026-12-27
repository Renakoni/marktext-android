<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import AboutSettings from './components/AboutSettings.vue'
import SettingsDetailPage from './components/SettingsDetailPage.vue'
import SettingsRow from './components/SettingsRow.vue'
import SettingsSection from './components/SettingsSection.vue'
import { useI18n } from '../../lib/i18n'
import { SETTINGS_PAGE_TITLE_KEYS } from './settingsContent'
import {
  SETTINGS_HOME_SECTIONS,
  SETTINGS_PAGES,
  type SettingsPage,
} from './settingsNavigation'
import type { AdvancedMaintenanceActionHandler } from './advancedSettings'

const props = defineProps<{
  activePage: SettingsPage
  runMaintenanceAction: AdvancedMaintenanceActionHandler
}>()

const emit = defineEmits<{
  setPage: [page: SettingsPage]
}>()

const { t } = useI18n()
const index = ref<HTMLElement | null>(null)
const back = ref<HTMLButtonElement | null>(null)
const detail = ref<HTMLElement | null>(null)

// Modal focus is restored with preventScroll. Locate the same control after
// reflow instead of restoring a pixel offset from the other column layout.
function revealFocusedControl() {
  const control = document.activeElement
  if (control instanceof HTMLElement && detail.value?.contains(control) && !control.closest('[role="dialog"]')) {
    control.scrollIntoView({ block: 'nearest' })
  }
}

watch(detail, (element, _, onCleanup) => {
  if (!element) return
  const observer = new ResizeObserver(revealFocusedControl)
  observer.observe(element)
  onCleanup(() => observer.disconnect())
})

watch(() => props.activePage, async (page, previous) => {
  await nextTick()
  if (page === SETTINGS_PAGES.INDEX) {
    index.value?.querySelector<HTMLElement>(`[data-entry="${previous}"]`)?.focus()
  } else {
    back.value?.focus({ preventScroll: true })
  }
})
</script>

<template>
  <section
    class="settings-screen"
    :class="{ 'is-detail': activePage !== SETTINGS_PAGES.INDEX }"
    :aria-label="t('settings.title')"
    data-testid="settings-screen"
  >
    <header class="settings-top" :class="{ 'is-detail': activePage !== SETTINGS_PAGES.INDEX }">
      <div class="settings-top-inner">
        <button
          v-if="activePage !== SETTINGS_PAGES.INDEX"
          ref="back"
          class="settings-back-button"
          type="button"
          :aria-label="t('settings.back')"
          data-testid="settings-detail-back"
          @click="emit('setPage', SETTINGS_PAGES.INDEX)"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M15 6l-6 6 6 6" />
          </svg>
        </button>
        <h1 data-testid="settings-title">{{ t(SETTINGS_PAGE_TITLE_KEYS[activePage]) }}</h1>
      </div>
    </header>
    <div class="settings-columns">
      <div ref="index" class="settings-index" data-testid="settings-index">
        <SettingsSection
          v-for="section in SETTINGS_HOME_SECTIONS"
          :key="section.titleKey"
          :title="t(section.titleKey)"
        >
          <SettingsRow
            v-for="item in section.items"
            :key="item.id"
            :label="t(item.labelKey)"
            :value="item.labelKey === item.valueKey ? undefined : t(item.valueKey)"
            :data-entry="item.id"
            :aria-current="activePage === item.id ? 'page' : undefined"
            button
            chevron
            :test-id="item.testId"
            @activate="emit('setPage', item.id)"
          />
        </SettingsSection>
      </div>
      <Transition name="settings-page" mode="out-in">
        <div
          v-if="activePage !== SETTINGS_PAGES.INDEX"
          :key="activePage"
          ref="detail"
          class="settings-content"
          @focusin="revealFocusedControl"
        >
          <AboutSettings v-if="activePage === SETTINGS_PAGES.ABOUT" />
          <SettingsDetailPage
            v-else
            :page="activePage"
            :run-maintenance-action="runMaintenanceAction"
          />
        </div>
      </Transition>
    </div>
  </section>
</template>

<style scoped>
.settings-screen {
  container-type: inline-size;
  min-height: 100%;
  padding: calc(env(safe-area-inset-top, 0px) + 26px) 0 40px;
  background: var(--app-bg);
}

.settings-screen.is-detail {
  padding-top: 0;
}

.settings-top {
  display: block;
}

.settings-top.is-detail {
  position: sticky;
  top: 0;
  z-index: 20;
  padding: calc(env(safe-area-inset-top, 0px) + 12px) 0 12px;
  background: var(--surface);
  border-bottom: var(--hairline) solid var(--separator);
}

.settings-top-inner {
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: 720px;
  margin: 0 auto;
  padding: 0 20px;
}

.settings-back-button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: var(--touch-target);
  min-height: var(--touch-target);
  padding: 0 10px 0 6px;
  margin-left: -6px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--accent-strong);
  font: inherit;
  font-size: 16px;
  font-weight: 500;
  letter-spacing: -0.006em;
  touch-action: manipulation;
  transition:
    background-color var(--dur-standard) var(--ease-out),
    transform var(--dur-standard) var(--ease-out);
}

.settings-back-button svg {
  width: 18px;
  height: 18px;
  stroke: currentColor;
  fill: none;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.settings-back-button:active {
  background: var(--press);
  transform: scale(0.94);
  transition-duration: 0ms;
}

.settings-back-button:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
}

.settings-top h1 {
  margin: 0;
  color: var(--text);
  font-size: 1.4375rem;
  overflow-wrap: anywhere;
  line-height: 1.1;
  font-weight: 700;
  letter-spacing: -0.02em;
}

.settings-top.is-detail h1 {
  font-size: 1.0625rem;
  font-weight: 600;
  letter-spacing: -0.01em;
}

.settings-columns {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: start;
  max-width: 720px;
  margin: 22px auto 0;
}

.settings-content,
.settings-index {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 22px;
}

.is-detail .settings-index {
  display: none;
}

.settings-content :deep(:is(button, input)) {
  scroll-margin-block-start: calc(env(safe-area-inset-top, 0px) + 76px);
}

@container (min-width: 62rem) {
  .settings-screen.is-detail .settings-columns {
    grid-template-columns: minmax(18rem, 1fr) minmax(0, 2fr);
    gap: 24px;
    max-width: 1120px;
  }

  .settings-screen.is-detail .settings-index {
    display: grid;
    position: sticky;
    top: calc(env(safe-area-inset-top, 0px) + 90px);
    max-height: calc(100dvh - env(safe-area-inset-top, 0px) - 100px);
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .settings-top.is-detail .settings-top-inner {
    max-width: 1120px;
  }
}

.settings-page-enter-active {
  transition:
    opacity var(--dur-standard) var(--ease-out),
    transform var(--dur-standard) var(--ease-out);
}

.settings-page-leave-active {
  transition: opacity var(--dur-quick) var(--ease-out);
}

.settings-page-enter-from {
  opacity: 0;
  transform: translateY(6px);
}

.settings-page-leave-to {
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .settings-page-enter-active,
  .settings-page-leave-active {
    transition: none;
  }
}
</style>
