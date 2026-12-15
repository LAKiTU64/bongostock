import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import process from 'node:process'

// Build an optimized local app without producing a release disk image or rebuilding
// the entire Rust dependency graph. Use the checked-in icons as-is.
const mac = process.platform === 'darwin'
const dest = resolve(process.env.CARGO_TARGET_DIR || 'target')
const cli = resolve('node_modules/@tauri-apps/cli/tauri.js')
execFileSync(process.execPath, [cli, 'build', '--features', 'preview', '--config', JSON.stringify({ build: { beforeBuildCommand: 'node node_modules/vite/bin/vite.js build' } }), ...(mac ? ['--bundles', 'app'] : ['--no-bundle']), '--ci', '--', '--locked'], {
  stdio: 'inherit',
  env: { ...process.env, CARGO_TARGET_DIR: dest },
})
if (mac) {
  const app = resolve(dest, 'release/bundle/macos/BongoStock.app')
  execFileSync('codesign', ['--force', '--sign', '-', '--identifier', 'com.bongostock.desktop', '--requirements', '=designated => identifier "com.bongostock.desktop"', app], { stdio: 'inherit' })
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' })
}
