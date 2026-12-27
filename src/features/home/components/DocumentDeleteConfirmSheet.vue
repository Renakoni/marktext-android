<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from '../../../lib/i18n'
import { useModalFocus } from '../../../lib/modalFocus'

defineProps<{
  count: number
  draftCount: number
  androidDocumentCount: number
  removalLabel: string
}>()

const emit = defineEmits<{
  cancel: []
  confirm: []
}>()

const { t } = useI18n()
const sheet = ref<HTMLElement | null>(null)
const cancelButton = ref<HTMLButtonElement | null>(null)

function cancel() {
  emit('cancel')
}

const { onModalKeydown } = useModalFocus({
  root: sheet,
  initialFocus: () => cancelButton.value,
  onEscape: cancel,
})
</script>

<template>
  <section
    ref="sheet"
    class="draft-save-sheet"
    role="dialog"
    aria-modal="true"
    aria-labelledby="home-delete-title"
    aria-describedby="home-delete-effects"
    tabindex="-1"
    data-testid="home-delete-sheet"
    @click.self="cancel"
    @keydown="onModalKeydown"
  >
    <div class="draft-save-panel">
      <h2 id="home-delete-title">
        {{
          androidDocumentCount
            ? t('home.selection.selected', { count })
            : count === 1 ? t('home.delete.title.one') : t('home.delete.title.other', { count })
        }}
      </h2>
      <div id="home-delete-effects">
        <p v-if="draftCount">
          <strong>{{ t('settings.documents.localDrafts') }} · {{ draftCount }}</strong>
          {{ t('home.delete.drafts') }}
        </p>
        <p v-if="androidDocumentCount">
          <strong>{{ t('home.selection.remove') }} · {{ androidDocumentCount }}</strong>
          {{ t('home.delete.androidDocuments') }}
        </p>
      </div>
      <div class="draft-save-actions">
        <button
          :class="draftCount ? 'danger-action' : 'primary-action'"
          type="button"
          data-testid="home-delete-confirm"
          @click="emit('confirm')"
        >
          {{ androidDocumentCount ? removalLabel : t('home.delete.confirm') }}
        </button>
        <button
          ref="cancelButton"
          type="button"
          data-testid="home-delete-cancel"
          @click="cancel"
        >
          {{ t('editor.link.cancel') }}
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.draft-save-panel {
  max-height: 100%;
  overflow: auto;
  overflow-wrap: anywhere;
}

strong {
  display: block;
  margin-top: 1em;
  color: var(--text);
}
</style>
