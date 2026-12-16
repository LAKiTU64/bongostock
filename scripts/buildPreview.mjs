import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import process from 'node:process'

// Keep the optimized preview and its bundled web assets out of the release paths.
const mac = process.platform === 'darwin'
const dest = resolve(process.env.CARGO_TARGET_DIR || 'target', 'preview')
const cli = resolve('node_modules/@tauri-apps/cli/tauri.js')
const build = {
  beforeBuildCommand: 'node node_modules/vite/bin/vite.js build --outDir target/preview/frontend',
  frontendDist: '../target/preview/frontend',
}
execFileSync(process.execPath, [cli, 'build', '--features', 'preview', '--config', JSON.stringify({ build }), ...(mac ? ['--bundles', 'app'] : ['--no-bundle']), '--ci', '--', '--locked'], {
  stdio: 'inherit',
  env: { ...process.env, CARGO_TARGET_DIR: dest },
})
if (mac) {
  const app = resolve(dest, 'release/bundle/macos/BongoStock.app')
  execFileSync('codesign', ['--force', '--sign', '-', '--identifier', 'com.bongostock.desktop', '--requirements', '=designated => identifier "com.bongostock.desktop"', app], { stdio: 'inherit' })
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' })
}
