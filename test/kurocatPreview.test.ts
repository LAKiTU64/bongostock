import assert from 'node:assert/strict'
import { test } from 'node:test'

import { kurocatKeyCode } from '../src/kurocat/input'
import { compactPetLayout, KUROCAT_PET_SIZE } from '../src/utils/petLayout'

test('maps physical input to represented keycaps and leaves extended keys unmapped', () => {
  assert.equal(kurocatKeyCode('KeyA'), 'KeyA')
  assert.equal(kurocatKeyCode('Num7'), 'Digit7')
  assert.equal(kurocatKeyCode('Backspace'), 'Backspace')
  assert.equal(kurocatKeyCode('RightArrow'), 'ArrowRight')
  assert.equal(kurocatKeyCode('LeftBracket'), 'BracketLeft')
  assert.equal(kurocatKeyCode('KpReturn'), 'NumpadEnter')
  assert.equal(kurocatKeyCode('AltGr'), 'AltRight')
  assert.equal(kurocatKeyCode('MetaRight'), 'MetaRight')
  assert.equal(kurocatKeyCode('ScrollLock'), undefined)
  assert.equal(kurocatKeyCode('RawKey(WinVirtualKeycode(183))'), undefined)
  assert.equal(kurocatKeyCode('toString'), undefined)
})

test('the preview has equal physical size on Windows across display scale factors', () => {
  assert.equal(KUROCAT_PET_SIZE.width / KUROCAT_PET_SIZE.height, 360 / 320)

  const standard = compactPetLayout(100, 1)
  const hidpi = compactPetLayout(100, 2)

  assert.equal(standard.windowWidth, 2 * hidpi.windowWidth)
  assert.equal(standard.windowHeight, 2 * hidpi.windowHeight)
})
