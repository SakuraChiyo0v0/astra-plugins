import { test } from 'node:test'
import assert from 'node:assert/strict'

import { cookieDigest, pageUrls, type IllustDetail } from '../../../plugins/pixiv/api.ts'
import { pixivCommands } from '../../../plugins/pixiv/commands.ts'

function detail(over: Partial<IllustDetail> = {}): IllustDetail {
  return {
    id: '123456789',
    title: 'テスト',
    userId: '42',
    userName: 'painter',
    pageCount: 1,
    xRestrict: 0,
    sl: 2,
    aiType: 1,
    illustType: 0,
    width: 1000,
    height: 1400,
    tags: ['tag'],
    urls: {
      original: 'https://i.pximg.net/img-original/img/2026/01/01/00/00/00/123456789_p0.jpg',
      regular: 'https://i.pximg.net/img-master/img/2026/01/01/00/00/00/123456789_p0_master1200.jpg',
      small: 'https://i.pximg.net/c/540x540_70/img-master/img/2026/01/01/00/00/00/123456789_p0_square1200.jpg',
    },
    ...over,
  }
}

test('单页作品：页号不参与替换，扩展名按原图取', async () => {
  const pages = pageUrls(detail())
  assert.equal(pages.length, 1)
  assert.equal(pages[0]!.page, 0)
  assert.equal(pages[0]!.ext, 'jpg')
  assert.match(pages[0]!.original, /_p0\.jpg$/)
})

test('多页作品：每一页都换成自己的页号，regular 同步换', async () => {
  const pages = pageUrls(detail({ pageCount: 3 }))
  assert.equal(pages.length, 3)
  assert.deepEqual(pages.map((p) => p.page), [0, 1, 2])
  assert.match(pages[2]!.original, /123456789_p2\.jpg$/)
  assert.match(pages[2]!.regular, /123456789_p2_master1200\.jpg$/)
  // 不能把 _master1200 也当成页号替换掉
  assert.ok(!pages[1]!.regular.includes('_p1_master1200_p'))
})

test('png 原图保留扩展名', async () => {
  const d = detail({
    urls: {
      original: 'https://i.pximg.net/img-original/img/x/1_p0.png',
      regular: 'https://i.pximg.net/img-master/img/x/1_p0_master1200.jpg',
      small: 'https://i.pximg.net/c/x.jpg',
    },
  })
  assert.equal(pageUrls(d)[0]!.ext, 'png')
})

test('cookie 只回显「有没有」，不回显值', async () => {
  assert.deepEqual(cookieDigest(''), { has: false, keys: 0 })
  const digest = cookieDigest('PHPSESSID=secret-value; device_token=abc')
  assert.deepEqual(digest, { has: true, keys: 2 })
  assert.ok(!JSON.stringify(digest).includes('secret-value'))
})

test('命令都登记上了，且名字以 pixiv 开头', async () => {
  const names = pixivCommands.map((c) => c.name)
  assert.deepEqual(names, [
    'pixiv info',
    'pixiv rank',
    'pixiv top',
    'pixiv user',
    'pixiv search',
    'pixiv pull',
    'pixiv sub add',
    'pixiv sub remove',
    'pixiv sub list',
    'pixiv sub run',
    'pixiv cookie set',
    'pixiv cookie show',
    'pixiv cookie check',
    'pixiv cookie clear',
  ])
  for (const c of pixivCommands) {
    assert.ok(c.summary.length > 0, `${c.name} 缺 summary`)
    assert.ok(c.usage.startsWith('astra '), `${c.name} 的 usage 要以 astra 开头`)
  }
})
