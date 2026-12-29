// 本地开发索引只含显式选择的包和它们的依赖。不会改动签名索引或发布缓存。
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { compile, manifests, json } from './build.mjs'

const [directory, ...requested] = process.argv.slice(2)
if (!directory || requested.length === 0) throw new Error('用法 npm run pack:local -- <新目录> <插件 ID> ...')
const all = manifests()
const selected = new Set()
function include(name) {
  const meta = all.get(name)
  if (!meta) throw new Error('未找到插件 ' + name)
  if (selected.has(name)) return
  selected.add(name)
  for (const dependency of Object.keys(meta.dependencies)) include(dependency)
}
const profiles = json('registry/stable-presets.json')
for (const item of requested) {
  if (item === '--all') for (const id of all.keys()) include(id)
  else if (item.startsWith('@') && Object.hasOwn(profiles, item.slice(1))) profiles[item.slice(1)].forEach(include)
  else include(item)
}
const presets = Object.fromEntries(
  Object.entries(profiles).filter(([, ids]) => ids.every((id) => selected.has(id))),
)
const results = []
for (const id of [...selected].sort()) results.push(await compile(id))
const packages = results.map(({ ref: { id, version, sha256, requires } }) => ({ id, version, sha256, requires }))
const root = resolve(directory)
mkdirSync(dirname(root), { recursive: true })
mkdirSync(root)
for (const item of results) writeFileSync(join(root, item.file), item.bytes, { flag: 'wx' })
const index = join(root, 'index.json')
writeFileSync(index, JSON.stringify({ schemaVersion: 1, packages, presets }, null, 2) + '\n', { flag: 'wx' })
console.log(JSON.stringify({ index, packages }))
