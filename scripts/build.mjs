import { build } from 'esbuild'
import { pack } from 'tar-stream'
import { gzipSync } from 'node:zlib'
import { buffer } from 'node:stream/consumers'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { relative, resolve, join, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import semver from 'semver'
import { z } from 'zod'

export const json = file => JSON.parse(readFileSync(file,'utf8'))
export const digest = bytes => createHash('sha256').update(bytes).digest('hex')
export const output = '.artifacts'
export const repo = 'SakuraChiyo0v0/astra-plugins'
export const id = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/).refine(s => !/^(con|prn|aux|nul|com[0-9]|lpt[0-9]|constructor|prototype)$/.test(s))
export const version = z.string().regex(/^\d+\.\d+\.\d+$/).refine(v => semver.valid(v) === v)
export const range = z.string().min(1).max(128).refine(v => !!v.trim() && semver.validRange(v) !== null)
export const requires = z.object({astra:range,node:range}).strict()
export const release = z.object({sdk:range,platforms:z.array(z.enum(['linux','win32','darwin'])).nonempty()}).strict()
export const capabilities = z.array(z.enum(['http','session','config','media','storage','jobs','notify','domain']))
  .max(7).refine(v => new Set(v).size === v.length)
const config = z.array(z.object({
  key:z.string().regex(/^[a-z][a-z0-9-]{0,47}\.[a-zA-Z][a-zA-Z0-9.-]{0,63}$/),
  description:z.string().min(1).max(2048), default:z.string().max(2048),
  choices:z.array(z.string().min(1).max(128)).nonempty().max(64).optional(),
  rule:z.enum(['absolute','directoryName','epub']).optional(),
}).strict()).nonempty().max(64).optional()
const commandNames = z.array(z.string().max(96).regex(/^[a-z][a-z0-9-]*( [a-z][a-z0-9-]*)*$/))
    .nonempty().max(32).refine(v=>new Set(v).size===v.length).optional()
const manifest = z.object({
  schemaVersion:z.literal(1), kind:z.literal('native'), apiVersion:z.literal(1), id, version, requires,
  permissions:z.array(z.string().regex(/^database[.]read:(?!pg_|information_schema[.])[a-z][a-z0-9_]{0,62}[.][a-z][a-z0-9_]{0,62}$/))
    .min(1).max(16).refine(v => new Set(v).size === v.length).optional(),
  capabilities, dependencies:z.record(id,range), optionalDependencies:z.record(id,range).optional(),
  calls:commandNames, exposes:commandNames,
  assistant:z.object({public:commandNames,personal:commandNames,execute:commandNames}).strict().optional(),
  state:z.literal(true).optional(),
  config, hooks:z.array(z.enum(['worker','domain'])).max(1),
  exports:z.array(z.string().regex(/^[a-z][A-Za-z0-9_]{0,63}$/)).nonempty().max(32).optional(),
  entry:z.literal('dist/index.mjs'), commands:z.literal('commands.json'),
}).strict()

// 与宿主的 plugin.json 规则一致。这里提前报错，实际安装时宿主重新独立核对。
const privateField = /(^|-)(login|logout|auth|token|cookie|password|secret|api-key|worker)(-|$)/
const nativeDomains = new Set([
  'music','media','epic','steam','vr','model','quark','cloud','pixiv','jm','douyin','lol','heybox',
  'hupu','llm','device','x','novel','comic','archive','mail','weather','xianyu','booth','github','bili','bili-media',
])
export function validateAssistant(meta, commands) {
  if (!meta.assistant) return
  const min=semver.minVersion(meta.requires.astra)
  if (!min || semver.lt(min,'2.4.0') || meta.permissions || meta.hooks.length || meta.calls ||
      meta.exposes || meta.exports || meta.state || meta.config || meta.capabilities.some(c=>c!=='http') ||
      nativeDomains.has(meta.id))
    throw new Error('assistant 仅供最低宿主为 2.4.0 或以上的普通命令插件使用')
  const seen=new Set()
  const writes=new Set(['download','out','notify','force','apply','save','upload','sync'])
  for(const [purpose,names] of Object.entries(meta.assistant)) for(const full of names) {
    const cmd=commands.find(c=>[meta.id,...c.path].join(' ')===full)
    if(!cmd || cmd.hidden || cmd.localOnly || seen.has(full) || full.length>80 ||
       [meta.id,...cmd.path,...Object.keys(cmd.options)].some(p=>privateField.test(p)) ||
       (purpose!=='execute' && Object.keys(cmd.options).some(k=>writes.has(k))))
      throw new Error('助手命令限本插件内 80 字符以内的非凭据命令，须用途唯一且查询不带写入选项：'+full)
    seen.add(full)
  }
  if(!seen.size) throw new Error('assistant 需要至少一条明确的命令')
}

