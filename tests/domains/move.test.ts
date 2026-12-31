import test from 'node:test'
import assert from 'node:assert/strict'
import { moveFavorite, planMove } from '../../plugins/vr/move.ts'

for (const mode of ['success', 'timeout', 'restore', 'delayed', 'changed', 'full', 'duplicate']) {
  test('favorite move ' + mode, async () => {
    const groups = ['a', 'b'].map(name => ({ name, displayName: name, type: 'world', count: 0, capacity: 100 }))
    const row = { id: 'fvrt_a', type: 'world', favoriteId: 'wrld_a', tags: ['a'] }
    const data = { groups, favorites: [row] }
    const prepare = () => planMove(data, row.favoriteId, 'b')
    const plan = prepare()
    if (mode === 'full') groups[1]!.count = 100
    if (mode === 'duplicate') data.favorites.push(row)
    if (mode === 'changed') row.id = 'fvrt_b'
    let deleted = false
    const run = () => moveFavorite(plan, {
      read: async () => data,
      remove: async () => { deleted = true; data.favorites = [] },
      add: async group => {
        if (mode === 'restore' && group === 'b') throw Error()
        if (mode === 'delayed' && group === 'b') return
        if (mode === 'delayed') group = 'b'
        data.favorites.push({ ...row, tags: [group] })
        if (mode === 'timeout') throw Error()
      },
    })
    const success = ['success', 'timeout', 'delayed'].includes(mode)
    if (success) await run()
    else await assert.rejects(run)
    assert.equal(deleted, success || mode === 'restore')
    assert.equal(data.favorites[0]?.tags[0], success ? 'b' : 'a')
  })
}
