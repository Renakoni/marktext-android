<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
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

// Headings can wrap across several lines. Keep their native heights and
// tab order, with direct access to every range even on a very long outline.
const pageSize = 100
const pageCount = computed(() => Math.ceil(rows.value.length / pageSize))
const page = ref(Math.floor(Math.max(0, rows.value.findIndex(item => item.current)) / pageSize))
const offset = computed(() => page.value * pageSize)
const pageRows = computed(() => rows.value.slice(offset.value, offset.value + pageSize))

function rangeLabel(index: number) {
  return `${index * pageSize + 1}–${Math.min((index + 1) * pageSize, rows.value.length)}`
}

watch(pageCount, count => {
  page.value = Math.max(0, Math.min(page.value, count - 1))
})

async function goToPage(index: number, focus?: 'first' | 'last') {
  page.value = index
  await nextTick()
  if (!list.value) return
  list.value.scrollTop = focus === 'last' ? list.value.scrollHeight : 0
  if (focus) {
    const buttons = list.value.querySelectorAll<HTMLElement>('.outline-row')
    buttons[focus === 'first' ? 0 : buttons.length - 1]?.focus()
  }
}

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
          <div class="outline-heading">
            <h2 class="editor-action-title outline-title">{{ t('editor.outline.title') }}</h2>
            <select
              v-if="pageCount > 1"
              class="outline-pages"
              data-testid="outline-pages"
              :aria-label="t('editor.outline.title')"
              :value="page"
              @change="goToPage(($event.target as HTMLSelectElement).selectedIndex)"
            >
              <option v-for="n in pageCount" :key="n" :value="n - 1">
                {{ rangeLabel(n - 1) }} / {{ rows.length }}
              </option>
            </select>
          </div>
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

      <ul
        v-else
        ref="list"
        class="outline-list"
        data-testid="outline-list"
        @keydown.home.prevent="goToPage(0, 'first')"
        @keydown.end.prevent="goToPage(pageCount - 1, 'last')"
      >
        <li v-if="page > 0" role="none">
          <button class="outline-range" type="button" data-testid="outline-previous" @click="goToPage(page - 1, 'last')">
            ↑ {{ rangeLabel(page - 1) }}
          </button>
        </li>
        <li
          v-for="(item, index) in pageRows"
          :key="item.slug"
          class="outline-entry"
          :aria-posinset="offset + index + 1"
          :aria-setsize="rows.length"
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
        <li v-if="page + 1 < pageCount" role="none">
          <button class="outline-range" type="button" data-testid="outline-next" @click="goToPage(page + 1, 'first')">
            ↓ {{ rangeLabel(page + 1) }}
          </button>
        </li>
      </ul>
    </div>
  </section>
</template>

<style scoped>
.outline-panel {
  min-width: 0;
}

.outline-heading {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  align-items: center;
  column-gap: 8px;
  min-width: 0;
}

.outline-title {
  flex-basis: auto;
  overflow-wrap: anywhere;
}

.outline-pages,
.outline-range {
  min-height: 48px;
  min-width: 48px;
  border: 0;
  background: transparent;
  color: var(--accent-strong);
  font: inherit;
  font-size: 14px;
}

.outline-range {
  width: 100%;
}

@media (max-width: 300px) {
  .outline-header-row {
    flex-wrap: wrap;
  }

  .outline-heading {
    display: contents;
  }

  .outline-title {
    flex-basis: 0;
  }

  .outline-pages {
    order: 1;
    flex-basis: 100%;
  }
}
</style>
