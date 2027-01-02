import { localTarget } from '../target.ts'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import pg from 'pg'
import { grantScope, importBatch, migrate, parseBatch, type Batch, type Observation, type Root } from './index.ts'

const root:Root = {provider:'store',account:'a',scope:'test',rootId:randomUUID(),tier:'nas',purpose:'backup',zone:'nas'}
const digest = 'a'.repeat(64)
const file:Observation = {
  objectId:'009007199254740993',path:'a.bin',assetId:root.rootId,versionId:'1',type:'model',
  title:'模型 Ｔｅｓｔ ﾃｽﾄ',kind:'file',bytes:'0',generation:'1',tags:['model'],
  refs:[{system:'demo',id:'001'}],
  dependencies:['material','texture'].map(assetId=>({assetId,required:true,relation:'needs'})),
  members:[{path:'a',required:true,sha256:digest}],
  verification:{result:'restored',expected:digest,actual:digest,memberChecks:[{path:'a',actual:digest}],
    checkedAt:'2025-02-01T00:00:00Z',expiresAt:'2099-01-01T00:00:00Z'}
}
function scan(sequence:number,observations:Observation[]=[file],r=root,coverage:Batch['coverage']='complete'):Batch {
  return {schema:'observation/v1',sequence,root:r,batchId:String(sequence),
    observedAt:'2025-04-01T00:00:00Z',coverage,observations}
}
test('closed schema and identity validation',()=>{
  assert.throws(()=>parseBatch(scan(1,[file,file])))
  for (const change of [{bytes:-1},{bytes:'9223372036854775808'},{path:'../x'},{objectId:1},
    {verification:{...file.verification,memberChecks:[]}},{url:'invalid'},{kind:'directory'},{members:[]},{generation:undefined}])
    assert.throws(()=>parseBatch(scan(1,[{...file,...change} as Observation])))
  for (const path of ['/a','d:/a','D:a','x/../a','https://example.invalid','file:/a','x\\a','x/\x7f'])
    assert.throws(()=>parseBatch(scan(1,[{...file,path}])))
  const posix='dir/series: part'
  assert.equal(parseBatch(scan(1,[{...file,path:posix}])).observations[0]?.path,posix)
  assert.equal(parseBatch(scan(1)).observations[0]?.bytes,'0')
})

