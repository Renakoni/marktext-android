<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from '../../../lib/i18n'
import { useModalFocus } from '../../../lib/modalFocus'

defineProps<{
  message: string
  protection: string
  canSaveCopy: boolean
  canKeepRecovery: boolean
  saving: boolean
}>()

const emit = defineEmits<{
  cancel: []
  'save-copy': []
  'keep-recovery': []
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
    aria-labelledby="android-exit-title"
    aria-describedby="android-exit-description"
    tabindex="-1"
    data-testid="android-exit-prompt"
    @keydown="onModalKeydown"
  >
    <div class="draft-save-panel">
      <h2 id="android-exit-title">{{ t('editor.exit.androidTitle') }}</h2>
      <div id="android-exit-description" role="status">
        <p>{{ message }}</p>
        <p v-if="protection" class="exit-protection">{{ protection }}</p>
      </div>
      <div class="draft-save-actions">
        <button
          v-if="canSaveCopy"
          class="primary-action"
          type="button"
          data-testid="prompt-save-copy-button"
          :disabled="saving"
          @click="emit('save-copy')"
        >
          {{ t('editor.actions.saveCopy') }}
        </button>
        <button
          v-if="canKeepRecovery"
          type="button"
          data-testid="prompt-keep-recovery-button"
          :disabled="saving"
          @click="emit('keep-recovery')"
        >
          {{ t('editor.exit.keepRecovery') }}
        </button>
        <button type="button" data-testid="cancel-exit-button" :disabled="saving" @click="emit('cancel')">
          {{ t('editor.incomingOpen.keep') }}
        </button>
        <button
          class="danger-action"
          type="button"
          data-testid="prompt-discard-android-changes-button"
          :disabled="saving"
          @click="emit('discard')"
        >
          {{ t('editor.exit.discardChanges') }}
        </button>
      </div>
    </div>
  </section>
</template>
