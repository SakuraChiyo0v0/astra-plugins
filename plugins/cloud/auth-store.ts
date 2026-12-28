/**
 * 云盘凭证存取：`<ASTRA_HOME>/cloud-<id>.json`，600。
 *
 * 为什么按 provider 分文件而不是塞进一个 json：夸克只要 cookie，百度要 access_token +
 * refresh_token + client_id，字段完全不同，混存容易把 A 的字段读成 B 的。
 */
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { writePrivateFile } from '../../domain-sdk/host/private-file.js'
import { homePath } from '../../domain-sdk/host/paths.js'

export interface CloudCredential {
  /** 夸克：整段 cookie；百度：BDUSS（可选，用于提速） */
  cookie?: string
  /** 百度 OAuth access_token（30 天） */
  accessToken?: string
  /** 百度 refresh_token（可续期） */
  refreshToken?: string
  /** 百度开放平台 AppKey（OAuth client_id），用于重新生成授权链接 */
  appKey?: string
  savedAt: string
}

export type CloudId = 'quark' | 'baidu'

function credentialFile(id: CloudId): string {
  return homePath(`cloud-${id}.json`)
}

export function loadCloudCredential(id: CloudId): CloudCredential | null {
  try {
    const parsed = JSON.parse(readFileSync(credentialFile(id), 'utf8')) as CloudCredential
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

export function saveCloudCredential(id: CloudId, cred: Omit<CloudCredential, 'savedAt'>): CloudCredential {
  const full: CloudCredential = { ...cred, savedAt: new Date().toISOString() }
  const file = credentialFile(id)
  if (id === 'quark') writePrivateFile(homePath('cloud-quark-independent'), '1\n')
  writePrivateFile(file, JSON.stringify(full, null, 2) + '\n')
  return full
}

export function clearCloudCredential(id: CloudId): boolean {
  const file = credentialFile(id)
  // 即使从未在 cloud 独立登录，显式退出也应停止继承另一个插件的账号。
  if (id === 'quark') writePrivateFile(homePath('cloud-quark-independent'), '1\n')
  if (!existsSync(file)) return false
  rmSync(file, { force: true })
  return true
}

export { maskSecret } from '../../domain-sdk/shared/mask.ts'