test('PG16 isolated catalog', {skip:process.env.STORAGE_PG_TEST!=='1'},async t=>{
  localTarget('test', process.env.PGDATABASE)
  const db = new pg.Client()
  await db.connect()
  t.after(()=>db.end())
  const one = async(sql:string,params:unknown[]=[]) => (await db.query(sql,params)).rows[0]
  const who = await one("select current_database() db,current_user u,current_setting('server_version_num')::int v")
  assert.equal(who.db,process.env.PGDATABASE)
  assert.equal(Math.floor(who.v/10000),16)
  const role=who.u+'_read'
  await migrate(db)
  await migrate(db)
  await grantScope(db,role,root.scope)
  await assert.rejects(grantScope(db,role,'other'))
  const reader = new pg.Client({user:role,connectionTimeoutMillis:5000})
  t.after(()=>reader.end())
  const passfile=process.env.PGPASSFILE
  assert.ok(passfile && process.env.STORAGE_READER_PASSFILE)
  process.env.PGPASSFILE=process.env.STORAGE_READER_PASSFILE
  try { await reader.connect() } finally { process.env.PGPASSFILE=passfile }
  const read = async(sql:string)=>(await reader.query(sql,[file.assetId])).rows
  const locations = ()=>read('select * from only storage.locations where asset_id=$1')
  const hidden={...root,scope:'hidden'}
  const alias={...root,rootId:root.rootId+'-alias'}
  const cold={...root,account:'b',zone:'other',purpose:'cold' as const}
  const access={roots:[root,alias,cold,hidden],write:true,verify:true}
  const put = (b:Batch)=>importBatch(db,b,access)
  await assert.rejects(importBatch(db,scan(1),{...access,verify:false}))
  await assert.rejects(importBatch(db,scan(1),{...access,roots:[]}))
  assert.equal((await put(scan(1))).status,'imported')
  assert.equal((await put(scan(1))).status,'replayed')
  await assert.rejects(put(scan(1,[])))
  await put(scan(3))
  assert.equal((await put(scan(2))).status,'stale')
  assert.equal((await one('select count(*) n from storage.version where asset_id=$1',[file.assetId])).n,'1')
  await put(scan(1,[{...file,title:'hidden',type:'unrelated'}],hidden))
  assert.equal((await locations()).length,1)
  assert.equal((await locations())[0].dependencies.length,2)
  assert.equal((await read("select title from only storage.search join only storage.locations using(scope,version_key) where term='模型' and asset_id=$1")).length,1)
  assert.equal((await read("select title from only storage.search join only storage.locations using(scope,version_key) where term='hi' and asset_id=$1")).length,0)
  for (const term of ['ＴＥ','Te','テス','ﾃｽ']) {
    const result = await reader.query(`select distinct title from only storage.search
      join only storage.locations using(scope,version_key) where term=$1 and asset_id=$2`,
      [term.normalize('NFKC').toLowerCase(),file.assetId])
    assert.deepEqual(result.rows,[{title:file.title}])
  }
  const page = async (cursor:string) => (await reader.query(`
    select distinct version_key as row_id,title,asset_id,version_id,type,tags,refs
    from only storage.search join only storage.locations using(scope,version_key)
    where term=$1 and asset_id=$2 and version_key<$3 order by row_id desc limit 1`,
    ['模型',file.assetId,cursor])).rows
  const firstPage = await page('9223372036854775807')
  assert.equal(firstPage[0].title,file.title)
  assert.equal((await page(firstPage[0].row_id)).length,0)
  assert.equal((await locations())[0].bytes,'0')
  await assert.rejects(reader.query('select * from storage.entry'))
  await assert.rejects(reader.query('delete from storage.locations'))
  await assert.rejects(put(scan(1,[{...file,type:'other'}],alias)))
  await assert.rejects(put(scan(1,[{...file,verification:undefined,members:[]}],alias)))
  await put(scan(1,[file],alias))
  await put(scan(1,[file],cold))
  const zones = async()=> (await read('select verified_zones from storage.policy where asset_id=$1'))[0].verified_zones
  assert.deepEqual(await zones(),['nas'])
  const newer=await page('9223372036854775807')
  assert.ok((await page(newer[0].row_id))[0]?.row_id)
  assert.equal((await one('select count(*) n from storage.version where scope=$1 and asset_id=$2',[root.scope,file.assetId])).n,'1')
  const cloud:Root={...root,tier:'cloud',provider:'cloud',zone:'cloud'}
  access.roots.push(cloud)
  await put(scan(1,[file],cloud))
  assert.deepEqual(await zones(),['cloud','nas'])
  await put(scan(2,[],cloud))
  await put(scan(2,[],alias,'failed'))
  const bad={...file,verification:undefined,members:[{path:'changed',required:true}]}
  await assert.rejects(put(scan(4,[bad])))
  assert.equal((await locations()).find(l=>l.root_id===root.rootId && l.account===root.account && l.provider===root.provider).verified,true)
  const failed={...file,verification:{...file.verification!,checkedAt:'2025-03-01T00:00:00Z',result:'failed' as const}}
  await put(scan(4,[failed]))
  await put(scan(5,[file]))
  assert.deepEqual(await zones(),[])
  const book:Observation={assetId:file.assetId,versionId:'2',objectId:'replacement',kind:'file',
    path:file.path,title:'模型 Test',type:file.type}
  const source:Observation={...book,type:'book',assetId:'book',kind:'source',objectId:'book',path:'book'}
  const markers = (['source','accepted','directory'] as const).map(kind=>({...source,kind,path:kind,objectId:kind}))
  await put(scan(6,[book,...markers],root,'partial'))
  const nonfiles=await db.query('select verified from storage.locations where root_key=(select rid from storage.root where scope=$1 and root_id=$2 and account=$4 and provider=$5) and kind<>$3',[root.scope,root.rootId,'file',root.account,root.provider])
  assert.deepEqual(nonfiles.rows.map(l=>l.verified),[false,false,false])
  const latest = (await locations()).find(l=>l.root_id===root.rootId && l.account===root.account && l.provider===root.provider)
  assert.equal(latest.version_id,'2')
  assert.equal(latest.bytes,null)
  assert.equal(latest.dependencies,null)
  assert.equal(latest.manifest_key,null)
  assert.match((await locations()).find(l=>l.root_id===alias.rootId).manifest_key,/^[0-9a-f]{64}$/)
  assert.equal(latest.verified,false)
  await put(scan(7,[],root,'partial'))
  assert.equal((await locations()).length,3)
  await put(scan(8,[]))
  assert.equal((await locations()).length,2)
  await assert.rejects(put(scan(9,[file])))
  const expired={...file,verification:{...file.verification!,checkedAt:'2025-04-01T00:00:00Z',expiresAt:'2025-04-02T00:00:00Z'}}
  await put(scan(9,[expired]))
  assert.deepEqual(await zones(),[])
})

test('synthetic inventory rescan', {skip:process.env.STORAGE_PG_TEST!=='1' ||
    process.env.STORAGE_BULK_TEST!=='1'},async t=>{
  localTarget('test', process.env.PGDATABASE)
  const db = new pg.Client()
  await db.connect()
  t.after(()=>db.end())
  const sample={...root,rootId:randomUUID(),scope:'load'}
  const rows:Observation[]=Array.from({length:3200},(_,i)=>({
    kind:i<1000?'directory':'file',objectId:String(i),path:'folder/'+i,assetId:sample.rootId+i,
    type:'document',versionId:'1',title:'合成文档 カタログ Sample '+i,tags:['sample'],
    refs:[{system:'demo',id:String(i)}], dependencies:[]
  }))
  const access={roots:[sample],write:true}
  for (const n of [1,2]) {
    const start = performance.now()
    assert.equal((await importBatch(db,scan(n,rows,sample),access)).count,rows.length)
    t.diagnostic('batch '+n+' elapsed ms '+Math.round(performance.now()-start))
  }
  const result=await db.query(`select count(*) n from storage.locations l join storage.version v
    using(scope,asset_id,version_id) where root_id=$1 and dependencies='[]'::jsonb`,[sample.rootId])
  assert.equal(result.rows[0].n,'3200')
})
