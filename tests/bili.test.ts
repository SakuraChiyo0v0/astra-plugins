import test from 'node:test'
import assert from 'node:assert/strict'
import bili from '../plugins/bili/plugin.ts'
import media from '../plugins/bili-media/plugin.ts'
import { compile } from '../scripts/build.mjs'

test('Bilibili 只导出公开命令，_worker 由宿主保留', async () => {
  assert.equal(bili.descriptors.length, 44)
  assert.ok(bili.descriptors.every((c) => c.id === 'bili' && !c.path.some((p) => p.startsWith('_'))))
  assert.equal(typeof bili.worker, 'function')
  assert.deepEqual(media.descriptors, [])
  assert.deepEqual((await compile('bili')).ref.dependencies, { 'bili-media': '^1.0.0' })
})
test('库解析分 P、去重、越界提示和画质映射', () => {
  const { parsePageSelection, qualityName } = media.library
  assert.deepEqual(parsePageSelection('3-1,2,8', 3), { indexes: [0, 1, 2], outOfRange: [8] })
  assert.throws(() => parsePageSelection('1-999999999999999999'))
  assert.equal(qualityName(80), '1080P')
})
