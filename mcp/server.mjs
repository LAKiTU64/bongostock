#!/usr/bin/env node
import { randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'

const bundled = new URL('./format.mjs', import.meta.url)
const formatModule = await import(bundled.href).catch(error => {
  if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error
  return import('../src/kurocat/format.mjs')
})
const { validateSkin, MAX_SKIN_BYTES } = formatModule
const specUrl = new URL('./spec.js', import.meta.url)
const specSource = await readFile(specUrl, 'utf8').catch(error => {
  if (error.code !== 'ENOENT') throw error
  return readFile(new URL('../public/vendor/kurocat/spec.js', import.meta.url), 'utf8')
})
const globals = { window: {}, atob }
runInNewContext(specSource, globals, { filename: 'kurocat-spec.js' })
const spec = globals.window.KuroSpec
const dataArg = process.argv.indexOf('--app-data')
const appData = dataArg < 0 ? defaultAppData() : process.argv[dataArg + 1]
if (!appData || !isAbsolute(appData)) throw new Error('--app-data requires an absolute directory')
const library = join(appData, 'kurocat')
const queue = join(library, 'mcp')
const workshop = 'https://workshop.kurocat.cc/'
const extensions = { cat: 'kurocat', keyboard: 'kurokb' }
const community = { cat: ['community', 'skin.kurocat'], keyboard: ['community-keyboards', 'keyboard.json'] }
const builtins = [
  ...spec.OFFICIAL_TEMPLATES.map(({ id, fallback }) => ({ kind: 'cat', id: 'kurocat:' + id, name: fallback.name, author: fallback.author })),
  { kind: 'keyboard', id: 'kurokb:cream', name: 'Classic Cream' },
  { kind: 'keyboard', id: 'kurokb:graphite', name: 'Graphite' },
  { kind: 'keyboard', id: 'kurokb:retro-cream', name: 'Retro Cream' },
]
const keyboardColors = {
  mouseBody: '#eee9e0', mouseBorder: '#756754', wheel: '#d7b65c',
  base: '#6e6254', deck: '#eee9e0', key: '#fffaf2',
  keyBorder: '#988675', accent: '#e5bd59', darkText: true,
}

function defaultAppData() {
  const identifier = 'com.bongostock.desktop'
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', identifier)
  if (process.platform === 'win32') return join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), identifier)
  return join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), identifier)
}

function assetKind(value) {
  if (value !== 'cat' && value !== 'keyboard') throw new Error('kind must be cat or keyboard')
  return value
}

function checked(kind, skin) {
  return validateSkin(spec, assetKind(kind), JSON.stringify(skin))
}

function createCat(args) {
  const template = spec.OFFICIAL_TEMPLATES.find(({ id }) => id === (args.template ?? 'black'))
  if (!template) throw new Error('Unknown cat template')
  const { fallback } = template
  const skin = {
    ...fallback,
    name: args.name,
    author: args.author ?? '',
    palette: { ...fallback.palette, ...args.palette },
    shape: { ...fallback.shape, ...args.shape },
    marks: args.marks ?? fallback.marks,
    regions: args.regions ?? fallback.regions,
  }
  const raw = checked('cat', skin).raw
  const portable = spec.sanitizeForExport(raw)
  checked('cat', portable)
  return { kind: 'cat', filename: 'skin.kurocat', skin: portable }
}

function createKeyboard(args) {
  const skin = { formatVersion: 1, name: args.name, author: args.author ?? '', colors: { ...keyboardColors, ...args.colors } }
  const result = checked('keyboard', skin)
  return { kind: 'keyboard', filename: 'keyboard.kurokb', skin: { ...skin, colors: result.colors } }
}

async function remoteText(path) {
  const response = await fetch(new URL(path, workshop), { redirect: 'error', signal: AbortSignal.timeout(12000) })
  if (!response.ok || !response.body) throw new Error('Workshop returned HTTP ' + response.status)
  const buffers = []
  let length = 0
  for await (const chunk of response.body) {
    length += chunk.length
    if (length > MAX_SKIN_BYTES) throw new Error('Workshop file is too large')
    buffers.push(chunk)
  }
  return Buffer.concat(buffers).toString('utf8')
}

