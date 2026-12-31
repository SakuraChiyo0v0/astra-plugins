import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { buildDomain, describeDomain } from '../../scripts/domain-build.mjs'
import type { DomainModule } from '../../domain-sdk/host/domain.js'
import type { CommandContext, CommandResult } from '../../domain-sdk/host/command.js'
import type { QuarkApi } from '../../domain-sdk/providers/quark.js'
import type { DeviceApi } from '../../domain-sdk/providers/device.js'

type Host = Record<string, Record<string, unknown>>
type Plugin = {
  domain(services: Host, providers?: Record<string, object>): { domain: DomainModule; api: object }
}
type Surface = { commands: number; hidden: number; sha256: string }
type Description = { handler: string; path: string[]; hidden?: boolean }
const data = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const modules: Record<string, string[]> = JSON.parse(data('../../domain-sdk/services.json'))
const expected: Record<string, Surface> = JSON.parse(data('./surface.json'))
const builds = new Map<string, Promise<{ plugin: Plugin; commands: Description[]; source: Buffer }>>()

function build(name: string) {
  if (!builds.has(name)) {
    builds.set(
      name,
      (async () => {
        const { source, commands } = await buildDomain(name)
        const plugin = (await import(`data:text/javascript;base64,${source.toString('base64')}`)).default as Plugin
        return { plugin, commands, source }
      })(),
    )
  }
  return builds.get(name)!
}

class TestError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

function isolated(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'astra-domain-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const services: Host = {}
  for (const [name, keys] of Object.entries(modules)) {
    services[name] = Object.fromEntries(
      keys.map((key) => [
        key,
        () => {
          throw new Error(`未授权测试访问 ${name}.${key}`)
        },
      ]),
    )
  }
  const jobs = new Map<string, { sweep?: () => Promise<void> }>()
  services.domain!.defineDomain = (domain: DomainModule) => domain
  services.errors!.AstraError = TestError
  services.errors!.invalidInput = (message: string) => new TestError('INVALID_INPUT', message)
  services.config!.getConfig = () => ''
  services.identity!.currentIdentity = () => ({ kind: 'service', readPublicGithub: false })
  services.output!.okResult = (data: unknown, warnings?: string[]) => ({ data, warnings })
  services.paths!.homePath = (...parts: string[]) => join(dir, ...parts)
  services.jobs!.registerJobHandler = (name: string, handler: object) => jobs.set(name, handler)
  services['private-file']!.writePrivateFile = (file: string, contents: string) => {
    assert.equal(file.startsWith(dir), true)
    writeFileSync(file, contents, { mode: 0o600 })
  }
  async function load(name: string, dependencies?: Record<string, object>) {
    return (await build(name)).plugin.domain(services, dependencies)
  }
  return { dir, services, jobs, load }
}

async function run(
  domain: DomainModule,
  command: string,
  positionals: string[] = [],
  values: CommandContext['values'] = {},
): Promise<CommandResult> {
  const cmd = domain.commands.find((c) => c.name === command)
  assert.ok(cmd, `缺少命令 ${command}`)
  return cmd.run({ positionals, values, signal: AbortSignal.timeout(5000) })
}

