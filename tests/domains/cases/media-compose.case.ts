import { test } from 'node:test'
import assert from 'node:assert/strict'
import { positionExpr } from '../../../plugins/media/compose.ts'

test('水印位置：用 text_w/text_h 而不是 w/h', async () => {
  assert.equal(positionExpr('top-left'), '20:20')
  assert.equal(positionExpr('top-right'), 'W-text_w-20:20')
  assert.equal(positionExpr('bottom-left'), '20:H-text_h-20')
  assert.equal(positionExpr('bottom-right'), 'W-text_w-20:H-text_h-20')
  // 关键断言：绝不能出现裸的 W-w（那等于 -margin，水印会被推出画面）
  for (const pos of ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const) {
    assert.doesNotMatch(positionExpr(pos), /W-w-|H-h-/, `${pos} 用了会算成负数的 w/h`)
  }
})

test('水印位置：边距可调', async () => {
  assert.equal(positionExpr('bottom-right', 50), 'W-text_w-50:H-text_h-50')
})
