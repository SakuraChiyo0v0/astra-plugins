import type { DatabaseQuery, DatabaseReader, PluginCommand } from '../../sdk/index.ts'

type Row = Record<string,unknown>
type Span = [number,number]
type Period = {month:string; start:number; end:number}
const hour = 3600000
const offset = 8*hour
const day = 24*hour
const field = (json:string) => ({column:'row_json',json})
const at = {...field('created_at'),timestamp:true}
const revision = {column:'revision'}
const table = {column:'table_name'}
const source = {from:'vrcx_sakura_dataset.records',join:{table:'vrcx_sakura_dataset.changes',using:['key_sha256','revision']}}

export function period(month:string): Period | null {
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) return null
  const start = Date.parse(month+'-01T00:00:00+08:00')
  const end = Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),1)-offset
  return {month,start,end}
}

// revision 是同步库的唯一递增键，按它翻页，避免同一毫秒的记录互相覆盖。
async function pages(db:DatabaseReader,query:DatabaseQuery) {
  const rows:Row[] = []
  let cursor = ''
  for (;;) {
    const page:DatabaseQuery = {...query,where:[...(query.where??[])]}
    if(cursor) page.where!.push({...revision,op:'beforeInteger',value:cursor})
    const {results} = await db.read([page])
    const batch = results[0]!
    rows.push(...batch)
    if(batch.length<query.limit) return rows
    const next=String(batch.at(-1)!.revision)
    if(!/^\d+$/.test(next) || (cursor && BigInt(next)>=BigInt(cursor))) throw Error('分页游标异常')
    cursor=next
  }
}

function merge(spans:Span[]) {
  const merged:Span[]=[]
  for(const [start,end] of spans.sort((a,b)=>a[0]-b[0])) {
    const last=merged.at(-1)
    if(last && start<last[1]) last[1]=Math.max(last[1],end)
    else merged.push([start,end])
  }
  return merged
}
function total(spans:Span[]) {
  return spans.reduce((sum,[a,b])=>sum+b-a,0)
}
function days(spans:Span[]) {
  const dates=new Set<number>()
  for(const [a,b] of spans)
    for(let d=Math.floor((a+offset)/day);d<=Math.floor((b-1+offset)/day);d++) dates.add(d)
  return dates.size
}
function clip(row:Row,p:Period,leave:boolean):Span|null {
  const timestamp=(row.at as Date).getTime()
  const ms=Number(row.ms)
  if(!Number.isSafeInteger(ms)||ms<=0) return null
  const a=Math.max(p.start,leave?timestamp-ms:timestamp)
  const b=Math.min(p.end,leave?timestamp:timestamp+ms)
  return b>a?[a,b]:null
}
function bucket(map:Map<string,Span[]>,key:string,span:Span) {
  if(!map.has(key)) map.set(key,[])
  map.get(key)!.push(span)
}

export function monthly(rows:Row[],p:Period,limit:number) {
  const worlds=new Map<string,Span[]>()
  const names=new Map<string,string>()
  const startsByHour=Array<number>(24).fill(0)
  const onlineMsByHour=Array<number>(24).fill(0)
  const onlineMsByWeekday=Array<number>(7).fill(0)
  let unknownDurations=0
  for(const row of rows) {
    const span=clip(row,p,false)
    if(!span) { if(!(Number(row.ms)>0)) unknownDurations++; continue }
    const key=String(row.world_id||String(row.location??'').split(':')[0]||row.world||'unknown')
    if(!names.has(key)) names.set(key,String(row.world||key))
    bucket(worlds,key,span)
  }
  const spans=merge([...worlds.values()].flat())
  let through=-Infinity
  for(const [a,b] of spans) {
    if(a-through>5*60000 && !(a===p.start && rows.some(r=>(r.at as Date).getTime()<a && clip(r,p,false)))) {
      const h=new Date(a+offset).getUTCHours()
      startsByHour[h] = startsByHour[h]!+1
    }
    through=b
    for(let t=a;t<b;) {
      const date=new Date(t+offset)
      const h=date.getUTCHours(),weekday=date.getUTCDay()
      const next=Math.min(b,(Math.floor(t/hour)+1)*hour)
      onlineMsByHour[h]=onlineMsByHour[h]!+next-t
      onlineMsByWeekday[weekday]=onlineMsByWeekday[weekday]!+next-t
      t=next
    }
  }
  const ranking=[...worlds].map(([worldId,list])=>({worldId,name:names.get(worldId),visits:list.length,ms:total(merge(list))}))
    .sort((a,b)=>b.ms-a.ms||b.visits-a.visits||a.worldId.localeCompare(b.worldId))
  return {activeDays:days(spans),inWorldMs:total(spans),worldCount:ranking.length,unknownDurations,
    startsByHour,onlineMsByHour,onlineMsByWeekday,topWorlds:ranking.slice(0,limit)}
}

