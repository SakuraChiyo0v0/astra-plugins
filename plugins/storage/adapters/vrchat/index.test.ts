import assert from 'node:assert/strict'
import test from 'node:test'
import { convert } from './index.ts'

const root = { provider:'test', account:'demo', rootId:'r', scope:'test',
  tier:'nas', zone:'demo', purpose:'working' }
const header = { root, sequence:1, batchId:'demo', observedAt:'2026-01-01T00:00:00Z' }
const product = { path:'演示/サンプル', category:'服装', booth:'123', count:2 }
const file = { path:product.path + '/甲/同名', category:'服装', bytes:'9007199254740993' }
const input = { ...header, products:[product], packages:[file,
  { ...file, path:'演示\\サンプル\\乙\\同名', review:true },
  { ...file, path:'演示/サンプル2/同名', category:'独立' }] }

test('同名分开，明确目录关联，一对多，重放一致', () => {
  const batch = convert(input)
  assert.deepEqual(batch, convert(input))
  assert.equal(batch.coverage, 'partial')
  const rows = batch.observations
  assert.equal(new Set(rows.map(o => o.assetId)).size, 4)
  assert.equal(rows[1]?.bytes, file.bytes)
  assert.equal(rows[2]?.path, '演示/サンプル/乙/同名')
  for (const item of rows.slice(1,3)) {
    assert.equal(item.parentId, rows[0]?.objectId)
    assert.deepEqual(item.refs, [{system:'booth',id:'123'}])
  }
  assert.deepEqual(rows[2]?.tags, ['服装','review-required'])
  assert.deepEqual(rows[3]?.refs, [])
  assert.deepEqual(rows[3]?.tags, ['独立'])
  assert.ok(rows.every(r => !r.verification && !r.license && !r.dependencies))
})

test('拒绝非法路径、大小、分类、引用和额外私有字段', () => {
  for (const change of [
    ...['../x','/x','x//y','x/./y','C:\\x','x\\..\\y','x\0'].map(path => ({path})),
    ...[1,null,'','01','1.0','-1','9223372036854775808'].map(bytes => ({bytes})),
    {category:''}, {booth:'0'}, {booth:'12a'}, {private:'demo'}, {verification:{}},
  ]) {
    assert.throws(() => convert({...header, products:[], packages:[{...file,...change}]}))
  }
})

test('引用冲突、路径重叠和包数不符均整批拒绝', () => {
  for (const change of [
    {products:[product,{...product, booth:'456'}]},
    {products:[{...product,count:1}]},
    {packages:[file,file]},
    {packages:[file,{...file,path:file.path+'/x'}]},
    {packages:[file,{...file,path:product.path+'/x',booth:'456'}]},
    {packages:[file,{...file,path:product.path+'/x',category:'其他'}]},
  ]) assert.throws(() => convert({...input,...change}))
})

test('复扫稳定，长度或修改时间改变才产生新的候选版本，不作为内容验证', () => {
  const first = convert(input).observations
  const second = convert({ ...input, sequence:2, batchId:'second', observedAt:'2026-01-02T00:00:00Z' })
  assert.deepEqual(second.observations, first)
  for (const r of first) {
    assert.match(r.versionId, /^candidate-[a-f0-9]{64}$/)
    assert.equal(r.generation, undefined)
    assert.equal(r.verification, undefined)
  }
  for (const change of [{ bytes:'42' }, { modifiedAt:header.observedAt }]) {
    const next = convert({ ...input, packages:[{ ...file, ...change }, ...input.packages.slice(1)] })
    assert.equal(next.observations[1]?.assetId, first[1]?.assetId)
    assert.notEqual(next.observations[1]?.versionId, first[1]?.versionId)
    assert.deepEqual(next.observations.slice(2), first.slice(2))
  }
})

test('按显式数字交集标记商品和所属包，未命中不推断状态', () => {
  const rows = convert({ ...input, cachedBoothIds:['123'] }).observations
  for (const item of rows.slice(0, 3)) {
    assert.ok(item.tags?.includes('booth-cached'))
    assert.deepEqual(item.refs, [{ system:'booth', id:'123' }])
    assert.equal(item.license, undefined)
  }
  assert.deepEqual(rows[3]?.tags, ['独立'])
  assert.deepEqual(convert({ ...input, cachedBoothIds:['456'] }), convert(input))
  assert.throws(() => convert({ ...input, cachedBoothIds:['123x'] }))
  assert.throws(() => convert({ ...header, products:[], packages:[{ ...file, category:'booth-cached' }] }))
})

test('检索标题不包含上级目录、敏感后缀或双向控制字符，原相对路径不变', () => {
  for (const suffix of [
    'demo@example.invalid', '＠account', 'https：／／example.invalid', 'site.example?q=demo',
    '分享码 demo', '密钥 demo', 'パスワード demo', 'token=demo', 'API_KEY demo',
    '手机号 123 4567 8901', '用户名 demo', '密\u200b码 demo', '123-456-7890',
    '【淘宝 demo】', '0123456789abcdef', ':demo', '\u202E',
  ]) {
    const path = '上级/試着 ' + suffix + '.unitypackage'
    const item = convert({ ...header, products:[], packages:[{ ...file, path }] }).observations[0]!
    assert.equal(item.path, path)
    assert.equal(item.title, '試着')
  }
  const path = '上级/' + '试'.repeat(255) + '🌸' + '装'.repeat(48)
  const long = convert({ ...header, products:[], packages:[{ ...file, path }] }).observations[0]!
  assert.equal(long.title, '试'.repeat(255))
  assert.equal(long.path, path)
  const redacted = convert({ ...header, products:[], packages:[{ ...file, path:'上级/密码 demo' }] })
  assert.equal(redacted.observations[0]?.title, '未命名素材')
})
