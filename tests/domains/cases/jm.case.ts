import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseJmTarget } from '../../../plugins/jm/target.ts'
import { searchMainTag } from '../../../plugins/jm/client.ts'
import { filenameStemOf, scrambleSliceCount, slicePlan } from '../../../plugins/jm/scramble.ts'

test('searchMainTag：范围对应上游 main_tag', () => {
  assert.equal(searchMainTag('site'), '0')
  assert.equal(searchMainTag('work'), '1')
  assert.equal(searchMainTag('author'), '2')
  assert.equal(searchMainTag('tag'), '3')
  assert.equal(searchMainTag('actor'), '4')
  assert.throws(() => searchMainTag('title'), /scope/)
})

test('parseJmTarget：数字 / JM / 链接', () => {
  assert.deepEqual(parseJmTarget('123456'), { kind: 'album', id: '123456' })
  assert.deepEqual(parseJmTarget('JM123456'), { kind: 'album', id: '123456' })
  assert.deepEqual(parseJmTarget('jm999'), { kind: 'album', id: '999' })
  assert.deepEqual(parseJmTarget('https://example.com/album/441923'), { kind: 'album', id: '441923' })
  assert.deepEqual(parseJmTarget('https://example.com/photo/413446/?x=1'), { kind: 'photo', id: '413446' })
  assert.throws(() => parseJmTarget('hello'), /认不出/)
})


test('scrambleSliceCount：阈值与公式', () => {
  assert.equal(scrambleSliceCount(220980, 100, '00001'), 0)
  assert.equal(scrambleSliceCount(220980, 220980, '00001'), 10)
  assert.equal(scrambleSliceCount(220980, 268850, '00001'), scrambleSliceCount(220980, 268850, '00001'))
  const n = scrambleSliceCount(220980, 500000, '01111')
  assert.ok(n >= 2 && n <= 20)
  assert.equal(n % 2, 0)
})

test('filenameStemOf / slicePlan', () => {
  assert.equal(filenameStemOf('00047.webp'), '00047')
  assert.equal(filenameStemOf('path/01111.jpg?v=1'), '01111')
  const plan = slicePlan(100, 10)
  assert.equal(plan.length, 10)
  assert.equal(plan.reduce((s, p) => s + p.h, 0), 100)
})
