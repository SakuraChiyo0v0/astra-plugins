import { createRequire } from 'node:module'
import { compile } from '../scripts/build.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import plugin from '../plugins/storage/plugin.ts'
import { invoke, testContext } from '../sdk/testkit.ts'
import type { DatabaseQuery } from '../sdk/index.ts'

type Row = Record<string, unknown>
function run(handler: string, rows: Row[], positionals: string[] = [], values = {}) {
  const queries: DatabaseQuery[] = []
  const services = testContext().services
  services.database = { async read(input) {
    queries.push(...input)
    return { checkedAt: new Date('2026-02-01'), results: [rows] }
  } }
  return invoke(plugin, handler, { positionals, values, services })
    .then(({ data }) => ({ ...data as {items: Row[], next: string | null, truncated: boolean}, query: queries[0]! }))
}

test('名称按双字查候选后复核，游标不跳过剩余候选', async () => {
  const rows = Array.from({length: 32}, (_, i) => ({
    row_id: String(50 - i), title: i >= 30 ? '测试Alpha' : '测试Beta', path: 'hidden',
  }))
  const page = await run('search', rows, ['测试a'], { limit: '1', before: '51' })
  assert.equal(page.next, '20')
  assert.equal(page.items.length, 1)
  assert.equal(page.items[0]!.title, '测试Alpha')
  assert.equal('path' in page.items[0]!, false)
  assert.deepEqual(page.query.where, [
    {column: 'term', op: 'eq', value: '测试'}, {column: 'version_key', op: 'beforeInteger', value: '51'},
  ])
  assert.equal(page.query.limit, 501)
  assert.deepEqual(page.query.join, {table:'storage.locations', using:['scope','version_key']})
  const capped = await run('search', Array(501).fill(rows[0]), ['测试a'])
  assert.equal(capped.items.length, 0)
  assert.equal(capped.truncated, true)
})
test('声明、参数和最小投影', async () => {
  assert.deepEqual(plugin.descriptors.map(c => c.handler), ['search','where','coverage','plan'])
  await assert.rejects(invoke(plugin, 'coverage'), { code: 'FORBIDDEN' })
  for (const values of [{limit:'51'}, {before:'0'}, {booth:'x'}, {before:'9223372036854775808'}])
    await assert.rejects(run('search', [], ['a'], values), { code: 'INVALID_INPUT' })
  for (const [values, key] of [[{booth:'12'},'ref_id'], [{tag:'分类'},'tag'], [{asset:'a'},'asset_id'], [{type:'t'},'type']] as const) {
    const {query} = await run('search', [], [], values)
    assert.ok(query.where?.some(w => w.column === key))
    assert.equal(query.from, ['ref_id','tag'].includes(key) ? 'storage.search' : 'storage.locations')
  }
  const coverage = await run('coverage', [{account:'hidden',root_id:'hidden',coverage:'partial'}])
  assert.ok(!JSON.stringify(coverage).includes('hidden'))
  assert.equal(coverage.next, null)
})
test('位置验证到期，规划参数互斥，版本需绑定资产', async () => {
  const row = { verified:true, expires_at:'2026-01-01', coverage:'complete' }
  const w = await run('where', [row], ['fixture'], {'version-id':'v'})
  assert.equal(w.items[0]!.verified, false)
  assert.equal('license' in w.query.select, false)
  await assert.rejects(run('plan', [], ['a','b'], {'version-id':'v'}), {code:'INVALID_INPUT'})
  await assert.rejects(run('coverage', [], [], {'version-id':'v'}), {code:'INVALID_INPUT'})
  await assert.rejects(run('coverage', [], [], {asset:'a', limit:'1'}), {code:'INVALID_INPUT'})
})

