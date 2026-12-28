import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { after } from 'node:test'
import { fileURLToPath } from 'node:url'

// 业务规则测试直接加载 TypeScript。只给错误类型、输入校验和注册入口提供实现。
// 真实宿主、其他插件、数据库、凭据与外部请求都不能成为纯函数用例的隐式依赖。
const sdk = new URL('../../domain-sdk/', import.meta.url)
const modules: Record<string, string[]> = JSON.parse(readFileSync(new URL('services.json', sdk), 'utf8'))
const virtual = new Map<string, string>()
const definitions: Record<string, string> = {
  'errors.AstraError':
    'class AstraError extends Error { constructor(code, text, extra) { super(text); this.code = code; Object.assign(this, extra) } }',
  'errors.invalidInput': "(text, hint) => new AstraError('INVALID_INPUT', text, { hint, exitCode: 2 })",
  'domain.defineDomain': 'value => value',
  'config.getConfig':
    "key => { if (key === 'pixiv.transport') return 'auto'; throw new Error('未声明的配置读取') }",
  'jobs.registerJobHandler': '() => {}',
}
for (const [name, keys] of Object.entries(modules)) {
  const lines = keys.map((key) => {
    const id = name + '.' + key
    const denied = `() => { throw new Error(${JSON.stringify('纯业务测试不可调用 ' + id)}) }`
    return `export const ${key} = ${definitions[id] ?? denied}`
  })
  virtual.set(new URL('host/' + name + '.js', sdk).href, lines.join('\n'))
}
virtual.set(new URL('providers/device.js', sdk).href, 'export const device = undefined')
virtual.set(new URL('providers/quark.js', sdk).href, 'export const quark = Object.freeze({})')

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.startsWith('file:') && specifier.startsWith('.')) {
      const code = virtual.get(new URL(specifier, context.parentURL).href)
      if (code) return { url: 'data:text/javascript,' + encodeURIComponent(code), shortCircuit: true }
    }
    return next(specifier, context)
  },
})
const prior = globalThis.fetch
globalThis.fetch = async () => {
  throw new Error('离线测试不访问网络')
}
after(() => {
  hooks.deregister()
  globalThis.fetch = prior
})

const cases: string[] = JSON.parse(readFileSync(fileURLToPath(new URL('./cases.json', import.meta.url)), 'utf8'))
for (const name of cases) {
  if (!/^[a-z][a-z0-9-]*$/.test(name)) throw new Error('无效用例名')
  await import(`./cases/${name}.case.ts`)
}
