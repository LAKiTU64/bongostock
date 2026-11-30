/* eslint-disable test/no-import-node-test -- The project runs its regression suites with Node. */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { normalizePanelAppearance, resolvePanelTheme } from '../src/utils/panelColors'
import { resolveCounterColors } from '../src/utils/widgetColors'

test('the old floating panel accent becomes an independent custom selected color', () => {
  const migrated = normalizePanelAppearance({ theme: 'mist-blue', accentColor: '#BBCCDD' })
  const appearance = resolvePanelTheme(migrated)
  assert.equal(appearance.preset, 'mist-blue')
  assert.equal(appearance.colors.selected, '#bbccdd')
  assert.equal(appearance.colors.background, '#e9f2fa')
  assert.equal(appearance.style['--panel-on-selected'], '#000000')
  assert.deepEqual(normalizePanelAppearance(migrated), migrated)
  assert.deepEqual(resolveCounterColors(undefined, '#403D38'), { background: '#403d38', foreground: '#ffffff' })
})

test('saved custom colors survive switching presets and individual resets', () => {
  const edited = normalizePanelAppearance({
    theme: 'custom',
    customPalette: {
      base: 'navy',
      colors: { background: '#011133', card: '#223344', text: '#ddecff', muted: '#91adcc', divider: '#506070', selected: '#114422' },
    },
  })
  const swapped = normalizePanelAppearance({ ...edited, theme: 'cream' })
  assert.equal(resolvePanelTheme(swapped).colors.background, '#fffaf3')
  assert.deepEqual(swapped.customPalette, edited.customPalette)
  const restored = resolvePanelTheme(normalizePanelAppearance({
    ...swapped,
    theme: 'custom',
    customPalette: { ...edited.customPalette, colors: { ...edited.customPalette?.colors, divider: null } },
  }))
  assert.deepEqual(restored.colors, {
    background: '#011133',
    card: '#223344',
    text: '#ddecff',
    muted: '#91adcc',
    divider: '#263446',
    selected: '#114422',
  })
  assert.equal(restored.style['--panel-base-rgb'], '1 17 51')
  assert.equal(restored.style['--panel-card-rgb'], '34 51 68')
  assert.equal(restored.style['--panel-ink'], '#ddecff')
  assert.equal(restored.style['--panel-secondary'], '#91adcc')
  assert.equal(restored.style['--panel-divider'], undefined)
  assert.equal(restored.style['--panel-on-selected'], '#ffffff')
})

test('the counter handles independent overrides and reacts to keyboard changes only in automatic mode', () => {
  const white = { background: '#ffffff', foreground: '#000000' }
  const dark = { background: '#111111', foreground: '#ffffff' }
  assert.deepEqual(resolveCounterColors({ background: null, foreground: null }, '#ffffff'), white)
  assert.deepEqual(resolveCounterColors({ background: null, foreground: null }, '#111111'), dark)
  assert.deepEqual(resolveCounterColors({ background: '#111111', foreground: null }, '#ffffff'), dark)
  assert.deepEqual(resolveCounterColors({ background: null, foreground: '#ffbb00' }, '#eeeeee'), {
    background: '#eeeeee',
    foreground: '#ffbb00',
  })
})
