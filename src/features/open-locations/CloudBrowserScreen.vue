<script setup lang="ts">
import { translateKnownText, useI18n } from '../../lib/i18n'
import type { CloudAccountState, CloudFolderEntry } from '../../lib/cloudDocuments'

defineProps<{
  accountState: CloudAccountState | null
  /** 'browser' = waiting for the sign-in browser; 'completing' = redirect landed, exchanging tokens. */
  connecting: 'browser' | 'completing' | null
  loading: boolean
  errorMessage: string | null
  entries: CloudFolderEntry[]
  folders: { id: string; name: string }[]
  openingFileId: string | null
  /** Save-as destination mode: folders navigate, files are inert, a save bar appears. */
  saveMode?: boolean
}>()

const emit = defineEmits<{
  back: []
  cancel: []
  connect: []
  disconnect: []
  openEntry: [entry: CloudFolderEntry]
  retry: []
  saveHere: []
}>()

const { t } = useI18n()
</script>

<template>
  <div class="cloud-browser-screen">
    <header class="cloud-browser-header">
      <button
        v-if="!saveMode || folders.length"
        type="button"
        class="cloud-browser-back"
        :aria-label="t('openLocations.back')"
        @click="emit('back')"
      >
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
          <path
            d="M15 5l-7 7 7 7"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </button>
      <h1 id="cloud-browser-title" class="cloud-browser-title">
        {{ t(saveMode ? 'saveAs.chooseFolder' : 'openLocations.title') }}
      </h1>
      <button v-if="saveMode" type="button" class="cloud-browser-cancel" @click="emit('cancel')">
        {{ t('saveAs.cancel') }}
      </button>
      <button
        v-else-if="accountState?.connected"
        type="button"
        class="cloud-browser-disconnect"
        @click="emit('disconnect')"
      >
        {{ t('cloudBrowser.disconnect') }}
      </button>
    </header>

    <div :key="folders.at(-1)?.id" class="cloud-browser-content">
      <p v-if="accountState?.connected && accountState.accountName" class="cloud-browser-account" dir="auto">
        {{ accountState.accountName }}
      </p>
      <p class="cloud-browser-path" dir="ltr">
        <bdi :id="!folders.length ? 'cloud-browser-folder' : undefined">OneDrive</bdi>
        <template v-for="(folder, index) in folders" :key="folder.id">
          <span aria-hidden="true"> / </span>
          <bdi :id="index === folders.length - 1 ? 'cloud-browser-folder' : undefined">{{ folder.name }}</bdi>
        </template>
      </p>
      <p v-if="!accountState" role="status" class="cloud-browser-hint">{{ t('cloudBrowser.loading') }}</p>
      <template v-else-if="!accountState.connected">
        <p v-if="errorMessage" class="cloud-browser-hint" role="alert">{{ translateKnownText(errorMessage) }}</p>
        <p v-if="accountState.available" class="cloud-browser-hint">
          {{ t(saveMode ? 'saveAs.cloudSignIn' : 'cloudBrowser.signInHint') }}
        </p>
        <button
          type="button"
          class="cloud-browser-primary"
          :disabled="connecting !== null || !accountState.available"
          @click="emit('connect')"
        >
          {{
            connecting === 'completing'
              ? t('cloudBrowser.completing')
              : connecting === 'browser'
                ? t('cloudBrowser.connecting')
                : t('cloudBrowser.connect')
          }}
        </button>
        <p v-if="!accountState.available" class="cloud-browser-hint">
          {{ t('openLocations.cloudUnavailable') }}
        </p>
      </template>

      <template v-else-if="errorMessage !== null">
        <p class="cloud-browser-hint" role="alert">{{ translateKnownText(errorMessage) }}</p>
        <button type="button" class="cloud-browser-primary" @click="emit('retry')">
          {{ t('cloudBrowser.retry') }}
        </button>
      </template>

      <p v-else-if="loading" class="cloud-browser-hint" role="status">{{ t('cloudBrowser.loading') }}</p>

      <p v-else-if="entries.length === 0" class="cloud-browser-hint" role="status">
        {{ t(saveMode ? 'cloudBrowser.emptySave' : 'cloudBrowser.empty') }}
      </p>

      <ul v-else class="cloud-browser-list">
        <li v-for="entry in entries" :key="entry.id">
          <button
            type="button"
            class="cloud-browser-entry"
            :disabled="openingFileId === entry.id || (saveMode && !entry.isFolder)"
            @click="emit('openEntry', entry)"
          >
            <span class="cloud-browser-entry-icon" aria-hidden="true">
              <svg v-if="entry.isFolder" viewBox="0 0 24 24" width="22" height="22">
                <path
                  d="M3.5 7.5v-2a1 1 0 0 1 1-1h4l2 2h9a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1v-11Z"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.8"
                  stroke-linejoin="round"
                />
              </svg>
              <svg v-else viewBox="0 0 24 24" width="22" height="22">
                <path
                  d="M6 2.5h8l4 4V20a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 5 20V4A1.5 1.5 0 0 1 6.5 2.5Z"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.8"
                  stroke-linejoin="round"
                />
              </svg>
            </span>
            <span class="cloud-browser-entry-name">
              <bdi>{{ entry.name }}</bdi>
              <span v-if="openingFileId === entry.id" role="status">{{ t('openLocations.cloudOpening') }}</span>
            </span>
          </button>
        </li>
      </ul>
    </div>

    <div v-if="saveMode && accountState?.connected" class="cloud-browser-save-bar">
      <bdi class="cloud-browser-destination" aria-hidden="true">{{ folders.at(-1)?.name ?? 'OneDrive' }}</bdi>
      <button
        type="button"
        class="cloud-browser-primary"
        aria-describedby="cloud-browser-folder"
        :disabled="loading || errorMessage !== null"
        @click="emit('saveHere')"
      >
        {{ t('cloudBrowser.saveHere') }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.cloud-browser-screen {
  container-type: inline-size;
  width: 100%;
  display: flex;
  flex-direction: column;
  height: 100%;
  max-width: 720px;
  margin: 0 auto;
  overflow-wrap: anywhere;
  color: var(--text);
}

.cloud-browser-header {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: max(12px, env(safe-area-inset-top)) 12px 8px 4px;
}

.cloud-browser-back {
  flex: none;
  display: grid;
  place-items: center;
  width: var(--touch-target);
  height: var(--touch-target);
  border: none;
  background: none;
  color: var(--text);
  border-radius: var(--radius-sm);
}

.cloud-browser-back:active {
  background: var(--press);
}

.cloud-browser-title {
  margin: 0;
  font-size: 1.25rem;
  font-weight: 700;
  flex: 1;
  min-width: 0;
}

.cloud-browser-title:first-child {
  margin-inline-start: 16px;
}

.cloud-browser-cancel,
.cloud-browser-disconnect {
  border: none;
  background: none;
  color: var(--text-muted);
  min-height: var(--touch-target);
  max-width: 42%;
  font-size: 0.875rem;
  padding: 8px;
  border-radius: var(--radius-sm);
}

.cloud-browser-cancel {
  color: var(--accent-strong);
  font-size: var(--ui-title-size);
}

.cloud-browser-cancel:active,
.cloud-browser-disconnect:active {
  background: var(--press);
}

.cloud-browser-account {
  margin: 0 8px;
  font-size: 0.875rem;
  color: var(--text-muted);
}

.cloud-browser-path {
  margin: 6px 8px 8px;
  padding-bottom: 12px;
  font-size: var(--ui-title-size);
  line-height: 1.45;
  border-bottom: var(--hairline) solid var(--separator);
  color: var(--text-muted);
}

.cloud-browser-path bdi:last-child {
  font-weight: 600;
  color: var(--text);
}

.cloud-browser-content {
  flex: 1;
  overflow-y: auto;
  padding: 4px 12px calc(24px + env(safe-area-inset-bottom, 0px));
}

.cloud-browser-save-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 20px calc(12px + env(safe-area-inset-bottom, 0px));
  border-top: var(--hairline) solid var(--separator);
}

