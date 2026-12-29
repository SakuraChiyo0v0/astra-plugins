import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test, { type TestContext } from 'node:test'

function project(t: TestContext) {
  const root = realpathSync(tmpdir())
  const cwd = mkdtempSync(join(root, 'astra-new-plugin-'))
  t.after(() => {
    assert.equal(dirname(realpathSync(cwd)), root)
    rmSync(cwd, { recursive: true, maxRetries: 3 })
  })
  cpSync('sdk', join(cwd, 'sdk'), { recursive: true })
  mkdirSync(join(cwd, 'plugins'))
  mkdirSync(join(cwd, 'registry'))
  cpSync('registry/stable-presets.json', join(cwd, 'registry/stable-presets.json'))
  const run = (file: string, ...args: string[]) => spawnSync(
    process.execPath, [resolve('scripts', file + '.mjs'), ...args],
    { cwd, encoding: 'utf8', windowsHide: true, timeout: 30000,
      env:{...process.env,ASTRA_DEV_TEST_SENTINEL:'fixture-only'} },
  )
  const create = (...args: string[]) => run('create-plugin', ...args)
  return { cwd, run, create }
}

test('直接调试读取同名夹具，允许覆盖参数，拒绝越界和不存在的夹具', t=>{
  const {cwd,run}=project(t)
  cpSync('plugins/vrcx',join(cwd,'plugins/vrcx'),{recursive:true})
  const dev=(...args:string[])=>JSON.parse(run('dev','run','vrcx',...args).stdout)
  const query=dev('session')
  assert.equal(query.ok,true,JSON.stringify(query.error))
  assert.equal(query.data.mock,true)
  assert.equal(query.data.fixture,'session')
  assert.equal(query.data.result.elapsedMs,17*60000)
  assert.equal(query.data.result.inWorldMs,15*60000)
  assert.equal(dev('--fixture','session','session','--gap','1').data.result.elapsedMs,5*60000)
  assert.match(dev('--fixture','../plugin','session').error.message,/夹具名无效/)
  assert.match(dev('--fixture','missing','session').error.message,/找不到测试夹具/)
})

test('模拟进程不继承宿主环境，缺少 HTTP 响应时明确失败', t=>{
  const {cwd,run,create}=project(t)
  assert.equal(create('demo').status,0)
  const file=join(cwd,'plugins/demo/plugin.ts')
  const manifest=join(cwd,'plugins/demo/plugin.json')
  const source=readFileSync(file,'utf8')
  const dev=()=>JSON.parse(run('dev','run','demo').stdout)
  writeFileSync(file,source.replace("'hello ' + principal.kind","process.env.ASTRA_DEV_TEST_SENTINEL ?? 'isolated'"))
  assert.equal(dev().data.result.greeting,'isolated')
  writeFileSync(manifest,JSON.stringify({...JSON.parse(readFileSync(manifest,'utf8')),capabilities:['http']}))
  writeFileSync(file,source.replace('{ principal }','{ services }').replace("'hello ' + principal.kind",
    "await services.http.getJson('https://example.invalid')"))
  assert.match(dev().error.message,/缺少模拟响应/)
  const fixtures=join(cwd,'plugins/demo/fixtures')
  mkdirSync(fixtures)
  writeFileSync(join(fixtures,'default.json'),JSON.stringify({http:{'https://example.invalid':'mock'}}))
  assert.equal(dev().data.result.greeting,'mock')
})

