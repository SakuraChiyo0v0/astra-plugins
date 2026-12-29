import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { id, json, release, sdkCheck, validateAssistant } from './build.mjs'

// Astra 2.0 核心命令首词和专用适配器。实际安装时宿主还会复核当时的命令目录。
const reserved = new Set([
  'audit', 'auth', 'backup', 'bili-ext', 'config', 'db', 'doctor', 'help', 'job',
  'jobs', 'lib', 'login', 'mcp', 'notify', 'plugin', 'schedule', 'version',
])
const encode = value => JSON.stringify(value, null, 2) + '\n'

function create(args) {
  if (!id.safeParse(args[0]).success || !(args.length===1 ||
      (args.length===3 && args[1]==='--assistant' && ['public','personal','execute'].includes(args[2])))) {
    throw new Error('用法 npm run plugin:new -- <id> [--assistant public|personal|execute]')
  }
  const [name] = args
  if (reserved.has(name)) throw new Error('名称与 Astra 命令冲突，请换一个名称')
  if (!lstatSync('plugins').isDirectory()) throw new Error('请在插件仓库根目录运行，plugins 必须是普通目录')

  const sdk = sdkCheck()
  const template = json('sdk/template/plugin.json')
  // 2.4 起普通插件默认只在本机运行，不继承旧宿主的可信服务策略。
  template.requires.astra='>=2.4.0 <3'
  if(args[2]) {
    template.assistant={ [args[2]]:[name] }
    validateAssistant({...template,id:name},[{path:[],options:{}}])
  }
  const source = readFileSync('sdk/template/plugin.ts', 'utf8')
  const command = "name: '" + template.id + "'"
  const usage = "usage: 'astra " + template.id + "'"
  if (!source.includes(command) || !source.includes(usage)) throw new Error('SDK 模板格式不匹配')
  const files = {
    'plugin.json': encode({ ...template, id: name }),
    'plugin.ts': source.replace(command, "name: '" + name + "'").replace(usage, "usage: 'astra " + name + "'"),
    'release.json': encode(release.parse({ sdk: '^' + sdk, platforms: ['linux', 'win32', 'darwin'] })),
    'CHANGELOG.md': '# ' + name + '\n\n## ' + template.version + '\n\n提供本地问候命令。\n',
  }

  const folder = join('plugins', name)
  // 目录必须由本次调用独占创建。遇到同名文件、链接或并发创建时全部保留原状。
  mkdirSync(folder)
  for (const [file, content] of Object.entries(files)) {
    writeFileSync(join(folder, file), content, { flag: 'wx' })
  }
  return { id: name, version: template.version, folder, files: Object.keys(files), assistant:template.assistant }
}

try {
  console.log(JSON.stringify({ ok: true, data: create(process.argv.slice(2)) }))
} catch (err) {
  const message = err.code === 'EEXIST' ? '目标已存在，未覆盖已有文件' : err.message
  console.log(JSON.stringify({ ok: false, error: { code: 'CREATE_PLUGIN_FAILED', message } }))
  process.exitCode = 1
}
