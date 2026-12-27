<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useI18n } from '../../lib/i18n'
import { useModalFocus } from '../../lib/modalFocus'

const props = defineProps<{
  suggestedName: string
  googleDrive: boolean
}>()

const emit = defineEmits<{
  confirm: [name: string, myDrive: boolean]
  cancel: []
}>()

const { t } = useI18n()
const modalRoot = ref<HTMLElement | null>(null)
const { onModalKeydown } = useModalFocus({ root: modalRoot, onEscape: () => emit('cancel') })
const name = ref(props.suggestedName)
const myDrive = ref(false)
const nameInput = ref<HTMLInputElement | null>(null)

onMounted(() => {
  nameInput.value?.focus()
  nameInput.value?.select()
})

function confirm() {
  const trimmed = name.value.trim()
  if (trimmed.length === 0) {
    return
  }
  emit('confirm', trimmed, myDrive.value)
}
</script>

<template>
  <section
    ref="modalRoot"
    class="draft-save-sheet save-flow-modal"
    role="dialog"
    aria-modal="true"
    aria-labelledby="cloud-name-title"
    tabindex="-1"
    data-testid="cloud-name-sheet"
    @keydown="onModalKeydown"
  >
    <div class="draft-save-panel">
      <h2 id="cloud-name-title">{{ t('saveAs.nameTitle') }}</h2>
      <p>{{ googleDrive ? 'Google Drive' : 'OneDrive' }}</p>
      <input
        ref="nameInput"
        v-model="name"
        class="cloud-name-input"
        type="text"
        enterkeyhint="done"
        aria-labelledby="cloud-name-title"
        data-testid="cloud-name-input"
        @keydown.enter.prevent="confirm"
      >
      <div v-if="googleDrive" class="drive-destination" role="radiogroup" aria-label="Google Drive">
        <label>
          <input v-model="myDrive" type="radio" name="drive-folder" :value="false">
          {{ t('saveAs.chooseFolder') }}
        </label>
        <label>
          <input v-model="myDrive" type="radio" name="drive-folder" :value="true">
          {{ t('saveAs.myDrive') }}
        </label>
      </div>
      <div class="draft-save-actions">
        <button
          class="primary-action"
          type="button"
          data-testid="cloud-name-confirm"
          :disabled="name.trim().length === 0"
          @click="confirm"
        >
          {{ t(myDrive ? 'saveAs.nameConfirm' : 'saveAs.chooseFolder') }}
        </button>
        <button type="button" data-testid="cloud-name-cancel" @click="emit('cancel')">
          {{ t('saveAs.cancel') }}
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.draft-save-panel {
  max-height: 100%;
  overflow-y: auto;
  overflow-wrap: anywhere;
}

.drive-destination label {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 48px;
}

.cloud-name-input {
  width: 100%;
  box-sizing: border-box;
  margin: 4px 0 12px;
  padding: 10px 12px;
  font-size: var(--ui-title-size);
  color: var(--text);
  background: var(--surface, transparent);
  border: 1px solid var(--border, currentColor);
  border-radius: var(--radius-sm);
}
</style>
