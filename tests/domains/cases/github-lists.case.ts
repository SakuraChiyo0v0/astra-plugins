import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply, draft, parsePlan, preview, lists, stars } from '../../../plugins/github/lists.ts'
import { search } from '../../../plugins/github/library.ts'

const login = 'demo'
const star = { id: 'one', nameWithOwner: 'org/tool', viewerHasStarred: true, isPrivate: false, isArchived: false }
const row = { id: 'one', repo: 'org/tool', primary: 'Tools', hold: false }
const plan = parsePlan({ account: login, items: [row] })
function page<T>(nodes: T[], more = false) {
  return { totalCount: nodes.length + +more, nodes, pageInfo: { hasNextPage: more, endCursor: more ? 'end' : null } }
}
const old = { id: 'old', name: 'Pinned', isPrivate: true, items: page([star]) }
const target = { id: 'target', name: 'Tools', isPrivate: false, items: page<typeof star>([]) }
const state = { login, lists: [old, target] }
const signal = new AbortController().signal

test('草稿保留原列表，按用途建议，未审核和未知分类均不写入', () => {
  const d = draft(state, [star, { ...star, id: 'two', nameWithOwner: 'org/bilibili-helper' },
    { ...star, id: 'three', nameWithOwner: 'org/third', repositoryTopics: { nodes: [{ topic: { name: 'vrchat' } }] } },
    { ...star, id: 'four', nameWithOwner: 'org/unknown' }])
  assert.deepEqual(d.items.map(i => i.primary), ['Pinned', '影音阅读', '游戏与 VR', '待分类'])
  assert.equal(d.unlisted, 3)
  assert.equal(preview(state, [], parsePlan(d.plan)).hold, 4)
  assert.throws(() => parsePlan({ account: login, items: [{ ...row, primary: '待分类' }] }))
})

test('新收藏按大类建议，细分标签不进入写入方案', () => {
  const samples = [
    ['dsh-plugin', 'AI'], ['skills', 'AI'], ['llm-gateway', 'AI'], ['agent', 'AI'],
    ['nas', '开发与部署'], ['n8n', '开发与部署'], ['sdk', '开发与部署'],
    ['desktop', '实用软件'], ['chrome-extension', '实用软件'], ['image-generation', '实用软件'],
    ['bilibili', '影音阅读'], ['music', '影音阅读'], ['ebook', '影音阅读'],
    ['steam', '游戏与 VR'], ['vrchat', '游戏与 VR'],
  ]
  const d = draft(state, samples.map(([repo], i) => ({ ...star, id: String(i), nameWithOwner: 'org/' + repo })))
  assert.deepEqual(d.items.map(i => i.primary), samples.map(s => s[1]))
  assert.ok(d.items[0]!.tags.includes('DSH - 插件'))
  assert.ok(parsePlan(d.plan).items.every(i => i.hold && !('tags' in i)))
})

test('本地搜索支持大类和细分标签组合，原分类继续可查', () => {
  const library = { syncedAt: '2026-01-01', items: [{
    id: 1, repo: 'demo/watch', url: '', summary: 'bilibili chrome-extension',
    topics: [], language: null, stars: 1, pushedAt: null, archived: false, private: false,
  }] }
  assert.equal(search(library, '影音阅读 哔哩哔哩 浏览器增强', 5).total, 1)
  assert.equal(search(library, '浏览器扩展', 5).total, 1)
  assert.equal(search(library, '开发与部署', 5).total, 0)
})

test('已有小类折叠到大类，保留原归属和手动维护的个人列表', () => {
  for (const [name, primary] of [['Skill', 'AI'], ['OpenSoftware', '实用软件'], ['SakuraRepo', 'SakuraRepo']] as const) {
    const result = draft({ login, lists: [{ ...old, name }] }, [star])
    assert.equal(result.items[0]!.primary, primary)
    assert.deepEqual(result.items[0]!.existing, [name])
    assert.equal(result.items[0]!.hold, true)
  }
})