async function browse(args) {
  const kind = assetKind(args.kind)
  const index = JSON.parse((await remoteText(community[kind][0] + '/index.json')).replace(/^\uFEFF/, ''))
  const entries = Array.isArray(index) ? index : index.skins ?? index.keyboards ?? index.items
  if (!Array.isArray(entries)) throw new Error('Invalid Workshop catalog')
  const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : ''
  const limit = Math.min(50, Math.max(1, Number.isInteger(args.limit) ? args.limit : 20))
  return entries.map(({ id, name, title, author, description, slug }) => ({ id: slug ?? id, name: name ?? title, author, description }))
    .filter(entry => typeof entry.id === 'string' && (!query || Object.values(entry).some(value => typeof value === 'string' && value.toLowerCase().includes(query))))
    .slice(0, limit)
}

async function readLocalSkin(path, kind) {
  const buffers = []
  let size = 0
  for await (const chunk of createReadStream(path)) {
    size += chunk.length
    if (size > MAX_SKIN_BYTES) throw new Error('Local skin is too large')
    buffers.push(chunk)
  }
  return validateSkin(spec, kind, Buffer.concat(buffers).toString('utf8'))
}

async function installed() {
  const entries = await readdir(library, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  const result = builtins.map(entry => ({ ...entry, builtIn: true }))
  for (const entry of entries) {
    const match = /^[a-f0-9]{64}\.(kurocat|kurokb)$/.exec(entry.name)
    if (!match || !entry.isFile()) continue
    const kind = match[1] === extensions.cat ? 'cat' : 'keyboard'
    try {
      const { name, author } = await readLocalSkin(join(library, entry.name), kind)
      result.push({ id: entry.name, kind, name, author, builtIn: false })
    } catch {
      // A file removed by the desktop or invalid skin is absent from its library.
    }
  }
  return result
}

async function requestSkin(request) {
  const id = Date.now() + '-' + randomUUID()
  const pending = join(queue, 'pending')
  await mkdir(pending, { recursive: true, mode: 0o700 })
  const temporary = join(pending, id + '.tmp')
  try {
    await writeFile(temporary, JSON.stringify(request), { flag: 'wx', mode: 0o600 })
    await rename(temporary, join(pending, id + '.json'))
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
  const receipt = join(queue, 'receipts', id + '.json')
  for (let attempt = 0; attempt < 34; attempt += 1) {
    await delay(150)
    try {
      const result = JSON.parse(await readFile(receipt, 'utf8'))
      return { requestId: id, ...result }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
  return { requestId: id, status: 'pending', message: 'BongoStock will apply this request when its desktop process is available.' }
}

async function install(kind, skin) {
  checked(kind, skin)
  return requestSkin({ action: 'install', kind, skin })
}

const string = { type: 'string' }
const kindProperty = { type: 'string', enum: ['cat', 'keyboard'] }
const object = { type: 'object' }
const tools = [
  {
    name: 'generate_cat_skin', description: 'Generate a KuroCat-compatible cat skin. Pass its skin to install_skin to apply it.',
    properties: {
      name: string, author: string, template: { type: 'string', enum: spec.OFFICIAL_TEMPLATES.map(({ id }) => id) },
      palette: object, shape: object, marks: { type: 'array', items: object }, regions: { type: 'array', items: object },
    },
    required: ['name'], run: createCat,
  },
  {
    name: 'generate_keyboard_theme', description: 'Generate a keyboard and mouse theme from optional six-digit hex colors.',
    properties: {
      name: string, author: string, colors: {
        type: 'object',
        properties: Object.fromEntries(Object.entries(keyboardColors).map(([name, value]) => [name, { type: typeof value }])),
        additionalProperties: false,
      },
    },
    required: ['name'], run: createKeyboard,
  },
  {
    name: 'validate_kurocat_json', description: 'Validate a skin object or JSON string against the desktop importer.',
    properties: { kind: kindProperty, skin: { anyOf: [object, string] } }, required: ['kind', 'skin'],
    run: ({ kind, skin }) => {
      const { name, author } = typeof skin === 'string' ? validateSkin(spec, assetKind(kind), skin) : checked(kind, skin)
      return { valid: true, kind, name, author }
    },
  },
  {
    name: 'browse_community_plaza', description: 'Search the official KuroCat Workshop catalog by name, author or ID.',
    properties: { kind: kindProperty, query: string, limit: { type: 'integer', minimum: 1, maximum: 50 } },
    required: ['kind'], run: async args => ({ items: await browse(args) }),
  },
  {
    name: 'install_community_asset', description: 'Download an official Workshop skin by ID and apply it to BongoStock.',
    properties: { kind: kindProperty, id: string }, required: ['kind', 'id'],
    run: async ({ kind, id }) => {
      if (typeof id !== 'string' || !/^[a-z0-9_-]{1,128}$/i.test(id)) throw new Error('Invalid Workshop ID')
      const [section, filename] = community[assetKind(kind)]
      const raw = await remoteText(section + '/' + id + '/' + filename)
      validateSkin(spec, kind, raw)
      return requestSkin({ action: 'install', kind, raw })
    },
  },
  {
    name: 'install_skin', description: 'Install and apply the supplied skin object. A closed desktop picks it up on next launch.',
    properties: { kind: kindProperty, skin: object }, required: ['kind', 'skin'],
    run: ({ kind, skin }) => install(kind, skin),
  },
  {
    name: 'get_request_status', description: 'Check the result of a previously queued desktop request.',
    properties: { requestId: string }, required: ['requestId'],
    run: async ({ requestId }) => {
      if (typeof requestId !== 'string' || !/^\d{13}-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(requestId)) {
        throw new Error('Invalid request ID')
      }
      try {
        const result = JSON.parse(await readFile(join(queue, 'receipts', requestId + '.json'), 'utf8'))
        return { requestId, ...result }
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
      const pending = await readdir(join(queue, 'pending')).catch(error => {
        if (error.code === 'ENOENT') return []
        throw error
      })
      return { requestId, status: pending.includes(requestId + '.json') ? 'pending' : 'unknown' }
    },
  },
  {
    name: 'list_installed_skins', description: 'List built-in and previously installed cat skins and keyboard themes.',
    properties: {}, required: [], run: async () => ({ items: await installed() }),
  },
  {
    name: 'apply_skin', description: 'Switch the desktop to an installed skin ID.',
    properties: { id: string }, required: ['id'],
    run: async ({ id }) => {
      const entry = (await installed()).find(item => item.id === id)
      if (!entry) throw new Error('Skin is not installed')
      return requestSkin({ action: 'apply', kind: entry.kind, skinId: id })
    },
  },
]

const protocols = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
function send(id, result, error) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...(error ? { error } : { result }) }) + '\n')
}

async function handle(request) {
  if (!request || request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
    send(request?.id ?? null, undefined, { code: -32600, message: 'Invalid request' })
    return
  }
  const { id, method, params } = request
  if (id === undefined) return
  if (method === 'initialize') {
    const protocolVersion = protocols.includes(params?.protocolVersion) ? params.protocolVersion : protocols[0]
    send(id, { protocolVersion, serverInfo: { name: 'BongoStock Skins', version: '1.0.0' }, capabilities: { tools: {} } })
  } else if (method === 'ping') {
    send(id, {})
  } else if (method === 'tools/list') {
    send(id, { tools: tools.map(({ name, description, properties, required }) => ({
      name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false },
    })) })
  } else if (method === 'tools/call') {
    const tool = tools.find(({ name }) => name === params?.name)
    if (!tool) {
      send(id, undefined, { code: -32602, message: 'Unknown tool' })
      return
    }
    try {
      const args = params.arguments ?? {}
      if (typeof args !== 'object' || Array.isArray(args) || tool.required.some(key => args[key] === undefined)) throw new Error('Missing tool arguments')
      const result = await tool.run(args)
      send(id, {
        content: [{ type: 'text', text: JSON.stringify(result) }],
        structuredContent: result,
        ...(result.status === 'rejected' ? { isError: true } : {}),
      })
    } catch (error) {
      send(id, { content: [{ type: 'text', text: error.message }], isError: true })
    }
  } else {
    send(id, undefined, { code: -32601, message: 'Method not found' })
  }
}

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
for await (const line of lines) {
  if (!line.trim()) continue
  try {
    if (Buffer.byteLength(line) > MAX_SKIN_BYTES * 2) throw new Error('Request too large')
    await handle(JSON.parse(line))
  } catch {
    send(null, undefined, { code: -32700, message: 'Invalid or oversized JSON' })
  }
}
