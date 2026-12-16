import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
// eslint-disable-next-line test/no-import-node-test
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

import type { KurocatRuntime, KurocatSkin, KurocatState } from '../src/kurocat/runtime'

import { createHissRenderer, HISS_SECONDS } from '../src/kurocat/hiss'

function rendererFixture() {
  const window = {} as { KuroRenderer: KurocatRuntime['renderer'], KuroSpec: KurocatRuntime['spec'] }
  for (const file of ['spec.js', 'renderer.js']) {
    runInNewContext(readFileSync(new URL(`../public/vendor/kurocat/${file}`, import.meta.url), 'utf8'), { window })
  }
  const { KuroRenderer: renderer, KuroSpec: spec } = window
  const skin = (name: string) => spec.resolveSkin(JSON.parse(readFileSync(new URL(`../src/kurocat/${name}.kurocat`, import.meta.url), 'utf8')))
  return { renderer, spec, skin }
}

// Run the actual rig and vendor primitives without a webview. Invalid coordinates
// or an unbalanced transform would otherwise leak into all following idle frames.
function drawingContext() {
  let depth = 0
  const gradient = { addColorStop() {} }
  const ctx = new Proxy({
    canvas: { width: 486, height: 432 },
    save() {
      depth++
    },
    restore() {
      assert.ok(--depth >= 0)
    },
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    measureText: () => ({ width: 6 }),
  }, {
    get(target, key) {
      if (key in target) return Reflect.get(target, key)
      return (...args: unknown[]) => {
        for (const n of args) {
          if (typeof n === 'number') assert.ok(Number.isFinite(n), String(key))
        }
      }
    },
  }) as unknown as CanvasRenderingContext2D
  return { ctx, depth: () => depth }
}

test('a market alert brings in the same visitor for every coat and hands the original pose back intact', () => {
  const runtime = rendererFixture()
  const { renderer, skin } = runtime
  const visitor = skin('siamese')
  const draw = createHissRenderer(runtime, visitor)
  const { ctx, depth } = drawingContext()
  const live = renderer.createDefaultState()
  live.headYaw = 0.42
  live.leftPawActive = true
  live.leftPaw = { x: 80, y: 245 }
  const original = JSON.stringify(live)
  const eyes: KurocatSkin[] = []
  const drawEye = renderer.drawEye3D
  renderer.drawEye3D = (...args) => {
    eyes.push(args[6])
    drawEye(...args)
  }
  const scenes: { cat: KurocatSkin, state: KurocatState }[] = []
  const drawScene = renderer.drawScene
  renderer.drawScene = (context, cat, state, options) => {
    scenes.push({ cat, state })
    drawScene(context, cat, state, options)
  }
  for (const coat of ['black', 'shorthair', 'orangeWhite', 'siamese']) {
    const host = skin(coat)
    const options = { kbTheme: 'retroCream', whiteOutline: coat !== 'orangeWhite' }
    for (const t of [0, 0.65, 1.1, 1.42, 1.81, 2.35, 3.12, 3.7, 4.41, HISS_SECONDS]) {
      draw(ctx, t, host, live, options)
      // Only the visitor uses the side-view rig. The resident never loses its coat.
      assert.equal(scenes.length, 1)
      const scene = scenes.pop()!
      assert.equal(scene.cat, host)
      if (t === 0 || t === HISS_SECONDS) assert.equal(scene.state, live)
      assert.deepEqual(eyes.splice(0), t >= 0.65 && t <= 3.12 ? [visitor, visitor] : [])
      assert.equal(depth(), 0)
      assert.equal(JSON.stringify(live), original)
    }
  }
})

test('the seated cat recoils, squints in one continuous motion and returns to the current pose', () => {
  const runtime = rendererFixture()
  const draw = createHissRenderer(runtime, runtime.skin('siamese'))
  const { ctx } = drawingContext()
  const live = runtime.renderer.createDefaultState()
  const host = runtime.skin('black')
  let frame = live
  runtime.renderer.drawScene = (_, __, state) => {
    frame = state
  }
  function at(t: number) {
    draw(ctx, t, host, live, { kbTheme: 'retroCream' })
    return frame
  }
  assert.equal(HISS_SECONDS, 4.48)
  const startled = at(1.8).startle!
  assert.equal(startled.scale, 0.91)
  assert.equal(startled.shift, 16)
  assert.ok(startled.pawLift.every(lift => lift > 0.7))
  let coverage = 0
  for (let i = 90; i <= 127; i++) {
    const { drop } = at(i / 50).startle!.eyelid
    assert.ok(drop > coverage && drop - coverage < 0.025)
    coverage = drop
  }
  assert.ok(coverage > 0.4)
  const settling = at(3.4).startle!
  assert.ok(settling.pawLift[0] > 0)
  assert.equal(settling.pawLift[1], 0)
  assert.equal(at(3.68).blinkProgress, 1)
  live.headYaw = -0.35
  assert.equal(at(HISS_SECONDS), live)
  assert.equal(live.startle, undefined)
})