export function sdkCheck() {
  for (const [file, hash] of Object.entries(json('sdk/SHA256.json'))) {
    if (digest(readFileSync(join('sdk',file))) !== hash) throw new Error('SDK 快照不一致：'+file)
  }
  return json('sdk/package.json').version
}
export function manifests() {
  const all = new Map()
  for (const d of readdirSync('plugins',{withFileTypes:true})) {
    if (!d.isDirectory()) throw new Error('plugins 下仅允许独立的插件目录')
    const name = id.parse(d.name)
    const meta = manifest.parse(json('plugins/'+name+'/plugin.json'))
    if (name !== meta.id) throw new Error('目录与 id 不一致')
    if (meta.permissions && (meta.calls || meta.exposes || meta.state || meta.capabilities.length || meta.hooks.length || meta.exports || Object.keys(meta.dependencies).length))
      throw new Error('数据库读取插件只允许独立命令：'+name)
    const isDomain = meta.hooks.includes('domain')
    if (isDomain !== meta.capabilities.includes('domain') || (isDomain && (meta.capabilities.length!==1 || meta.exports)) ||
      (!isDomain && (meta.config || meta.optionalDependencies)) ||
      meta.config?.some(k=>!k.key.startsWith(name+'.') || (k.choices && (k.rule || !k.choices.includes(k.default)))) ||
      new Set(meta.config?.map(k=>k.key)).size!==(meta.config?.length??0) || Object.keys(meta.optionalDependencies??{}).some(k=>Object.hasOwn(meta.dependencies,k))) {
      throw new Error('受控域声明不一致：'+name)
    }
    if (meta.exposes && (meta.hooks.length || meta.calls || meta.state || meta.exports))
      throw new Error('开放命令的插件不能转授其他能力：'+name)
    if ((meta.calls || meta.state) && (meta.hooks.length || meta.exports ||
        meta.calls?.some(c=>!Object.hasOwn(meta.dependencies,c.split(' ')[0]))))
      throw new Error('组合插件必须使用直接依赖的命令：'+name)
    all.set(name,meta)
  }
  const done = new Set()
  function visit(name, chain) {
    if (done.has(name)) return
    if (chain.includes(name)) throw new Error('循环依赖：'+[...chain,name].join(' → '))
    for (const [dep, spec] of Object.entries({...all.get(name).dependencies,...all.get(name).optionalDependencies})) {
      if (!all.has(dep) || !semver.satisfies(all.get(dep).version,spec)) throw new Error('依赖不满足：'+dep)
      if (all.get(dep).permissions) throw new Error('数据库读取插件不能作为依赖：'+dep)
      visit(dep,[...chain,name])
    }
    done.add(name)
  }
  for (const name of all.keys()) visit(name,[])
  return all
}
export function affected(all, files) {
  if (files.some(f=> !f.startsWith('plugins/'))) return [...all.keys()].sort()
  const changes = new Set(files.map(f=>f.split('/')[1]))
  let size
  do {
    size=changes.size
    for (const [name,m] of all) if (Object.keys({...m.dependencies,...m.optionalDependencies}).some(d=>changes.has(d))) changes.add(name)
  } while (changes.size !== size)
  return [...changes].filter(n=>all.has(n)).sort()
}