test('新插件一次生成完整文件集，在没有宿主的目录中可独立打包', t => {
  const { cwd, run, create } = project(t)
  assert.equal(JSON.parse(run('dev','run','../bad').stdout).ok,false)
  const result = create('hello-world')
  assert.equal(result.status, 0, result.stderr)
  assert.equal(JSON.parse(result.stdout).data.id, 'hello-world')
  const folder = join(cwd, 'plugins/hello-world')
  const manifest=JSON.parse(readFileSync(join(folder,'plugin.json'),'utf8'))
  assert.equal(manifest.assistant,undefined)
  assert.equal(manifest.requires.astra,'>=2.4.0 <3')
  assert.deepEqual(readdirSync(folder).sort(), ['CHANGELOG.md', 'plugin.json', 'plugin.ts', 'release.json'])
  const dev = run('dev','run','hello-world')
  assert.equal(dev.status,0,dev.stdout)
  assert.deepEqual(JSON.parse(dev.stdout).data.result,{greeting:'hello owner'})
  assert.equal(JSON.parse(run('dev','run','hello-world','extra').stdout).ok,false)
  assert.equal(JSON.parse(run('dev','test','hello-world').stdout).data.compiled,true)
  assert.equal(readdirSync(cwd).includes('.artifacts'),false)
  const packed = run('pack-local', '.artifacts/out', 'hello-world')
  assert.equal(packed.status, 0, packed.stderr)
  const indexFile = join(cwd, '.artifacts/out/index.json')
  const index = JSON.parse(readFileSync(indexFile, 'utf8'))
  assert.deepEqual(index.packages.map((p: { id: string }) => p.id), ['hello-world'])
  assert.notEqual(run('pack-local', '.artifacts/out', 'hello-world').status, 0)
  assert.deepEqual(JSON.parse(readFileSync(indexFile, 'utf8')), index)
  assert.equal(readFileSync(join(cwd, 'plugins/hello-world/plugin.ts'), 'utf8').includes('astra hello-world'), true)
  assert.deepEqual(readdirSync(join(cwd, 'registry')), ['stable-presets.json'])
})

test('新插件可声明助手用途，打包前核对命令、敏感选项和最低宿主版本', t=>{
  const {cwd,create,run}=project(t)
  assert.equal(create('bad-class','--assistant','admin').status,1)
  for(const id of ['weather','api-key','test-token']) {
    assert.equal(create(id,'--assistant','public').status,1)
    assert.ok(!readdirSync(join(cwd,'plugins')).includes(id))
  }
  assert.deepEqual(JSON.parse(create('fieldnote','--assistant','public').stdout).data.assistant,{public:['fieldnote']})
  const file=join(cwd,'plugins/fieldnote/plugin.json')
  const manifest=JSON.parse(readFileSync(file,'utf8'))
  assert.deepEqual(manifest.assistant,{public:['fieldnote']})
  assert.equal(manifest.requires.astra,'>=2.4.0 <3')
  const check=()=>JSON.parse(run('dev','test','fieldnote').stdout)
  assert.deepEqual(check().data.assistant,manifest.assistant)
  assert.deepEqual(JSON.parse(run('dev','run','fieldnote').stdout).data.assistant,manifest.assistant)
  for(const change of [{assistant:{public:['other lookup']}},{assistant:{personal:['fieldnote'],execute:['fieldnote']}},
      {assistant:{}},{assistant:{unknown:['fieldnote']}},{requires:{astra:'>=2',node:'>=24'}},{state:true}]) {
    writeFileSync(file,JSON.stringify({...manifest,...change}))
    assert.equal(check().ok,false)
  }
  writeFileSync(file,JSON.stringify(manifest))
  const entry=join(cwd,'plugins/fieldnote/plugin.ts')
  const source=readFileSync(entry,'utf8')
  for(const key of ['download','access-token','password']){
    writeFileSync(entry,source.replace('maxArgs: 0', "maxArgs: 0, options:{'"+key+"':{type:'boolean',description:'选项'}}"))
    assert.equal(check().ok,false)
  }
})

test('缺少参数、多余参数、非法路径、保留命令、已有目录及漂移的模板均不写入', t => {
  const { cwd, create } = project(t)
  const dir = join(cwd, 'plugins')
  mkdirSync(join(dir, 'existing'))
  const marker = join(dir, 'existing/plugin.ts')
  writeFileSync(marker, '原有内容')
  for (const args of [[], ['test', 'extra'], ['../bad'], ['nul'], ['plugin'], ['bili-ext'], ['existing']]) {
    const result = create(...args)
    assert.equal(result.status, 1)
    assert.equal(JSON.parse(result.stdout).ok, false)
  }
  writeFileSync(join(cwd, 'sdk/template/plugin.ts'), 'changed')
  const drift = create('custom-test')
  assert.equal(drift.status, 1)
  assert.equal(JSON.parse(drift.stdout).ok, false)
  assert.equal(readFileSync(marker, 'utf8'), '原有内容')
  assert.deepEqual(readdirSync(dir), ['existing'])
  assert.deepEqual(readdirSync(join(dir, 'existing')), ['plugin.ts'])
})
