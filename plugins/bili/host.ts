import { AsyncLocalStorage } from 'node:async_hooks'
import type { PluginCommand } from '../../sdk/index.ts'
import type { FileServices, HttpOptions, NativeServices } from '../../sdk/services.ts'
export type {
  JobHandler,
  ItemOutcome,
  JobItemView,
  TagData,
  AudioFormat,
  ProbeResult,
} from '../../sdk/services.ts'

export type Command = PluginCommand
const active = new AsyncLocalStorage<NativeServices>()
export function withServices<T>(services: NativeServices | undefined, run: () => T): T {
  if (!services) throw new Error('Bilibili 需要启用 SDK 1.1 的宿主服务')
  return active.run(services, run)
}
export function host() {
  const services = active.getStore()
  if (!services) throw new Error('需要在插件上下文中调用')
  return services
}

// 解析器也可以独立使用。运行在宿主上下文内时始终使用宿主统一的错误类型。
export const failure: NativeServices['error'] = (code, message, options) =>
  active.getStore()?.error(code, message, options) ?? Object.assign(new Error(message), { code, ...options })
export const invalidInput = (message: string, hint?: string) =>
  failure('INVALID_INPUT', message, { exitCode: 2, hint })
export const httpRequest = (url: string, options: HttpOptions = {}) => {
  const headers = { ...options.headers }
  const ref = headers.cookie
  if (!ref?.startsWith('astra-session:')) return host().request(url, options)
  delete headers.cookie
  return host().request(url, { ...options, headers, session: ref.slice('astra-session:'.length) })
}
export const getConfig: NativeServices['getConfig'] = (...args) => host().getConfig(...args)
export const homePath: NativeServices['homePath'] = (...args) => host().homePath(...args)
export const biliAudioRoot: NativeServices['biliAudioRoot'] = (...args) => host().biliAudioRoot(...args)
export const mediaRoot: NativeServices['mediaRoot'] = (...args) => host().mediaRoot(...args)
export const renderTemplate: NativeServices['renderTemplate'] = (...args) => host().renderTemplate(...args)
export const resolveInside: NativeServices['resolveInside'] = (...args) => host().resolveInside(...args)
export const sanitizeSegment: NativeServices['sanitizeSegment'] = (...args) => host().sanitizeSegment(...args)
export const progress: NativeServices['progress'] = (...args) => host().progress(...args)
export const notify: NativeServices['notify'] = (...args) => host().notify(...args)
export const writeQrPng: NativeServices['writeQrPng'] = (...args) => host().writeQrPng(...args)
export const renderQrText: NativeServices['renderQrText'] = (...args) => host().renderQrText(...args)
export const probe: NativeServices['probe'] = (...args) => host().probe(...args)
export const runFfmpeg: NativeServices['runFfmpeg'] = (...args) => host().runFfmpeg(...args)
export const writeTags: NativeServices['writeTags'] = (...args) => host().writeTags(...args)
export const guard: NativeServices['guard'] = (...args) => host().guard(...args)
export const mirrorFile: NativeServices['mirrorFile'] = (...args) => host().mirrorFile(...args)

function file<K extends keyof FileServices>(key: K): FileServices[K] {
  return ((...args: unknown[]) => Reflect.apply(host().files[key], undefined, args)) as FileServices[K]
}
export const existsSync = file('existsSync')
export const chmodSync = file('chmodSync')
export const readFileSync = file('readFileSync')
export const writeFileSync = file('writeFileSync')
export const rmSync = file('rmSync')
export const statSync = file('statSync')
export const openSync = file('openSync')
export const closeSync = file('closeSync')
export const readdirSync = file('readdirSync')
export const readSync = file('readSync')
export const createWriteStream = file('createWriteStream')
export const mkdir = file('mkdir')
export const rename = file('rename')
export const rm = file('rm')
export const stat = file('stat')
export const writeFile = file('writeFile')
export const readdir = file('readdir')

export const createJob: NativeServices['jobs']['create'] = (...args) => host().jobs.create(...args)
export const getJob: NativeServices['jobs']['get'] = (...args) => host().jobs.get(...args)
export const listJobs: NativeServices['jobs']['list'] = (...args) => host().jobs.list(...args)
export const cancelJob: NativeServices['jobs']['cancel'] = (...args) => host().jobs.cancel(...args)
export const resumeJob: NativeServices['jobs']['resume'] = (...args) => host().jobs.resume(...args)
export const spawnWorker: NativeServices['jobs']['spawn'] = (...args) => host().jobs.spawn(...args)
export const statusLabel: NativeServices['jobs']['label'] = (...args) => host().jobs.label(...args)
