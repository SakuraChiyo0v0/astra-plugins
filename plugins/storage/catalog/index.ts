import { createHash } from 'node:crypto'
import type { Client } from 'pg'
import { schema, refresh } from './schema.ts'
import { refreshParents, revokeReaders, upgradeToV2 } from './v2.ts'
import { parseBatch, rootSchema, type Access } from './validation.ts'
export { parseBatch, type Access, type Root, type Batch, type Observation } from './validation.ts'

// Management only. A dedicated, idle pg.Client owns the entire transaction.
type Revision = 1 | 2
async function transaction<T>(db:Client, run:(revision:Revision)=>Promise<T>, mode:'manage'|'migrate'|'archive'='manage') {
  await db.query('BEGIN')
  try {
    await db.query("SET LOCAL search_path = pg_catalog; SET LOCAL lock_timeout = '10s'")
    await db.query("SELECT pg_advisory_xact_lock(hashtext('astra.storage.v1'))")
    const {rows} = await db.query(`SELECT nspowner=current_user::regrole::oid AS own
      FROM pg_namespace WHERE nspname='storage'`)
    if (!rows.length && mode==='migrate') await db.query(schema)
    else if (!rows[0]?.own) throw Error('unexpected storage schema')
    const revisions = (await db.query('SELECT revision FROM storage.catalog_revision')).rows
    const revision = revisions[0]?.revision
    if (revisions.length!==1 || (revision!==1 && revision!==2)) throw Error('unexpected storage revision')
    if (revision===1 && mode==='manage') throw Error('explicit migration to storage v2 required')
    const result = await run(revision)
    await db.query('COMMIT')
    return result
  } catch (e) {
    await db.query('ROLLBACK')
    throw e
  }
}

export const migrate = (db:Client) => transaction(db,async revision=>{
  if (revision===1) await db.query(upgradeToV2)
  return {revision:2}
},'migrate')

// Preserve observations for recovery. No CASCADE and no automatic purge.
export const rollback = (db:Client, confirmation:string) => transaction(db,async revision=>{
  if (confirmation !== 'archive-storage-v'+revision) throw Error('confirmation required')
  await db.query(revokeReaders)
  await db.query(revision===1
    ? 'ALTER SCHEMA storage RENAME TO storage_archive_v1'
    : 'ALTER SCHEMA storage RENAME TO storage_archive_v2')
},'archive')

export const grantScope = (db:Client,role:string,scope:string) => grantAudience(db,role,scope,'general')
export const grantReaderScope = (db:Client,role:string,scope:string) => grantAudience(db,role,scope,'reader')

const grantAudience = (db:Client,role:string,scope:string,profile:'general'|'reader') => transaction(db,async()=>{
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(role) || !scope.trim()) throw Error('invalid audience')
  if (profile==='reader') {
    rootSchema.shape.scope.parse(scope)
    // Check effective rights, including PUBLIC and column-only grants, before binding.
    const reader = await db.query(`SELECT 1 FROM pg_roles r WHERE r.rolname=$1
      AND NOT (r.rolinherit OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
      AND NOT EXISTS (SELECT FROM pg_auth_members WHERE r.oid IN (roleid,member))
      AND NOT EXISTS (SELECT FROM storage.audience
        WHERE (role_name=r.rolname AND reader<>r.oid) OR (reader=r.oid AND role_name<>r.rolname))
      AND NOT has_any_column_privilege(r.oid,'storage.policy','SELECT')`,[role])
    if (reader.rowCount!==1) throw Error('dedicated catalog reader required')
  }
  const grant = await db.query(`INSERT INTO storage.audience
    SELECT oid,rolname,$2 FROM pg_roles WHERE rolname=$1 AND rolcanlogin AND NOT rolsuper
      AND NOT rolbypassrls AND rolname<>current_user
    ON CONFLICT(reader) DO UPDATE SET role_name=excluded.role_name
    WHERE storage.audience.scope=excluded.scope`,[role,scope])
  if (!grant.rowCount) throw Error('unsafe or conflicting audience')
  const extra = profile==='general' ? ',storage.policy' : ''
  await db.query(`GRANT USAGE ON SCHEMA storage TO "${role}";
    GRANT EXECUTE ON FUNCTION storage.allowed_scope() TO "${role}";
    GRANT SELECT ON storage.search,storage.locations,storage.coverage${extra} TO "${role}"`)
  if (profile==='reader') {
    const result = await db.query(`SELECT 1 FROM pg_roles r JOIN storage.audience a
      ON a.reader=r.oid AND a.role_name=r.rolname WHERE r.rolname=$1 AND a.scope=$2
      AND has_schema_privilege(r.oid,'storage','USAGE')
      AND has_function_privilege(r.oid,'storage.allowed_scope()','EXECUTE')
      AND has_table_privilege(r.oid,'storage.search','SELECT')
      AND has_table_privilege(r.oid,'storage.locations','SELECT')
      AND has_table_privilege(r.oid,'storage.coverage','SELECT')
      AND NOT has_any_column_privilege(r.oid,'storage.policy','SELECT')`,[role,scope])
    if (result.rowCount!==1) throw Error('catalog reader grant mismatch')
  }
  return {granted:true}
})

