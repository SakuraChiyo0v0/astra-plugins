import type { Command } from '../../domain-sdk/host/command.js'
import { openDatabase } from '../../domain-sdk/host/db/index.js'
import { AstraError, invalidInput } from '../../domain-sdk/host/errors.js'

const WINDOW = 500
const LOCATION = "table_name = 'gamelog_location'"
const FEED = "table_name ~ '_feed_online_offline$'"

interface Row {
  owners: number
  subjects?: number
  at: Date
  ms?: string | null
  world?: string | null
  event?: string
  stream?: string
  samples?: number
  checked_at?: Date
}

async function read(sql: string, params: unknown[]): Promise<Row[]> {
  const db = await openDatabase()
  try {
    if (db.dialect.name !== 'postgres') {
      throw new AstraError('CONFIG', 'VRCX-Sakura 历史查询需要 PostgreSQL', {
        exitCode: 3, hint: '请在已连接 Sakura 同步库的 Astra 实例运行，无需登录 VRChat',
      })
    }
    return await db.conn.query<Row>(sql, params)
  } catch (err) {
    if (err instanceof AstraError) throw err
    // PostgreSQL 原始错误可能包含个人记录或连接细节。
    throw new AstraError('SAKURA_QUERY', '读取 Sakura 同步记录失败', {
      exitCode: 5, hint: '检查连接、vrcx_sakura_dataset 的 SELECT 权限及记录格式',
    })
  } finally {
    await db.conn.close()
  }
}

function integer(value: unknown, key: string, fallback: number, min: number, max: number) {
  if (value === undefined) return fallback
  if (typeof value !== 'string' || !/^\d+$/.test(value) || Number(value) < min || Number(value) > max) {
    throw invalidInput(`--${key} 必须是 ${min}..${max} 的整数`)
  }
  return Number(value)
}

// 同步记录使用带时区的时间，统一按 UTC+8 输出，不依赖宿主时区。
function local(ms: number) {
  return new Date(ms + 8 * 3600_000).toISOString().replace('Z', '+08:00')
}

function duration(row: Row) {
  const ms = Number(row.ms)
  return Number.isSafeInteger(ms) && ms > 0 ? ms : null
}

// 按进入时间倒序取窗口，多取一条区分恰有 500 条和起点可能在窗口外。
function session(rows: Row[], gap: number) {
  let start = 0, through = 0, visits = 0, unknown = 0, inWorldMs = 0
  for (let i = Math.min(rows.length, WINDOW) - 1; i >= 0; i--) {
    const row = rows[i]!
    const at = row.at.getTime()
    if (!visits || at - through > gap * 60_000) {
      start = through = at
      visits = unknown = inWorldMs = 0
    }
    visits++
    const ms = duration(row)
    if (ms === null) unknown++
    const end = at + (ms ?? 0)
    inWorldMs += Math.max(0, end - Math.max(at, through))
    through = Math.max(through, end)
  }
  const truncated = rows.length > WINDOW && visits === WINDOW
  if (unknown || truncated) {
    return { status: 'incomplete', latestStart: local(rows[0]!.at.getTime()), unknownDurations: unknown, truncated }
  }
  return {
    status: 'recorded', gapMinutes: gap, visits, start: local(start), end: local(through),
    elapsedMs: through - start, inWorldMs, lastVisitMs: duration(rows[0]!),
  }
}

type Mode = 'session' | 'visits' | 'friend' | 'freshness'