export function social(rows:Row[],friends:Row[],p:Period,owner:string,sort:string,limit:number) {
  const names=new Map(friends.map(r=>[String(r.subject),String(r.name||r.subject)]))
  const people=new Map<string,Span[]>()
  let unknownDurations=0
  for(const row of rows) {
    const user=String(row.subject)
    if(user===owner||!names.has(user)) continue
    const span=clip(row,p,true)
    if(span) bucket(people,user,span)
    else if(!(Number(row.ms)>0)) unknownDurations++
  }
  const ranking=[...people].map(([userId,list])=>{
    const spans=merge(list)
    return {userId,name:names.get(userId),sharedMs:total(spans),encounters:spans.length,sharedDays:days(spans)}
  })
  const key=sort==='encounters'?'encounters':sort==='days'?'sharedDays':'sharedMs'
  ranking.sort((a,b)=>b[key]-a[key]||b.sharedMs-a.sharedMs||a.userId.localeCompare(b.userId))
  return {sort,rosterSize:names.size,matchedFriends:ranking.length,unknownDurations,ranking:ranking.slice(0,limit)}
}

export function report(isSocial:boolean):PluginCommand {
  const name=isSocial?'vrcx social':'vrcx monthly'
  return {
    name,summary:isSocial?'按同场时长、相遇次数或共同天数排列当前好友':'月度游玩时长、地图排行及上线时段',
    usage:'astra '+name+' [YYYY-MM] [--owner usr_xxx] [--limit 10]'+(isSocial?' [--sort time|encounters|days]':''),
    minArgs:0,maxArgs:1,options:{
      owner:{type:'string',description:'指定账号'},limit:{type:'string',description:'排行条数 1..100'},
      ...(isSocial?{sort:{type:'string',description:'time、encounters 或 days'}}:{}),
    },
    notes:['默认当月，UTC+8。仅统计已同步的有效时长。',isSocial?'同场不代表互动，历史月份也按当前好友名单筛选。':'间隔超过 5 分钟算新会话，星期从周日开始。'],
    async run(ctx) {
      const db=ctx.services.database
      if(!db) return ctx.fail('FORBIDDEN','未获数据库读取授权')
      const invalid=(msg:string)=>ctx.fail('INVALID_INPUT',msg,{exitCode:2})
      const p=period(ctx.positionals[0]??new Date(Date.now()+offset).toISOString().slice(0,7))
      const limit=Number(ctx.values.limit??10)
      const sort=String(ctx.values.sort??'time')
      if(!p||!Number.isInteger(limit)||limit<1||limit>100||!['time','encounters','days'].includes(sort))
        return invalid('检查月份 YYYY-MM、--limit 1..100 和 --sort time|encounters|days')
      const where:NonNullable<DatabaseQuery['where']>=[
        {...table,op:'eq',value:isSocial?'gamelog_join_leave':'gamelog_location'},
        {...field('owner_id'),op:'nonempty'},
      ]
      if(isSocial) where.push({...field('type'),op:'eq',value:'OnPlayerLeft'})
      let owner=ctx.values.owner
      if(owner===undefined) {
        const {results}=await db.read([{...source,where,select:{account:field('owner_id')},distinct:true,limit:2}])
        if(!results[0]!.length) return {data:{status:'no_matching_records'}}
        if(results[0]!.length!==1) return invalid('多账号请指定 --owner')
        owner=String(results[0]![0]!.account)
      }
      if(typeof owner!=='string'||!/^usr_[a-zA-Z0-9][a-zA-Z0-9-]*$/.test(owner)) return invalid('需要 --owner usr_xxx')
      where.push({...field('owner_id'),op:'eq',value:owner},{...field('created_at'),op:'nonempty'},
        {...at,op:'overlaps',duration:field('time'),anchor:isSocial?'end':'start',
          start:new Date(p.start).toISOString(),end:new Date(p.end).toISOString()})
      const base={...source,descending:['revision'],limit:1000}
      const rows=await pages(db,{...base,where,select:{at,ms:field('time'),revision,...(isSocial?
        {subject:field('user_id')}:{world:field('world_name'),world_id:field('world_id'),location:field('location')})}})
      const info={month:p.month,timeZone:'UTC+8',sourceRows:rows.length}
      if(!rows.length) return {data:{...info,status:'no_matching_records'}}
      if(!isSocial) return {data:{...info,...monthly(rows,p,limit)}}
      const friends=await pages(db,{...base,where:[{...table,op:'eq',value:owner.replace(/[-_]/g,'')+'_friend_log_current'},
        {...field('user_id'),op:'nonempty'}],select:{revision,subject:field('user_id'),name:field('display_name')}})
      if(!friends.length) return {data:{...info,status:'no_friend_roster'}}
      return {data:{...info,...social(rows,friends,p,owner,sort,limit)}}
    },
  }
}
