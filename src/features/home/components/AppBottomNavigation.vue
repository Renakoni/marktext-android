<script setup lang="ts">
import { computed } from 'vue'
import AppBottomNavigationIcon from './AppBottomNavigationIcon.vue'
import { HOME_TAB_ITEMS, type HomeTab } from '../homeNavigation'
import { useI18n } from '../../../lib/i18n'

const props = defineProps<{
  activeTab: HomeTab
}>()

const emit = defineEmits<{
  setTab: [tab: HomeTab]
}>()

const { t } = useI18n()
const tabs = HOME_TAB_ITEMS

const activeIndex = computed(() =>
  Math.max(0, tabs.findIndex(tab => tab.id === props.activeTab)),
)

const indicatorTransform = computed(() => `translateX(${activeIndex.value * 100}%)`)

function selectTab(tab: HomeTab) {
  emit('setTab', tab)
}
</script>

<template>
  <nav
    class="app-bottom-navigation"
    :aria-label="t('nav.primary')"
    data-testid="app-bottom-navigation"
  >
    <div class="bottom-nav-track">
      <span class="bottom-nav-indicator" :style="{ transform: indicatorTransform }" aria-hidden="true" />
      <button
        v-for="tab in tabs"
        :key="tab.id"
        class="bottom-nav-button"
        :class="{ 'is-active': activeTab === tab.id }"
        type="button"
        :aria-label="t(tab.labelKey)"
        :aria-current="activeTab === tab.id ? 'page' : undefined"
        :data-testid="`bottom-nav-${tab.id}`"
        @click="selectTab(tab.id)"
      >
        <span class="bottom-nav-icon" aria-hidden="true">
          <AppBottomNavigationIcon :name="tab.icon" />
        </span>
        <span class="bottom-nav-label">{{ t(tab.labelKey) }}</span>
      </button>
    </div>
  </nav>
</template>

<style scoped>
.app-bottom-navigation {
  padding: 10px 14px calc(env(safe-area-inset-bottom, 0px) + 10px);
  border-top: var(--hairline) solid var(--separator);
  background: var(--surface);
}

.bottom-nav-track {
  container-type: inline-size;
  position: relative;
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 0;
  border-radius: 999px;
}

.bottom-nav-indicator {
  position: absolute;
  top: 5px;
  bottom: 5px;
  left: 6px;
  width: calc(50% - 6px);
  pointer-events: none;
  transition: transform var(--dur-gentle) var(--ease-spring);
  will-change: transform;
}

.bottom-nav-indicator::before {
  position: absolute;
  inset: 0 min(16px, 3vw);
  border-radius: 999px;
  background: var(--accent-soft);
  content: '';
}

.bottom-nav-button {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 2px 7px;
  min-width: 0;
  min-height: var(--touch-target);
  padding: 8px 4px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  font-size: var(--ui-status-size);
  font-weight: 600;
  letter-spacing: -0.006em;
  touch-action: manipulation;
  position: relative;
  z-index: 1;
  transition: color var(--dur-standard) var(--ease-out);
}

.bottom-nav-button.is-active {
  color: var(--accent-strong);
}

.bottom-nav-button:active {
  color: var(--text-muted);
  transition-duration: 0ms;
}

.bottom-nav-button:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
}

.bottom-nav-icon {
  display: inline-grid;
  place-items: center;
  height: 22px;
}

.bottom-nav-label {
  line-height: 1.25;
  overflow-wrap: anywhere;
}

@media (max-width: 359px) {
  .app-bottom-navigation {
    padding-inline: 0;
  }
}

@container (max-width: 17rem) {
  .bottom-nav-button {
    flex-direction: column;
    padding-inline: 0;
  }

  .bottom-nav-indicator::before {
    inset: 0;
    border-radius: var(--radius);
  }
}

@media (min-width: 720px) {
  .app-bottom-navigation {
    padding-right: max(24px, calc((100vw - 720px) / 2));
    padding-left: max(24px, calc((100vw - 720px) / 2));
  }
}

@media (prefers-reduced-motion: reduce) {
  .bottom-nav-indicator {
    transition: none;
  }
}
</style>
