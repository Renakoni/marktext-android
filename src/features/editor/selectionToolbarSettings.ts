import type { MobileCommandId } from '../../lib/mobileCommands'
import {
  getMobileToolbarCommandButton,
  type MobileToolbarCommandButton,
} from '../../lib/mobileToolbarConfig'
import type { SettingsValue } from '../settings/settingsState'
import { normalizeToolbarCustomCommands } from './editorToolbarSettings'

// The floating selection toolbar's custom command slots. The clipboard block
// (cut/copy/paste/select-all) stays owned by the product state table and is
// never customizable; users choose ADDITIONAL commands from the same pool the
// bottom-toolbar quick bar offers. An empty list IS the default mode: the bar
// stays a pure clipboard surface, pixel-identical to the shipped behavior.
export type SelectionToolbarRows = 1 | 2

export const SELECTION_TOOLBAR_CUSTOM_COMMANDS_STORAGE_KEY = 'selectionToolbarCustomCommands'
export const SELECTION_TOOLBAR_ROWS_STORAGE_KEY = 'selectionToolbarRows'

export const DEFAULT_SELECTION_TOOLBAR_ROWS: SelectionToolbarRows = 1

export const SELECTION_TOOLBAR_SETTING_KEYS = [
  SELECTION_TOOLBAR_ROWS_STORAGE_KEY,
  SELECTION_TOOLBAR_CUSTOM_COMMANDS_STORAGE_KEY,
] as const

export interface SelectionToolbarSettings {
  rows: SelectionToolbarRows
  customCommandIds: readonly MobileCommandId[]
  customCommands: readonly MobileToolbarCommandButton[]
}

export type SelectionToolbarSettingsReader = <T extends SettingsValue>(
  key: string,
  defaultValue: T,
) => T

export function normalizeSelectionToolbarRows(value: unknown): SelectionToolbarRows {
  return value === '2' || value === 2 ? 2 : DEFAULT_SELECTION_TOOLBAR_ROWS
}

export function getSelectionToolbarSettings(
  getValue: SelectionToolbarSettingsReader,
): SelectionToolbarSettings {
  const customCommandIds = normalizeToolbarCustomCommands(
    getValue(SELECTION_TOOLBAR_CUSTOM_COMMANDS_STORAGE_KEY, ''),
  )

  return {
    rows: normalizeSelectionToolbarRows(
      getValue(SELECTION_TOOLBAR_ROWS_STORAGE_KEY, String(DEFAULT_SELECTION_TOOLBAR_ROWS)),
    ),
    customCommandIds,
    customCommands: customCommandIds
      .map(commandId => getMobileToolbarCommandButton(commandId))
      .filter((command): command is MobileToolbarCommandButton => Boolean(command)),
  }
}
