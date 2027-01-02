import { localTarget } from '../target.ts'
import assert from 'node:assert/strict'
import test from 'node:test'
import pg from 'pg'
import { grantScope, migrate, rollback } from './index.ts'
import { schema, refresh } from './schema.ts'
import { upgradeToV2 } from './v2.ts'

const live = 'storage'
const archive = 'storage_archive_v2'
const login = process.env.PGDATABASE + '_read'
const scope = 'test'
const readerRelations = ['locations', 'coverage', 'search', 'policy'] as const
const dataTables = [
  'catalog_revision', 'root', 'scan', 'asset', 'version', 'entry',
  'evidence', 'locations', 'coverage', 'search',
] as const
type Namespace = typeof live | typeof archive

// Never apply the archive drill to a production connection or an externally
// supplied schema. The role bindings below are specific to the synthetic fixture.
async function checkConnection(db: pg.Client, role: string) {
  const { rows } = await db.query(`SELECT current_database()=$2
      AND session_user=$1 AND current_user=$1
      AND inet_server_addr()='127.0.0.1' AND inet_server_port()=$3::int
      AND current_setting('server_version_num')::int/10000=16 AS ok`, [role, process.env.PGDATABASE, process.env.PGPORT])
  assert.equal(rows[0].ok, true)
}

async function namespace(db: pg.Client) {
  const { rows } = await db.query(`SELECT oid, nspname, nspowner=current_user::regrole::oid AS owned
    FROM pg_namespace WHERE nspname IN ('storage','storage_archive_v1','storage_archive_v2')`)
  assert.equal(rows.length, 1, 'expected exactly one catalog namespace')
  assert.equal(rows[0].owned, true)
  return { name: rows[0].nspname as string, oid: rows[0].oid as number }
}

async function checkBinding(db: pg.Client, schema: Namespace, bound: boolean) {
  const { rows } = await db.query(`SELECT role_name=$1 AND scope=$2
    AND reader=$1::regrole::oid AS reviewed FROM ${schema}.audience`, [login, scope])
  assert.deepEqual(rows, bound ? [{ reviewed: true }] : [])
}

async function snapshot(db: pg.Client, schema: Namespace) {
  const { rows } = await db.query(dataTables.map(table => `
    SELECT '${table}' AS relation, count(*) AS n,
      bit_xor(hashtextextended(to_jsonb(d)::text,0)) AS checksum
    FROM ${schema}.${table} d`).join(' UNION ALL ') + ' ORDER BY relation')
  return rows
}

async function visible(reader: pg.Client) {
  const { rows } = await reader.query(readerRelations.map(table => `
    SELECT '${table}' AS relation, count(*)::int AS n,
      count(*) FILTER (WHERE scope IS DISTINCT FROM 'test')::int AS outside
    FROM storage.${table}`).join(' UNION ALL ') + ' ORDER BY relation')
  assert.ok(rows.every(r => r.outside === 0))
  return rows.map(r => r.n as number)
}

async function checkRevoked(db: pg.Client, reader: pg.Client, schema: Namespace) {
  const result = await db.query(`SELECT
    has_schema_privilege($1,$2,'USAGE') AS usage,
    has_function_privilege($1,$2 || '.allowed_scope()','EXECUTE') AS execute,
    has_table_privilege($1,$2 || '.' || relation,'SELECT') AS read
    FROM unnest($3::text[]) AS relation`, [login, schema, readerRelations])
  assert.deepEqual(result.rows, readerRelations.map(()=>({usage:false,execute:false,read:false})))
  for (const table of readerRelations) {
    await assert.rejects(reader.query(`SELECT 1 FROM ${schema}.${table} LIMIT 1`), {code:'42501'})
  }
  await assert.rejects(reader.query(`SELECT ${schema}.allowed_scope()`), {code:'42501'})
}

