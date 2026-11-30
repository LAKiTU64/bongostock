import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// eslint-disable-next-line test/no-import-node-test
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

test('MCP lists and validates cat skins containing Workshop PNG textures', async () => {
  const data = await mkdtemp(join(tmpdir(), 'bongostock-mcp-'))
  const server = fileURLToPath(new URL('../mcp/server.mjs', import.meta.url))
  const raw = JSON.stringify({
    formatVersion: 1,
    name: 'Painted cat',
    palette: { body: '#554433' },
    partTextures: {
      head: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==',
    },
  })
  const id = `${createHash('sha256').update(raw).digest('hex')}.kurocat`
  try {
    await mkdir(join(data, 'kurocat'))
    await writeFile(join(data, 'kurocat', id), raw)
    const stdout = await new Promise<string>((resolve, reject) => {
      const child = execFile(process.execPath, [server, '--app-data', data], (error, output) => {
        if (error) reject(error)
        else resolve(output)
      })
      child.stdin?.end([
        { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'validate_kurocat_json', arguments: { kind: 'cat', skin: raw } } },
        { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_installed_skins' } },
      ].map(request => JSON.stringify(request)).join('\n'))
    })
    const [validation, listing] = stdout.trim().split('\n').map(line => JSON.parse(line))
    assert.equal(validation.result.structuredContent?.valid, true, JSON.stringify(validation))
    assert.deepEqual(listing.result.structuredContent.items.find((item: { id: string }) => item.id === id), {
      id,
      kind: 'cat',
      name: 'Painted cat',
      author: '',
      builtIn: false,
    })
  } finally {
    await rm(data, { recursive: true, force: true })
  }
})
