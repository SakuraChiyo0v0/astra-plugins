import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

const { unpackIndex } = await import(pathToFileURL(resolve('scripts/registry.mjs')).href)
const read = (name: string) => JSON.parse(readFileSync('registry/' + name + '.json', 'utf8'))

test('迁移后正式批次由独立插件密钥签发，保留原预览及历史包记录', () => {
  const published = read('stable')
  const current = unpackIndex(published)
  const legacy = unpackIndex(read('index'))
  assert.equal(current.channel, 'stable')
  assert.ok(current.sequence >= 15)
  assert.equal(published.keyId, read('plugin-root').keyId)
  assert.notEqual(published.keyId, read('root').keyId)
  assert.equal(legacy.channel, 'preview')
  assert.deepEqual(current.packages.slice(0, 2), legacy.packages.slice(0, 2))
  assert.throws(() => unpackIndex({ ...published, keyId: read('root').keyId }), /签名/)
  assert.throws(() => unpackIndex({ ...published, signed: read('index').signed }), /签名/)
})
