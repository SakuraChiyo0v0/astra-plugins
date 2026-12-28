import { test } from 'node:test'
import assert from 'node:assert/strict'
import plugin from '../plugins/beatsaver/plugin.ts'
import { fmtDuration } from '../plugins/beatsaver/api.ts'
import meta from '../plugins/beatsaver/plugin.json' with { type: 'json' }
import { invoke } from '../sdk/testkit.ts'

const sample = {id:'14ec2',metadata:{songName:'Left Behind (FNAF Remix/Cover)',duration:293},stats:{upvotes:160}}
const fixture = (q?:string) => ({http:{async getJson(url:string,headers?:Record<string,string>) {
  assert.equal(headers?.['User-Agent'],'astra-beatsaver/'+meta.version)
  assert.equal(new URL(url).origin,'https://api.beatsaver.com')
  if (q) assert.equal(new URL(url).searchParams.get('q'),q)
  return url.includes('/maps/id/') ? sample : {docs:[sample,sample]}
}}})
test('首页和单张查询保持结构化输出',async()=>{
  const latest = await invoke(plugin,'latest',{values:{limit:'1'},services:fixture()})
  assert.equal((latest.data as {returned:number}).returned,1)
  const info = await invoke(plugin,'info',{positionals:['14ec2'],services:fixture()})
  assert.equal((info.data as {durationText:string}).durationText,'4:53')
  assert.equal((info.data as {url:string}).url,'https://beatsaver.com/maps/14ec2')
  assert.equal(info.table?.rows.length,1)
})
test('详情链接按返回的地图码编码',async()=>{
  const info=await invoke(plugin,'info',{positionals:['abc'],services:{
    http:{async getJson(){return {...sample,id:'a/b?#'}}},
  }})
  assert.equal((info.data as {url:string}).url,'https://beatsaver.com/maps/a%2Fb%3F%23')
})
test('时长秒数进位时不出现 0:60',()=>{
  assert.equal(fmtDuration(59.8),'1:00')
  assert.equal(fmtDuration(59.4),'0:59')
  assert.equal(fmtDuration(null),'—')
})
test('默认多词短语与显式排序行为',async()=>{
  await invoke(plugin,'search',{positionals:['two words'],services:fixture('"two words"')})
  await invoke(plugin,'search',{positionals:['two words'],values:{sort:'Rating'},services:fixture('two words')})
})
test('无效输入通过 SDK 返回标准错误',async()=>{
  await assert.rejects(invoke(plugin,'info',{positionals:[' ']}),{code:'INVALID_INPUT',exitCode:2})
  await assert.rejects(invoke(plugin,'search',{positionals:[' ']}),{code:'INVALID_INPUT',exitCode:2})
  await assert.rejects(invoke(plugin,'missing'),/未声明/)
})
