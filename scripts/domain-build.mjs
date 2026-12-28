import { build } from 'esbuild'
import { isBuiltin } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'

const root = dirname(import.meta.dirname)
const sdk = join(root, 'domain-sdk')
const modules = JSON.parse(readFileSync(join(sdk, 'services.json'), 'utf8'))
const packages = { github: ['zod'], steam: ['steam-user', 'steam-session'] }
const read = (file) => readFileSync(file, 'utf8').replace(/\r\n?/g, '\n')
const below = (base, file) => file.startsWith(base + sep)
const id = /^[a-z][a-z0-9-]{0,47}$/

// 工厂内按实例绑定白名单服务。动态 import 同样被编译为包内模块，不回到工作区找 SDK。
function domainImports(directory, meta, referenced) {
  const npm = join(root, 'node_modules')
  const host = join(sdk, 'host')
  const providers = join(sdk, 'providers')
  const allowed = new Set(packages[meta.id] ?? [])
  return {
    name: 'domain-imports',
    setup(b) {
      b.onResolve({ filter: /.*/ }, (args) => {
        if (args.namespace !== 'file') return
        if (isBuiltin(args.path)) {
          return { path: args.path.startsWith('node:') ? args.path : 'node:' + args.path, external: true }
        }
        if (below(npm, args.importer)) return
        if (!args.path.startsWith('.')) {
          if (allowed.has(args.path)) return
          throw new Error(`${meta.id} 引用了未登记的第三方包 ${args.path}`)
        }
        const file = resolve(args.resolveDir, args.path)
        if (below(host, file) && file.endsWith('.js')) {
          const key = relative(host, file).slice(0, -3).split(sep).join('/')
          if (!Object.hasOwn(modules, key)) throw new Error(`未公开的宿主模块 ${key}`)
          return { path: key, namespace: 'astra-host' }
        }
        if (below(providers, file) && file.endsWith('.js')) {
          const key = relative(providers, file).slice(0, -3)
          if (!Object.hasOwn(meta.dependencies, key) && !Object.hasOwn(meta.optionalDependencies ?? {}, key)) {
            throw new Error(`${meta.id} 未声明提供方 ${key}`)
          }
          referenced.add(key)
          return { path: key, namespace: 'astra-provider' }
        }
        if (!below(directory, file) && !below(join(sdk, 'shared'), file)) {
          throw new Error(`禁止跨包源码引用 ${args.path}`)
        }
      })
      b.onLoad({ filter: /.*/, namespace: 'astra-host' }, ({ path }) => ({
        contents: modules[path]
          .map((key) => `export const ${key} = __astraServices[${JSON.stringify(path)}].${key}`)
          .join('\n'),
      }))
      b.onLoad({ filter: /.*/, namespace: 'astra-provider' }, ({ path }) => ({
        contents: `export const ${path} = __astraDependencies[${JSON.stringify(path)}]`,
      }))
    },
  }
}

