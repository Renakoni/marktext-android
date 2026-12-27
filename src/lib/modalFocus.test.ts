// @vitest-environment happy-dom

import { beforeEach, describe, expect, it } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import {
  getModalFocusableElements,
  isolateModalBackground,
  trapModalTabKey,
  useModalFocus,
} from './modalFocus'

function createTabEvent(shiftKey = false) {
  return new KeyboardEvent('keydown', {
    key: 'Tab',
    shiftKey,
    bubbles: true,
    cancelable: true,
  })
}

describe('modal focus', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  it('wraps Tab in both directions and pulls stray focus back into the dialog', () => {
    document.body.innerHTML = `
      <button id="outside">Outside</button>
      <section id="dialog" tabindex="-1">
        <input id="first">
        <button disabled>Disabled</button>
        <button id="last">Last</button>
      </section>
    `
    const dialog = document.querySelector<HTMLElement>('#dialog')!
    const outside = document.querySelector<HTMLElement>('#outside')!
    const first = document.querySelector<HTMLElement>('#first')!
    const last = document.querySelector<HTMLElement>('#last')!

    last.focus()
    const forward = createTabEvent()
    trapModalTabKey(dialog, forward)
    expect(forward.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(first)

    const backward = createTabEvent(true)
    trapModalTabKey(dialog, backward)
    expect(backward.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(last)

    outside.focus()
    const stray = createTabEvent()
    trapModalTabKey(dialog, stray)
    expect(stray.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(first)
  })

  it('excludes non-tab stops from the ends of the focus loop', () => {
    document.body.innerHTML = `
      <section id="dialog" tabindex="-1">
        <input type="hidden">
        <button tabindex="-1">Programmatic</button>
        <button disabled tabindex="0">Disabled</button>
        <button>Save</button>
        <div hidden><button>Hidden</button></div>
        <div inert><a href="/">Background</a></div>
        <button style="visibility:hidden">Unavailable</button>
        <div style="display:none"><button>Other layout</button></div>
      </section>
    `
    const dialog = document.querySelector<HTMLElement>('#dialog')!
    expect(getModalFocusableElements(dialog).map(element => element.textContent)).toEqual(['Save'])
  })

  it('releases isolation and restores the opener after replacing a keyed dialog', async () => {
    document.body.innerHTML = '<button id="trigger">Actions</button><div id="mount"></div>'
    const trigger = document.querySelector<HTMLElement>('#trigger')!
    trigger.focus()
    const key = ref(1)
    const app = createApp({
      setup() {
        const root = ref<HTMLElement | null>(null)
        useModalFocus({ root })
        return () => h('section', { key: key.value, ref: root, tabindex: -1 }, [
          h('button', String(key.value)),
        ])
      },
    })
    app.mount('#mount')
    await nextTick()
    await nextTick()
    expect(document.activeElement?.textContent).toBe('1')
    key.value = 2
    await nextTick()
    await nextTick()
    expect(document.activeElement?.textContent).toBe('2')
    expect(trigger.hasAttribute('inert')).toBe(true)
    app.unmount()
    expect(trigger.hasAttribute('inert')).toBe(false)
    expect(document.activeElement).toBe(trigger)
  })

  it('isolates every background branch up to the app shell and restores prior attributes', () => {
    document.body.innerHTML = `
      <main class="app-shell">
        <header id="header"></header>
        <div id="content">
          <div id="already-hidden" aria-hidden="false" inert></div>
          <section id="dialog"></section>
          <button id="row"></button>
        </div>
        <nav id="navigation"></nav>
      </main>
      <div id="outside-app"></div>
    `
    const dialog = document.querySelector<HTMLElement>('#dialog')!
    const backgroundIds = ['already-hidden', 'row', 'header', 'navigation']

    const restore = isolateModalBackground(dialog)

    for (const id of backgroundIds) {
      const element = document.querySelector<HTMLElement>(`#${id}`)!
      expect(element.hasAttribute('inert')).toBe(true)
      expect(element.getAttribute('aria-hidden')).toBe('true')
    }
    expect(document.querySelector('#outside-app')?.hasAttribute('inert')).toBe(false)

    restore()

    expect(document.querySelector('#already-hidden')?.hasAttribute('inert')).toBe(true)
    expect(document.querySelector('#already-hidden')?.getAttribute('aria-hidden')).toBe('false')
    for (const id of ['row', 'header', 'navigation']) {
      const element = document.querySelector<HTMLElement>(`#${id}`)!
      expect(element.hasAttribute('inert')).toBe(false)
      expect(element.hasAttribute('aria-hidden')).toBe(false)
    }
  })

  it('keeps focus on a dialog that temporarily has no enabled controls', () => {
    document.body.innerHTML = `
      <section id="dialog" tabindex="-1"><button disabled>Busy</button></section>
    `
    const dialog = document.querySelector<HTMLElement>('#dialog')!
    const event = createTabEvent()

    trapModalTabKey(dialog, event)

    expect(event.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(dialog)
  })

  it('keeps shared background branches isolated until the last modal closes', () => {
    document.body.innerHTML = `
      <main class="app-shell">
        <header id="header"></header>
        <section id="first-dialog"></section>
      </main>
    `
    const shell = document.querySelector<HTMLElement>('.app-shell')!
    const firstDialog = document.querySelector<HTMLElement>('#first-dialog')!
    const header = document.querySelector<HTMLElement>('#header')!

    const restoreFirst = isolateModalBackground(firstDialog)
    const secondDialog = document.createElement('section')
    secondDialog.id = 'second-dialog'
    shell.append(secondDialog)
    const restoreSecond = isolateModalBackground(secondDialog)

    restoreFirst()
    expect(header.hasAttribute('inert')).toBe(true)
    expect(header.getAttribute('aria-hidden')).toBe('true')

    restoreSecond()
    expect(header.hasAttribute('inert')).toBe(false)
    expect(header.hasAttribute('aria-hidden')).toBe(false)
  })
})
