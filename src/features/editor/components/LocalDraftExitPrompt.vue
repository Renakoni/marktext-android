<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from '../../../lib/i18n'
import { useModalFocus } from '../../../lib/modalFocus'

defineProps<{
  protection: string
  message: string
  canSaveToDevice: boolean
  canKeepDraft: boolean
  saving: boolean
}>()

const emit = defineEmits<{
  cancel: []
  'save-to-device': []
  keep: []
  discard: []
}>()

const { t } = useI18n()
const modalRoot = ref<HTMLElement | null>(null)
const { onModalKeydown } = useModalFocus({ root: modalRoot, onEscape: () => emit('cancel') })
</script>

<template>
  <section
    ref="modalRoot"
    class="draft-save-sheet editor-exit-sheet"
    role="dialog"
    aria-modal="true"
    aria-labelledby="draft-save-title"
    aria-describedby="draft-save-description"
    tabindex="-1"
    data-testid="draft-save-prompt"
    @keydown="onModalKeydown"
  >
    <div class="draft-save-panel">
      <h2 id="draft-save-title">{{ t('editor.exit.localDraftTitle') }}</h2>
      <div id="draft-save-description" role="status">
        <p v-if="message">{{ message }}</p>
        <p>{{ protection || t('editor.exit.localDraftBody') }}</p>
      </div>
      <div class="draft-save-actions">
        <button
          v-if="canSaveToDevice"
          class="primary-action"
          type="button"
          data-testid="prompt-save-to-device-button"
          :disabled="saving"
          @click="emit('save-to-device')"
        >
          {{ t('editor.actions.saveToDevice') }}
        </button>
        <button
          v-if="canKeepDraft"
          type="button"
          data-testid="prompt-keep-draft-button"
          :disabled="saving"
          @click="emit('keep')"
        >
          {{ t('editor.exit.keepDraft') }}
        </button>
        <button type="button" data-testid="cancel-exit-button" :disabled="saving" @click="emit('cancel')">
          {{ t('editor.incomingOpen.keep') }}
        </button>
        <button
          class="danger-action"
          type="button"
          data-testid="prompt-discard-draft-button"
          :disabled="saving"
          @click="emit('discard')"
        >
          {{ t('editor.exit.discard') }}
        </button>
      </div>
    </div>
  </section>
</template>
