import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
// eslint-disable-next-line test/no-import-node-test
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

import type { KurocatRuntime } from '../src/kurocat/runtime'

import { hydrateTailSetting } from '../src/kurocat/smartTail'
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
  let now = 0
  const hold = (...keys: string[]) => keys.forEach(key => typing.press('KeyboardPress', key, skin, now))
  const release = (...keys: string[]) => keys.forEach(key => typing.release('KeyboardRelease', key, now))
  function advance(ms: number, holdingMouse = false, allowMotion = true) {
    const end = now + ms
    while (now < end) {
      const next = Math.min(end, now + 16)
      const dt = (next - now) / 1000
      now = next
      state.time = now / 1000
      const active = typing.step(now, dt, holdingMouse, allowMotion)
      renderer.stepPhysicsExtras(state, skin, active ? 'typing' : 'idle', dt)
    }
  }
  function type(keys = ['KeyH', 'KeyE', 'KeyL', 'KeyP'], interval = 120) {
    for (const key of keys) {
      hold(key)
      release(key)
      advance(interval)
    }
  }
  return { typing, state, skin, advance, hold, release, type }
}

test('the two-state switch migrates the old preference without changing partial syncs', () => {
  for (const typingMode of ['both', 'tail', 'foot', 'paws']) {
    assert.deepEqual(hydrateTailSetting({ typingMode, interactionCount: 402 }), {
      smartTail: typingMode === 'both' || typingMode === 'tail',
      interactionCount: 402,
    })
  }
  assert.deepEqual(hydrateTailSetting({ smartTail: false, typingMode: 'both' }), { smartTail: false })
  assert.deepEqual(hydrateTailSetting({ interactionCount: 403 }), { interactionCount: 403 })
})

test('a quick Return reaches the key even when released before the first frame; cooldown survives recovery', () => {
  const { hold, release, advance, state, type } = fixture()
  type()
  hold('Return')
  release('Return')
  advance(165)
  assert.equal(state.tailTyping, 1)
  assert.equal(state.leftPawActive || state.rightPawActive, false)
  assert.equal(state.floatingBadges.length, 5)
  advance(240)
  assert.equal(state.tailTyping, 0)
  assert.equal(state.tailStroke, undefined)
  type(undefined, 70)
  hold('Return')
  advance(165)
  assert.equal(state.tailTyping, 0)
  release('Return')
  type()
  hold('KpReturn')
  advance(950)
  assert.equal(state.tailTyping, 1)
  release('KpReturn')
  advance(210)
  assert.equal(state.tailTyping, 0)
})

test('isolated Return, repeats, stale bursts and shortcuts do not cause a flourish', () => {
  for (const modifier of ['ControlLeft', 'Alt', 'MetaRight']) {
    const { hold, type, advance, state } = fixture()
    type()
    hold(modifier, 'ShiftLeft', 'Return')
    advance(180)
    assert.equal(state.tailTyping, 0)
  }
  const { hold, release, advance, state, type } = fixture()
  hold('KeyA', 'KeyA', 'KeyA', 'KeyA', 'ScrollLock')
  assert.equal(state.floatingBadges.length, 1)
  release('KeyA')
  hold('Return', 'Return')
  advance(160)
  assert.equal(state.tailTyping, 0)
  release('Return')
  type(undefined, 400)
  hold('Return')
  advance(160)
  assert.equal(state.tailTyping, 0)
  release('Return')
  type()
  advance(340)
  hold('Return')
  advance(160)
  assert.equal(state.tailTyping, 0)
})

test('chords keep their assignments until release, excess keys only light up', () => {
  const { hold, release, advance, state } = fixture()
  hold('KeyA', 'KeyJ')
  advance(200)
  assert.ok(state.leftPawActive && state.rightPawActive)
  assert.equal(state.tailTyping, 0)
  hold('Space')
  advance(200)
  assert.equal(state.hindFootActive, 0)
  assert.equal(state.tailTyping, 1)
  const { x, y } = state.tailTip
  hold('KeyG', 'KeyH')
  advance(250)
  assert.ok(state.hindFootActive > 0.95)
  assert.equal(Object.keys(state.keyGlow).length, 5)
  release('KeyJ', 'KeyA')
  advance(180)
  assert.ok(!state.leftPawActive && !state.rightPawActive)
  assert.equal(state.tailTip.x, x)
  assert.equal(state.tailTip.y, y)
  assert.ok(state.hindFootActive > 0.95)
  release('Space')
  advance(220)
  assert.equal(state.tailTyping, 0)
  assert.ok(state.hindFootActive > 0.95)
  release('KeyG', 'KeyH')
  advance(300)
  assert.equal(state.hindFootActive, 0)
})

