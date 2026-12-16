import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'

test('the production prebuild runs only web and icon tasks, even when build:preview exists', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const tauri = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'))
  assert.equal(tauri.build.beforeBuildCommand, 'pnpm build')
  assert.ok(pkg.scripts['build:preview'])
  assert.deepEqual(pkg.scripts.build.split(/\s+/), ['run-s', 'build:vite', 'build:icon'])
  assert.ok(!tauri.build.features?.includes('preview'))
})
