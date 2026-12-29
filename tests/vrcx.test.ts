import test from 'node:test'
import assert from 'node:assert/strict'
import { invoke } from '../sdk/testkit.ts'
import type { DatabaseQuery, PluginContext } from '../sdk/index.ts'
import plugin from '../plugins/vrcx/plugin.ts'
import { compile } from '../scripts/build.mjs'

const at = new Date('2026-01-01T16:00:00Z')
const permissions = ['database.read:vrcx_sakura_dataset.records','database.read:vrcx_sakura_dataset.changes']
function run(handler:string, results:Record<string,unknown>[][], args: Partial<PluginContext> = {},
  inspect?: (queries:DatabaseQuery[])=>void) {
  return invoke(plugin,handler,{
    services:{
      http:{async getJson(){throw Error('不应请求网络')}},
      database:{ async read(queries) {
        inspect?.(queries)
        return {checkedAt:at, results}
      }},
    },
    ...args,
  }).then(r=>r.data)
}

test('vrcx 包无 vr 依赖，未注入数据库服务时拒绝运行',async()=>{
  const pkg = await compile('vrcx')
  assert.deepEqual(pkg.ref.dependencies,{})
  assert.deepEqual(pkg.ref.capabilities,[])
  assert.deepEqual(plugin.descriptors.map(c=>c.path[0]),['session','visits','friend','freshness'])
  await assert.rejects(invoke(plugin,'session'),{code:'FORBIDDEN'})
})

test('只查实际需要的字段，窗口截断和未知时长不会被当作完整会话',async()=>{
  const visits = Array.from({length:501},()=>({at,ms:'12000'}))
  const accounts = [{account:'usr_1'}]
  const result = await run('session',[accounts,visits],{}, queries=>{
    assert.equal(queries[1]!.limit,501)
    assert.deepEqual(Object.keys(queries[1]!.select),['at','revision','ms'])
    for (const q of queries) {
      assert.deepEqual([q.from,q.join?.table].map(t=>'database.read:'+t),permissions)
      assert.deepEqual(q.join?.using,['key_sha256','revision'])
    }
  })
  assert.deepEqual(result,{status:'incomplete',latestStart:'2026-01-02T00:00:00.000+08:00',unknownDurations:0,truncated:true})
  visits.pop()
  assert.equal((await run('session',[accounts,visits]) as {status:string}).status,'recorded')
  assert.deepEqual(await run('visits',[accounts,[{at,ms:null,world:'Orbit',private:'x'}]]),
    [{start:'2026-01-02T00:00:00.000+08:00',end:null,ms:null,world:'Orbit'}])
})

test('禁止混合账号或同名好友，输入错误不查询，统计区分无数据和没有上线',async()=>{
  const args = {positionals:["O'Neil"],values:{owner:'usr_a-b'}}
  const single = [{account:'usrab_feed_online_offline'}]
  await assert.rejects(run('friend',[single,[{at}],[{},{}]],args),/好友 ID/)
  await assert.rejects(run('friend',[[{},{}],[{at}],[{}]],args),/--owner/)
  await assert.rejects(run('freshness',[[{account:'usr_x'}],single]),/--owner/)
  assert.deepEqual(await run('freshness',[[{account:'usr_x',samples:1,at}],[]]),{
    checkedAt:'2026-01-02T00:00:00.000+08:00',visits:{events:1,latestEvent:'2026-01-02T00:00:00.000+08:00'},friendEvents:null,
  })
  for (const [name, values] of Object.entries({visits:{limit:'101'},session:{gap:'-1'},freshness:{owner:'other'}})) {
    await assert.rejects(run(name,[],{values},()=>assert.fail('不应发出请求')),{code:'INVALID_INPUT'})
  }
})
