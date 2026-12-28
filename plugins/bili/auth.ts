import { failure, host, httpRequest } from './host.ts'
import type { SessionView as BiliSession } from '../../sdk/services.ts'
export type { BiliSession }

export const loadBiliSession = () => host().session.view()
export const clearBiliSession = () => host().session.clear()
export const pollBiliQr = (key: string, signal?: AbortSignal) => host().session.poll(key, signal)
export const biliSessionDigest = (session: BiliSession) => session.digest
// 只传会话引用。真正的请求头由宿主按目标域名注入。
export const cookieHeader = (session: BiliSession) => 'astra-session:' + session.digest

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'
const REFERER = 'https://www.bilibili.com/'

async function getJson<T>(url: string, signal?: AbortSignal): Promise<{ body: T }> {
  const options: Parameters<typeof httpRequest>[1] = {
    headers: { 'user-agent': UA, referer: REFERER },
    timeoutMs: 12_000,
    retries: 1,
  }
  if (signal) options.signal = signal
  const response = await httpRequest(url, options)
  const body = (await response.json()) as T
  return { body }
}

export interface QrStart {
  qrcodeKey: string
  url: string
}

export async function startBiliQr(signal?: AbortSignal): Promise<QrStart> {
  const { body } = await getJson<{ code: number; message?: string; data?: { url: string; qrcode_key: string } }>(
    'https://passport.bilibili.com/x/passport-login/web/qrcode/generate',
    signal,
  )
  if (body.code !== 0 || !body.data?.url || !body.data.qrcode_key) {
    throw failure('BILI_QR_FAILED', `获取登录二维码失败（code=${body.code}）`, {
      exitCode: 5,
      details: { code: body.code },
    })
  }
  return { qrcodeKey: body.data.qrcode_key, url: body.data.url }
}

/** 用会话查账号，确认登录有效、以及是不是大会员。 */
export async function fetchBiliAccount(
  session: BiliSession,
  signal?: AbortSignal,
): Promise<{ uid: string | null; nickname: string | null; vip: boolean }> {
  const options: Parameters<typeof httpRequest>[1] = {
    headers: { 'user-agent': UA, referer: REFERER, cookie: cookieHeader(session) },
    timeoutMs: 12_000,
    retries: 1,
  }
  if (signal) options.signal = signal
  const response = await httpRequest('https://api.bilibili.com/x/web-interface/nav', options)
  const body = (await response.json()) as {
    code: number
    data?: { isLogin?: boolean; mid?: number; uname?: string; vipStatus?: number; vipType?: number }
  }
  const data = body.data ?? {}
  if (!response.ok || body.code !== 0 || data.isLogin === false) return { uid: null, nickname: null, vip: false }
  return {
    uid: data.mid ? String(data.mid) : null,
    nickname: data.uname ?? null,
    vip: (data.vipStatus ?? 0) === 1,
  }
}