test('only real mouse use reserves a paw, not the lingering mouse pose', () => {
  for (const kind of ['moving', 'pressed', 'resting']) {
    const { typing, skin, advance, state, release } = fixture()
    if (kind === 'pressed') typing.press('MousePress', 'Left', skin, 0)
    advance(100, true)
    for (const key of ['KeyJ', 'KeyK']) {
      typing.press('KeyboardPress', key, skin, 100, { mouseMoving: kind === 'moving' })
    }
    advance(200, true)
    assert.equal(state.tailTyping, Number(kind !== 'resting'))
    typing.release('MouseRelease', 'Left', 300)
    advance(180)
    assert.equal(state.tailTyping, Number(kind !== 'resting'))
    release('KeyJ', 'KeyK')
    advance(300)
    assert.equal(state.tailTyping, 0)
  }
})

test('switching off cancels immediately; re-enabling does not reinterpret a chord', () => {
  const { typing, hold, advance, state, release, type } = fixture()
  hold('KeyA', 'KeyJ', 'KeyK')
  advance(200)
  assert.equal(state.tailTyping, 1)
  typing.setSmartTail(false)
  assert.equal(state.tailTyping, 0)
  release('KeyK')
  hold('Space')
  advance(200)
  assert.ok(state.hindFootActive > 0.95)
  release('KeyA', 'KeyJ', 'Space')
  type()
  hold('Return')
  advance(165)
  assert.equal(state.tailTyping, 0)
  typing.setSmartTail(true)
  advance(180)
  assert.equal(state.tailTyping, 0)
})

test('all four stock skins reach the actual key on flat, angled and mirrored keyboards', () => {
  for (const name of ['black', 'siamese', 'shorthair', 'orangeWhite']) {
    const { state, skin, hold, advance } = fixture(name)
    hold('Space', 'KeyG', 'ShiftLeft', 'KeyJ')
    for (const angled of [false, true]) {
      for (const flipped of [false, true]) {
        state.levelKeyboard = !angled
        state.horizontalFlip = flipped
        advance(300)
        assert.ok(state.hindFootActive > 0.95)
        assert.equal(state.tailTyping, 1)
        const cap = renderer.mapKeyboardEventToCap({ code: 'ShiftLeft' })
        const target = renderer.screenQuadPoint(1 - cap.xUnits - cap.widthUnits / 2, 1 - (cap.row + 0.5) / 5, angled)
        const { tip } = renderer.tailCurve(184, 226, state, skin)
        assert.ok(Math.hypot(tip.x - target.x, tip.y - target.y) < 0.1)
      }
    }
  }
})

test('artwork skins retain their own gestures rather than borrowing the standard tail', () => {
  const { skin, type, hold, state, advance } = fixture()
  skin.typingStyle = 'douni'
  type()
  hold('Return', 'KeyJ', 'KeyG')
  assert.ok(state.douniSlapTimer > 0)
  advance(180)
  assert.equal(state.tailTyping, 0)
  assert.equal(state.hindFootActive, 0)
})

test('hissing keeps glow and badges but never replays interrupted gestures or keys pressed during the alert', () => {
  const { skin, typing, hold, state, advance } = fixture()
  hold('KeyJ', 'KeyA', 'KeyD')
  advance(180)
  typing.cancelGestures()
  typing.press('KeyboardPress', 'Return', skin, 180, { feedbackOnly: true })
  advance(300, false, false)
  assert.equal(state.floatingBadges.length, 4)
  assert.equal(Object.keys(state.keyGlow).length, 4)
  assert.equal(state.leftPawActive || state.rightPawActive, false)
  advance(220)
  assert.equal(state.leftPawActive || state.rightPawActive, false)
  assert.equal(state.tailTyping, 0)
})

test('secure focus clears existing feedback and blocks new strokes without replay on exit', () => {
  const { state, hold, typing, advance } = fixture()
  hold('KeyA', 'KeyS', 'KeyD', 'KeyF')
  advance(260)
  assert.ok(state.hindFootActive > 0.95 && state.tailTyping === 1)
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
  advance(250)
  assert.equal(state.tailTyping, 0)
  assert.equal(state.floatingBadges.length, 0)
  hold('KeyA')
  assert.equal(state.floatingBadges.length, 1)
})