.cloud-browser-destination {
  max-height: min(4.5em, 25vh);
  overflow-y: auto;
  font-size: 0.875rem;
  line-height: 1.4;
}

.cloud-browser-save-bar .cloud-browser-primary {
  flex: none;
  margin: 0;
  max-width: 62%;
}

.cloud-browser-hint {
  margin: 16px 8px;
  font-size: 0.875rem;
  color: var(--text-muted);
}

.cloud-browser-primary {
  display: block;
  min-height: var(--touch-target);
  max-width: calc(100% - 16px);
  margin: 8px;
  padding: 12px 20px;
  border: none;
  border-radius: var(--radius-sm);
  background: var(--accent);
  color: var(--on-accent);
  font-size: var(--ui-title-size);
  font-weight: 600;
}

.cloud-browser-primary:disabled {
  opacity: 0.6;
}

.cloud-browser-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.cloud-browser-entry {
  display: flex;
  align-items: center;
  gap: 14px;
  width: 100%;
  padding: 13px 10px;
  border: none;
  background: none;
  border-radius: var(--radius-sm);
  color: var(--text);
  text-align: start;
}

.cloud-browser-entry:active {
  background: var(--press);
}

.cloud-browser-entry:disabled,
.cloud-browser-entry:disabled .cloud-browser-entry-icon {
  color: var(--text-muted);
}

.cloud-browser-entry-icon {
  display: grid;
  place-items: center;
  color: var(--accent-strong);
  flex-shrink: 0;
}

.cloud-browser-entry-name {
  font-size: var(--ui-title-size);
  min-width: 0;
  line-height: 1.4;
}

.cloud-browser-entry-name [role="status"] {
  display: block;
  font-size: 0.875rem;
}

@container (max-width: 18rem) {
  .cloud-browser-header {
    flex-wrap: wrap;
  }

  .cloud-browser-title {
    order: 1;
    flex-basis: 100%;
    margin-inline-start: 16px;
    font-size: var(--ui-title-size);
  }

  .cloud-browser-cancel,
  .cloud-browser-disconnect {
    margin-inline-start: auto;
    max-width: calc(100% - 48px);
  }
}
</style>
