import { definePlugin, type DatabaseField, type DatabaseQuery, type PluginCommand, type PluginContext } from '../../sdk/index.ts'

import { report } from './reports.ts'

const WINDOW = 500
const suffix = '_feed_online_offline'
const source = {
  from: 'vrcx_sakura_dataset.records',
  join: { table: 'vrcx_sakura_dataset.changes', using: ['key_sha256', 'revision'] },
}
const table = { column: 'table_name' }
const field = (json: string): DatabaseField => ({ column: 'row_json', json })
const at = { ...field('created_at'), timestamp: true }
const ownerId = field('owner_id')
const subject = field('user_id')
type Filter = NonNullable<DatabaseQuery['where']>[number]
type Row = Record<string, unknown>
type Mode = 'session' | 'visits' | 'friend' | 'freshness'

function filters(feed: boolean, owner?: string, friend?: string) {
  const where: Filter[] = [{ ...field('created_at'), op: 'nonempty' }]
  if (feed) {
    const prefix = owner?.replace(/[-_]/g, '')
    where.push(prefix ? { ...table, op: 'eq', value: prefix + suffix } : { ...table, op: 'suffix', value: suffix })
    where.push({ ...field('type'), op: 'in', value: ['Online','Offline'] })
    if (friend) {
      where.push({ ...subject, op: 'nonempty' })
      where.push(friend.startsWith('usr_') ? { ...subject, op: 'eq', value: friend }
        : { ...field('display_name'), op: 'ieq', value: friend })
    }
  } else {
    where.push({ ...table, op: 'eq', value: 'gamelog_location' }, { ...ownerId, op: 'nonempty' })
    if (owner) where.push({ ...ownerId, op: 'eq', value: owner })
  }
  return where
}

function local(ms: number) {
  return new Date(ms + 8 * 3600_000).toISOString().replace('Z', '+08:00')
}
function time(row: Row) {
  return (row.at as Date).getTime()
}
function duration(row: Row) {
  const ms = Number(row.ms)
  return Number.isSafeInteger(ms) && ms > 0 ? ms : null
}

// 以进入时间为序合并相邻访问，只累加没有重叠的停留时间。
function session(rows: Row[], gap: number) {
  let start = 0, through = 0, visits = 0, unknown = 0, inWorldMs = 0
  for (let i = Math.min(rows.length, WINDOW) - 1; i >= 0; i--) {
    const row = rows[i]!
    const entered = time(row)
    if (!visits || entered - through > gap * 60_000) {
      start = through = entered
      visits = unknown = inWorldMs = 0
    }
    visits++
    const ms = duration(row)
    if (ms === null) unknown++
    const end = entered + (ms ?? 0)
    inWorldMs += Math.max(0, end - Math.max(entered, through))
    through = Math.max(through, end)
  }
  const truncated = rows.length > WINDOW && visits === WINDOW
  if (unknown || truncated) {
    return { status: 'incomplete', latestStart: local(time(rows[0]!)), unknownDurations: unknown, truncated }
  }
  return {
    status: 'recorded', gapMinutes: gap, visits, start: local(start), end: local(through),
    elapsedMs: through - start, inWorldMs, lastVisitMs: duration(rows[0]!),
  }
}