test('新建公开列表只包含获准项目，部分写入不能报告成功', async () => {
  let created = false
  const mixed = { account: login, items: [row, { ...row, id: 'two', repo: 'org/held', hold: true, primary: 'Skipped' }] }
  const p = preview({ login, lists: [old] }, [star], mixed)
  assert.deepEqual(p.create, ['Tools'])
  await assert.rejects(apply(mock((query, vars) => {
    if (query.startsWith('query')) return { viewer: { login, lists: page(created ? [old, target] : [old]) }, nodes: [star] }
    if (query.includes('createUserList')) {
      assert.deepEqual(vars, { name: 'Tools' })
      created = true
      return { createUserList: { viewer: { login }, list: target } }
    }
    assert.deepEqual(vars, { u0: { itemId: 'one', listIds: ['old', 'target'] } })
    return { u0: { user: { login }, item: star, lists: [target] } }
  }), login, p, signal), { code: 'GH_LIST_CONFLICT' })
  assert.ok(created)
})
function mock(fn: (query: string, vars: object) => unknown) {
  return async <T>(query: string, vars: object) => fn(query, vars) as T
}

test('方案严格校验，拒绝重复、缺少暂缓标记、账号漂移和改名', () => {
  for (const items of [[row, row], [{ ...row, hold: undefined }], [{ ...row, hold: 'false' }], [{ ...row, primary: '' }]]) {
    assert.throws(() => parsePlan({ account: login, items }), { code: 'INVALID_INPUT' })
  }
  for (const current of [[], [{ ...star, nameWithOwner: 'org/new' }], [{ ...star, viewerHasStarred: false }]]) {
    assert.throws(() => preview(state, current, plan), { code: 'GH_LIST_CONFLICT' })
  }
  assert.throws(() => preview(state, [star], { ...plan, account: 'another' }), { code: 'GH_LIST_CONFLICT' })
})

test('暂缓、归档、私有或已入列不创建列表且没有写请求', async () => {
  for (const p of [preview(state, [], { account: login, items: [{ ...row, hold: true }] }),
    preview({ login, lists: [] }, [{ ...star, isPrivate: true }], plan),
    preview({ login, lists: [] }, [{ ...star, isArchived: true }], plan),
    preview({ login, lists: [{ ...target, items: page([star]) }] }, [star], plan)]) {
    assert.equal(p.add, 0)
    assert.equal(p.create.length, 0)
    await apply(mock(() => assert.fail()), login, p, signal)
  }
})

test('保留已有和临时新增的列表，写后核验，再次执行无变更', async () => {
  let wrote = false
  const extra = { ...old, name: 'New', id: 'new' }
  const q = mock((query, vars) => {
    if (query.startsWith('query')) return { viewer: { login, lists: page([old, extra,
      wrote ? { ...target, items: page([star]) } : target]) }, nodes: [star] }
    assert.deepEqual(vars, { u0: { itemId: 'one', listIds: ['old', 'new', 'target'] } })
    wrote = true
    return { u0: { user: { login }, item: star, lists: [old, extra, target] } }
  })
  await apply(q, login, preview(state, [star], plan), signal)
  assert.equal(preview(await lists(q, login), [star], plan).keep, 1)
})

test('临写前取消 Star 或列表缺失时立即停止', async () => {
  for (const snapshot of [{ nodes: [], lists: state.lists }, { nodes: [star], lists: [target] }]) {
    const q = mock(query => {
      assert.ok(query.startsWith('query'))
      return { viewer: { login, lists: page(snapshot.lists) }, nodes: snapshot.nodes }
    })
    await assert.rejects(apply(q, login, preview(state, [star], plan), signal), { code: 'GH_LIST_CONFLICT' })
  }
})

test('收藏及列表成员完整分页，拒绝重复页', async () => {
  const second = { ...star, id: 'two' }
  const tail = { ...page([second]), totalCount: 2 }
  const first = page([star], true)
  const q = mock((_query, vars) => ({
    viewer: { login, starredRepositories: (vars as { cursor: string }).cursor ? tail : first,
      lists: page([{ ...old, items: first }]) }, node: { items: tail },
  }))
  assert.equal((await stars(q, login)).length, 2)
  assert.equal((await lists(q, login)).lists[0]!.items.nodes[1]?.id, 'two')
  await assert.rejects(stars(mock(() => ({ viewer: { login, starredRepositories: first } })), login), { code: 'GH_LIST_CONFLICT' })
})
