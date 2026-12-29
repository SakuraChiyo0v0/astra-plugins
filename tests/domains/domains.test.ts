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

test('vr vrcx 只读取当前版本，跨午夜合并重叠且保留换图间隔', async (t) => {
  const { services, load } = isolated(t)
  let closed = 0
  const visit = (at: string, ms: number | null) => ({ owners: 1, at: new Date(at), ms })
  let rows = [
    visit('2026-01-01T16:10:00Z', 60_000),
    visit('2026-01-01T16:00:00Z', 60_000),
    visit('2026-01-01T15:55:00Z', 600_000),
    visit('2026-01-01T14:00:00Z', null),
  ]
  services['db/index']!.openDatabase = async () => ({
    dialect: { name: 'postgres' },
    conn: {
      async query(sql: string) {
        assert.match(sql, /join vrcx_sakura_dataset.changes using \(key_sha256, revision\)/i)
        assert.match(sql, /row_json is not null/i)
        assert.doesNotMatch(sql, /world_name|location_id|display_name/i)
        return rows
      },
      async close() { closed++ },
    },
  })
  const { domain } = await load('vr')
  const session = async (gap = '5') => (await run(domain, 'vr vrcx session', [], { gap })).data
  assert.deepEqual(await session(), {
    status: 'recorded', gapMinutes: 5, visits: 3,
    start: '2026-01-01T23:55:00.000+08:00', end: '2026-01-02T00:11:00.000+08:00',
    elapsedMs: 960_000, inWorldMs: 660_000, lastVisitMs: 60_000,
  })
  assert.equal((await session('4') as { visits: number }).visits, 1)
  rows[0]!.ms = 0
  assert.equal((await session() as { status: string }).status, 'incomplete')
  rows = Array.from({ length: 501 }, () => visit('2026-01-01T16:00:00Z', 1000))
  assert.equal((await session() as { status: string }).status, 'incomplete')
  rows.pop()
  assert.equal((await session() as { status: string }).status, 'recorded')
  rows = []
  assert.deepEqual(await session(), { status: 'no_matching_records' })
  await assert.rejects(session('-1'), { code: 'INVALID_INPUT' })
  assert.equal(closed, 6)
})

test('vr vrcx 限定账号、参数化好友名，拒绝歧义和错误数据库', async (t) => {
  const { services, load } = isolated(t)
  const name = "O'Neil"
  let dialect = 'postgres'
  let owners = 1, subjects = 1, closed = 0
  services['db/index']!.openDatabase = async () => ({
    dialect: { name: dialect },
    conn: {
      async query(sql: string, params: unknown[]) {
        assert.ok(!sql.includes(name) && !sql.includes('usr_a-b'))
        assert.ok(params.includes(name) && params.includes('usrab_feed_online_offline'))
        return [{ owners, subjects, at: new Date('2026-01-01T00:00:00Z'), event: 'Offline', location: 'private' }]
      },
      async close() { closed++ },
    },
  })
  const { domain } = await load('vr')
  const friend = () => run(domain, 'vr vrcx friend', [name], { owner: 'usr_a-b' })
  assert.deepEqual((await friend()).data, [{ at: '2026-01-01T08:00:00.000+08:00', event: 'Offline' }])
  subjects = 2
  await assert.rejects(friend(), /好友 ID/)
  owners = 2
  await assert.rejects(friend(), /--owner/)
  dialect = 'sqlite'
  await assert.rejects(friend(), /PostgreSQL/)
  await assert.rejects(run(domain, 'vr vrcx visits', [], { limit: '101' }), { code: 'INVALID_INPUT' })
  assert.equal(closed, 4)
})

test('vr vrcx 访问不推断未知结束时间，按来源报告覆盖范围，查询错误不泄露原文', async (t) => {
  const { services, load } = isolated(t)
  const at = new Date('2026-01-01T16:00:00Z')
  let failed = false
  services['db/index']!.openDatabase = async () => ({
    dialect: { name: 'postgres' },
    conn: {
      async query(sql: string) {
        if (failed) throw new Error('private')
        if (sql.includes('world_name')) return [{ owners: 1, at, ms: null, world: 'W', location: 'private' }]
        return [{ owners: 1, at, checked_at: at, stream: 'visits', samples: 3 }]
      },
      async close() {},
    },
  })
  const { domain } = await load('vr')
  const time = '2026-01-02T00:00:00.000+08:00'
  assert.deepEqual((await run(domain, 'vr vrcx visits')).data, [{ start: time, end: null, world: 'W', ms: null }])
  assert.deepEqual((await run(domain, 'vr vrcx freshness')).data, {
    checkedAt: time, visits: { events: 3, latestEvent: time }, friendEvents: null,
  })
  failed = true
  await assert.rejects(run(domain, 'vr vrcx visits'), { code: 'SAKURA_QUERY', message: '读取 Sakura 同步记录失败' })
})

test('25 个域的原生命令、接口和目录快照逐项一致', async (t) => {
  assert.equal(Object.keys(expected).length, 25)
  assert.equal(
    Object.values(expected).reduce((n, v) => n + v.commands, 0),
    304,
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
