import { createPublicKey, verify } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import semver from 'semver'
import { json, repo, id, version, range, requires, release, writePackage, digest, output, capabilities } from './build.mjs'

const sha = z.string().regex(/^[a-f0-9]{64}$/)
const ref = release.extend({
  id, version, sha256:sha, bytes:z.number().int().min(1).max(6291456),
  commandsSha256:sha, url:z.string().max(400), requires,
  dependencies:z.record(id,range), optionalDependencies:z.record(id,range).optional(), capabilities,
  files:z.tuple([sha,sha,sha]).optional(),
  releaseTag:z.string().regex(/^stable-[1-9]\d{0,9}$/).optional(),
}).strict()
const schema = z.object({
  repository:z.literal(repo), channel:z.enum(['preview','stable']), sequence:z.number().int().positive().max(2147483647),
  issuedAt:z.string().datetime(), expiresAt:z.string().datetime(),
  packages:z.array(ref).min(1).max(1024), presets:z.record(id,z.array(id).nonempty().max(64)),
  revoked:z.array(sha).max(1024),
}).strict()

export function validate(raw, old, now=Date.now()) {
  const doc = schema.parse(raw)
  const issued = Date.parse(doc.issuedAt), end = Date.parse(doc.expiresAt)
  if (issued>now+300000 || end<=issued || end-issued>180*86400000 || end<=now) throw new Error('索引时间无效')
  if (old && (doc.sequence!==old.sequence+1 || issued<Date.parse(old.issuedAt) ||
    !isDeepStrictEqual(doc.packages.slice(0,old.packages.length),old.packages) ||
    old.revoked.some(hash=>!doc.revoked.includes(hash)))) throw new Error('禁止回放、改写历史产物或撤销记录')
  if (old?.channel==='stable' && doc.channel!=='stable') throw new Error('禁止退回预览通道')
  const keys = new Set()
  for (const p of doc.packages) {
    const key=p.id+'@'+p.version
    if (keys.has(key)) throw new Error('重复版本：'+key)
    keys.add(key)
    if (p.releaseTag && (p.files?.[1]!==p.commandsSha256 || doc.channel!=='stable' || Number(p.releaseTag.slice(7))>doc.sequence)) throw new Error('批次不可用')
    const url='https://github.com/'+repo+'/releases/download/'+(p.releaseTag??(p.id+'-v'+p.version))+'/'+p.id+'-'+p.version+'.tar.gz'
    if (p.url!==url) throw new Error('产物来源错误')
  }
  if (doc.revoked.some(h=>!doc.packages.some(p=>p.sha256===h))) throw new Error('未知撤销目标')
  // 新包只能依赖更早发布且未撤销的兼容版本。旧包的应急撤销仍可独立生效。
  const seen = new Map()
  for(const [i,pkg] of doc.packages.entries()){
    if(doc.revoked.includes(pkg.sha256)) continue
    const supported=pkg.platforms.filter(platform=>Object.entries(pkg.dependencies).every(([id,range])=>
      seen.get(id)?.some(p=>p.platforms.includes(platform) && semver.satisfies(p.version,range))))
    if(supported.length!==pkg.platforms.length && i>=(old?.packages.length ?? doc.packages.length-1))
      throw new Error('未先发布各平台可用的依赖：'+pkg.id)
    if(!seen.has(pkg.id))seen.set(pkg.id,[])
    if(supported.length)seen.get(pkg.id).push({version:pkg.version,platforms:supported})
  }
  for (const n of Object.values(doc.presets).flat()) if (!seen.get(n)?.length) throw new Error('预设中存在不可用插件')
  return doc
}
export function unpackIndex(envelope) {
  const legacy = json('registry/root.json')
  const current = json('registry/plugin-root.json')
  const root = envelope.keyId === current.keyId ? current : legacy
  const der = Buffer.from(root.spki,'base64')
  const key = createPublicKey({key:der,type:'spki',format:'der'})
  const buf = Buffer.from(envelope.signed,'base64')
  if (key.asymmetricKeyType!=='ed25519' || envelope.schemaVersion!==2 || root.keyId!==digest(der) ||
    envelope.keyId!==root.keyId || !verify(null,Buffer.concat([Buffer.from('astra-plugin-index/v2\n'),buf]),
      key,Buffer.from(envelope.signature,'base64'))) throw new Error('签名错误')
  const doc = schema.parse(JSON.parse(buf))
  const first = doc.channel === 'stable' ? 15 : 3
  if (root !== (doc.sequence >= first ? current : legacy)) throw new Error('该签发者不能签署此批次')
  return doc
}

async function main() {
  const [action, arg, ...extra] = process.argv.slice(2)
  const current = existsSync('registry/index.json') ? unpackIndex(json('registry/index.json')) : undefined
  if (action==='inspect') { console.log(JSON.stringify(current,null,2));return }
  if (action==='prepare') {
    const {ref:next} = await writePackage(arg)
    const now = Date.now()
    const revoked = new Set(current?.revoked)
    for (const hash of extra) revoked.add(sha.parse(hash))
    const draft = {
      repository:repo, channel:'preview', sequence:(current?.sequence ?? 0)+1,
      issuedAt:new Date(now).toISOString(), expiresAt:new Date(now+120*86400000).toISOString(),
      packages:[...current?.packages??[],next], presets:json('registry/presets.json'), revoked:[...revoked],
    }
    const prepared = validate(draft,current)
    writeFileSync(output+'/payload.json',JSON.stringify(prepared,null,2)+'\n')
    console.log(JSON.stringify(prepared,null,2))
    return
  }
  if (action!=='verify' || !current) throw new Error('需要已签名索引')
  const previous = extra[0] ? unpackIndex(json(extra[0])) : undefined
  if (process.env.GITHUB_REF_TYPE==='tag' && current.sequence>1 && !previous) throw new Error('缺少上次发布的签名索引')
  validate(current,previous)
  const target = current.packages.at(-1)
  const {file,tag,bytes,ref:fresh}=await writePackage(target.id)
  if (arg && arg!==tag) throw new Error('标签不能与实际版本分离')
  if (!isDeepStrictEqual(fresh,target) || current.revoked.includes(target.sha256)) throw new Error('签名条目与重新构建的归档不符')
  if (!isDeepStrictEqual(current.presets,json('registry/presets.json'))) throw new Error('预设与索引不一致')
  const index=readFileSync('registry/index.json')
  if (index.length>1048576) throw new Error('索引过大')
  const dir = output+'/release'
  mkdirSync(dir,{recursive:true})
  writeFileSync(dir+'/'+file,bytes)
  writeFileSync(dir+'/index.json',index)
  writeFileSync(dir+'/SHA256SUMS',fresh.sha256+'  '+file+'\n'+digest(index)+'  index.json\n')
  console.log(JSON.stringify({tag,sequence:current.sequence,sha256:fresh.sha256,index:digest(index)}))
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) await main()
