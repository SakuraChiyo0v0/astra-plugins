import type { PluginContext } from '../../sdk/index.ts'
import { identify, link, object, type Call, type Decision, type Video } from './match.ts'

type Entry = Video & Decision & { at: number }
type Sync = {
  schema: 1; folder: string; seen: string[]; partial: boolean; queue: (Video & { attempts?: number })[]; entries: Entry[]
  interval: number; due: number; checked: number; lease: number; failures: number; error: string | null
}
const minute = 60000
const initial = 3
const cap = 60
const bv = /^BV[a-zA-Z0-9]{10}$/
const time = (ts: number) => new Date(ts).toISOString()

async function readFolder(call: Call, folder: string, limit: number) {
  const response = object(await call('bili collection',['fav:'+folder,'--limit',String(limit)]))
  if (response.kind !== '收藏夹' || !Array.isArray(response.items) || response.returned !== response.items.length ||
      typeof response.total !== 'number' || response.total < response.items.length)
    throw new Error('invalid collection')
  const videos = response.items.map(item => {
    const { bvid, title } = object(item)
    if (typeof bvid !== 'string' || !bv.test(bvid) || typeof title !== 'string') throw new Error('invalid favorite')
    return { bvid, title: title.slice(0,250) }
  })
  return { videos, partial: response.total > videos.length }
}

// 首次只记基线。普通轮次看最近一页，连续收藏超过一页时扩大窗口。
async function discover(call: Call, s: Sync) {
  const seen = new Set(s.seen)
  let page = await readFolder(call,s.folder,20)
  const overlaps = () => page.videos.some(v => seen.has(v.bvid))
  if (page.partial && !overlaps()) page = await readFolder(call,s.folder,500)
  if (page.partial && !overlaps() && (seen.size || page.videos.length >= 500)) throw new Error('WINDOW_GAP')
  const fresh: Video[] = []
  for (const v of page.videos) {
    if (seen.has(v.bvid)) {
      // 超大收藏夹只比较新前缀，防止取消收藏后把未扫描过的旧视频加入队列。
      if (s.partial) break
      continue
    }
    seen.add(v.bvid)
    fresh.push(v)
  }
  return fresh
}

function summary(s: Sync) {
  const now = Date.now()
  return { folder:s.folder, seen:s.seen.length, partialBaseline:s.partial, queued:s.queue.length,
    pending:s.entries.filter(e => e.status === 'pending').length, totalProcessed:s.entries.length,
    lastChecked:time(s.checked), nextCheck:time(s.due), intervalMin:s.interval,
    running:s.lease > now, failures:s.failures, error:s.error }
}
function view(e: Entry) {
  const url = (ref: string) => 'https://music.163.com/#/song?id=' + ref.slice(3)
  return { ...e, at:time(e.at), video:'https://www.bilibili.com/video/'+e.bvid,
    url:e.track ? url(e.track.ref) : undefined,
    candidates:e.candidates?.map(t=>({...t,url:url(t.ref)})) }
}
function dedup(s: Sync, d: Decision): Decision {
  if (d.track && s.entries.some(e=>e.track?.ref === d.track!.ref))
    return { ...d, status:'duplicate', reason:'已从其他视频关联同一曲目' }
  return d
}