export async function importBatch(db:Client,input:unknown,access:Access) {
  const b = parseBatch(input), r = b.root
  if (access.write !== true || !access.roots.some(x => JSON.stringify(rootSchema.parse(x)) === JSON.stringify(r)) ||
      (access.verify !== true && b.observations.some(o=>o.verification))) throw Error('unauthorized import')
  const fingerprint = createHash('sha256').update(JSON.stringify(b)).digest('hex')
  return transaction(db,async()=>{
    const {rows} = await db.query(`INSERT INTO storage.root(provider,account,root_id,scope,zone,tier,purpose)
      VALUES ($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT(provider,account,root_id,scope) DO UPDATE SET zone=excluded.zone
      WHERE (root.zone,root.tier,root.purpose)=(excluded.zone,excluded.tier,excluded.purpose)
      RETURNING rid`,[r.provider,r.account,r.rootId,r.scope,r.zone,r.tier,r.purpose])
    if (!rows.length) throw Error('root policy changed')
    const rid=rows[0].rid
    const prior = await db.query('SELECT fingerprint FROM storage.scan WHERE rid=$1 AND batch_id=$2',[rid,b.batchId])
    if (prior.rowCount) {
      if (prior.rows[0].fingerprint !== fingerprint) throw Error('batch conflict')
      return {status:'replayed',count:0} as const
    }
    const stale = await db.query(`SELECT 1 FROM storage.scan WHERE rid=$1
      AND (sequence >= $2 OR observed_at > $3) LIMIT 1`,[rid,b.sequence,b.observedAt])
    if (stale.rowCount) return {status:'stale',count:0} as const
    await db.query('INSERT INTO storage.scan VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [rid,b.sequence,b.batchId,fingerprint,b.observedAt,b.coverage,b.reason])
    await db.query(`CREATE TEMP TABLE incoming ON COMMIT DROP AS
      SELECT j AS detail,j->>'assetId' AS aid,j->>'versionId' AS vid,j->>'objectId' AS oid,
        j->>'generation' AS gen,j->>'path' AS path,(j->>'bytes')::bigint AS bytes,
        j->'verification' AS proof,$2::bigint AS epoch
      FROM jsonb_array_elements($1::jsonb) j`,[JSON.stringify(b.observations),b.sequence])
    await db.query(`INSERT INTO storage.asset SELECT DISTINCT $1::text,aid,detail->>'type' FROM pg_temp.incoming
      ON CONFLICT DO NOTHING`,[r.scope])
    await db.query(`INSERT INTO storage.version SELECT DISTINCT $1::text,aid,vid,detail->'members' FROM pg_temp.incoming
      ON CONFLICT DO NOTHING`,[r.scope])
    const mismatch = await db.query(`SELECT 1 FROM pg_temp.incoming i JOIN storage.asset a
      ON a.scope=$1 AND a.asset_id=i.aid JOIN storage.version v USING(scope,asset_id)
      WHERE v.version_id=i.vid AND (a.type<>i.detail->>'type' OR v.members IS DISTINCT FROM i.detail->'members') LIMIT 1`,[r.scope])
    if (mismatch.rowCount) throw Error('immutable version conflict')
    // A rename preserves proof only with continuous object, generation, version and length.
    await db.query(`UPDATE pg_temp.incoming i SET epoch=e.epoch FROM storage.entry e
      WHERE e.rid=$1 AND e.active AND (e.object_id,e.generation,e.asset_id,e.version_id,e.bytes,e.detail->>'kind')
        =(i.oid,i.gen,i.aid,i.vid,i.bytes,i.detail->>'kind')`,[rid])
    // Never let a proof from before an identity break validate the replacement.
    const obsolete = await db.query(`SELECT 1 FROM pg_temp.incoming i WHERE proof IS NOT NULL AND epoch=$2
      AND EXISTS (SELECT 1 FROM storage.scan WHERE rid=$1 AND sequence<$2
        AND observed_at > (i.proof->>'checkedAt')::timestamptz) LIMIT 1`,[rid,b.sequence])
    if (obsolete.rowCount) throw Error('proof predates identity')
    await db.query(`UPDATE storage.entry e SET active=false WHERE rid=$1 AND active AND
      ($2 OR object_id IN (SELECT oid FROM pg_temp.incoming) OR path IN (SELECT path FROM pg_temp.incoming))`,
      [rid,b.coverage==='complete'])
    await db.query(`INSERT INTO storage.entry(rid,sequence,object_id,path,generation,asset_id,version_id,bytes,detail,epoch,namespace)
      SELECT $1,$2,oid,path,gen,aid,vid,bytes,detail-'verification',epoch,$3 FROM pg_temp.incoming`,[rid,b.sequence,r.scope])
    await db.query(`INSERT INTO storage.evidence
      SELECT $1,$2,oid,epoch,(proof->>'checkedAt')::timestamptz,(proof->>'expiresAt')::timestamptz,
        proof->>'result',proof->>'expected',proof->>'actual',proof->'memberChecks' FROM pg_temp.incoming WHERE proof IS NOT NULL`,[rid,b.sequence])
    for (const statement of refresh) await db.query(statement,[rid])
    await db.query(refreshParents,[rid])
    return {status:'imported',count:b.observations.length} as const
  })
}
