import test from 'node:test'
import assert from 'node:assert/strict'
import plugin from '../plugins/bili-music-sync/plugin.ts'
import { invoke } from '../sdk/testkit.ts'
import type { Track } from '../plugins/bili-music-sync/match.ts'

// 从 2026-10-21 search-idol 真实搜索夹具提取两条同名结果，保持 music search 的公开字段。
const single: Track = { ref:'wy:2034742057',title:'アイドル',artists:['YOASOBI'],duration:'3:33',
  flags:[],inLibrary:false,album:'アイドル' }
const album = { ...single,ref:'wy:2083870325',album:'THE BOOK 3',duration:'3:32' }
const first='BV0000000001', second='BV0000000002'
function fixture() {
  const x = {
    ids:[] as string[], total:0, calls:[] as string[], fail:'', title:'アイドル YOASOBI',
    result:JSON.stringify({kind:'song',title:'アイドル',artist:'YOASOBI',version:'original',confidence:0.95}),
    tracks:[single],revision:0,value:null as unknown,
  }
  const services = {
    state:{
      read:()=>({revision:x.revision,value:structuredClone(x.value)}),
      async write(rev:number,value:unknown) {
        assert.equal(rev,x.revision)
        x.value=structuredClone(value)
        return ++x.revision
      },
    },
    http:{ async getJson():Promise<never>{ throw Error('不允许直接访问网络') } },
    async call(cmd:string,args:string[]) {
      x.calls.push(cmd)
      if (x.fail===cmd) throw Error('upstream failure')
      switch(cmd) {
        case 'bili collection': {
          const items=x.ids.slice(0,Number(args[2])).map(bvid=>({bvid,title:x.title}))
          return {kind:'收藏夹',total:x.total || x.ids.length,returned:items.length,items}
        }
        case 'bili info': return {bvid:args[0],title:x.title,duration:'3:33',pages:1}
        case 'llm chat': return {text:x.result}
        case 'music search': return {items:x.tracks}
        default: throw Error(cmd)
      }
    },
  }
  const run = async (name:string,values:Record<string,string|boolean>={},positionals:string[]=[]) =>
    (await invoke(plugin,name,{services,values,positionals})).data as any
  return {x,run,add:()=>run('add',{folder:'111'})}
}
test('首轮记录、退避、预览都不推理，移除再收藏不重新处理',async()=>{
  const {x,run,add}=fixture()
  x.ids=[first]
  assert.equal((await add()).seen,1)
  assert.equal((await run('run',{due:true})).skipped,'backoff')
  assert.equal(x.calls.length,1)
  assert.equal((await run('run')).intervalMin,6)
  x.ids=[second]
  const rev=x.revision
  assert.equal((await run('run',{'dry-run':true})).fresh.length,1)
  assert.equal(x.revision,rev)
  assert.ok(!x.calls.includes('llm chat'))
  assert.equal((await run('run')).intervalMin,3)
  assert.equal((await run('history')).items[0].status,'linked')
  x.ids=[first,second]
  await run('run')
  assert.equal(x.calls.filter(c=>c==='llm chat').length,1)
  assert.equal((await add()).totalProcessed,1)
  await assert.rejects(run('add',{folder:'222'}),{code:'CONFLICT'})
})
test('同歌不同专辑待确认，不能选外部 ID，保留来源，同曲只关联一次',async()=>{
  const {x,run,add}=fixture()
  await add()
  x.ids=[first]
  x.tracks=[single,album]
  assert.equal((await run('run')).pending,1)
  assert.equal((await run('pending')).items[0].candidates.length,2)
  await assert.rejects(run('resolve',{},[first,'wy:123']),{code:'INVALID_INPUT'})
  await run('resolve',{},[first,single.ref])
  x.ids.unshift(second)
  x.tracks=[single]
  await run('run')
  const rows=(await run('history')).items
  assert.equal(rows[0].status,'duplicate')
  assert.ok(rows[1].url.endsWith('2034742057'))
  assert.equal((await run('history',{limit:'1',page:'2'})).items[0].bvid,first)
})
test('翻唱及无效模型结果都不自动关联，非音乐不查曲库',async()=>{
  const {x,run,add}=fixture()
  await add()
  x.ids=[first]
  x.title+=' 翻唱'
  assert.equal((await run('run')).pending,1)
  await run('resolve',{},[first,'retry'])
  x.result='invalid'
  await run('run')
  assert.equal((await run('pending')).items[0].reason,'模型返回格式异常')
  await run('resolve',{},[first,'skip'])
  x.ids.unshift(second)
  x.result='{"kind":"other","confidence":0.98}'
  await run('run')
  assert.equal(x.calls.filter(c=>c==='music search').length,1)
  assert.equal((await run('history')).items[0].status,'skipped')
})
test('失败退避和断点恢复，曲库存在时标记已有',async()=>{
  const {x,run,add}=fixture()
  await add()
  x.ids=[first]
  x.fail='llm chat'
  await assert.rejects(run('run'),{code:'SYNC_FAILED'})
  assert.equal((await run('status')).intervalMin,5)
  assert.equal((await run('status')).queued,1)
  x.fail=''
  x.tracks=[{...single,inLibrary:true}]
  assert.equal((await run('run')).added,0)
  assert.equal((await run('history')).items[0].status,'owned')
  assert.equal((await run('status')).failures,0)
})
test('增量窗口断开时拒绝推进，旧视频不会误入队',async()=>{
  const {x,run,add}=fixture()
  x.ids=[first]
  x.total=600
  await add()
  x.ids=[first,second]
  assert.equal((await run('run')).added,0)
  x.ids=[second]
  await assert.rejects(run('run'),{code:'SYNC_FAILED'})
  assert.equal((await run('status')).error,'WINDOW_GAP')
  assert.equal((await run('status')).seen,1)
})
test('一次新增超过一页会扩窗，限定每轮五条并保留剩余队列',async()=>{
  const {x,run,add}=fixture()
  await add()
  x.ids=Array.from({length:23},(_,i)=>'BV'+String(i).padStart(10,'0'))
  const result=await run('run')
  assert.equal(result.added,23)
  assert.equal(result.processed,5)
  assert.equal(result.queued,18)
  assert.equal((await run('run')).queued,13)
})
