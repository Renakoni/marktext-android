<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from '../../../lib/i18n'
import { useModalFocus } from '../../../lib/modalFocus'

// Steppers keep the keyboard closed. Muya requires a header, a body row
// and at least one column.
const props = defineProps<{
  rows: number
  columns: number
}>()

const emit = defineEmits<{
  cancel: []
  insert: []
  'update:rows': [value: number]
  'update:columns': [value: number]
}>()

const insertButton = ref<HTMLButtonElement | null>(null)
const modalRoot = ref<HTMLElement | null>(null)
const { t } = useI18n()

function step(kind: 'rows' | 'columns', delta: 1 | -1) {
  const current = kind === 'rows' ? props.rows : props.columns
  const next = current + delta
  if (kind === 'rows') {
    emit('update:rows', next)
  } else {
    emit('update:columns', next)
  }
}

const { onModalKeydown } = useModalFocus({
  root: modalRoot,
  initialFocus: () => insertButton.value,
  onEscape: () => emit('cancel'),
  restoreFocus: false,
})
</script>

<template>
  <section
    ref="modalRoot"
    class="draft-save-sheet"
    role="dialog"
    aria-modal="true"
    aria-labelledby="table-sheet-title"
    tabindex="-1"
    data-testid="table-insert-sheet"
    @keydown="onModalKeydown"
  >
    <form
      class="draft-save-panel table-insert-panel"
      @submit.prevent="emit('insert')"
    >
      <h2 id="table-sheet-title">{{ t('editor.table.title') }}</h2>
      <div class="table-size-field">
        <span :id="`table-rows-label`">{{ t('editor.table.rows') }}</span>
        <div class="table-size-stepper" role="group" aria-labelledby="table-rows-label">
          <button
            type="button"
            class="table-step-button"
            :aria-label="t('editor.table.decreaseRows')"
            :disabled="rows <= 2"
            data-testid="table-rows-decrement"
            @click="step('rows', -1)"
          >
            −
          </button>
          <output
            class="table-size-value"
            aria-live="polite"
            aria-atomic="true"
            :aria-label="`${t('editor.table.rows')} ${rows}`"
            data-testid="table-rows-value"
          >{{ rows }}</output>
          <button
            type="button"
            class="table-step-button"
            :aria-label="t('editor.table.increaseRows')"
            data-testid="table-rows-increment"
            @click="step('rows', 1)"
          >
            +
          </button>
        </div>
      </div>
      <div class="table-size-field">
        <span :id="`table-columns-label`">{{ t('editor.table.columns') }}</span>
        <div class="table-size-stepper" role="group" aria-labelledby="table-columns-label">
          <button
            type="button"
            class="table-step-button"
            :aria-label="t('editor.table.decreaseColumns')"
            :disabled="columns <= 1"
            data-testid="table-columns-decrement"
            @click="step('columns', -1)"
          >
            −
          </button>
          <output
            class="table-size-value"
            aria-live="polite"
            aria-atomic="true"
            :aria-label="`${t('editor.table.columns')} ${columns}`"
            data-testid="table-columns-value"
          >{{ columns }}</output>
          <button
            type="button"
            class="table-step-button"
            :aria-label="t('editor.table.increaseColumns')"
            data-testid="table-columns-increment"
            @click="step('columns', 1)"
          >
            +
          </button>
        </div>
      </div>
      <div class="draft-save-actions">
        <button
          ref="insertButton"
          class="primary-action"
          type="submit"
          data-testid="table-insert-button"
        >
          {{ t('editor.table.insert') }}
        </button>
        <button type="button" data-testid="table-cancel-button" @click="emit('cancel')">
          {{ t('editor.table.cancel') }}
        </button>
      </div>
    </form>
  </section>
</template>
