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
    { cwd, encoding: 'utf8', windowsHide: true, timeout: 30000 },
  )
  const create = (...args: string[]) => run('create-plugin', ...args)
  return { cwd, run, create }
}

test('新插件一次生成完整文件集，在没有宿主的目录中可独立打包', t => {
  const { cwd, run, create } = project(t)
  const result = create('hello-world')
  assert.equal(result.status, 0, result.stderr)
  assert.equal(JSON.parse(result.stdout).data.id, 'hello-world')
  const folder = join(cwd, 'plugins/hello-world')
  assert.deepEqual(readdirSync(folder).sort(), ['CHANGELOG.md', 'plugin.json', 'plugin.ts', 'release.json'])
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