test('管理入口默认拒绝写入，目标不匹配时连接前退出', async () => {
  const { spawnSync } = await import('node:child_process')
  const { fileURLToPath } = await import('node:url')
  const script = fileURLToPath(new URL('../plugins/storage/admin.ts', import.meta.url))
  for (const args of [['migrate'], ['migrate','--apply'], ['migrate','--target','catalog','--apply'],
    ['grant','postgres','demo','--target','demo_test','--apply'],
    ['grant-reader','postgres','demo','--target','demo_test','--apply'],
    ['grant-reader','demo_test_read','demo','--target','demo_test']]) {
    const result = spawnSync(process.execPath, [script, ...args], {
      encoding:'utf8', env:{ PGHOST:'127.0.0.1', PGPORT:'15432', STORAGE_ADMIN_TARGET:'demo_test:15432', PGUSER:'demo_test', PGDATABASE:'demo_test',
        PGPASSFILE:'unavailable', SystemRoot:process.env.SystemRoot },
    })
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.deepEqual(JSON.parse(result.stderr), {ok:false,code:'LOCAL_INPUT_OR_CONNECTION'})
  }
})

test('中日文名称检索兼容全半角和大小写', async () => {
  for (const [title, term] of [['模型ＡＢＣ', '模型aB'], ['テスト', 'ﾃｽﾄ'], ['ｱｲﾄﾞﾙ', 'アイド'], ['AbC', 'ＡＢＣ']] as const) {
    const page = await run('search', [{title,row_id:'1'}], [term])
    assert.equal(page.items[0]?.title, title)
    assert.equal((page.query.where![0] as {value:string}).value, [...term.normalize('NFKC').toLowerCase()].slice(0,2).join(''))
  }
})

test('父项按逻辑 ID 和版本过滤，未解析的关系不会返回局部 ID', async () => {
  await assert.rejects(run('search', [], [], {'parent-version':'v',type:'part'}), {code:'INVALID_INPUT'})
  const page = await run('search', [], [], {parent:'p','parent-version':'v',type:'part',before:'5'})
  assert.equal(page.query.from,'storage.locations')
  assert.deepEqual(page.query.where, [
    {column:'parent_asset_id',op:'eq',value:'p'}, {column:'parent_version_id',op:'eq',value:'v'},
    {column:'type',op:'eq',value:'part'}, {column:'version_key',op:'beforeInteger',value:'5'},
  ])
  const result = await run('where', [{parent_asset_id:'unresolved',object_id:'private',path:'private'}], ['part'])
  assert.equal(result.items[0]!.parent_asset_id,null)
  assert.doesNotMatch(JSON.stringify(result.items), /unresolved|private/)
})

test('管理和合成测试要求独立目标、显式端口及同名本机账号', async () => {
  const { localTarget } = await import('../plugins/storage/target.ts')
  const env = { PGHOST:'127.0.0.1', PGPORT:'15432', PGUSER:'demo_test', PGDATABASE:'demo_test',
    STORAGE_TEST_TARGET:'demo_test:15432', PGPASSFILE:'fixture' }
  assert.equal(localTarget('test','demo_test',env).reader,'demo_test_read')
  assert.throws(() => localTarget('admin','demo_test',env))
  for (const patch of [{PGPORT:'15433'}, {PGUSER:'other'}, {PGHOST:'example.invalid'}, {PGOPTIONS:'x'}, {PGPASSWORD:'x'}])
    assert.throws(() => localTarget('test','demo_test',{...env,...patch}))
  assert.throws(() => localTarget('test','demo',{...env,PGUSER:'demo',PGDATABASE:'demo',STORAGE_TEST_TARGET:'demo:15432'}))
})

test('storage 归档要求支持分库的宿主，签名根升级本身不足以安装', async () => {
  const semver = createRequire(import.meta.url)('semver')
  const {ref, files} = await compile('storage')
  assert.equal(ref.version, '0.1.3')
  for (const version of ['2.8.1', '2.8.4', '2.8.5-rc.1', '3.0.0'])
    assert.equal(semver.satisfies(version, ref.requires.astra), false)
  assert.equal(semver.satisfies('2.8.5', ref.requires.astra), true)
  // 0.1.3 changes only the manifest. Pin the 0.1.2 command and implementation bytes.
  assert.deepEqual(files.slice(1), [
    '05ffdd589ee3717ed4e8525ca6daf0f07ad397aebab533a39fb4b3c950a5f39b',
    '7126d8b6af0e8dedc475ac3b103aadb72e885054d6c56d808d6a6105324111e4',
  ])
})
