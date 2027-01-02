/** 仅复测 2.8.1 + 0.1.2 历史隔离试点。新宿主验收使用正式离线签名源。 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import pg from 'pg'
import { localTarget } from '../plugins/storage/target.ts'
import { migrate, grantScope, importBatch, type Root } from '../plugins/storage/catalog/index.ts'

const [bin, index, previous] = process.argv.slice(2)
assert.ok(bin && index)
// Reject current release material before opening a database or creating an identity.
const legacy = JSON.parse(readFileSync(index, 'utf8'))
assert.equal(legacy.schemaVersion, 1)
assert.equal(legacy.packages?.length, 1)
assert.equal(legacy.packages[0].id, 'storage')
assert.equal(legacy.packages[0].version, '0.1.2')
assert.equal(legacy.packages[0].sha256, '789bca3b0a4a5c5a0235195998dc758d2dc2fd3de2550003dfd10d70e4fe64de')
const target = localTarget('test', process.env.PGDATABASE)
const pass = process.env.STORAGE_READER_PASSFILE
assert.ok(pass && pass !== process.env.PGPASSFILE)
delete process.env.STORAGE_READER_PASSFILE
assert.ok(!process.env.PGOPTIONS && !process.env.PGPASSWORD)
const client = new pg.Client()
await client.connect()
try {
  const checked = await client.query(`select 1 where current_database()=$1
    and current_user=$1 and session_user=current_user
    and inet_server_addr()='127.0.0.1'::inet and inet_server_port()=$2::int`, [target.database, target.port])
  assert.equal(checked.rowCount, 1)
  await migrate(client)
  for (const scope of ['visible', 'hidden']) {
    const root: Root = { scope, provider:'demo', account:'private', rootId:scope, zone:'test', tier:'nas', purpose:'working' }
    const observations = Array.from({length: 36}, (_, i) => ({
      objectId: String(i), assetId: scope + i, versionId:'v1', title:'测试' + (i === 0 ? 'Ａlphaﾃｽﾄ' : 'Beta'),
      kind:'file', type:'demo', path:'private/' + i, tags:['样例'], refs:[{system:'booth', id:'123'}],
    }))
    const batch = { schema:'observation/v1', batchId:'demo', root, sequence:1, coverage:'complete',
      observedAt:'2026-01-01T00:00:00Z', observations }
    await importBatch(client, batch, {roots:[root],write:true})
    assert.equal((await importBatch(client, batch, {roots:[root],write:true})).status, 'replayed')
  }
  for (const scope of ['visible', 'hidden']) {
    const root: Root = {scope, provider:'demo', account:'private', rootId:'tree', zone:'test', tier:'nas', purpose:'working'}
    const observations = [
      {objectId:'private-parent',assetId:'container',versionId:'v2',title:'Folder',kind:'directory',type:'folder',path:'private'},
      ...[1,2,3].map(n => ({objectId:'private-child' + n, assetId:scope + '-part' + n, versionId:'v1',
        title:'Part' + n, kind:'file',type:'part',path:'private/' + n,parentId:'private-parent'})),
    ]
    await importBatch(client, {schema:'observation/v1', batchId:'tree', root, sequence:1, coverage:'partial',
      observedAt:'2026-01-01T00:00:00Z', observations}, {roots:[root],write:true})
  }
  await grantScope(client,target.reader,'visible')
  await testHost(client, pass, bin, index, previous)
} finally {
  await client.end()
}
console.log('Astra storage isolated integration OK')

// A fresh search_path per run keeps host identity tables out of the catalog and
// avoids rotating any other run's owner token, even if authentication fails.
async function testHost(client: pg.Client, pass: string, bin: string, index: string, previous?: string) {
  const schema = 'storage_test_' + randomUUID().replaceAll('-', '')
  const url = `postgresql://${target.reader}@127.0.0.1:${target.port}/${target.database}?options=-csearch_path%3D` + schema
  await client.query('CREATE SCHEMA ' + schema)
  try {
    await client.query(`GRANT USAGE, CREATE ON SCHEMA ${schema} TO "${target.reader}"`)
    process.env.PGPASSFILE = pass
    const reader = new pg.Client({connectionString:url})
    try {
      await reader.connect()
      assert.equal((await reader.query('show search_path')).rows[0].search_path, schema)
      assert.equal((await reader.query('select count(*)::int n from storage.locations')).rows[0].n, 40)
      await assert.rejects(reader.query('select path from storage.entry limit 1'), {code:'42501'})
      await assert.rejects(reader.query('update storage.locations set title=title where false'), {code:'42501'})
    } finally {
      await reader.end()
    }

    const base = realpathSync(tmpdir())
    const home = mkdtempSync(join(base, 'storage-test-'))
    const identity = lstatSync(home, {bigint:true})
    try {
      const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
        !/^(?:ASTRA_|PG|NODE_OPTIONS$|NODE_PATH$)/i.test(key)))
      const env = { ...clean, PGPASSFILE:pass, ASTRA_HOME:home, ASTRA_DB_URL:url,
        ASTRA_PLUGIN_INDEX:resolve(previous || index) }
      await verifyCommands(client, schema, bin, index, env, previous)
    } finally {
      // Never follow a replaced root. rmSync unlinks nested symbolic links.
      const current = lstatSync(home, {bigint:true})
      assert.ok(dirname(home) === base && realpathSync(home) === home && current.isDirectory() &&
        current.ino === identity.ino && current.dev === identity.dev, 'unexpected test home')
      rmSync(home, {recursive:true, maxRetries:3})
      assert.ok(!existsSync(home))
    }
  } finally {
    // Explicit tables only. RESTRICT prevents deleting unexpected dependents.
    await client.query(`DROP TABLE IF EXISTS ${schema}.astra_mcp_device, ${schema}.astra_token,
      ${schema}.astra_principal RESTRICT; DROP SCHEMA ${schema} RESTRICT`)
    assert.equal((await client.query('select to_regnamespace($1) gone', [schema])).rows[0].gone, null)
  }
}

async function verifyCommands(client:pg.Client, schema:string, bin:string, index:string,
  env:NodeJS.ProcessEnv, previous?:string) {
  function cli(...args:string[]) {
    const child = spawnSync(process.execPath, [resolve(bin), ...args], {env, encoding:'utf8'})
    if (child.error) throw Error('CLI could not start')
    let result
    try { result = JSON.parse(child.stdout) } catch { throw Error('CLI returned invalid JSON') }
    if (!result.ok) throw Error(result.error.code + ' ' + args[0])
    return result.data
  }
  assert.equal(cli('--version').version, '2.8.1')
  cli('auth','owner-token')
  assert.ok((await client.query('select to_regclass($1) is not null as created', [schema + '.astra_token'])).rows[0].created)
  const install = ['plugin','install','storage']
  const plan = cli(...install,'--dry-run')
  assert.deepEqual(plan.packages[0].permissions, ['database.read:storage.search','database.read:storage.locations','database.read:storage.coverage'])
  cli(...install,'--accept-plan',plan.planDigest)
  if (previous) {
    env.ASTRA_PLUGIN_INDEX = resolve(index)
    const update = ['plugin','update','storage']
    const next = cli(...update,'--dry-run')
    assert.deepEqual(next.packages[0].permissions,plan.packages[0].permissions)
    assert.equal(next.packages[0].version,'0.1.2')
    cli(...update,'--accept-plan',next.planDigest)
  }
  assert.equal(cli('plugin','info','storage').permissionsApproved, true)
  assert.equal(cli('storage','search','--help').command, 'storage search')
  function read(...args:string[]) {
    const data = cli('storage', ...args)
    assert.doesNotMatch(JSON.stringify(data), /private|hidden/)
    return data
  }
  const page = read('search','测','--limit','1')
  assert.ok(page.next)
  assert.equal(read('search','测试','--before',page.next,'--limit','50').items.length, 35)
  for (const term of ['测试alpha', 'ａｌＰＨＡ', 'テスト', 'ﾃｽﾄ'])
    assert.equal(read('search',term).items[0].asset_id, 'visible0')
  assert.equal(read('search','--tag','样例','--limit','50').items.length,36)
  assert.deepEqual(read('search','--booth','123').items[0].booth,['123'])
  assert.equal(read('search','--asset','hidden0').items.length,0)
  assert.equal(read('search','--type','demo','--limit','50').items.length,36)
  assert.equal(read('coverage').items.length,2)
  const tree = ['search','--parent','container','--parent-version','v2','--type','part','--limit','2']
  const children = read(...tree)
  assert.equal(children.items.length,2)
  assert.equal(read(...tree,'--before',children.next).items.length,1)
  assert.equal(read('search','Part','--parent','container').items.length,3)
  assert.equal(read('search','--parent','container','--parent-version','v1').items.length,0)
  const parent = read('where',children.items[0].asset_id).items[0]
  assert.equal(parent.parent_asset_id,'container')
  assert.equal(parent.parent_version_id,'v2')
  assert.equal(read('where','visible0').items[0].parent_asset_id,null)
  const location = read('where','visible0','--version-id','v1').items[0]
  assert.ok(read('coverage').items.some((row: {root:string}) => row.root === location.root))
  assert.equal(read('plan','visible0','visible1').executable,false)
  assert.equal(read('coverage','--asset','visible0').items[0].passed,false)
}