async function shape(db: pg.Client) {
  return (await db.query(`SELECT c.relname, c.relkind, c.relrowsecurity,
    a.attname, a.atttypid::regtype::text AS type, a.attnotnull
    FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid
    WHERE c.relnamespace='storage'::regnamespace AND a.attnum>0 AND NOT a.attisdropped
    ORDER BY c.relname,a.attnum`)).rows
}

// Replay the original v1 layout in a transaction that is never committed.
// This checks backfill even on repeat runs when the main fixture is already v2.
async function legacyBackfill(db: pg.Client) {
  await db.query('BEGIN')
  try {
    await db.query('SET LOCAL search_path=pg_catalog')
    await db.query(schema)
    await db.query(`
      INSERT INTO storage.root(provider,account,root_id,scope,zone,tier,purpose)
        VALUES ('local','sample','root','test','local','pc','working');
      INSERT INTO storage.scan VALUES (1,1,'test','fixture',now(),'partial',NULL);
      INSERT INTO storage.asset VALUES ('test','group-id','group'),('test','item-id','document');
      INSERT INTO storage.version VALUES ('test','group-id','v1',NULL),('test','item-id','v1',NULL);
      INSERT INTO storage.entry(rid,sequence,object_id,path,asset_id,version_id,detail,epoch,namespace)
        VALUES (1,1,'p','folder','group-id','v1','{"kind":"directory","type":"group","title":"group"}',1,'test'),
               (1,1,'c','folder/item','item-id','v1','{"kind":"file","type":"document","title":"item","parentId":"p"}',1,'test');
    `)
    for (const sql of refresh) await db.query(sql,[1])
    const oldRows = (await db.query('SELECT to_jsonb(l) AS data FROM storage.locations l ORDER BY row_id')).rows
    await db.query(upgradeToV2)
    assert.deepEqual((await db.query(`SELECT to_jsonb(l)-'parent_asset_id'-'parent_version_id' AS data
      FROM storage.locations l ORDER BY row_id`)).rows,oldRows)
    assert.deepEqual((await db.query(`SELECT parent_asset_id,parent_version_id FROM storage.locations
      WHERE asset_id='item-id'`)).rows,[{parent_asset_id:'group-id',parent_version_id:'v1'}])
  } finally {
    await db.query('ROLLBACK')
  }
}

// Explicit teardown of the empty replacement created by this test only.
// No CASCADE, and no deletion of the original or any populated inventory.
async function removeProbe(db: pg.Client, probe: number, original: number) {
  assert.notEqual(probe,original)
  await db.query('BEGIN')
  try {
    await db.query("SET LOCAL lock_timeout='5s'")
    await db.query(`LOCK TABLE ${[...dataTables,'audience'].map(x=>'storage.'+x).join(',')} IN ACCESS EXCLUSIVE MODE`)
    const {rows} = await db.query(`SELECT 'storage'::regnamespace::oid AS probe,
      'storage_archive_v2'::regnamespace::oid AS original`)
    assert.deepEqual(rows,[{probe,original}])
    const counts=await snapshot(db,live)
    assert.ok(counts.every(r=>Number(r.n)===(r.relation==='catalog_revision' ? 1 : 0)))
    await db.query(`DROP VIEW storage.policy,storage.snapshot,storage.scan_state;
      DROP TABLE storage.locations,storage.search,storage.coverage,storage.evidence,storage.entry,
        storage.version,storage.asset,storage.scan,storage.root,storage.audience,storage.catalog_revision;
      DROP FUNCTION storage.allowed_scope();
      DROP SCHEMA storage RESTRICT;`)
    await db.query('COMMIT')
  } catch (e) {
    await db.query('ROLLBACK')
    throw e
  }
}

