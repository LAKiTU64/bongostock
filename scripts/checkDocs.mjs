import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const failures = []

function read(relativePath) {
  return readFileSync(join(projectRoot, relativePath), 'utf8')
}

const packageJson = JSON.parse(read('package.json'))
const version = packageJson.version
const scriptNames = new Set(Object.keys(packageJson.scripts))

// package.json 是 Tauri 打包版本的来源。
const cargoVersion = read('src-tauri/Cargo.toml').match(/^version = "(.+)"$/m)?.[1]
const lockVersion = read('Cargo.lock').match(/^\[\[package\]\]\nname = "bongo-stock"\nversion = "(.+)"$/m)?.[1]
const tauriVersion = JSON.parse(read('src-tauri/tauri.conf.json')).version

if (tauriVersion !== '../package.json') {
  failures.push('src-tauri/tauri.conf.json 的 version 应读取 ../package.json')
}

const recordedVersions = [
  ['src-tauri/Cargo.toml', cargoVersion],
  ['Cargo.lock', lockVersion],
  ['README.md', read('README.md').match(/^源码版本 \*\*(.+?)\*\*/m)?.[1]],
  ['CHANGELOG.md', read('CHANGELOG.md').match(/^## (\d+\.\d+\.\d+)(?:[ \t].*)?$/m)?.[1]],
]

for (const [file, claimed] of recordedVersions) {
  if (claimed === undefined) failures.push(`${file} 找不到客户端版本号`)
  else if (claimed !== version) failures.push(`${file} 声明版本 ${claimed}，package.json 是 ${version}`)
}

// 当前文档中的 pnpm 脚本必须存在。
const docFiles = ['README.md', 'docs/CLIENT_DEPLOYMENT.md', 'docs/DEVICE_TRANSFER_CHECKLIST.md', 'docs/EXTERNAL_MARKET_API_V1.md']
const scriptReference = /\bpnpm (?:run )?([a-z][\w:-]*)/g
// pnpm 的内置命令和直通命令不是 package.json 脚本。
const passthrough = new Set(['install', 'exec', 'tauri', 'run', 'add', 'remove', 'up', 'why', 'store', 'dlx', 'create', 'test'])

for (const file of docFiles) {
  if (!existsSync(join(projectRoot, file))) {
    failures.push(`文档 ${file} 不存在`)
    continue
  }

  for (const [, name] of read(file).matchAll(scriptReference)) {
    if (passthrough.has(name) || scriptNames.has(name)) continue

    failures.push(`${file} 引用了不存在的 pnpm 脚本 ${name}`)
  }
}

// 默认网关地址以客户端配置为准。
const defaultBaseUrl = read('src/stores/market.ts').match(/DEFAULT_BASE_URL = '(.+?)'/)?.[1]
const documentedBaseUrl = read('docs/EXTERNAL_MARKET_API_V1.md').match(/默认地址为 `(.+?)`/)?.[1]

if (!defaultBaseUrl) failures.push('src/stores/market.ts 找不到 DEFAULT_BASE_URL')
else if (defaultBaseUrl !== documentedBaseUrl)
  failures.push(`默认服务地址不一致：代码 ${defaultBaseUrl}，EXTERNAL_MARKET_API_V1.md ${documentedBaseUrl}`)

if (failures.length > 0) {
  console.error('文档一致性检查未通过：')
  for (const failure of failures) console.error(`- ${failure}`)
  process.exit(1)
}

console.log(`文档一致性检查通过：版本 ${version}，默认服务地址 ${defaultBaseUrl}`)
