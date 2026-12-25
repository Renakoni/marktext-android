<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { visibleOutlineItems, type OutlineItem } from '../documentOutline'
import { useI18n } from '../../../lib/i18n'
import { useModalFocus } from '../../../lib/modalFocus'

const props = defineProps<{
  items: OutlineItem[]
}>()

const emit = defineEmits<{
  close: []
  select: [slug: string]
  fold: [slug: string | null, collapsed: boolean]
}>()

const { t } = useI18n()
const rows = computed(() => visibleOutlineItems(props.items))
const hasSections = computed(() => rows.value.some(row => row.collapsed !== undefined))
const canCollapse = computed(() => rows.value.some(row => row.collapsed === false))

const panel = ref<HTMLElement | null>(null)
const list = ref<HTMLElement | null>(null)

onMounted(() => {
  const row = list.value?.querySelector<HTMLElement>('[aria-current="location"]')
  if (row && list.value) {
    // Keep focus on the dialog and scroll only its list, never the editor.
    list.value.scrollTop = row.offsetTop - (list.value.clientHeight - row.offsetHeight) / 2
  }
})

const { onModalKeydown } = useModalFocus({
  root: panel,
  initialFocus: () => panel.value,
  onEscape: () => emit('close'),
  restoreFocus: false,
})
</script>

<template>
  <section
    class="editor-action-sheet"
    role="presentation"
    data-testid="outline-sheet-scrim"
    @click="emit('close')"
  >
    <div
      ref="panel"
      class="editor-action-panel outline-panel"
      role="dialog"
      aria-modal="true"
      :aria-label="t('editor.outline.title')"
      tabindex="-1"
      data-testid="outline-sheet"
      @click.stop
      @keydown="onModalKeydown"
    >
      <header class="outline-header">
        <div class="editor-action-grabber" aria-hidden="true" />
        <div class="outline-header-row">
          <h2 class="editor-action-title outline-title">{{ t('editor.outline.title') }}</h2>
          <button
            v-if="hasSections"
            class="icon-button"
            type="button"
            :aria-label="t(canCollapse ? 'editor.outline.collapseAll' : 'editor.outline.expandAll')"
            data-testid="outline-fold-all"
            @click="emit('fold', null, canCollapse)"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path :d="canCollapse ? 'M7 4l5 5 5-5M7 20l5-5 5 5' : 'M7 9l5-5 5 5M7 15l5 5 5-5'" />
            </svg>
          </button>
          <button
            class="icon-button"
            type="button"
            :aria-label="t('editor.outline.close')"
            data-testid="outline-close-button"
            @click="emit('close')"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M7 7l10 10M17 7L7 17" />
            </svg>
          </button>
        </div>
      </header>

      <p v-if="items.length === 0" class="outline-empty" data-testid="outline-empty">
        {{ t('editor.outline.empty') }}
      </p>

      <ul v-else ref="list" class="outline-list" data-testid="outline-list">
        <li
          v-for="item in rows"
          :key="item.slug"
          class="outline-entry"
          :style="{ '--outline-indent': item.indent }"
        >
          <button
            v-if="item.collapsed !== undefined"
            class="icon-button outline-toggle"
            type="button"
            :aria-expanded="!item.collapsed"
            :aria-label="t(item.collapsed ? 'editor.outline.expand' : 'editor.outline.collapse', { name: item.text })"
            data-testid="outline-fold"
            @click="emit('fold', item.slug, !item.collapsed)"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path :d="item.collapsed ? 'M9 6l6 6-6 6' : 'M6 9l6 6 6-6'" />
            </svg>
          </button>
          <button
            class="outline-row"
            type="button"
            :aria-current="item.current ? 'location' : undefined"
            :data-outline-level="item.level"
            :data-outline-indent="item.indent"
            data-testid="outline-row"
            @click="emit('select', item.slug)"
          >
            <span class="outline-row-text" dir="auto">
              <template v-if="item.runs">
                <span v-for="(run, part) in item.runs" :key="part" :class="run.styles">{{ run.text }}</span>
              </template>
              <template v-else>{{ item.text }}</template>
            </span>
          </button>
        </li>
      </ul>
    </div>
  </section>
</template>
