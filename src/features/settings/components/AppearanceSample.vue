<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from '../../../lib/i18n'
import { getAppearanceTextSettings, resolveEditorFontFamily } from '../appearanceSettings'
import { useSettingsState } from '../settingsState'

const { t } = useI18n()
const { getValue } = useSettingsState()
const text = computed(() => getAppearanceTextSettings(getValue))
</script>

<template>
  <article
    data-testid="appearance-sample"
    class="appearance-sample"
    :dir="text.textDirection"
    :style="{
      fontSize: text.fontSize + 'px',
      lineHeight: text.lineHeight,
      fontFamily: resolveEditorFontFamily(text.editorFontFamily),
    }"
  >
    <div :style="{ maxWidth: text.editorLineWidth || undefined }">
      <strong>{{ t('settings.preview.title') }}</strong>
      <p>{{ t('settings.preview.body') }}</p>
    </div>
  </article>
</template>

<style scoped>
.appearance-sample {
  padding: 16px 20px;
  color: var(--editor-color, var(--text));
  background: var(--editor-bg-color, var(--surface));
  overflow-wrap: anywhere;
}

.appearance-sample div {
  margin-inline: auto;
}

.appearance-sample strong {
  display: block;
  font-size: 1.25em;
  line-height: 1.35;
}

.appearance-sample p {
  margin: 0.35em 0 0;
}
</style>
