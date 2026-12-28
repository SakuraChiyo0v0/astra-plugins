import { test } from 'node:test'
import assert from 'node:assert/strict'

import { parseShareUrl } from '../../../plugins/quark/api.ts'
import { normalizeCookieInput } from '../../../plugins/quark/auth.ts'
import { classifyDir } from '../../../plugins/quark/fs.ts'
import { quarkCommands } from '../../../plugins/quark/commands.ts'

test('分享链接解析：带 # 的网页链接', () => {
  assert.deepEqual(parseShareUrl('https://pan.quark.cn/s/aabbccddeeff#/list/share'), {
    pwdId: 'aabbccddeeff',
    passcode: '',
  })
})

test('分享链接解析：带查询参数与提取码', () => {
  assert.deepEqual(parseShareUrl('https://pan.quark.cn/s/abc123?pwd=test'), {
    pwdId: 'abc123',
    passcode: 'test',
  })
})

test('分享链接解析：裸 id 直接用', () => {
  assert.deepEqual(parseShareUrl('aabbccddeeff'), { pwdId: 'aabbccddeeff', passcode: '' })
})

test('分享链接解析：乱七八糟的输入要报错，而不是猜', () => {
  assert.throws(() => parseShareUrl('   '), /看不懂/)
})

test('cookie 归一化：去掉 Cookie: 前缀并压缩空白', () => {
  assert.equal(normalizeCookieInput('Cookie:  a=1;   b=2 ;'), 'a=1; b=2 ;')
  assert.equal(normalizeCookieInput('a=1; b=2'), 'a=1; b=2')
})


test('命令清单：ls / get / cookie / doctor 都在', () => {
  assert.deepEqual(
    quarkCommands.map((c) => c.name),
    [
      'quark ls', 'quark get', 'quark tree', 'quark mkdir', 'quark mv', 'quark rm',
      'quark du', 'quark find', 'quark dup', 'quark clean', 'quark tidy',
      'quark plan', 'quark apply', 'quark cookie', 'quark doctor',
    ],
  )
})


test('目录归类：关键词命中 + 分类目录自身不再归类', () => {
  assert.equal(classifyDir('Qwen3-TTS'), 'AI模型')
  assert.equal(classifyDir('新海诚全系列'), '影视')
  assert.equal(classifyDir('Paradox Interactive'), '游戏')
  assert.equal(classifyDir('Adobe全家桶'), '软件')
  assert.equal(classifyDir('高品质材质贴图库'), '素材')
  assert.equal(classifyDir('绝版古籍电子书合集'), '文档')
  // 分类目录自身必须返回 null，否则会「移动到自身」
  assert.equal(classifyDir('软件'), null)
  assert.equal(classifyDir('AI模型'), null)
  assert.equal(classifyDir('rt'), null)
})
