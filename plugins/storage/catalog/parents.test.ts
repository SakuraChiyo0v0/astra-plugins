import { localTarget } from '../target.ts'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import pg from 'pg'
import { importBatch, migrate, type Batch, type Root, type Observation } from './index.ts'

const root: Root = {
  provider:'demo', account:'sample', rootId:'parent-upgrade-fixture', scope:'test',
  tier:'nas', zone:'nas', purpose:'working',
}
const parent: Observation = {
  objectId:'directory-object', kind:'directory', path:'group', assetId:'document-group',
  versionId:'edition-1', type:'collection', title:'Documents',
}
const child: Observation = {
  objectId:'file-object', kind:'file', path:'group/nested/file', assetId:'document',
  versionId:'revision-1', type:'document', title:'Document', parentId:parent.objectId,
}
function batch(r: Root, sequence=1, rows=[parent,child], coverage: Batch['coverage']='partial'): Batch {
  return {schema:'observation/v1',root:r,observedAt:'2026-01-01T00:00:00Z',
    batchId:'parent-'+sequence,sequence,observations:rows,coverage}
}

test('parent projection and v1 migration', {skip:process.env.STORAGE_PARENT_TEST!=='1'}, async t => {
  localTarget('test', process.env.PGDATABASE)
  const db=new pg.Client({connectionTimeoutMillis:5000})
  await db.connect()
  t.after(()=>db.end())
  const put=(b:Batch)=>importBatch(db,b,{roots:[b.root],write:true})
  const before = await db.query('SELECT revision FROM storage.catalog_revision')
  const snapshot = async ()=>(await db.query([
    'asset','version','entry','root','scan','evidence','search','locations','coverage','audience',
  ].map(table=>`SELECT '${table}' AS relation,count(*) n,
    bit_xor(hashtextextended((to_jsonb(x)-'parent_asset_id'-'parent_version_id')::text,0)) AS checksum
    FROM storage.${table} x`).join(' UNION ALL ')+' ORDER BY relation')).rows

  if (before.rows[0].revision===1) {
    await assert.rejects(put(batch(root)), /explicit migration/)
    assert.equal((await db.query('SELECT revision FROM storage.catalog_revision')).rows[0].revision,1)
  }
  const original = await snapshot()
  assert.deepEqual(await migrate(db),{revision:2})
  assert.deepEqual(await migrate(db),{revision:2})
  assert.deepEqual(await snapshot(),original)
  t.diagnostic('revision '+before.rows[0].revision+' -> 2 -> 2, all original rows and fields unchanged')
  const reader=new pg.Client({user:process.env.PGDATABASE+'_read',connectionTimeoutMillis:5000})
  t.after(()=>reader.end())
  const ownerFile=process.env.PGPASSFILE
  assert.ok(ownerFile && process.env.STORAGE_READER_PASSFILE)
  process.env.PGPASSFILE=process.env.STORAGE_READER_PASSFILE
  try { await reader.connect() } finally { process.env.PGPASSFILE=ownerFile }

  const where=async (r:Root,o:Observation=child)=>(await reader.query(`
    SELECT parent_asset_id,parent_version_id FROM ONLY storage.locations
    WHERE root_id=$1 AND asset_id=$2 AND version_id=$3`,[r.rootId,o.assetId,o.versionId])).rows
  const linked=[{parent_asset_id:parent.assetId,parent_version_id:parent.versionId}]
  const unknown=[{parent_asset_id:null,parent_version_id:null}]
  const existing = await where(root)
  if (existing.length) assert.deepEqual(existing,linked)
  const result = await put(batch(root))
  assert.equal(result.status,existing.length ? 'replayed' : 'imported')
  assert.deepEqual(await where(root),linked)
  assert.deepEqual(await where(root,parent),unknown)
  assert.equal((await put(batch(root))).status,'replayed')

  const a={...root,rootId:randomUUID()}
  const b={...root,rootId:randomUUID()}
  const hidden={...b,scope:'hidden'}
  const other={...parent,assetId:randomUUID(),versionId:'edition-2'}
  await put(batch(a,1,[parent,child]))
  await put(batch(hidden,1,[other,child]))
  await put(batch(b,1,[child]))
  assert.deepEqual(await where(a),linked)
  assert.deepEqual(await where(b),unknown)
  await put(batch(b,2,[other]))
  assert.deepEqual(await where(b),unknown)
  await put(batch(b,3,[other,child]))
  assert.deepEqual(await where(b),[{parent_asset_id:other.assetId,parent_version_id:other.versionId}])
  assert.deepEqual(await where(a),linked)
  const selected = await reader.query(`SELECT DISTINCT version_key,asset_id FROM ONLY storage.locations
    WHERE parent_asset_id=$1 AND parent_version_id=$2 AND type=$3 ORDER BY version_key DESC LIMIT 10`,
    [other.assetId,other.versionId,child.type])
  assert.deepEqual(selected.rows.map(row=>row.asset_id),[child.assetId])

  await put(batch(a,2,[other]))
  assert.deepEqual(await where(a),unknown)
  await put(batch(a,3,[parent,{...child,parentId:undefined}]))
  assert.deepEqual(await where(a),unknown)
  await put(batch(a,4,[{...parent,kind:'source'},child]))
  assert.deepEqual(await where(a),unknown)
  await put(batch(a,5,[{...parent,path:'gro'},child]))
  assert.deepEqual(await where(a),unknown)
  await put(batch(a,6,[{...parent,objectId:'new-id'},child]))
  assert.deepEqual(await where(a),unknown)
  await put(batch(a,7,[parent,child],'complete'))
  assert.deepEqual(await where(a),linked)
  await put(batch(a,8,[child],'complete'))
  assert.deepEqual(await where(a),unknown)
  assert.deepEqual(await where(a,parent),[])
  t.diagnostic('backfill/replay, same object across scopes and roots, partial mismatch, missing and conflicting parent checked')
})
