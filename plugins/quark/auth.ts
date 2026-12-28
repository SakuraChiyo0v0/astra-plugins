/**
 * 夸克 cookie 存取：`<ASTRA_HOME>/quark.json`，600。
 *
 * 为什么要单独存：分享列表不需要登录，但**下载大文件（>100MB）必须带登录态**，
 * 而且只有登录后会员速度才生效（实测 SVIP 15MB/s）。
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { AstraError } from '../../domain-sdk/host/errors.js'
import { writePrivateFile } from '../../domain-sdk/host/private-file.js'
import { homePath } from '../../domain-sdk/host/paths.js'

export interface QuarkCredential {
  cookie: string
  savedAt: string
}

function credentialFile(): string {
  return homePath('quark.json')
}

export function loadQuarkCredential(): QuarkCredential | null {
  try {
    const parsed = JSON.parse(readFileSync(credentialFile(), 'utf8')) as QuarkCredential
    return typeof parsed.cookie === 'string' && parsed.cookie.trim() ? parsed : null
  } catch {
    return null
  }
}

// 仅从未单独配置过的旧实例允许继承 quark.json。独立会话损坏时直接拒绝。
export function cloudCredential(): (QuarkCredential & { source: 'cloud' | 'legacy' }) | null {
  try {
    const raw: QuarkCredential = JSON.parse(readFileSync(homePath('cloud-quark.json'), 'utf8'))
    if (typeof raw?.cookie !== 'string' || !raw.cookie.trim()) return null
    return { source: 'cloud', cookie: raw.cookie, savedAt: raw.savedAt }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null
  }
  try {
    readFileSync(homePath('cloud-quark-independent'))
    return null
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null
  }
  const legacy = loadQuarkCredential()
  return legacy ? { ...legacy, source: 'legacy' } : null
}

const cloudScope = new AsyncLocalStorage<string>()
function fingerprint() {
  const c = cloudCredential()
  if (!c) return null
  return {
    credential: c,
    id: createHash('sha256')
      .update(JSON.stringify([c.source, c.savedAt, c.cookie]))
      .digest('hex'),
  }
}

function checkSession(id: string): string {
  const current = fingerprint()
  if (!current || current.id !== id) {
    throw new AstraError('CLOUD_SESSION_CHANGED', '夸克会话已变化，请重新执行命令', { exitCode: 3 })
  }
  return current.credential.cookie
}

/** 同一条云盘命令的解析、分页和变更必须始终属于同一份会话。 */
export function cloudSession() {
  const id = fingerprint()?.id
  if (!id) throw new AstraError('CLOUD_AUTH_REQUIRED', '请先使用 cloud login quark 配置登录态', { exitCode: 3 })
  return async <T>(run: () => Promise<T>): Promise<T> => {
    checkSession(id)
    const result = await cloudScope.run(id, run)
    checkSession(id)
    return result
  }
}

export function loadQuarkCookie(): string | null {
  const expected = cloudScope.getStore()
  return expected ? checkSession(expected) : (loadQuarkCredential()?.cookie ?? null)
}

export function saveQuarkCookie(cookie: string): QuarkCredential {
  const credential: QuarkCredential = { cookie: cookie.trim(), savedAt: new Date().toISOString() }
  writePrivateFile(credentialFile(), JSON.stringify(credential, null, 2) + '\n')
  return credential
}

export function clearQuarkCookie(): boolean {
  if (!existsSync(credentialFile())) return false
  rmSync(credentialFile(), { force: true })
  return true
}

/**
 * 从用户粘贴的东西里抠出 cookie 串。
 * 支持三种输入：裸 cookie、`Cookie: xxx`、浏览器复制的 `name=value; ...`。
 */
export function normalizeCookieInput(input: string): string {
  const trimmed = input.trim().replace(/^cookie\s*:\s*/i, '')
  return trimmed.replace(/\s+/g, ' ')
}
