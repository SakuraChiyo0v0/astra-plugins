import test from 'node:test'
import assert from 'node:assert/strict'
import { affected, compile, manifests, sdkCheck, json } from '../scripts/build.mjs'
import { validate, unpackIndex } from '../scripts/registry.mjs'
import template from '../sdk/template/plugin.ts'
import { invoke } from '../sdk/testkit.ts'
import { existsSync } from 'node:fs'

test('正式通道继承预览历史，要求批次地址、单调序号和独立包版本一致',()=>{
  const current=unpackIndex(json('registry/index.json'))
  const item={...current.packages.at(-1),id:'fresh',version:'1.0.0',releaseTag:'stable-3',
    files:['a'.repeat(64),current.packages.at(-1)!.commandsSha256,'b'.repeat(64)],
    url:'https://github.com/SakuraChiyo0v0/astra-plugins/releases/download/stable-3/fresh-1.0.0.tar.gz'}
  const next={...current,channel:'stable',sequence:3,packages:[...current.packages,item]}
  const now=Date.parse(current.issuedAt)
  assert.equal(validate(next,current,now).channel,'stable')
  assert.throws(()=>validate({...next,packages:[...current.packages,{...item,releaseTag:'stable-4'}]},current,now))
  assert.throws(()=>validate({...next,channel:'preview',sequence:4},next,now))
  assert.throws(()=>validate({...next,packages:[...current.packages,{...item,releaseTag:'../other'}]},current,now))
})

test('签名之前检查发布次序、兼容范围及依赖撤销', async()=>{
  const current=unpackIndex(json('registry/index.json'))
  const now=Date.parse(current.issuedAt)
  const media=(await compile('bili-media')).ref
  const bili=(await compile('bili')).ref
  const previous={...current,packages:current.packages.filter(p=>!p.id.startsWith('bili')),presets:{},revoked:[]}
  const next={...previous,sequence:previous.sequence+1,packages:[...previous.packages,media,bili]}
  assert.doesNotThrow(()=>validate(next,previous,now))
  assert.throws(()=>validate({...next,packages:[...previous.packages,bili]},previous,now),/依赖/)
  assert.throws(()=>validate({...next,packages:[...previous.packages,bili,media]},previous,now),/依赖/)
  assert.throws(()=>validate({...next,revoked:[media.sha256]},previous,now),/依赖/)
  assert.throws(()=>validate({...next,packages:[...previous.packages,media,{...bili,dependencies:{'bili-media':'^2.0.0'}}]},previous,now),/依赖/)
})

test('SDK、模板和插件均可脱离宿主构建，产物可重现',async()=>{
  assert.equal(sdkCheck(),'1.4.0')
  assert.deepEqual((await invoke(template,'root')).data,{greeting:'hello owner'})
  for (const name of manifests().keys()) {
    const a = await compile(name), b = await compile(name)
    assert.ok(a.bytes.equals(b.bytes))
    assert.equal(a.ref.bytes,a.bytes.length)
  }
})
test('直接修改插件会测试反向依赖，共用工具变更覆盖全部',()=>{
  const all=new Map([['a',{dependencies:{}}],['b',{dependencies:{a:'*'}}],['c',{dependencies:{b:'*'}}],['d',{dependencies:{}}]])
  assert.deepEqual(affected(all,['plugins/a/plugin.ts']),['a','b','c'])
  assert.deepEqual(affected(all,['scripts/build.mjs']),['a','b','c','d'])
  const optional = new Map([['a',{dependencies:{}}],['b',{dependencies:{},optionalDependencies:{a:'^1'}}]])
  assert.deepEqual(affected(optional,['plugins/a/plugin.ts']),['a','b'])
})
test('索引拒绝冒名、重复版本、过期以及历史篡改',()=>{
  if (!existsSync('registry/index.json')) throw new Error('需要已签名的索引')
  const doc=json('registry/index.json')
  const current=unpackIndex(doc)
  const now=Date.parse(current.issuedAt)
  assert.equal(validate(current,undefined,now).sequence,current.sequence)
  assert.throws(()=>unpackIndex({...doc,signed:Buffer.from('{}').toString('base64')}),/签名/)
  assert.throws(()=>validate({...current,packages:[...current.packages,...current.packages]},undefined,now),/重复版本/)
  assert.throws(()=>validate(current,undefined,Date.parse(current.expiresAt)+1),/时间/)
  assert.throws(()=>validate(current,current,now),/回放/)
  const tampered=structuredClone(current)
  tampered.sequence++
  assert.ok(tampered.packages[0])
  tampered.packages[0].sha256='a'.repeat(64)
  assert.throws(()=>validate(tampered,current,now),/改写/)
})
