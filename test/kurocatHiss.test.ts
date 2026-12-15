import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
// eslint-disable-next-line test/no-import-node-test
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

import type { KurocatRuntime, KurocatSkin } from '../src/kurocat/runtime'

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
  const seated: KurocatSkin[] = []
  renderer.drawScene = (_, cat, state) => {
    seated.push(cat)
    assert.equal(JSON.stringify(state), original)
  }
  for (const coat of ['black', 'shorthair', 'orangeWhite', 'siamese']) {
    const host = skin(coat)
    const options = { kbTheme: 'retroCream', whiteOutline: coat !== 'orangeWhite' }
    draw(ctx, 0, host, live, options)
    assert.deepEqual(eyes, [])
    for (const t of [1.1, 1.81, 3.12, 4.41]) {
      draw(ctx, t, host, live, options)
      assert.deepEqual(eyes.splice(0), [host, host, visitor, visitor])
      assert.equal(depth(), 0)
    }
    draw(ctx, HISS_SECONDS, host, live, options)
    assert.deepEqual(eyes, [])
    assert.deepEqual(seated.splice(0), [host, host])
    assert.equal(JSON.stringify(live), original)
  }
})
