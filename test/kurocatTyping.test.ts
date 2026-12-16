import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
// eslint-disable-next-line test/no-import-node-test
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

import type { KurocatRuntime } from '../src/kurocat/runtime'
import type { TypingMode } from '../src/kurocat/typing'

import { PetTyping } from '../src/kurocat/typing'

const window = {} as { KuroRenderer: KurocatRuntime['renderer'], KuroSpec: KurocatRuntime['spec'] }
for (const file of ['spec.js', 'renderer.js']) {
  runInNewContext(readFileSync(new URL(`../public/vendor/kurocat/${file}`, import.meta.url), 'utf8'), { window })
}

const { KuroRenderer: renderer, KuroSpec: spec } = window
function fixture(name = 'black') {
  const skin = spec.resolveSkin(JSON.parse(readFileSync(new URL(`../src/kurocat/${name}.kurocat`, import.meta.url), 'utf8')))
  const state = renderer.createDefaultState()
  const typing = new PetTyping(renderer, state)
  const hold = (...keys: string[]) => keys.forEach(key => typing.press('KeyboardPress', key, skin, state.time * 1000))
  const release = (...keys: string[]) => keys.forEach(key => typing.release('KeyboardRelease', key))
  function step(mode: TypingMode = 'both', mouseMoving = false) {
    for (let i = 0; i < 30; ++i) {
      state.time += 1 / 60
      const active = typing.step(skin, mode, state.time * 1000, 1 / 60, mouseMoving)
      renderer.stepPhysicsExtras(state, skin, active ? 'typing' : 'idle', 1 / 60)
    }
    return [state.hindFootActive > 0.95, state.tailTyping > 0.95]
  }
  return { typing, state, step, hold, release }
}

test('only simultaneously held physical keys trigger extra limbs, not repeats, mouse clicks or tap timers', () => {
  const { hold, release, step, state } = fixture()
  hold('KeyA', 'KeyA', 'KeyA', 'KeyA', 'ScrollLock')
  assert.equal(state.floatingBadges.length, 1)
  release('KeyA')
  hold('KeyJ', 'KeyK')
  assert.deepEqual(step(), [false, false])
  assert.ok(state.leftPawActive && state.rightPawActive)
  hold('Space')
  assert.deepEqual(step(), [true, false])
  hold('KeyG')
  assert.deepEqual(step(), [true, true])
  release('KeyJ')
  assert.deepEqual(step(), [true, false])
  release('KeyK', 'KeyG', 'Space')
  assert.deepEqual(step(), [false, false])
  assert.ok(!state.leftPawActive && !state.rightPawActive)
})

test('four live modes, two keys with the mouse occupied and no extra limbs after reset', () => {
  const { hold, typing, step } = fixture()
  hold('KeyA', 'KeyD')
  assert.deepEqual(step(), [false, false])
  assert.deepEqual(step('both', true), [true, false])
  assert.deepEqual(step('tail', true), [false, true])
  hold('Space')
  assert.deepEqual(step('tail'), [false, true])
  hold('KeyJ')
  assert.deepEqual(step('foot'), [true, false])
  assert.deepEqual(step('both'), [true, true])
  assert.deepEqual(step('paws'), [false, false])
  typing.reset()
  assert.deepEqual(step(), [false, false])
})

test('all four stock skins aim at held keys on both flat and tilted keyboards', () => {
  for (const name of ['black', 'siamese', 'shorthair', 'orangeWhite']) {
    const { state, hold, step } = fixture(name)
    hold('Space', 'ShiftLeft', 'KeyG', 'KeyJ')
    for (const angled of [false, true]) {
      state.levelKeyboard = !angled
      assert.deepEqual(step(), [true, true])
      const cap = renderer.mapKeyboardEventToCap({ code: 'ShiftLeft' })
      const target = renderer.screenQuadPoint(1 - cap.xUnits - cap.widthUnits / 2, 1 - (cap.row + 0.5) / 5, angled)
      assert.ok(Math.abs(state.tailTip.x - target.x) < 0.1)
      assert.ok(Math.abs(state.tailTip.y - target.y) < 7)
    }
  }
})

test('secure focus clears existing feedback and blocks new strokes without replay on exit', () => {
  const { state, hold, typing, step } = fixture()
  hold('KeyA', 'KeyS', 'KeyD', 'KeyF')
  assert.deepEqual(step(), [true, true])
  typing.setSecureInput(true)
  hold('KeyA', 'Space', 'KeyB', 'KeyC')
  assert.equal(typing.active, false)
  assert.equal(state.passwordFieldFocused, true)
  assert.equal(state.floatingBadges.length, 0)
  assert.equal(Object.keys(state.keyGlow).length, 0)
  assert.equal(state._recentKeyTimes?.length, 0)
  assert.equal(state.tailTyping, 0)
  assert.equal(state.hindFootActive, 0)
  typing.setSecureInput(false)
  assert.deepEqual(step(), [false, false])
  assert.equal(state.floatingBadges.length, 0)
  hold('KeyA')
  assert.equal(state.floatingBadges.length, 1)
})
