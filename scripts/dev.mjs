// 只在自己信任的插件仓使用。开发进程不继承凭据、正式实例或用户目录。
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { id, manifests, sdkCheck } from './build.mjs'

const [mode, name, ...args] = process.argv.slice(2)
let home
try {
  if (!['run', 'test'].includes(mode) || !id.safeParse(name).success || (mode === 'test' && args.length))
    throw new Error('用法 npm run dev -- <插件> [命令和参数] 或 npm run test:plugin -- <插件>')
  sdkCheck()
  const info = manifests().get(name)
  if (!info) throw new Error('未找到插件')
  if (mode === 'run' && (info.hooks.length || info.exports))
    throw new Error('原生域、后台任务和库需要完整宿主。先用 npm run test:plugin -- ' + name + ' 离线检查')
  home = mkdtempSync(join(tmpdir(), 'astra-dev-'))
  const worker = join(import.meta.dirname, 'dev-worker.mjs')
  const flags =
    mode === 'run'
      ? [
          '--permission',
          ...[worker, resolve('plugins', name), resolve('sdk'), resolve('package.json')].map(
            (file) => '--allow-fs-read=' + file,
          ),
        ]
      : []
  const env = {
    HOME: home,
    USERPROFILE: home,
    APPDATA: home,
    LOCALAPPDATA: home,
    TEMP: home,
    TMP: home,
    TMPDIR: home,
    ASTRA_HOME: join(home, 'instance'),
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
  }
  const proc = spawnSync(process.execPath, [...flags, worker, mode, name, ...args], {
    encoding: 'utf8',
    env,
    windowsHide: true,
    timeout: mode === 'test' ? 120000 : 15000,
    maxBuffer: 2 ** 21,
  })
  if (proc.error) throw new Error('开发进程未能完成 ' + proc.error.code)
  if (proc.stderr) process.stderr.write(proc.stderr)
  const outcome = JSON.parse(proc.stdout)
  if (proc.status !== 0 || !outcome.ok) throw new Error(outcome.error?.message ?? '开发进程失败')
  console.log(JSON.stringify(outcome))
} catch (err) {
  process.exitCode = 1
  console.log(JSON.stringify({ ok: false, error: { code: 'PLUGIN_DEV_FAILED', message: err.message } }))
} finally {
  if (home) rmSync(home, { recursive: true, force: true, maxRetries: 3 })
}