async function query(mode: Mode, owner: string | undefined, friend: string | undefined, limit: number) {
  // 与 Sakura normalize_user_table_prefix 一致。完整表名作为数据参数，不拼接标识符。
  const prefix = owner?.replace(/[-_]/g, '').replace(/^(\d)/, '_$1')
  const params: unknown[] = []
  const bind = (value: unknown) => { params.push(value); return '?' }
  const visits = mode !== 'friend'
  const feeds = mode === 'friend' || mode === 'freshness'
  const filters: string[] = []
  if (visits) filters.push(owner ? `(${LOCATION} and row_json::jsonb->>'owner_id' = ${bind(owner)})` : LOCATION)
  if (feeds) filters.push(prefix ? `table_name = ${bind(prefix + '_feed_online_offline')}` : FEED)
  const match = friend
    ? (friend.startsWith('usr_') ? `subject = ${bind(friend)}` : `lower(display_name) = lower(${bind(friend)})`)
    : 'true'

  // records 只指向当前版本。revision 用于关联和同一时刻的稳定排序，不能用作事件时间。
  const source = `with src as (
    select revision, table_name, row_json::jsonb as j
    from vrcx_sakura_dataset.records
    join vrcx_sakura_dataset.changes using (key_sha256, revision)
    where row_json is not null and (${filters.join(' or ')})
  ), events as (
    select revision, (j->>'created_at')::timestamptz as at,
      case when ${LOCATION} then nullif(j->>'owner_id','')
           else split_part(table_name, '_feed_online_offline', 1) end as account,
      case when ${LOCATION} then 'visits' else 'friendEvents' end as stream
      ${mode === 'friend' ? ", nullif(j->>'user_id','') as subject, j->>'display_name' as display_name, j->>'type' as event" : ''}
      ${mode === 'session' || mode === 'visits' ? ", (j->>'time')::bigint as ms" : ''}
      ${mode === 'visits' ? ", j->>'world_name' as world" : ''}
    from src where j->>'created_at' is not null
      ${feeds ? `and (${LOCATION} or j->>'type' in ('Online','Offline'))` : ''}
  ), filtered as (
    select * from events where account is not null
      ${friend ? `and subject is not null and ${match}` : ''}
  ), scope as (
    select count(distinct ${mode === 'freshness' ? "translate(account, '-_', '')" : 'account'})::int as owners
      ${friend ? ', count(distinct subject)::int as subjects' : ''}
    from filtered
  )`
  if (mode === 'freshness') {
    return read(`${source}
      select owners, stream, count(at)::int as samples, max(at) as at, now() as checked_at
      from scope left join filtered on owners = 1 group by owners, stream`, params)
  }
  const fields = friend ? 'subjects, event' : mode === 'visits' ? 'ms, world' : 'ms'
  return read(`${source}
    select owners, at, ${fields}
    from scope left join filtered on owners = 1 ${friend ? 'and subjects = 1' : ''}
    order by at desc, revision desc limit ${bind(limit)}`, params)
}

function command(mode: Mode, summary: string): Command {
  const list = mode === 'visits' || mode === 'friend'
  const args = mode === 'friend' ? 1 : 0
  return {
    name: `vr vrcx ${mode}`, summary, localOnly: true, minArgs: args, maxArgs: args,
    usage: `astra vr vrcx ${mode}${args ? ' <好友昵称或ID>' : ''}${list ? ' [--limit 10]' : mode === 'session' ? ' [--gap 5]' : ''} [--owner usr_xxx]`,
    notes: ['只读当前 Astra PostgreSQL 中的 VRCX-Sakura 同步记录，时间为 UTC+8。缺少记录不能证明没有上线。'],
    options: {
      owner: { type: 'string', description: '仅查指定 VRChat 账号 ID，多账号时必填' },
      ...(list ? { limit: { type: 'string', description: '最近记录条数，1..100，默认 10' } } : {}),
      ...(mode === 'session' ? { gap: { type: 'string', description: '换图间隔上限（分钟），0..1440，默认 5' } } : {}),
    },
    async run({ values, positionals }) {
      const owner = values.owner
      if (owner !== undefined && (typeof owner !== 'string' || !/^usr_[a-zA-Z0-9][a-zA-Z0-9-]*$/.test(owner))) {
        throw invalidInput('--owner 需要 VRChat 账号 ID（usr_xxx）')
      }
      const friend = positionals[0]?.trim()
      if (args && !friend) throw invalidInput('需要准确的好友昵称或好友 ID')
      const gap = integer(values.gap, 'gap', 5, 0, 1440)
      const limit = integer(values.limit, 'limit', 10, 1, 100)
      const rows = await query(mode, owner, friend, mode === 'session' ? WINDOW + 1 : limit)
      const first = rows[0]
      if (!first || !first.owners) return { data: { status: 'no_matching_records' } }
      if (first.owners > 1) throw invalidInput('匹配多个账号，请用 --owner usr_xxx 限定账号')
      if (first.subjects && first.subjects > 1) throw invalidInput('昵称对应多人，请改用好友 ID')
      if (mode === 'session') return { data: session(rows, gap) }
      if (mode === 'freshness') {
        const streams = Object.fromEntries(rows.map(r => [r.stream, { events: r.samples, latestEvent: local(r.at.getTime()) }]))
        return { data: { checkedAt: local(first.checked_at!.getTime()), visits: null, friendEvents: null, ...streams } }
      }
      return { data: rows.map(row => {
        const at = row.at.getTime()
        if (mode === 'friend') return { at: local(at), event: row.event }
        const ms = duration(row)
        return { start: local(at), end: ms ? local(at + ms) : null, world: row.world, ms }
      }) }
    },
  }
}

export const vrcxCommands = [
  command('session', 'VRCX-Sakura 最近一段游玩跨度和去重停留时长（毫秒）'),
  command('visits', 'VRCX-Sakura 最近访问的世界及推算离开时间'),
  command('friend', 'VRCX-Sakura 指定好友的上下线记录'),
  command('freshness', 'VRCX-Sakura 世界进入和好友上下线的最新事件时间'),
]