test('dedicated test database only: archive, restore, review reader binding and reapply migration', {
  skip: process.env.STORAGE_ARCHIVE_TEST !== '1',
}, async t => {
  localTarget('test', process.env.PGDATABASE)
  assert.ok(!process.env.STORAGE_PG_TEST, 'run separately from import tests')
  const ownerFile = process.env.PGPASSFILE
  const readerFile = process.env.STORAGE_READER_PASSFILE
  assert.ok(ownerFile && readerFile)
  const db = new pg.Client({ connectionTimeoutMillis: 5000 })
  const reader = new pg.Client({ user: login, connectionTimeoutMillis: 5000 })
  t.after(async () => { await Promise.all([reader.end(), db.end()]) })
  await db.connect()
  await checkConnection(db, process.env.PGDATABASE!)
  // The API takes this same advisory lock in each transaction. Hold the
  // session lock across the gaps until this dedicated connection closes.
  const lock = await db.query("SELECT pg_try_advisory_lock(hashtext('astra.storage.v1')) AS acquired")
  assert.ok(lock.rows[0].acquired)
  const others = await db.query(`SELECT 1 FROM pg_stat_activity
    WHERE datname=current_database() AND pid<>pg_backend_pid()`)
  assert.equal(others.rowCount, 0, 'test database must be idle')
  const original = await namespace(db)
  assert.equal(original.name, live)
  await checkBinding(db, live, true)
  process.env.PGPASSFILE = readerFile
  try { await reader.connect() } finally { process.env.PGPASSFILE = ownerFile }
  await checkConnection(reader, login)
  const baseline = await visible(reader)
  assert.ok(baseline.every(n => n > 0), 'run the synthetic inventory test first')
  const data = await snapshot(db, live)
  const originalShape = await shape(db)
  assert.equal((await db.query('SELECT revision FROM storage.catalog_revision')).rows[0].revision,2)

  await assert.rejects(rollback(db, 'invalid-confirmation'), /confirmation required/)
  assert.deepEqual(await namespace(db), original)
  assert.deepEqual(await visible(reader), baseline)
  assert.deepEqual(await snapshot(db, live), data)
  t.diagnostic('invalid confirmation rejected, binding and inventory unchanged')

  try {
    await rollback(db, 'archive-storage-v2')
    assert.deepEqual(await namespace(db), { ...original, name: archive })
    await checkBinding(db, archive, false)
    assert.deepEqual(await snapshot(db, archive), data)
    await checkRevoked(db,reader,archive)
    t.diagnostic('schema, function, all projections revoked; original login denied with 42501')
    await legacyBackfill(db)
    t.diagnostic('v1 fixture upgraded with original fields intact and parent link backfilled')
    await migrate(db)
    const probe=(await db.query("SELECT 'storage'::regnamespace::oid AS oid")).rows[0].oid
    try {
      assert.deepEqual(await shape(db),originalShape)
      await grantScope(db,login,scope)
      assert.deepEqual(await visible(reader),[0,0,0,0])
      await checkRevoked(db,reader,archive)
      t.diagnostic('fresh v2 matches upgraded catalog; same login regranted on new schema still denied on archive')
    } finally {
      await removeProbe(db,probe,original.oid)
    }
  } finally {
    // Restore only the exact namespace we reviewed. Never replace an object
    // or grant access to a newly created schema with the same name.
    const current = await namespace(db)
    assert.equal(current.oid, original.oid)
    if (current.name === archive) {
      await db.query('ALTER SCHEMA storage_archive_v2 RENAME TO storage')
      assert.deepEqual(await namespace(db), original)
      await checkBinding(db, live, false)
      assert.deepEqual(await snapshot(db, live), data)
      try {
        await checkRevoked(db,reader,live)
      } finally {
        await grantScope(db,login,scope)
      }
    }
  }

  await checkBinding(db, live, true)
  assert.deepEqual(await visible(reader), baseline)
  for (let i = 0; i < 2; i++) assert.deepEqual(await migrate(db), { revision: 2 })
  assert.deepEqual(await namespace(db), original)
  assert.deepEqual(await snapshot(db, live), data)
  assert.deepEqual(await visible(reader), baseline)
  t.diagnostic('all 10 data table checksums matched, coverage/locations/policy/search counts before/after: ' + baseline.join(','))
})
