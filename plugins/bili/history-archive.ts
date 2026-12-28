import { failure, host, invalidInput, type Command } from './host.ts'
import { setTimeout as delay } from 'node:timers/promises'
import { fetchBiliAccount, loadBiliSession } from './auth.ts'
import { getJson } from './account-lists.ts'
import type { WatchRow as Item } from '../../sdk/services.ts'
type Page = { list: Item[]; cursor?: { max: number; view_at: number; business?: string } }
function key(row: Item) {
  const kind = row.history?.business ?? row.business
  const oid = row.history?.oid ?? row.id
  if (!kind || !Number.isSafeInteger(oid) || !oid || !Number.isSafeInteger(row.view_at) || row.view_at <= 0)
    throw failure('BILI_HISTORY_INVALID', '缺少有效的历史类型、内容 ID 或观看时间')
  return [kind, String(oid), row.view_at] as const
}
export async function collect(fetchPage: (query: string) => Promise<Page>, watermark: number) {
  const seen = new Set<string>()
  const rows: Item[] = []
  let query = ''
  for (let pages = 1; pages <= 300; pages++) {
    const data = await fetchPage(query)
    if (!Array.isArray(data?.list)) throw failure('BILI_HISTORY_INVALID', '历史响应缺少列表')
    for (const row of data.list) key(row)
    rows.push(...data.list)
    const cursor = data.cursor
    // 仅使用已完成的在线同步水位，导入的日期不能截断首次回填。
    if (
      !data.list.length ||
      cursor?.max === 0 ||
      (watermark > 0 && data.list.every((x) => x.view_at < watermark - 3600))
    )
      return { rows, pages }
    if (!cursor || !Number.isSafeInteger(cursor.max) || !Number.isSafeInteger(cursor.view_at))
      throw failure('BILI_CURSOR', '历史游标缺失，未推进同步进度')
    query =
      '&' +
      new URLSearchParams({
        max: String(cursor.max),
        view_at: String(cursor.view_at),
        business: cursor.business ?? '',
      })
    if (seen.has(query)) throw failure('BILI_CURSOR', '历史游标重复，未推进同步进度')
    seen.add(query)
  }
  throw failure('BILI_CURSOR', '历史分页超过安全上限，未推进同步进度')
}

const sync: Command = {
  name: 'bili history sync',
  summary: '增量保存观看历史，首次回填接口可见记录',
  usage: 'astra bili history sync [--full]',
  maxArgs: 0,
  options: { full: { type: 'boolean', description: '重新扫描可见历史，保留已归档数据' } },
  async run({ signal, values }) {
    const archive = host().history
    const uid = loadBiliSession()?.uid
    if (!uid) throw failure('NOT_LOGGED_IN', '需要有账号标识的 B 站会话')
    const session = loadBiliSession()
    if (!session || (await fetchBiliAccount(session, signal)).uid !== uid)
      throw failure('BILI_ACCOUNT', 'B 站登录失效或账号不匹配')
    const { rows, pages } = await collect(
      async (query) => {
        if (query) await delay(900, undefined, { signal })
        const result = await getJson<{ data: Page }>(
          'https://api.bilibili.com/x/web-interface/history/cursor?type=all&ps=30' + query,
          '观看历史',
          signal,
          session,
        )
        return result.data
      },
      values.full ? 0 : await archive.watermark(),
    )
    const at = new Date().toISOString()
    const result = await archive.persist(rows, at)
    return { data: { pages, received: rows.length, ...result, at } }
  },
}
const stats: Command = {
  name: 'bili history stats',
  summary: '查看归档总量、时间范围和最近成功同步时间',
  usage: 'astra bili history stats',
  maxArgs: 0,
  run: async () => ({ data: await host().history.stats() }),
}
const search: Command = {
  name: 'bili history search',
  summary: '按标题、作者或 BV 号查归档，不填关键词列最近记录',
  usage: 'astra bili history search [关键词] [--limit 20]',
  options: { limit: { type: 'string', description: '1 到 200 条' } },
  async run({ positionals, values }) {
    const limit = Number(values.limit ?? 20)
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw invalidInput('limit 应为 1 到 200 的整数')
    return { data: { items: await host().history.search(positionals.join(' '), limit) } }
  },
}
export const historyArchiveCommands = [sync, stats, search]