export async function execute(ctx: PluginContext, action: string) {
  const { state, call } = ctx.services
  if (!state || !call) return ctx.fail('PLUGIN_PROTOCOL','需要 Astra SDK 1.3 的命令及状态服务')
  const stored = state.read()
  let revision = stored.revision
  const current = stored.value as Sync | null
  if (current && (current.schema !== 1 || !Array.isArray(current.seen) || !Array.isArray(current.queue) ||
      !Array.isArray(current.entries) || !/^\d+$/.test(current.folder)))
    return ctx.fail('PLUGIN_STATE_INVALID','同步记录版本或格式异常，请先核对备份')
  const now = Date.now()
  if (action === 'add') {
    const folder = String(ctx.values.folder ?? '')
    if (!/^[1-9]\d{0,19}$/.test(folder)) return ctx.fail('INVALID_INPUT','请指定数字收藏夹 ID')
    if (current) {
      if (current.folder !== folder) return ctx.fail('CONFLICT','已绑定另一收藏夹，不能覆盖原有记录')
      return { data:summary(current) }
    }
    const page = await readFolder(call,folder,500)
    if (!page.videos.length && page.partial) return ctx.fail('EMPTY_BASELINE','收藏夹没有可识别的有效条目')
    const s: Sync = { schema:1, folder, seen:[...new Set(page.videos.map(v=>v.bvid))], partial:page.partial,
      queue:[], entries:[], interval:initial, due:now+initial*minute, checked:now, lease:0, failures:0, error:null }
    await state.write(revision,s)
    return { data:summary(s) }
  }
  if (!current) {
    if (action === 'status') return { data:{ configured:false } }
    return ctx.fail('NOT_CONFIGURED','请先绑定音乐收藏夹')
  }
  const s = current
  if (action === 'status') return { data:{ configured:true,...summary(s) } }
  if (action === 'pending' || action === 'history') {
    const limit = Number(ctx.values.limit ?? 10)
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) return ctx.fail('INVALID_INPUT','limit 范围 1 到 50')
    const page = Number(ctx.values.page ?? 1)
    if (!Number.isSafeInteger(page) || page < 1) return ctx.fail('INVALID_INPUT','page 必须为正整数')
    const rows = s.entries.filter(e=>action === 'history' || e.status === 'pending')
    return { data:{ total:rows.length, page, items:rows.reverse().slice((page-1)*limit,page*limit).map(view) } }
  }
  if (s.lease > now) return { data:{ skipped:'busy' } }
  if (action === 'resolve') {
    const [id,ref] = ctx.positionals
    const entry = s.entries.find(e=>e.bvid === id && e.status === 'pending')
    if (!entry) return ctx.fail('INVALID_INPUT','该视频没有待确认记录')
    const candidate = entry.candidates?.find(c=>c.ref === ref)
    if (!candidate && ref !== 'skip' && ref !== 'retry') return ctx.fail('INVALID_INPUT','仅可选择已有候选、skip 或 retry')
    s.entries.splice(s.entries.indexOf(entry),1)
    if (ref === 'retry') {
      s.queue.push({ bvid:entry.bvid, title:entry.title })
      s.due = now
    } else {
      const result: Decision = candidate ? dedup(s,link(candidate)) : { status:'skipped',reason:'手动跳过' }
      s.entries.push({ bvid:entry.bvid,title:entry.title,at:now,...result })
    }
    await state.write(revision,s)
    return { data:summary(s) }
  }
  if (ctx.values['dry-run']) return { data:{ dryRun:true, fresh:await discover(call,s), queued:s.queue.length } }
  if (ctx.values.due && now < s.due) return { data:{ skipped:'backoff', nextCheck:time(s.due) } }

  // 跨进程互斥。状态带版本，超时后旧进程不能覆盖已接管的记录。
  const save = async (active: boolean) => {
    s.lease = active ? Date.now()+10*minute : 0
    revision = await state.write(revision,s)
  }
  await save(true)
  let added = 0, processed = 0
  let stage = 'collection'
  try {
    const fresh = await discover(call,s)
    added = fresh.length
    s.checked = Date.now()
    s.seen.push(...fresh.map(v=>v.bvid))
    s.queue.push(...fresh.reverse())
    await save(true)
    // 按条保存，最多处理五条。失败条目保留，不推进为成功。
    while (s.queue.length && processed < 5) {
      const v = s.queue[0]!
      const result = await identify(v, (name,argv) => { stage = name; return call(name,argv) })
      s.entries.push({ ...v, ...dedup(s,result), at:Date.now() })
      s.queue.shift()
      processed++
      await save(true)
    }
    s.failures = 0
    s.error = null
    s.interval = added || processed ? initial : Math.min(cap,s.interval*2)
  } catch (error) {
    ctx.signal.throwIfAborted()
    const code = (error as { code?:string })?.code
    if (code === 'PLUGIN_STATE_CHANGED' || code === 'PLUGIN_STATE_INVALID') throw error
    s.failures++
    s.error = error instanceof Error && error.message === 'WINDOW_GAP' ? 'WINDOW_GAP' : stage
    s.interval = Math.min(360, 5 * 2 ** Math.min(7,s.failures-1))
    if (stage !== 'collection' && s.queue.length) {
      const head = s.queue.shift()!
      head.attempts = (head.attempts ?? 0) + 1
      if (head.attempts >= 3) {
        s.entries.push({ bvid:head.bvid, title:head.title, at:Date.now(), status:'pending',
          reason:stage+' 连续失败，请检查服务后重试' })
      } else s.queue.push(head)
    }
  }
  s.due = Date.now()+s.interval*minute
  await save(false)
  if (s.error) return ctx.fail('SYNC_FAILED','同步暂停在 '+s.error+'，已保留记录，下一次检查 '+time(s.due),{retryable:true})
  return { data:{ added, processed, ...summary(s) } }
}
