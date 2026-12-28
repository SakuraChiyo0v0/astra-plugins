import { test } from 'node:test'
import * as data from '../../../plugins/vr/data.ts'
import * as api from '../../../plugins/vr/api.ts'
import assert from 'node:assert/strict'

test('Basic 头：账号密码各自 URL 编码后再 base64', async () => {
  // VRChat 的实测要求：密码里含 @ : 等符号时，不编码会导致 401
  const header = api.basicHeader('me@example.com', 'p@ss:word')
  assert.match(header, /^Basic /)
  const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8')
  assert.equal(decoded, 'me%40example.com:p%40ss%3Aword')
})

test('用户归一化：从 location 推出当前世界', async () => {
  const online = data.toUser({ id: 'usr_1', displayName: 'A', location: 'wrld_abc:12345~region(us)', status: 'active', isFriend: true })
  assert.equal(online.worldId, 'wrld_abc')
  assert.equal(online.location, 'wrld_abc:12345~region(us)')
  assert.equal(online.isFriend, true)

  const offline = data.toUser({ id: 'usr_2', displayName: 'B', location: 'offline' })
  assert.equal(offline.worldId, null, '离线时不该有 worldId')
})

test('实例归一化：拆出世界 id、实例 id、地区', async () => {
  const i = data.toInstance({ location: 'wrld_abc:12345~region(jp)', occupants: 12, capacity: 32, accessType: 'public' })
  assert.equal(i.worldId, 'wrld_abc')
  assert.equal(i.instanceId, '12345')
  assert.equal(i.region, 'jp')
  assert.equal(i.occupants, 12)
})

test('实例归一化：没有 region 后缀也不炸', async () => {
  const i = data.toInstance({ location: 'wrld_abc:12345' })
  assert.equal(i.worldId, 'wrld_abc')
  assert.equal(i.region, null)
})

test('世界 / 通知 / 群组：只保留用得上的字段', async () => {
  const w = data.toWorld({ id: 'wrld_1', name: 'W', occupants: 3, capacity: 16, tags: ['a'], updated_at: '2026-01-01' })
  assert.deepEqual(Object.keys(w).sort(), ['authorName', 'capacity', 'description', 'favorites', 'id', 'name', 'occupants', 'releaseStatus', 'tags', 'thumbnailImageUrl', 'updatedAt', 'visits'])

  const n = data.toNotification({ id: 'notif_1', type: 'friendRequest', message: 'hi', seen: false, senderUserId: 'usr_1' })
  assert.equal(n.seen, false)
  assert.equal(n.senderUserId, 'usr_1')

  const g = data.toGroup({ id: 'grp_1', name: 'G', memberCount: 10, isMember: true })
  assert.equal(g.isMember, true)
})


test('权限位归一化：只留用得上的字段', async () => {
  const p = data.permissionFrom({ id: 'perm_1', name: 'Permissions.Users.Edit', ownerId: 'usr_1', displayName: 'Edit User', description: 'desc' })
  assert.deepEqual(p, { id: 'perm_1', name: 'Permissions.Users.Edit', ownerId: 'usr_1', displayName: 'Edit User', description: 'desc' })
})

test('群组成员归一化：displayName 可能在外层也可能嵌在 user 里', async () => {
  const a = data.toGroupMember({ userId: 'usr_1', user: { displayName: 'A' }, roleIds: ['role_1'], joinedAt: '2026-01-01' })
  assert.equal(a.displayName, 'A')
  assert.deepEqual(a.roleIds, ['role_1'])
  const b = data.toGroupMember({ userId: 'usr_2', displayName: 'B' })
  assert.equal(b.displayName, 'B')
  assert.deepEqual(b.roleIds, [], '没有 roleIds 时给空数组，不是 undefined')
})

test('群组角色归一化：isDefault 只在真的是 true 时为真', async () => {
  const r = data.toGroupRole({ id: 'role_1', name: 'Member', isDefault: true, permissions: ['p1', 'p2'], order: 3 })
  assert.equal(r.isDefault, true)
  assert.equal(r.permissions.length, 2)
  assert.equal(data.toGroupRole({ id: 'r2', name: 'X' }).isDefault, false, '缺字段时不能当默认角色')
})
