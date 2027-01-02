import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { localTarget } from '../target.ts'

// Fresh, disposable synthetic database only. The final legacy grant adds policy access.
test('PG16 grant-reader binds only three projections and never converts a general grant', {
  skip: process.env.STORAGE_READER_TEST !== '1',
}, async t => {
  const {database,port,reader} = localTarget('test',process.env.PGDATABASE)
  localTarget('admin',database)
  const pass = process.env.STORAGE_READER_PASSFILE
  assert.ok(pass && pass !== process.env.PGPASSFILE)
  const db = new pg.Client()
  await db.connect()
  t.after(()=>db.end())
  const {rows} = await db.query(`SELECT 1 WHERE current_database()=$1 AND current_user=$1
    AND current_user=session_user AND inet_server_addr()='127.0.0.1' AND inet_server_port()=$2::int
    AND to_regnamespace('storage') IS NULL AND to_regnamespace('storage_archive_v2') IS NULL
    AND to_regnamespace('storage_archive_v1') IS NULL`,[database,port])
  assert.equal(rows.length,1,'requires a fresh dedicated test database')

  const script = fileURLToPath(new URL('../admin.ts',import.meta.url))
  function run(ok:boolean,...args:string[]) {
    const child = spawnSync(process.execPath,[script,...args,'--target',database,'--apply'],{encoding:'utf8'})
    assert.equal(child.status,ok ? 0 : 1)
    if (ok) assert.equal(JSON.parse(child.stdout).ok,true)
    else {
      assert.equal(child.stdout,'')
      // pg@8 may print a pgpass deprecation warning before the structured error.
      assert.deepEqual(JSON.parse(child.stderr.trimEnd().split('\n').at(-1)!),{ok:false,code:'LOCAL_INPUT_OR_CONNECTION'})
    }
  }
  run(true,'migrate')
  run(true,'grant-reader',reader,'test')
  run(true,'grant-reader',reader,'test')
  run(false,'grant-reader',reader,'other')
  const login = new pg.Client({user:reader})
  const ownerFile = process.env.PGPASSFILE
  process.env.PGPASSFILE=pass
  try { await login.connect() } finally { process.env.PGPASSFILE=ownerFile }
  t.after(()=>login.end())
  const scope = async()=>assert.equal((await login.query('SELECT storage.allowed_scope() AS scope')).rows[0].scope,'test')
  await scope()
  const rights = await login.query(`SELECT has_table_privilege(rel,'SELECT') AS readable,
    row_security_active(rel::regclass) AS rls
    FROM (VALUES ('storage.search'),('storage.locations'),('storage.coverage')) AS tables(rel)`)
  assert.deepEqual(rights.rows, Array(3).fill({readable:true,rls:true}))
  for (const table of ['search','locations','coverage'])
    await login.query('SELECT * FROM ONLY storage.'+table+' LIMIT 0')
  for (const table of ['policy','entry','audience'])
    await assert.rejects(login.query('SELECT * FROM storage.'+table+' LIMIT 0'),{code:'42501'})
  const policy = async()=> (await db.query(
    "SELECT has_any_column_privilege($1,'storage.policy','SELECT') AS allowed",[reader])).rows[0].allowed
  assert.equal(await policy(),false)
  await db.query(`GRANT SELECT (scope) ON storage.policy TO "${reader}"`)
  run(false,'grant-reader',reader,'test')
  await login.query('SELECT scope FROM storage.policy LIMIT 0')
  run(true,'grant',reader,'test')
  run(false,'grant-reader',reader,'test')
  await login.query('SELECT * FROM storage.policy LIMIT 0')
  await scope()
})