// steam-crypto 直接读 __dirname/system.pem，单文件构建需要把随包分发的公钥常量内联。
// steam-user 的 VZIP 支持动态加载原生 LZMA 插件，登录与挂机均不依赖这一可选功能。
const steamAssets = {
  name: 'steam-assets',
  setup(b) {
    // debug 和 bytebuffer 都为这些可选原生加速预留了纯 JS 回退。
    b.onResolve({ filter: /^(supports-color|memcpy)$/ }, (args) => {
      if (args.kind === 'require-call' && below(join(root, 'node_modules'), args.importer)) {
        return { path: args.path, namespace: 'astra-optional' }
      }
    })
    b.onLoad({ filter: /.*/, namespace: 'astra-optional' }, () => ({ contents: 'module.exports = null' }))
    b.onLoad({ filter: /@doctormckay[\\/]steam-crypto[\\/]index\.js$/ }, ({ path }) => {
      const pem = read(join(dirname(path), 'system.pem'))
      const original = read(path)
      const contents = original.replace(
        /require\(['"]fs['"]\)\.readFileSync\(__dirname \+ ['"]\/system\.pem['"]\)/,
        JSON.stringify(pem),
      )
      if (contents === original || contents.includes('/system.pem'))
        throw new Error('steam-crypto 公钥加载方式已变')
      return { contents, loader: 'js' }
    })
    b.onLoad({ filter: /steam-user[\\/]components[\\/]cdn_compression\.js$/ }, ({ path }) => {
      const original = read(path)
      const contents = original.replace(
        /const LZMA = requireWithFallback\('lzma-native', 'lzma'\);/,
        "const LZMA = { decompress() { throw new Error('此插件未提供 VZIP 清单解压支持') } };",
      )
      if (contents === original || contents.includes("requireWithFallback('lzma-native'"))
        throw new Error('Steam LZMA 加载方式已变')
      return { contents, loader: 'js' }
    })
  },
}

/** 将实际运行的命令表规范化为可脱离源码读取的静态目录。 */
export function describeDomain(name, domain) {
  if (domain?.name !== name || !Array.isArray(domain.commands) || !domain.commands.length) {
    throw new Error(`领域与包声明不一致 ${name}`)
  }
  const seen = new Set()
  return domain.commands.map(({ name: command, run, ...spec }, index) => {
    const [owner, ...path] = command.split(' ')
    if (owner !== name || typeof run !== 'function' || seen.has(command) || !spec.usage || !spec.summary) {
      throw new Error(`无效命令 ${command}`)
    }
    seen.add(command)
    if (spec.maxArgs === Infinity) delete spec.maxArgs
    const entry = { path, handler: 'run' + index, options: {}, ...spec }
    const serialized = JSON.parse(JSON.stringify(entry))
    if (!isDeepStrictEqual(entry, serialized)) throw new Error(`命令描述无法无损序列化 ${command}`)
    return serialized
  })
}

// 静态命令注册只能声明领域、注册自己的任务处理器，不能读写用户数据。
function inspectionServices(name) {
  const services = {}
  for (const [module, keys] of Object.entries(modules)) {
    services[module] = Object.fromEntries(
      keys.map((key) => [
        key,
        () => {
          throw new Error(`${name} 在载入时调用服务 ${module}.${key}`)
        },
      ]),
    )
  }
  services.errors.AstraError = class extends Error {}
  services.domain.defineDomain = (domain) => domain
  services.jobs.registerJobHandler = (owner, handler) => {
    if (owner !== name || typeof handler?.handle !== 'function') throw new Error('任务处理器领域不一致')
  }
  return services
}

function factory(source, required) {
  return Buffer.from(`
export default Object.freeze({
  domain(__astraServices, __astraDependencies = {}) {
    for (const key of ${JSON.stringify(required)}) {
      if (!Object.hasOwn(__astraDependencies, key) || !__astraDependencies[key]) {
        throw new Error('缺少已启用的插件依赖 ' + key)
      }
    }
    const module = { exports: {} }, exports = module.exports
    const __dirname = 'dist', __filename = 'dist/index.mjs'
    function require(id) {
      const mod = process.getBuiltinModule(id)
      if (mod === undefined) throw new Error('非内置模块未打入插件 ' + id)
      return mod
    }
    ${source}
    return Object.freeze({domain: module.exports.domain, api: module.exports.api})
  }
})
`)
}

export async function buildDomain(name) {
  if (!id.test(name)) throw new Error('无效领域名')
  const directory = join(root, 'plugins', name)
  const meta = JSON.parse(read(join(directory, 'plugin.json')))
  if (meta.id !== name || !meta.hooks?.includes('domain') || !meta.capabilities?.includes('domain')) {
    throw new Error('不是原生领域插件')
  }
  const required = Object.keys(meta.dependencies).sort()
  const expected = [...required, ...Object.keys(meta.optionalDependencies ?? {})].sort()
  const referenced = new Set()
  const entry = existsSync(join(directory, 'provider.ts'))
    ? "export { api } from './provider.ts'"
    : 'export const api = Object.freeze({})'
  const bundle = await build({
    absWorkingDir: root,
    stdin: {
      contents: "export { domain } from './manifest.ts'\n" + entry,
      resolveDir: directory,
      sourcefile: name + '.ts',
      loader: 'ts',
    },
    bundle: true,
    write: false,
    format: 'cjs',
    target: 'node24',
    platform: 'node',
    charset: 'utf8',
    minify: true,
    metafile: true,
    legalComments: 'none',
    logLevel: 'silent',
    plugins: [domainImports(directory, meta, referenced), ...(name === 'steam' ? [steamAssets] : [])],
  })
  if (!isDeepStrictEqual([...referenced].sort(), expected)) throw new Error(`${name} 跨包引用与声明不一致`)
  const roots = [directory, join(sdk, 'shared'), join(root, 'node_modules')]
  for (const key of Object.keys(bundle.metafile.inputs)) {
    if (!key.startsWith('astra-') && resolve(root, key) !== join(directory, name + '.ts')) {
      const real = realpathSync(resolve(root, key))
      if (!roots.some((base) => below(base, real))) throw new Error(`意外的打包输入 ${key}`)
    }
  }
  for (const output of Object.values(bundle.metafile.outputs)) {
    for (const dep of output.imports) {
      if (!dep.external || !isBuiltin(dep.path)) throw new Error(`未打包的依赖 ${dep.path}`)
    }
  }
  const source = factory(bundle.outputFiles[0].text, required)
  const plugin = (await import('data:text/javascript;base64,' + source.toString('base64'))).default
  const dependencies = Object.fromEntries(required.map((key) => [key, Object.freeze({})]))
  const { domain, api } = plugin.domain(inspectionServices(name), dependencies)
  if (!isDeepStrictEqual([...(domain.dependsOn ?? [])].sort(), required) || !api || typeof api !== 'object') {
    throw new Error(`${name} 工厂与声明不一致`)
  }
  const commands = describeDomain(name, domain)
  // 再以完整可选依赖实例化，确保安装前目录与独立加载结果一致。
  const enabled = Object.fromEntries(expected.map((key) => [key, Object.freeze({})]))
  const active = plugin.domain(inspectionServices(name), enabled)
  if (!isDeepStrictEqual(commands, describeDomain(name, active.domain))) {
    throw new Error(`${name} 的可选依赖改变了命令目录`)
  }
  return { source, commands }
}