async function buildNative(name,dir,meta) {
  const bundle = await build({
    entryPoints:[dir+'/plugin.ts'], bundle:true, write:false, metafile:true,
    target:'node24', format:'esm', platform:'node', legalComments:'none', charset:'utf8',
  })
  for (const f of Object.keys(bundle.metafile.inputs)) {
    const rel = relative(resolve(dir),resolve(f))
    if (f !== 'sdk/index.ts' && (rel.startsWith('..'+sep) || resolve(dir,rel) !== resolve(f))) throw new Error('插件依赖越界：'+f)
  }
  const builtins = new Set(['node:async_hooks','node:path','node:crypto','node:stream','node:stream/promises','node:timers/promises'])
  if (Object.values(bundle.metafile.outputs).some(o=>o.imports.some(i=>!builtins.has(i.path)))) throw new Error('运行时不能依赖未批准的模块')
  const source = Buffer.from(bundle.outputFiles[0].contents)
  const plugin = (await import('data:text/javascript;base64,'+source.toString('base64'))).default
  const seen = new Set()
  const commands = plugin.descriptors.map(({id:owner,...c})=>{
    if (owner !== name || c.path.length>10 || !c.path.every(p=>id.safeParse(p).success) ||
      !c.usage.startsWith('astra '+[owner,...c.path].join(' ')) || !c.summary ||
      c.hidden !== undefined || c.localOnly !== undefined || !/^[a-zA-Z][a-zA-Z0-9_]{0,79}$/.test(c.handler) ||
      seen.has(c.handler) || typeof plugin.handlers[c.handler] !== 'function') throw new Error('命令或入口不一致')
    seen.add(c.handler)
    return c
  })
  if ((!commands.length && !meta.exports) || commands.length>256 || Object.keys(plugin.handlers).length !== commands.length) throw new Error('错误的命令数量')
  if (meta.exposes?.some(call=>!commands.some(c=>[name,...c.path].join(' ')===call)))
    throw new Error('开放命令必须属于当前插件：'+name)
  const names = Object.keys(plugin.library ?? {}).sort()
  if(!meta.hooks.includes('worker') && plugin.worker!==undefined) throw new Error('未声明的任务处理器')
  if (JSON.stringify(names)!==JSON.stringify([...(meta.exports ?? [])].sort()) ||
    !names.every(key => typeof plugin.library[key] === 'function') ||
    meta.hooks.includes('worker') !== (typeof plugin.worker === 'function') ||
    meta.hooks.includes('worker') !== meta.capabilities.includes('jobs')) throw new Error('入口导出与声明不匹配')
  return {source,commands}
}

async function domainFactory(name) {
  const {buildDomain} = await import('./domain-build.mjs')
  const {source,commands} = await buildDomain(name)
  const plugin = (await import('data:text/javascript;base64,'+source.toString('base64'))).default
  if (typeof plugin?.domain!=='function' || Object.keys(plugin).length!==1 ||
      !Array.isArray(commands) || !commands.length || commands.length>256 ||
      commands.some((c,i)=>c.handler!=='run'+i || !Array.isArray(c.path) || !c.usage || !c.summary))
    throw new Error('业务域工厂或静态描述无效：'+name)
  return {source,commands}
}

export async function compile(name) {
  const meta = manifests().get(id.parse(name))
  if (!meta) throw new Error('未找到插件目录')
  const dir = 'plugins/' + name
  const support = release.parse(json(dir+'/release.json'))
  if (!semver.satisfies(sdkCheck(),support.sdk)) throw new Error('SDK 版本不支持')
  if (!readFileSync(dir+'/CHANGELOG.md','utf8').includes('## '+meta.version+'\n')) throw new Error('缺少变更记录')
  const {source,commands} = meta.hooks.includes('domain') ? await domainFactory(name) : await buildNative(name,dir,meta)
  validateAssistant(meta,commands)
  const description = Buffer.from(JSON.stringify(commands))
  if (source.length>4194304 || description.length>524288 || Buffer.byteLength(JSON.stringify(meta))>16384) throw new Error('文件超限')
  const stream = pack()
  const uncompressed = buffer(stream)
  for (const [file,data] of [['plugin.json',JSON.stringify(meta)],['commands.json',description],['dist/index.mjs',source]]) {
    stream.entry({name:file,mode:0o444,mtime:new Date(0),uid:0,gid:0},data)
  }
  stream.finalize()
  // 固定 gzip 头和无压缩块，使不同系统与 zlib 版本生成相同归档。
  const bytes = gzipSync(await uncompressed,{level:0})
  bytes[9]=255
  const file = name+'-'+meta.version+'.tar.gz'
  const tag = name+'-v'+meta.version
  const ref = {
    id:name, version:meta.version, sha256:digest(bytes), bytes:bytes.length, commandsSha256:digest(description),
    url:'https://github.com/'+repo+'/releases/download/'+tag+'/'+file, requires:meta.requires, ...support,
    dependencies:meta.dependencies, capabilities:meta.capabilities,
    ...(meta.optionalDependencies ? {optionalDependencies:meta.optionalDependencies} : {}),
  }
  return {tag,file,bytes,ref,files:[digest(JSON.stringify(meta)),digest(description),digest(source)]}
}

export async function writePackage(name) {
  const result = await compile(name)
  mkdirSync(output,{recursive:true})
  const path = join(output,result.file)
  if (existsSync(path) && digest(readFileSync(path)) !== result.ref.sha256) throw new Error('同版异包，检查变更并提升版本')
  if (!existsSync(path)) writeFileSync(path,result.bytes,{flag:'wx'})
  return result
}
if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  for (const name of process.argv.slice(2).length ? process.argv.slice(2) : manifests().keys()) {
    console.log(JSON.stringify((await writePackage(name)).ref))
  }
}
