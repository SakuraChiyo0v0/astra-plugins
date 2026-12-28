// 定稿前从源码生成发布归档并逐文件验收。只在内存里解档，不修改缓存和索引。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { buffer } from 'node:stream/consumers'
import { gunzipSync } from 'node:zlib'
import { extract } from 'tar-stream'
import { compile, digest, manifests } from './build.mjs'

const inspect = `
  import assert from 'node:assert/strict'
  import {buffer} from 'node:stream/consumers'
  const entry = await buffer(process.stdin)
  const plugin = (await import('data:text/javascript;base64,' + entry.toString('base64'))).default
  assert.deepEqual(Object.keys(plugin), ['domain'])
  assert.equal(typeof plugin.domain, 'function')
`

async function unpack(bytes) {
  const files = new Map()
  const stream = extract()
  const tasks = []
  stream.on('entry', (header, entry, next) => {
    tasks.push(
      buffer(entry)
        .then((contents) => {
          assert.equal(header.type, 'file')
          assert.equal(header.mode, 0o444)
          assert.equal(header.uid, 0)
          assert.equal(header.gid, 0)
          assert.equal(+header.mtime, 0)
          assert.ok(!files.has(header.name))
          files.set(header.name, contents)
        })
        .then(() => next(), next),
    )
  })
  const done = once(stream, 'finish')
  stream.end(gunzipSync(bytes))
  await done
  await Promise.all(tasks)
  assert.deepEqual([...files.keys()], ['plugin.json', 'commands.json', 'dist/index.mjs'])
  return files
}

const all = manifests()
const requested = process.argv.slice(2)
const selected = requested.length
  ? requested
  : [...all.keys()].filter((id) => all.get(id).hooks.includes('domain')).sort()
const packages = []
for (const id of selected) {
  assert.ok(all.get(id)?.hooks.includes('domain'), `未找到原生业务域 ${id}`)
  const { ref, bytes } = await compile(id)
  const files = await unpack(bytes)
  assert.equal(digest(bytes), ref.sha256)
  assert.equal(digest(files.get('commands.json')), ref.commandsSha256)
  const commands = JSON.parse(files.get('commands.json'))
  assert.deepEqual(JSON.parse(files.get('plugin.json')), all.get(id))

  const source = files.get('dist/index.mjs')
  const result = spawnSync(process.execPath, ['--permission', '--input-type=module', '--eval', inspect], {
    shell: false,
    windowsHide: true,
    input: source,
    timeout: 15_000,
    maxBuffer: 16 * 1024 * 1024,
    env: { SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR },
  })
  assert.equal(result.status, 0, `${id} 仅导入入口时访问了受限能力或入口无效`)
  packages.push({
    id,
    version: ref.version,
    commands: commands.length,
    hidden: commands.filter((c) => c.hidden).length,
    bytes: bytes.length,
    sha256: ref.sha256,
  })
}
console.log(
  JSON.stringify({
    node: process.version,
    count: packages.length,
    digest: digest(JSON.stringify(packages)),
    packages,
  }),
)