function digest(input: unknown): string {
  const canonical = JSON.stringify(input, (_, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : value,
  )
  return createHash('sha256').update(canonical).digest('hex')
}

test('vr 包不注册 Sakura 命令，也不包含同步库读取代码', async () => {
  const { commands, source } = await build('vr')
  assert.equal(commands.some(c => c.path[0] === 'vrcx'), false)
  assert.doesNotMatch(source.toString(), /vrcx_sakura_dataset/)
})

test('25 个域的原生命令、接口和目录快照逐项一致', async (t) => {
  assert.equal(Object.keys(expected).length, 25)
  assert.equal(
    Object.values(expected).reduce((n, v) => n + v.commands, 0),
    307,
  )
  for (const [name, shape] of Object.entries(expected)) {
    await t.test(name, async (t) => {
      const { source, plugin, commands } = await build(name)
      const { load } = isolated(t)
      const dependencies = name === 'cloud' ? { quark: (await load('quark')).api } : undefined
      const { domain } = await load(name, dependencies)
      assert.deepEqual(Object.keys(plugin), ['domain'])
      assert.equal(domain.name, name)
      assert.equal(source.length <= 4 * 1024 * 1024, true)
      assert.equal(commands.length, shape.commands)
      assert.equal(commands.filter((c) => c.hidden).length, shape.hidden)
      assert.equal(digest(commands), shape.sha256)
      assert.deepEqual(describeDomain(name, domain), commands)
      assert.ok(commands.every((c, i) => c.handler === 'run' + i))
      assert.ok(domain.commands.every((c) => typeof c.run === 'function'))
      assert.deepEqual(domain.dependsOn ?? [], name === 'cloud' ? ['quark'] : [])
      if (name === 'weather') assert.deepEqual(commands[0]?.path, [])
      if (name === 'jm') assert.equal(typeof domain.adoptIdentity, 'function')
      if (name === 'music' || name === 'vr') assert.equal(domain.sessions?.length, 1)
    })
  }
})

test('目录拒绝跨域、不可序列化、重复或只有描述的入口', async () => {
  const spec = { name: 'radio a', summary: 'a', usage: 'radio a', run: async () => ({ data: null }) }
  const check = (...commands: object[]) => describeDomain('radio', { name: 'radio', commands })
  assert.throws(() => check({ ...spec, name: 'other a' }))
  assert.throws(() => check({ ...spec, minArgs: NaN }))
  assert.throws(() => check({ ...spec, run: undefined }))
  assert.throws(() => check(spec, spec))
  await assert.rejects(buildDomain('../plugins/github'), /无效领域名/)
  await assert.rejects(buildDomain('bili'), /不是原生领域插件/)
})

test('文件会话在独立的空实例中给出未登录状态', async (t) => {
  const { load } = isolated(t)
  const fields = {
    'epic auth': 'configured',
    'steam auth': 'configured',
    'vr account': 'loggedIn',
    'pixiv cookie show': 'configured',
    'douyin whoami': 'loggedIn',
    'heybox status': 'loggedIn',
    'x status': 'authenticated',
  }
  for (const [command, field] of Object.entries(fields)) {
    const { domain } = await load(command.split(' ')[0]!)
    const { data } = await run(domain, command)
    assert.equal((data as Record<string, unknown>)[field], false, command)
  }
  const { domain: llm } = await load('llm')
  assert.equal(((await run(llm, 'llm providers')).data as { count: number }).count, 0)
  const { domain: mail } = await load('mail')
  assert.equal(((await run(mail, 'mail accounts')).data as { total: number }).total, 0)
})

test('cloud 只接收 quark 脱敏状态，卸载依赖后拒绝新实例', async (t) => {
  const { load } = isolated(t)
  await assert.rejects(load('cloud'), /缺少已启用的插件依赖 quark/)
  const { domain, api } = await load('quark')
  const provider = api as QuarkApi
  assert.equal(provider.credentialStatus().configured, false)
  const { domain: cloud } = await load('cloud', { quark: provider })
  const fixture = 'fixture-value-for-integration-only'
  await run(domain, 'quark cookie', ['set', fixture])
  const status = await run(cloud, 'cloud status')
  const drives = (status.data as { drives: { drive: string; configured: boolean }[] }).drives
  assert.equal(drives.find((d) => d.drive === 'quark')?.configured, true)
  assert.equal(JSON.stringify(status).includes(fixture), false)
  assert.equal(
    Object.keys(provider).some((k) => /cookie|token|secret/i.test(k)),
    false,
  )
  assert.equal(Object.isFrozen(provider), true)
  const { load: another } = isolated(t)
  const other = await another('quark')
  assert.equal((other.api as QuarkApi).credentialStatus().configured, false)
  await assert.rejects(load('cloud', Object.create({ quark: provider })), /缺少已启用的插件依赖 quark/)
})

test('media 无 device 时使用本地处理，显式远端要求插件，已启用时只传递受限能力', async (t) => {
  const { load, dir, services } = isolated(t)
  const input = join(dir, 'input.mp4')
  const out = join(dir, 'output.mp4')
  writeFileSync(input, 'stub input')
  services.ffmpeg!.runFfprobe = async () => ({
    code: 0,
    stdout: JSON.stringify({
      streams: [{ codec_type: 'video', codec_name: 'h264', width: 640, height: 480 }],
      format: { duration: '30', format_name: 'mp4' },
    }),
  })
  services.ffmpeg!.runFfmpeg = async (_bin: string, args: string[]) => {
    assert.ok(args.includes(input))
    assert.equal(args.at(-1), out)
    writeFileSync(out, 'stub output')
    return { code: 0, stderr: '' }
  }
  const { domain } = await load('media')
  const local = await run(domain, 'media shrink', [input], { out })
  assert.equal((local.data as { device: string }).device, 'local')
  await assert.rejects(run(domain, 'media shrink', [input], { out, device: 'other' }), {
    code: 'PLUGIN_DEPENDENCY_REQUIRED',
  })
  const { domain: devices, api } = await load('device')
  assert.equal(((await run(devices, 'device list')).data as { count: number }).count, 1)
  assert.deepEqual(Object.keys(api), ['shrinkTargets'])
  assert.deepEqual(await (api as DeviceApi).shrinkTargets('auto'), [{ name: 'nas' }])
  const { domain: linked } = await load('media', { device: api })
  const active = await run(linked, 'media shrink', [input], { out, device: 'auto' })
  assert.equal((active.data as { device: string }).device, 'nas')
  assert.deepEqual(describeDomain('media', linked), describeDomain('media', domain))
})

test('四个任务域注册自己的处理器，清理不会误删近期文件', async (t) => {
  const { load, dir, services, jobs } = isolated(t)
  const calls: string[] = []
  services.jobs!.listJobs = async (_limit: number, _active: boolean, name: string) => {
    calls.push(name)
    return []
  }
  services.state!.all = async () => [{ file_path: join(dir, 'track.flac') }]
  const domains = ['music', 'jm', 'novel', 'comic']
  for (const name of domains) {
    const { domain } = await load(name)
    await run(domain, name + ' jobs')
    assert.equal(domain.commands.find((c) => c.name === name + ' _worker')?.hidden, true)
    assert.equal(jobs.has(name), true)
  }
  assert.deepEqual(calls, domains)
  const stale = join(dir, 'stale.flac.part-20.tagging')
  const recent = join(dir, 'recent.flac.part-10')
  const track = join(dir, 'track.flac')
  for (const file of [stale, recent, track]) writeFileSync(file, '')
  utimesSync(stale, 1, 1)
  await jobs.get('music')!.sweep!()
  assert.equal(existsSync(stale), false)
  assert.equal(existsSync(recent), true)
  assert.equal(existsSync(track), true)
})

test('Steam 后台入口在读取会话和发起网络前向宿主复核授权', async (t) => {
  const { services, load } = isolated(t)
  services.entry!.checkDetached = async () => {
    throw new TestError('AUTH_DENIED', 'denied')
  }
  const { domain } = await load('steam')
  for (const command of ['steam _login-worker', 'steam _idle-worker']) {
    await assert.rejects(run(domain, command), { code: 'AUTH_DENIED' })
  }
})

test('GitHub 订阅管理拒绝无权的服务身份，archive 缺迁移时先失败再关闭库', async (t) => {
  const { load, services } = isolated(t)
  const { domain: github } = await load('github')
  await assert.rejects(run(github, 'github watch list'), { code: 'FORBIDDEN' })
  let closed = 0
  services['db/index']!.openDatabase = async () => ({
    conn: {
      close: async () => {
        closed++
      },
    },
  })
  services['db/migrations']!.appliedMigrations = async () => []
  services['db/migrations']!.MIGRATIONS = []
  const { domain: archive } = await load('archive')
  await assert.rejects(run(archive, 'archive sync'), { code: 'CONFIG' })
  assert.equal(closed, 1)
})

test('离线输入检查和本地目录不依赖外部账户', async (t) => {
  const { load } = isolated(t)
  const cases: [string, string[], CommandContext['values']][] = [
    ['model token set', ['bad'], {}],
    ['weather', [], { city: 'unknown' }],
    ['lol stats', [], { by: 'unsupported' }],
    ['xianyu item', [' '], {}],
    ['booth item', ['bad'], {}],
  ]
  for (const [command, args, values] of cases) {
    const { domain } = await load(command.split(' ')[0]!)
    await assert.rejects(run(domain, command, args, values), { code: 'INVALID_INPUT' }, command)
  }
  const { domain } = await load('hupu')
  const { data } = await run(domain, 'hupu boards')
  assert.ok((data as { count: number }).count > 0)
})

test('Steam 两个单文件入口都能加载依赖，首次写状态前禁止联网', async (t) => {
  const { dir, load, services } = isolated(t)
  writeFileSync(join(dir, 'steam-idle.json'), JSON.stringify({ appIDs: [1], reconnects: 0 }))
  writeFileSync(join(dir, 'steam-credentials.json'), JSON.stringify({ refreshToken: 'fixture-only' }))
  services.entry!.checkDetached = async () => {}
  services['private-file']!.writePrivateFile = (file: string) => {
    assert.ok(file.startsWith(dir))
    throw new TestError('OFFLINE', '已加载依赖，到此为止')
  }
  const { domain } = await load('steam')
  for (const command of ['steam _login-worker', 'steam _idle-worker']) {
    await assert.rejects(run(domain, command), { code: 'OFFLINE' }, command)
  }
})

test('私密文件兼容旧格式，失败不覆盖、成功不回显，跨实例互不共享', async (t) => {
  const { dir, load, services } = isolated(t)
  const { api: quark } = await load('quark')
  const file = join(dir, 'cloud-baidu.json')
  const fixture = createHash('sha256').update(dir).digest('hex')
  const legacy = JSON.stringify({ accessToken: fixture, savedAt: '2025-01-01T00:00:00.000Z' })
  writeFileSync(file, legacy)
  const original = services['private-file']!.writePrivateFile
  services['private-file']!.writePrivateFile = () => {
    throw new TestError('PRIVATE_FILE', '权限不支持')
  }
  const { domain } = await load('cloud', { quark })
  const status = await run(domain, 'cloud status')
  const drives = (status.data as { drives: { drive: string; configured: boolean }[] }).drives
  assert.ok(drives.some((d) => d.drive === 'baidu' && d.configured))
  assert.ok(!JSON.stringify(status).includes(fixture))
  const replacement = createHash('sha256').update(fixture).digest('hex')
  await assert.rejects(run(domain, 'cloud login', ['baidu', replacement]), { code: 'PRIVATE_FILE' })
  assert.ok(readFileSync(file, 'utf8') === legacy)
  services['private-file']!.writePrivateFile = original
  const updated = await load('cloud', { quark })
  const result = await run(updated.domain, 'cloud login', ['baidu', replacement])
  assert.ok(!JSON.stringify(result).includes(replacement))
  assert.ok(JSON.parse(readFileSync(file, 'utf8')).accessToken === replacement)
  const other = await isolated(t).load('cloud', { quark })
  const otherStatus = await run(other.domain, 'cloud status')
  assert.ok((otherStatus.data as { drives: { configured: boolean }[] }).drives.every((d) => !d.configured))
})

test('旧格式凭据可读，更新都经宿主私密文件接口，错误不得覆盖旧值', async (t) => {
  const { dir, services, load } = isolated(t)
  const initial = 'fake-credential-for-test-only'
  const next = createHash('sha256').update('fixture').digest('hex').slice(0, 32)
  const stamp = new Date(0).toISOString()
  writeFileSync(
    join(dir, 'steam-credentials.json'),
    JSON.stringify({
      apiKey: null,
      steamId64: '76560000000000000',
      refreshToken: initial,
      savedAt: stamp,
    }),
  )
  writeFileSync(join(dir, 'pixiv-cookie.txt'), 'fixture=' + initial)
  writeFileSync(join(dir, 'cloud-baidu.json'), JSON.stringify({ accessToken: initial, savedAt: stamp }))
  const written: string[] = []
  services.paths!.ensureDir = (path: string) => {
    assert.equal(path, dir)
  }
  services['private-file']!.writePrivateFile = (file: string, content: string) => {
    assert.ok(file.startsWith(dir))
    written.push(file)
    writeFileSync(file, content, { mode: 0o600 })
  }
  const { domain: steam } = await load('steam')
  const { domain: pixiv } = await load('pixiv')
  const { domain: cloud } = await load('cloud', { quark: (await load('quark')).api })
  const { domain: llm } = await load('llm')
  const { domain: model } = await load('model')
  const old = await run(pixiv, 'pixiv cookie show')
  assert.equal((old.data as { configured: boolean }).configured, true)
  assert.equal(JSON.stringify(old).includes(initial), false)
  const previous = await run(cloud, 'cloud status')
  assert.equal(JSON.stringify(previous).includes(initial), false)
  assert.equal(written.length, 0)
  const updates = [
    await run(steam, 'steam auth set-key', [next]),
    await run(pixiv, 'pixiv cookie set', ['fixture=' + next]),
    await run(cloud, 'cloud login', ['baidu', next]),
    await run(llm, 'llm provider add', ['mock'], { 'base-url': 'https://example.invalid/v1', key: next }),
    await run(model, 'model token set', [next]),
  ]
  assert.equal(JSON.stringify(updates).includes(initial), false)
  assert.equal(JSON.stringify(updates).includes(next), false)
  const files = [
    'steam-credentials.json',
    'pixiv-cookie.txt',
    'cloud-baidu.json',
    'llm-providers.json',
    'civitai.json',
  ]
  assert.deepEqual(
    written,
    files.map((name) => join(dir, name)),
  )
  await run(steam, 'steam auth set-user', ['76560000000000000'])
  const saved = readFileSync(written[0]!, 'utf8')
  assert.equal(JSON.parse(saved).refreshToken === initial, true)
  services['private-file']!.writePrivateFile = () => {
    throw new TestError('PRIVATE_FILE', 'access denied')
  }
  const blocked = (await load('steam')).domain
  await assert.rejects(run(blocked, 'steam auth set-key', ['b'.repeat(32)]), { code: 'PRIVATE_FILE' })
  assert.equal(readFileSync(written[0]!, 'utf8') === saved, true)
  await run(steam, 'steam auth set-user', ['76560000000000001'])
  assert.equal(readFileSync(written[0]!, 'utf8').includes(initial), false)
})

test('公开 SDK 的运行时白名单与各声明模块一致', () => {
  const index = data('../../domain-sdk/index.ts')
  const declared = [
    ...index.matchAll(/readonly ['"]?([\w/-]+)['"]?\??:\s*Readonly<typeof import\(['"]\.\/host\//g),
  ]
  assert.deepEqual(declared.map((m) => m[1]).sort(), Object.keys(modules).sort())
  for (const [name, keys] of Object.entries(modules)) {
    const body = data(`../../domain-sdk/host/${name}.d.ts`)
    const exports = [...body.matchAll(/export (?:declare )?(?:function|const|class|let|enum) (\w+)/g)]
    assert.deepEqual(exports.map((m) => m[1]).sort(), [...keys].sort(), name)
  }
})

test('cloud 夸克凭据按来源隔离，轮换中断分页，退出和损坏均不自动换到另一个账号', async (t) => {
  const { load, services, dir } = isolated(t)
  const legacy = 'old=' + createHash('sha256').update(dir).digest('hex')
  const specific = 'new=' + createHash('sha256').update(legacy).digest('hex')
  const seen: string[] = []
  const file = join(dir, 'cloud-quark.json')
  let rotate = false
  services.http!.httpRequest = async (_url: string, { headers }: { headers: Record<string, string> }) => {
    seen.push(headers.cookie === legacy ? 'legacy' : headers.cookie === specific ? 'cloud' : 'other')
    const size = rotate ? 100 : 0
    if (rotate) {
      rotate = false
      rmSync(file)
    }
    const list = Array.from({ length: size }, (_, i) => ({ fid: String(i + 1), file_name: 'row' + i }))
    return Response.json({ code: 0, data: { list } })
  }
  const { domain: native, api } = await load('quark')
  const { domain: cloud } = await load('cloud', { quark: api })
  await run(native, 'quark cookie', ['set', legacy])
  await run(cloud, 'cloud ls')
  assert.deepEqual(seen, ['legacy'])
  await run(cloud, 'cloud login', ['quark', specific])
  await run(cloud, 'cloud ls')
  assert.deepEqual(seen, ['legacy', 'cloud'])
  writeFileSync(file, '{')
  await assert.rejects(run(cloud, 'cloud ls'), { code: 'CLOUD_AUTH_REQUIRED' })
  await run(cloud, 'cloud login', ['quark', specific])
  rotate = true
  await assert.rejects(run(cloud, 'cloud ls'), { code: 'CLOUD_SESSION_CHANGED' })
  assert.deepEqual(seen, ['legacy', 'cloud', 'cloud'])
  await assert.rejects(run(cloud, 'cloud ls'), { code: 'CLOUD_AUTH_REQUIRED' })
  await run(cloud, 'cloud login', ['quark', specific])
  await run(cloud, 'cloud logout', ['quark'])
  const active = await load('cloud', { quark: (await load('quark')).api })
  await assert.rejects(run(active.domain, 'cloud ls'), { code: 'CLOUD_AUTH_REQUIRED' })
  assert.deepEqual(seen, ['legacy', 'cloud', 'cloud'])
  assert.ok(JSON.parse(readFileSync(join(dir, 'quark.json'), 'utf8')).cookie === legacy)
  assert.equal((api as QuarkApi).credentialStatus().configured, false)
  await assert.rejects(run(cloud, 'cloud login', ['constructor', specific]), { code: 'INVALID_INPUT' })
})

test('旧实例退出继承会话后独立登录仍可用，撤销原账号后新实例看不到残留', async (t) => {
  const { load, dir } = isolated(t)
  const { domain: native, api } = await load('quark')
  const { domain: cloud } = await load('cloud', { quark: api })
  await run(native, 'quark cookie', ['set', 'fixture=legacy'])
  assert.equal((api as QuarkApi).credentialStatus().configured, true)
  const result = await run(cloud, 'cloud logout', ['quark'])
  assert.equal((result.data as { removed: boolean }).removed, true)
  assert.equal((api as QuarkApi).credentialStatus().configured, false)
  assert.equal(existsSync(join(dir, 'quark.json')), true)
  await run(cloud, 'cloud login', ['quark', 'fixture=new'])
  await run(native, 'quark cookie', ['clear'])
  assert.equal((api as QuarkApi).credentialStatus().configured, true)
  await run(cloud, 'cloud logout', ['quark'])
  assert.equal((api as QuarkApi).credentialStatus().configured, false)
})

test('VR 玩家查询及确认操作只使用预览参数，资料并发修改时不覆盖',async t=>{
  const {dir,services,load}=isolated(t)
  writeFileSync(join(dir,'vr-session.json'),JSON.stringify({cookie:'auth=test',userId:'usr_me'}))
  let preview:unknown
  services.confirm!.prepare=(_:string,action:string,_params:unknown,p:unknown)=>{preview=p;return {action,preview}}
  services.confirm!.consume=()=>({preview})
  services.confirm!.clearPending=()=>{}
  services.audit!.audited=(_:unknown,f:()=>unknown)=>f()
  const writes:{path:string;body:unknown}[]=[]
  const me={id:'usr_me',bio:'original',bioLinks:['https://example.org']}
  services.http!.httpRequest=async(url:string,o:{method:string;body:string;retries:number})=>{
    const path=new URL(url).pathname.replace('/api/1','')
    if(o.method!=='GET') {
      assert.equal(o.retries,path.startsWith('/user/') || path.startsWith('/invite/') ? 1 : 0)
      const body=o.body ? JSON.parse(o.body) : undefined
      writes.push({path,body})
      if(path==='/users/usr_me') Object.assign(me,body)
      return Response.json({instanceId:'42~region(jp)'})
    }
    if(path==='/auth/user') return Response.json(me)
    if(path==='/users') return Response.json([{id:'usr_a',displayName:'A'},{id:'5XaB7YZabc',displayName:'A'}])
    if(path==='/users/5XaB7YZabc') return Response.json({...me,id:'5XaB7YZabc',email:'not-public'})
    if(path==='/users/usr_a') return Response.json({...me,id:'usr_a',email:'not-public'})
    throw Error('unexpected URL')
  }
  const {domain}=await load('vr')
  const call=(name:string,args:string[]=[],values:CommandContext['values']={})=>run(domain,'vr '+name,args,values)
  const {users}=(await call('users search',['A'])).data as {users:{id:string}[]}
  assert.equal(users.length,2)
  const short=users[1]!.id
  const info=(await call('user',[short])).data as {id:string}
  assert.equal(info.id,'5XaB7YZabc')
  assert.equal('email' in info,false)
  for(const bad of ['123456789','12345678901','abcdef/ghi','abc?defghi','abc#defghi','abc%2Fdefg','wrld_abcde'])
    await assert.rejects(call('user',[bad]),{code:'INVALID_INPUT'})
  for (const command of ['friends request','invites send','invites request']) {
    for (const bad of ['123456789','12345678901','abc/defghi','abc?defghi','abc defghi'])
      await assert.rejects(call(command,[bad,'wrld_a:5']),{code:'INVALID_INPUT'})
  }
  await assert.rejects(call('invites request',['usr_me']),{code:'INVALID_INPUT'})
  await assert.rejects(call('instance link',[short+':5']),{code:'INVALID_INPUT'})
  assert.equal('email' in ((await call('user',['usr_a'])).data as object),false)
  const link=((await call('instance link',['wrld_a:5~region(jp)'])).data as {url:string}).url
  assert.equal(new URL(link).searchParams.get('instanceId'),'5~region(jp)')
  await assert.rejects(call('instance create',['wrld_a'],{type:'public','invite-plus':true}))
  await call('instance create',['wrld_a'])
  assert.equal(writes.length,0)
  await call('instance create',['wrld_a'],{confirm:'test'})
  assert.deepEqual(writes[0],{path:'/instances',body:{worldId:'wrld_a',type:'private',region:'jp',ownerId:'usr_me',canRequestInvite:false}})
  await call('invites request',['usr_a'])
  await call('invites request',['usr_a'],{confirm:'test'})
  assert.equal(writes[1]!.path,'/requestInvite/usr_a')
  await assert.rejects(call('profile edit',[],{links:'["javascript:void(0)"]'}))
  await call('profile edit',[],{bio:'updated'})
  me.bio='manual'
  await assert.rejects(call('profile edit',[],{confirm:'test'}))
  assert.equal(writes.length,2)
  await call('profile edit',[],{bio:'updated'})
  await call('profile edit',[],{confirm:'test'})
  assert.deepEqual(writes[2]!.body,{bio:'updated'})
  assert.deepEqual(me.bioLinks,['https://example.org'])
  for (const target of [short,'usr_abc']) {
    for (const [name,args,path] of [
      ['friends request',[target],'/user/'+target+'/friendRequest'],
      ['invites send',[target,'wrld_a:5'],'/invite/'+target],
      ['invites request',[target],'/requestInvite/'+target],
    ] as const) {
      const before: number = writes.length
      await call(name,[...args])
      assert.equal((preview as {userId:string}).userId,target)
      assert.equal(writes.length,before)
      await call(name,[...args],{confirm:'test'})
      assert.equal(writes.length,before+1)
      assert.equal(writes[before]!.path,path)
    }
  }
})

test('VR 收藏确认按预览分组提交单元素标签数组，缺失分组时拒绝发送',async t=>{
  const {dir,services,load}=isolated(t)
  writeFileSync(join(dir,'vr-session.json'),JSON.stringify({cookie:'auth=test',userId:'usr_me'}))
  let preview:unknown
  services.confirm!.prepare=(_:string,action:string,_params:unknown,p:unknown)=>{preview=p;return {action,preview}}
  services.confirm!.consume=()=>({preview})
  services.confirm!.clearPending=()=>{}
  services.audit!.audited=(_:unknown,f:()=>unknown)=>f()
  const writes:unknown[]=[]
  services.http!.httpRequest=async(url:string,o:{method:string;body:string})=>{
    const {pathname,searchParams}=new URL(url)
    if(o.method==='GET' && pathname==='/api/1/favorite/groups') {
      const prefix=searchParams.get('type')+'s'
      return Response.json([{name:prefix+'1'},{name:prefix+'2',displayName:'第二组'}])
    }
    assert.equal(o.method,'POST')
    assert.equal(pathname,'/api/1/favorites')
    writes.push(JSON.parse(o.body))
    return Response.json({})
  }
  const {domain}=await load('vr')
  const add=(target:string,values:CommandContext['values'])=>run(domain,'vr favorites add',[target],values)
  for(const [type,target] of [['world','wrld_a'],['avatar','avtr_b'],['friend','usr_c']] as const) {
    const group=type+'s2'
    const before:number=writes.length
    await add(target,{type,group})
    assert.deepEqual(preview,{type,favoriteId:target,group})
    assert.equal(writes.length,before)
    await add(target,{type,group:type+'s1',confirm:'test'})
    assert.deepEqual(writes[before],{type,favoriteId:target,tags:[group]})
  }
  await add('wrld_a',{})
  await add('wrld_a',{confirm:'test'})
  assert.deepEqual(writes[3],{type:'world',favoriteId:'wrld_a',tags:['worlds1']})
  await assert.rejects(add('wrld_a',{group:'missing'}),{code:'INVALID_INPUT'})
  preview={type:'world',favoriteId:'wrld_a'}
  await assert.rejects(add('wrld_a',{confirm:'test'}),{code:'INVALID_INPUT'})
  assert.equal(writes.length,4)
  await add('wrld_a',{group:'vrcPlusWorlds2'})
  assert.deepEqual(preview,{type:'vrcPlusWorld',favoriteId:'wrld_a',group:'vrcPlusWorlds2'})
  await add('wrld_a',{confirm:'test'})
  assert.deepEqual(writes[4],{type:'vrcPlusWorld',favoriteId:'wrld_a',tags:['vrcPlusWorlds2']})
})

test('VR 移组按确认时绑定的记录执行，预览不写入', async t => {
  const {dir,services,load}=isolated(t)
  writeFileSync(join(dir,'vr-session.json'),JSON.stringify({cookie:'auth=test',userId:'usr_me'}))
  let preview:unknown
  services.confirm!.prepare=(_:string,action:string,_params:unknown,p:unknown)=>{preview=p;return {action,preview}}
  services.confirm!.consume=()=>({preview})
  services.confirm!.clearPending=()=>{}
  services.audit!.audited=(_:unknown,f:()=>unknown)=>f()
  const writes:string[]=[]
  let group='worlds1'
  services.http!.httpRequest=async(url:string,o:{method:string;body:string})=>{
    const path=new URL(url).pathname
    if(path.endsWith('/favoritelimits')) return Response.json({maxFavoriteGroups:{world:4},maxFavoritesPerGroup:{world:100}})
    if(path.endsWith('/favorite/groups')) return Response.json([{name:'worlds1'},{name:'worlds2'}])
    if(o.method==='GET') {
      const q=new URL(url).searchParams
      if(q.get('offset')!=='0'||q.get('type')!=='world') return Response.json([])
      return Response.json([{id:'fvrt_a',favoriteId:'wrld_a',type:'world',tags:[group]}])
    }
    writes.push(o.method+' '+path)
    if(o.method==='POST') group=JSON.parse(o.body).tags[0]
    return Response.json({})
  }
  const {domain}=await load('vr')
  await run(domain,'vr favorites move',['wrld_a'],{group:'worlds2'})
  assert.equal(writes.length,0)
  await run(domain,'vr favorites move',['wrld_a'],{confirm:'test',group:'worlds1'})
  assert.deepEqual(writes,['DELETE /api/1/favorites/fvrt_a','POST /api/1/favorites'])
  assert.equal(group,'worlds2')
})

test('VR 收藏分页合并会员组，保留同一地图的不同收藏记录并核对容量', async t => {
  const {dir,services,load}=isolated(t)
  writeFileSync(join(dir,'vr-session.json'),JSON.stringify({cookie:'auth=test',userId:'usr_me'}))
  let plus=4, repeat=false, broken=false
  const calls:string[]=[]
  services.http!.httpRequest=async(url:string)=>{
    const {pathname,searchParams:q}=new URL(url)
    if(pathname.endsWith('/favoritelimits')) return Response.json({
      maxFavoriteGroups:{world:4,vrcPlusWorld:plus,avatar:1,friend:3},
      maxFavoritesPerGroup:{world:100,vrcPlusWorld:100,avatar:50,friend:150},
    })
    const type=q.get('type')!
    const name=type+'s1'
    if(pathname.endsWith('/favorite/groups')) return Response.json([{name},{name:type+'s2'}])
    assert.equal(pathname,'/api/1/favorites')
    assert.equal(q.get('n'),'100')
    const offset=Number(q.get('offset'))
    calls.push(type+':'+offset)
    if (broken && offset) return Response.json({error:true})
    const total=type==='world'?103:type==='friend'?100:25
    const start=repeat?0:offset
    return Response.json(Array.from({length:Math.min(100,total-start)},(_,i)=>{
      const n=start+i
      return {id:type+n,type,favoriteId:'object'+n,tags:[n>=100?type+'s2':name]}
    }))
  }
  const {domain}=await load('vr')
  async function read(type?:string) {
    calls.length=0
    return (await run(domain,'vr favorites',[],type?{type}:{})).data as {
      total:number;uniqueTotal:number;complete:boolean;groups:{type:string;count:number;capacity:number}[];favorites:{id:string}[]
    }
  }
  for(const input of [undefined,'world']) {
    const data=await read(input)
    assert.deepEqual(calls,['world:0','world:100','world:103','vrcPlusWorld:0','vrcPlusWorld:25'])
    assert.equal(data.total,128)
    assert.equal(data.uniqueTotal,103)
    assert.equal(data.complete,true)
    assert.equal(new Set(data.favorites.map(x=>x.id)).size,128)
    assert.deepEqual(data.groups.map(g=>g.count),[100,3,25,0])
    assert.ok(data.groups.every(g=>g.capacity===100))
  }
  const stats=(await run(domain,'vr favorites',[],{count:true})).data
  assert.deepEqual(stats,{type:'world',complete:true,total:128,uniqueTotal:103})
  assert.equal((await read('vrcPlusWorld')).total,25)
  assert.deepEqual(calls,['vrcPlusWorld:0','vrcPlusWorld:25'])
  assert.equal((await read('friend')).total,100)
  assert.deepEqual(calls,['friend:0','friend:100'])
  assert.equal((await read('avatar')).groups[0]!.capacity,50)
  plus=0
  assert.equal((await read()).total,103)
  assert.deepEqual(calls,['world:0','world:100','world:103'])
  await assert.rejects(read('bogus'),{code:'INVALID_INPUT'})
  repeat=true
  await assert.rejects(read(),{code:'VRCHAT_PAGINATION'})
  broken=true
  await assert.rejects(read(),{code:'VRCHAT_INVALID_RESPONSE'})
})

test('VR 世界统计核实空页和未知会员容量，短页、重复和中断不能冒充全量', async t => {
  const {dir,services,load}=isolated(t)
  writeFileSync(join(dir,'vr-session.json'),JSON.stringify({cookie:'auth=test',userId:'usr_me'}))
  let mode='empty'
  services.http!.httpRequest=async(url:string)=>{
    const {pathname,searchParams:q}=new URL(url)
    if(pathname.endsWith('/favoritelimits')) return Response.json({maxFavoriteGroups:{world:4},maxFavoritesPerGroup:{world:100}})
    if(pathname.endsWith('/favorite/groups')) return Response.json([{name:'a'}])
    const type=q.get('type')!, offset=Number(q.get('offset'))
    if(mode==='empty'||offset>=2) return Response.json([])
    if(mode==='failure'&&type==='vrcPlusWorld') throw Error('interrupted')
    const id=(mode==='cross'?'same':type)+(mode==='overlap'?0:offset)
    return Response.json([{type,id,favoriteId:mode==='invalid'&&offset?null:'wrld_'+offset,tags:['a']}])
  }
  const {domain}=await load('vr')
  const count=async()=> (await run(domain,'vr favorites',[],{count:true})).data
  assert.deepEqual(await count(),{type:'world',complete:true,total:0,uniqueTotal:0})
  mode='short'
  assert.deepEqual(await count(),{type:'world',complete:true,total:4,uniqueTotal:2})
  for(mode of ['cross','overlap']) await assert.rejects(count(),{code:'VRCHAT_PAGINATION'})
  mode='invalid'
  await assert.rejects(count(),{code:'VRCHAT_INVALID_RESPONSE'})
  mode='failure'
  await assert.rejects(count())
})
