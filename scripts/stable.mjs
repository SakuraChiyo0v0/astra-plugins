/** 正式通道。一个批次可发布一个或多个独立版本，所有 tar.gz 校验完成后才推进索引。 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { pathToFileURL } from 'node:url'
import { join, resolve } from 'node:path'
import semver from 'semver'
import { compile, manifests, output, json, digest, repo } from './build.mjs'
import { unpackIndex, validate } from './registry.mjs'
const indexFile = 'registry/stable.json'
const previousFile = 'registry/index.json'
const profiles = 'registry/stable-presets.json'
const load = (file) => unpackIndex(json(file))

function tagged(ref, tag, files) {
  if (!tag) return ref
  const file = ref.id + '-' + ref.version + '.tar.gz'
  return {
    ...ref,
    files,
    releaseTag: tag,
    url: 'https://github.com/' + repo + '/releases/download/' + tag + '/' + file,
  }
}

export function order(all) {
  const seen = new Set()
  function add(id) {
    if (seen.has(id)) return
    for (const dep of Object.keys(all.get(id).dependencies).sort()) add(dep)
    seen.add(id)
  }
  for (const id of [...all.keys()].sort()) add(id)
  return [...seen]
}

function latest(doc, id) {
  return doc.packages
    .filter((p) => p.id === id && !doc.revoked.includes(p.sha256))
    .sort((a, b) => semver.rcompare(a.version, b.version))[0]
}

export async function prepare(previous, now = Date.now(), revoked = []) {
  const all = manifests()
  const sequence = previous.sequence + 1,
    tag = 'stable-' + sequence
  const packages = [...previous.packages]
  for (const id of order(all)) {
    const { ref, files } = await compile(id)
    const old = previous.packages.find((p) => p.id === id && p.version === ref.version)
    if (old) {
      if (!isDeepStrictEqual(old, tagged(ref, old.releaseTag, files)))
        throw new Error('同版本不能替换已签名的包 ' + id)
      continue
    }
    if (previous.packages.some((p) => p.id === id && !semver.gt(ref.version, p.version)))
      throw new Error('不能降低发布版本 ' + id)
    packages.push(tagged(ref, tag, files))
  }
  const draft = {
    repository: repo,
    channel: 'stable',
    sequence,
    issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 120 * 86400000).toISOString(),
    packages,
    presets: json(profiles),
    revoked: [...new Set([...previous.revoked, ...revoked])],
  }
  return validate(draft, previous, now)
}

function writeOnce(file, data) {
  if (existsSync(file)) {
    if (digest(readFileSync(file)) !== digest(data)) throw new Error('目录中有不匹配的旧文件 ' + file)
  } else writeFileSync(file, data, { flag: 'wx' })
}

export async function verifyStable(doc, tag, previous, dir) {
  if (doc.channel !== 'stable' || tag !== 'stable-' + doc.sequence) throw new Error('标签与正式索引不一致')
  if (previous?.sequence === doc.sequence && isDeepStrictEqual(previous, doc)) previous = undefined
  validate(doc, previous)
  if (!isDeepStrictEqual(doc.presets, json(profiles))) throw new Error('正式档案与已签名版本不一致')
  const all = manifests()
  const files = new Map()
  for (const id of new Set(doc.packages.map((p) => p.id))) {
    const ref = latest(doc, id)
    if (!ref) continue
    if (!all.has(id)) throw new Error('已签名的插件缺少来源 ' + id)
    const built = await compile(id)
    if (!isDeepStrictEqual(tagged(built.ref, ref.releaseTag, built.files), ref))
      throw new Error('重建结果不一致 ' + id)
    files.set(built.file, built.bytes)
  }
  for (const id of all.keys()) if (!latest(doc, id)) throw new Error('正式索引未收录 ' + id)
  if (previous && doc.packages.slice(previous.packages.length).some((p) => p.releaseTag !== tag))
    throw new Error('新包未指向当前批次')
  const index = readFileSync(indexFile)
  if (index.length > 1048576 || !isDeepStrictEqual(doc, unpackIndex(JSON.parse(index))))
    throw new Error('索引异常')
  files.set('index.json', index)
  const sums = [...files]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, bytes]) => digest(bytes) + '  ' + name + '\n')
    .join('')
  files.set('SHA256SUMS', Buffer.from(sums))
  mkdirSync(dir, { recursive: true })
  for (const [name, bytes] of files) writeOnce(join(dir, name), bytes)
  if (readdirSync(dir).length !== files.size) throw new Error('发布目录有其他文件')
  return { tag, packages: files.size - 2, index: digest(index), sha256: digest(sums) }
}

async function main() {
  const [action, ...args] = process.argv.slice(2)
  if (action === 'prepare') {
    const old = load(existsSync(indexFile) ? indexFile : previousFile)
    const doc = await prepare(old, Date.now(), args)
    mkdirSync(output, { recursive: true })
    const file = join(output, 'stable-payload.json')
    writeFileSync(file, JSON.stringify(doc, null, 2) + '\n')
    console.log(
      JSON.stringify({
        file,
        sequence: doc.sequence,
        previous: old.sequence,
        sha256: digest(readFileSync(file)),
        added: doc.packages.slice(old.packages.length).map((p) => p.id + '@' + p.version),
        revoked: doc.revoked,
      }),
    )
    return
  }
  if (action !== 'verify') throw new Error('需要 prepare 或 verify')
  const doc = load(indexFile)
  const [tag = 'stable-' + doc.sequence, previous] = args
  if (process.env.GITHUB_REF_TYPE === 'tag' && !previous) throw new Error('发布前必须提供上一批次的签名索引')
  console.log(
    JSON.stringify(await verifyStable(doc, tag, previous ? load(previous) : undefined, join(output, tag))),
  )
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await main()
