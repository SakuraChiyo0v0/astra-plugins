// 所有邮件内容和验证码均为合成测试样本。
import assert from 'node:assert/strict'
import test from 'node:test'
import { extractCode, oneLine } from '../../../plugins/mail/code.ts'
import { decodeQuotedPrintable, decodeWords, extractText, parseHeaders, readHeaders } from '../../../plugins/mail/mime.ts'
import { guessHost, maskSecret } from '../../../plugins/mail/store.ts'

test('mail: 6 位验证码', () => {
  assert.equal(extractCode('验证码', '您的验证码：\n123456\n请勿转告他人。'), '123456')
})

test('mail: 5 位验证码', () => {
  assert.equal(extractCode('登录', '验证码 12345，五分钟后失效'), '12345')
})

test('mail: 字母数字混合码', () => {
  assert.equal(extractCode('Steam 客服支援碼', 'Steam 客服支援碼：ABC12'), 'ABC12')
})

test('mail: 订单号不会被当成验证码', () => {
  assert.equal(extractCode('账单', '订单号 123456789012345 已发货'), '')
  assert.equal(extractCode('物流', '运单 987654321012，预计明天送达'), '')
})

test('mail: 促销与告警中的数字不应匹配', () => {
  assert.equal(extractCode('A game is on sale', '20% off! <https://example.invalid/app/123456/>'), '')
  assert.equal(extractCode('[demo/sample] Run failed: image - main (abc123)', 'Started: 02:25:28 UTC'), '')
  assert.equal(extractCode('网页性能下降', '故障开始时间 123456'), '')
})

test('mail: 英文 one-time code', () => {
  assert.equal(extractCode('Your VRChat Code is 123456', "Here's your one-time code: 123456"), '123456')
})

test('mail: 中文激活码', () => {
  assert.equal(extractCode('注册激活', '请将下列6位数字激活码输入到激活页面。\n123456'), '123456')
})

test('mail: 编码字解码', () => {
  assert.equal(decodeWords('=?UTF-8?B?6aqM6K+B56CB?='), '验证码')
  assert.equal(decodeWords('=?GBK?B?0enWpMLr?='), '验证码')
  assert.equal(decodeWords('Steam 客服支援碼'), 'Steam 客服支援碼')
})

test('mail: quoted-printable 解码', () => {
  assert.equal(decodeQuotedPrintable('=E9=AA=8C=E8=AF=81=E7=A0=81'), '验证码')
  assert.equal(decodeQuotedPrintable('abc=\r\ndef'), 'abcdef')
})

test('mail: 头部折行与大小写', () => {
  const headers = parseHeaders('Subject: hello\r\n world\r\nFrom: a@b.c\r\nX-Foo: 1')
  assert.equal(headers.subject, 'hello world')
  assert.equal(headers.from, 'a@b.c')
})

test('mail: multipart 优先取 text/plain', () => {
  const raw = Buffer.from(
    [
      'Content-Type: multipart/alternative; boundary="B"',
      '',
      '--B',
      'Content-Type: text/plain; charset=utf-8',
      '',
      '验证码 123456',
      '--B',
      'Content-Type: text/html; charset=utf-8',
      '',
      '<p>验证码 <b>999999</b></p>',
      '--B--',
      '',
    ].join('\r\n'),
    'utf8',
  )
  assert.match(extractText(raw), /123456/)
  assert.doesNotMatch(extractText(raw), /999999/)
})

test('mail: base64 正文解码', () => {
  const body = Buffer.from('验证码 654321', 'utf8').toString('base64')
  const raw = Buffer.from(
    ['Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', body].join('\r\n'),
    'utf8',
  )
  assert.match(extractText(raw), /654321/)
  assert.equal(readHeaders(raw).subject, undefined)
})

test('mail: 摘要压成一行', () => {
  assert.equal(oneLine('a\n\n b\t c', 10), 'a b c')
})

test('mail: 授权码脱敏', () => {
  assert.equal(maskSecret('abcdefghijkl'), 'abcd…kl')
  assert.equal(maskSecret('short'), '***')
})

test('mail: 按域名认 IMAP 主机', () => {
  assert.equal(guessHost('123@qq.com'), 'imap.qq.com')
  assert.equal(guessHost('a@163.com'), 'imap.163.com')
  assert.equal(guessHost('a@gmail.com'), 'imap.gmail.com')
  assert.throws(() => guessHost('a@example.org'), /认不出/)
})
