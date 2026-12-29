import { readFileSync, existsSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { spawnSync } from 'node:child_process'

const [mode, name, ...argv] = process.argv.slice(2)
const directory = resolve('plugins', name)
const moduleAt = (file) => import(pathToFileURL(resolve(file)).href)
const json = (file) => JSON.parse(readFileSync(file, 'utf8'))
async function check() {
  const { compile } = await import('./build.mjs')
  const { ref } = await compile(name)
  const suites = [join('tests', name + '.test.ts'), join(directory, 'plugin.test.ts')].filter((file) =>
    existsSync(file),
  )
  if (json(join(directory, 'plugin.json')).hooks.includes('domain')) suites.push('tests/domains/business.test.ts')
  if (suites.length) {
    const child = spawnSync(process.execPath, ['--test', ...suites], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 100000,
      maxBuffer: 2 ** 22,
    })
    if (child.stdout) process.stderr.write(child.stdout)
    if (child.stderr) process.stderr.write(child.stderr)
    if (child.status !== 0) throw new Error('插件测试失败，请查看 stderr')
  }
  return {
    plugin: name,
    version: ref.version,
    compiled: true,
    assistant: json(join(directory,'plugin.json')).assistant,
    suites,
    ...(suites.length ? {} : { notice: '命令与打包契约通过，未找到独立测试文件' }),
  }
}

function services(meta, fixture) {
  function answer(source, key) {
    if (!Object.hasOwn(source ?? {}, key)) throw new Error('缺少模拟响应，请提供测试夹具')
    return structuredClone(source[key])
  }
  const api = {
    http: {
      async getJson(url) {
        if (!meta.capabilities.includes('http')) throw new Error('未声明 http')
        return answer(fixture.http, url)
      },
    },
  }
  if (meta.calls)
    api.call = async (command) => {
      if (!meta.calls.includes(command)) throw new Error('未声明跨插件调用')
      return answer(fixture.calls, command)
    }
  if (meta.state) {
    let value = fixture.state ?? null,
      revision = 0
    api.state = {
      read: () => ({ revision, value: structuredClone(value) }),
      async write(expected, next) {
        if (expected !== revision) throw new Error('模拟状态版本冲突')
        value = structuredClone(next)
        return ++revision
      },
    }
  }
  if (meta.permissions && fixture.database)
    api.database = {
      async read(queries) {
        for (const q of queries) {
          for (const table of [q.from, q.join?.table].filter(Boolean))
            if (!meta.permissions.includes('database.read:' + table)) throw new Error('夹具请求越过声明的表范围')
        }
        const { results, checkedAt } = structuredClone(fixture.database)
        if (queries.length !== results.length) throw new Error('模拟结果数和查询数不符')
        queries.forEach((q, i) => {
          for (const row of results[i])
            for (const [key, field] of Object.entries(q.select)) {
              if (field.timestamp && row[key] != null) row[key] = new Date(row[key])
            }
        })
        return { results, checkedAt: new Date(checkedAt) }
      },
    }
  return api
}

async function run() {
  globalThis.fetch = async () => {
    throw new Error('调试请使用 SDK 夹具')
  }
  const { invoke } = await moduleAt('sdk/testkit.ts')
  const meta = json(join(directory, 'plugin.json'))
  let fixtureKey
  if (argv[0] === '--fixture') {
    const key = argv[1]
    if (!key || !/^[a-z][a-z0-9-]{0,47}$/.test(key)) throw new Error('夹具名无效')
    fixtureKey = key
    argv.splice(0, 2)
  }
  const plugin = (await moduleAt(join(directory, 'plugin.ts'))).default
  const commands = plugin.descriptors.filter((c) => c.id === name)
  const cmd = commands
    .filter((c) => c.path.every((p, i) => argv[i] === p))
    .sort((a, b) => b.path.length - a.path.length)[0]
  if (!cmd && !argv.length) return { plugin: name, commands: commands.map((c) => c.usage), assistant:meta.assistant, mock: true }
  if (!cmd) throw new Error('未找到该命令')
  const defaultKey = cmd.path.join('-') || 'default'
  const fixturePath = (key) => join(directory, 'fixtures', key + '.json')
  if (!fixtureKey && /^[a-z][a-z0-9-]{0,47}$/.test(defaultKey) && existsSync(fixturePath(defaultKey)))
    fixtureKey = defaultKey
  if (fixtureKey && !existsSync(fixturePath(fixtureKey)))
    throw new Error('找不到测试夹具 fixtures/' + fixtureKey + '.json')
  const fixture = fixtureKey ? json(fixturePath(fixtureKey)) : {}
  const options = Object.fromEntries(
    Object.entries(cmd.options).map(([k, { description, valueName, ...opt }]) => [k, opt]),
  )
  const { positionals, values } = parseArgs({
    args: argv.slice(cmd.path.length),
    options,
    allowPositionals: true,
    strict: true,
  })
  if (positionals.length < (cmd.minArgs ?? 0) || positionals.length > (cmd.maxArgs ?? Infinity))
    throw new Error('用法 ' + cmd.usage)
  const output = await invoke(plugin, cmd.handler, { positionals, values, services: services(meta, fixture) })
  return {
    plugin: name,
    mock: true,
    assistant: meta.assistant,
    fixture: fixtureKey,
    command: [name, ...cmd.path].join(' '),
    result: output.data,
    warnings: output.warnings,
  }
}
try {
  const data = await (mode === 'test' ? check() : run())
  console.log(JSON.stringify({ ok: true, data }))
} catch (err) {
  process.exitCode = 1
  console.log(JSON.stringify({ ok: false, error: { message: err.message } }))
}
