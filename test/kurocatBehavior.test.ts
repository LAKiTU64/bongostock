import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test
import { test } from 'node:test'

import { PetBehavior } from '../src/kurocat/behavior'

test('petting and chime coexist; a hiss interrupts both but still accepts keyboard feedback', () => {
  const pet = new PetBehavior()
  assert.ok(pet.pet(10, 250))
  pet.announce('14:00')
  assert.ok(pet.isPetting(240))
  assert.equal(pet.chime, '14:00')
  assert.ok(pet.startAlert(250))
  assert.ok(pet.acceptsInput && !pet.canMoveLimbs)
  assert.equal(pet.isPetting(255), false)
  assert.equal(pet.chime, '')
  assert.equal(pet.pet(350, 500), false)
  pet.announce('15:00')
  assert.equal(pet.startAlert(400), false)
  assert.equal(pet.alertSeconds(750, 1), 0.5)
  assert.equal(pet.alertSeconds(1250, 1), undefined)
  assert.ok(pet.canMoveLimbs)
  assert.equal(pet.chime, '')
})

test('drag cancels a running alert and never queues later alerts or chimes', () => {
  const pet = new PetBehavior()
  pet.startAlert(50)
  pet.startDrag()
  assert.equal(pet.acceptsInput, false)
  assert.equal(pet.startAlert(200), false)
  pet.announce('15:00')
  pet.stopAlert()
  assert.equal(pet.dragging, true)
  pet.endDrag()
  assert.ok(pet.canMoveLimbs)
  assert.equal(pet.alertSeconds(250, 6), undefined)
  assert.equal(pet.chime, '')
})

test('hiding and password focus interrupt actions; returning never replays them', () => {
  for (const visible of [true, false]) {
    const pet = new PetBehavior()
    pet.startAlert(0)
    pet.setEnvironment(visible, visible)
    assert.equal(pet.alerting, false)
    assert.equal(pet.startAlert(10), false)
    assert.equal(pet.pet(10, 150), false)
    pet.announce('16:00')
    pet.setEnvironment(true, false)
    assert.equal(pet.chime, '')
    assert.equal(pet.isPetting(30), false)
    assert.ok(pet.startAlert(50))
  }
})