const empty = () => ({ data: { status: 'no_matching_records' } })
function command(mode: Mode, summary: string): PluginCommand {
  const list = mode === 'visits' || mode === 'friend'
  const feed = mode === 'friend'
  const args = feed ? 1 : 0
  return {
    name: 'vrcx ' + mode, summary, minArgs: args, maxArgs: args,
    usage: 'astra vrcx ' + mode + (feed ? ' <好友昵称或ID>' : '') +
      (list ? ' [--limit 10]' : mode === 'session' ? ' [--gap 5]' : '') + ' [--owner usr_xxx]',
    notes: ['只读 Sakura 已同步的记录，时间为 UTC+8。没有记录不能证明没有上线。'],
    options: {
      owner: { type: 'string', description: '多账号时指定 VRChat 账号 ID' },
      ...(list ? { limit: { type: 'string', description: '最近记录条数，1..100' } } : {}),
      ...(mode === 'session' ? { gap: { type: 'string', description: '换图间隔上限，0..1440 分钟' } } : {}),
    },
    async run(ctx: PluginContext) {
      const invalid = (message: string): never => ctx.fail('INVALID_INPUT', message, { exitCode: 2 })
      const multi = () => invalid('匹配多个账号，请用 --owner usr_xxx 限定账号')
      const integer = (key: string, fallback: number, min: number, max: number) => {
        const value = ctx.values[key]
        if (value === undefined) return fallback
        if (typeof value !== 'string' || !/^\d+$/.test(value) || Number(value) < min || Number(value) > max)
          return invalid('--' + key + ' 必须是 ' + min + '..' + max + ' 的整数')
        return Number(value)
      }
      const db = ctx.services.database
      if (!db) return ctx.fail('FORBIDDEN', '未获宿主的数据库读取授权')
      const owner = ctx.values.owner
      if (owner !== undefined && (typeof owner !== 'string' || !/^usr_[a-zA-Z0-9][a-zA-Z0-9-]*$/.test(owner)))
        return invalid('--owner 需要 VRChat 账号 ID（usr_xxx）')
      const friend = ctx.positionals[0]?.trim()
      if (feed && !friend) return invalid('需要准确的好友昵称或好友 ID')
      const gap = integer('gap', 5, 0, 1440)
      const limit = integer('limit', 10, 1, 100)
      if (mode === 'freshness') {
        const { results, checkedAt } = await db.read([false,true].map(isFeed => ({
          ...source, select: { account: isFeed ? table : ownerId, at },
          where: filters(isFeed, owner), latest: 'at', limit: 2,
        })))
        const [visits, events] = results
        if (!visits!.length && !events!.length) return empty()
        const accounts = results.flat().map(r => String(r.account).replace(/_feed_online_offline$/, '').replace(/[-_]/g, ''))
        if (new Set(accounts).size > 1 || results.some(rows => rows.length > 1)) return multi()
        const summary = (row?: Row) => row ? { events: row.samples, latestEvent: local(time(row)) } : null
        return {data: { checkedAt: local(checkedAt.getTime()), visits: summary(visits![0]), friendEvents: summary(events![0]) }}
      }
      const where = filters(feed, owner, friend)
      // 在同一事务快照中检查全部匹配记录的账号和同名好友，避免仅检查最近 N 条。
      const fields: Record<string, DatabaseField> = { at, revision: {column: 'revision'} }
      if (feed) fields.event = field('type')
      else fields.ms = field('time')
      if (mode === 'visits') fields.world = field('world_name')
      const {results} = await db.read([
        { ...source, where, select: {account: feed ? table : ownerId}, distinct: true, limit: 2 },
        { ...source, where, select: fields, descending: ['at','revision'], limit: mode === 'session' ? WINDOW + 1 : limit },
        ...(feed ? [{ ...source, where, select: {subject}, distinct: true, limit: 2 }] : []),
      ])
      const [accounts, rows, subjects] = results
      if (!accounts!.length || !rows!.length) return empty()
      if (accounts!.length > 1) return multi()
      if (subjects && subjects.length > 1) return invalid('昵称对应多人，请改用好友 ID')
      if (mode === 'session') return {data:session(rows!, gap)}
      return {data:rows!.map(row => {
        const start = time(row)
        if (feed) return { at: local(start), event: row.event }
        const ms = duration(row)
        return { start: local(start), end: ms ? local(start + ms) : null, world: row.world, ms }
      })}
    },
  }
}

export default definePlugin([
  report(false), report(true),
  command('session', 'VRCX-Sakura 最近一段游玩跨度和去重停留时长（毫秒）'),
  command('visits', 'VRCX-Sakura 最近访问的世界及推算离开时间'),
  command('friend', 'VRCX-Sakura 指定好友的上下线记录'),
  command('freshness', 'VRCX-Sakura 世界进入和好友上下线的最新事件时间'),
])
