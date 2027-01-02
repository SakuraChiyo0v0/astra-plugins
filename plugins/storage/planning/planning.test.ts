import test from 'node:test'
import assert from 'node:assert/strict'
import type { DatabaseQuery, DatabaseReader } from '../../../sdk/index.ts'
import { coverageByAsset, plan } from './index.ts'

type RecordRow = Record<string, unknown>
const now = new Date('2026-02-01T00:00:00Z')
const asset = (assetId: string, versionId?: string) => ({ assetId, versionId })
const needs = (assetId: string, versionId?: string) => ({
  ...asset(assetId, versionId), required: true, relation: 'private-relation',
})
const file = (assetId: string, extra: RecordRow = {}): RecordRow => ({
  asset_id: assetId, version_id: 'v1', kind: 'file', bytes: '1', tier: 'nas',
  root_key: '1', object_id: 'private-object-' + assetId, generation: 'private-generation',
  zone: 'nas', purpose: 'backup', manifest_key: 'a'.repeat(64),
  coverage: 'complete', dependencies: [], verified: true, expires_at: new Date('2026-02-02'),
  ...extra,
})

// Simulate projection, per-session RLS and the 2.8.1 SDK bounds, including repeated reads.
function fixture(input: RecordRow[], change?: (rows: RecordRow[], call: number) => void) {
  const calls: DatabaseQuery[][] = []
  const reader: DatabaseReader = {
    async read(queries) {
      calls.push(queries)
      assert.ok(calls.length <= 9)
      assert.ok(queries.length >= 1 && queries.length <= 4)
      change?.(input, calls.length)
      const results = queries.map(query => {
        assert.equal(query.from, 'storage.locations')
        assert.equal(query.join, undefined)
        assert.ok(query.limit > 0 && query.limit <= 1000)
        const columns = Object.values(query.select).map(field => field.column)
        assert.ok(columns.length > 0 && columns.length <= 24)
        for (const column of columns) assert.ok(!['scope', 'provider', 'account', 'root_id', 'path',
          'title', 'tags', 'refs', 'license', 'members'].includes(column))
        assert.ok(query.where?.some(f => f.column === 'asset_id'))
        let rows: RecordRow[] = input.map((row, i) => ({ row_id: String(i + 1), ...row }))
        rows = rows.filter(row => !row.hidden)
        for (const f of query.where ?? []) {
          if (f.op === 'in') {
            assert.ok(f.value.length > 0 && f.value.length <= 32)
            rows = rows.filter(row => f.value.includes(String(row[f.column])))
          } else if (f.op === 'eq') rows = rows.filter(row => f.value === row[f.column])
          else assert.fail('unsupported predicate')
        }
        if (query.descending) rows.reverse()
        return rows.slice(0, query.limit).map(row => Object.fromEntries(
          Object.entries(query.select).map(([key, field]) => [key, row[field.column]])))
      })
      return { checkedAt: now, results }
    },
  }
  return { reader, calls }
}

const request = { assets: [asset('a')] }

test('4 + 8 MiB share one 1 MiB required dependency, ignoring optional relations', async () => {
  const { reader, calls } = fixture([
    file('a', { bytes: '4194304', dependencies: [needs('material'), needs('material')] }),
    file('b', { bytes: '8388608', dependencies: [needs('material', 'v1'), { ...needs('optional'), required: false }] }),
    file('material', { bytes: '1048576' }),
  ])
  const p = await plan(reader, { assets: [asset('a'), asset('b'), asset('a')] })
  assert.equal(p.complete, true)
  assert.equal(p.executable, false)
  assert.deepEqual(p.issues, [])
  assert.equal(p.estimatedBytes, '13631488')
  assert.equal(p.observedBytes, p.estimatedBytes)
  assert.deepEqual([p.stagingBytes, p.unpackBytes, p.importBytes], [null, null, null])
  assert.equal(p.items.length, 3)
  assert.equal(calls.length, 2)
  assert.doesNotMatch(JSON.stringify(calls), /optional/)
  assert.doesNotMatch(JSON.stringify(p), /private-|dependencies|object_id|manifest_key|root_key|a{64}/)
})

test('one 16 MiB physical package, distinct roots and generations, and conflicting sizes', async () => {
  const shared = { bytes: '16777216', object_id: 'private-container' }
  const data = [file('a', { ...shared, dependencies: [needs('b')] }),
    file('b', { ...shared, dependencies: [needs('c')] }), file('c', shared)]
  const p = () => plan(fixture(data).reader, request)
  assert.equal((await p()).estimatedBytes, '16777216')
  data[2]!.bytes = '1024'
  const conflict = await p()
  assert.ok(conflict.issues.includes('size_conflict'))
  assert.equal(conflict.estimatedBytes, null)
  assert.equal(conflict.observedBytes, null)
  data[2]!.root_key = '2'
  data[1]!.generation = 'private-next'
  assert.equal((await p()).estimatedBytes, '33555456')
})

test('preserves bigint decimals and zero, missing or malformed size never implies zero', async () => {
  const p = (bytes: unknown) => plan(fixture([file('a', { bytes })]).reader, request)
  assert.equal((await p('0')).estimatedBytes, '0')
  for (const value of [undefined, null, 0, '', '-5', '0.1', '1e3', '9223372036854775808']) {
    const r = await p(value)
    assert.equal(r.estimatedBytes, null)
    assert.equal(r.observedBytes, null)
    assert.ok(r.issues.includes('unknown_size'))
  }
  const data = ['a', 'b'].map(key => file(key, { bytes: '9223372036854775807' }))
  assert.equal((await plan(fixture(data).reader, { assets: [asset('a'), asset('b')] })).estimatedBytes,
    '18446744073709551614')
})

test('duplicate observations of one object count once and cannot mask a manifest mismatch', async () => {
  const data = [file('a'), file('a', { root_key: 1 })]
  const run = () => plan(fixture(data).reader, request)
  assert.equal((await run()).estimatedBytes, '1')
  data[1]!.manifest_key = 'b'.repeat(64)
  const conflict = await run()
  assert.ok(conflict.issues.includes('manifest_conflict'))
  assert.equal(conflict.estimatedBytes, null)
})

test('source, accepted and directory are hints only, multiple files need source selection', async () => {
  for (const kind of ['source', 'accepted', 'directory']) {
    const hint = file('a', { kind, bytes: '500' })
    const p = await plan(fixture([hint]).reader, request)
    assert.deepEqual(p.items[0]!.kinds, [kind])
    assert.equal(p.observedBytes, null)
    assert.equal(p.estimatedBytes, null)
    assert.ok(p.issues.includes('not_file'))
    const withFile = await plan(fixture([hint, file('a')]).reader, request)
    assert.equal(withFile.estimatedBytes, '1')
  }
  const p = await plan(fixture([file('a'), file('a', { root_key: '2', bytes: '10' })]).reader, request)
  assert.equal(p.estimatedBytes, null)
  assert.equal(p.observedBytes, null)
  assert.ok(p.issues.includes('ambiguous_location'))
  assert.equal(p.items[0]!.candidates.length, 2)
})

test('no proof of complete restoration or dependencies means observed candidates only', async () => {
  for (const fields of [
    { dependencies: null }, { dependencies: undefined }, { dependencies: [{}] },
    { generation: null }, { coverage: 'partial' }, { coverage: 'failed' }, { manifest_key: null },
    { verified: false }, { expires_at: now }, { expires_at: 'bad' },
  ]) {
    const p = await plan(fixture([file('a', fields)]).reader, request)
    assert.equal(p.complete, false)
    assert.equal(p.estimatedBytes, null)
    assert.equal(p.observedBytes, '1')
    assert.ok(p.issues.length)
  }
})

test('a required link on a visible non-file record still needs resolution', async () => {
  const hint = file('a', { kind: 'source', dependencies: [needs('private-one')] })
  const p = await plan(fixture([file('a'), hint]).reader, request)
  assert.equal(p.estimatedBytes, null)
  assert.equal(p.observedBytes, '1')
  assert.deepEqual(p.issues, ['unresolved'])
  assert.doesNotMatch(JSON.stringify(p), /private-/)
})

test('unresolved dependencies disclose neither identity, number, nor reason for invisibility', async () => {
  const p = (extra: RecordRow[], deps = [needs('private-one')]) =>
    plan(fixture([file('a', { dependencies: deps }), ...extra]).reader, request)
  const absent = await p([])
  const hidden = await p([file('private-one', { hidden: true })], [needs('private-one'), needs('private-two')])
  assert.deepEqual(hidden, absent)
  assert.deepEqual(hidden.issues, ['unresolved'])
  assert.equal(hidden.estimatedBytes, null)
  assert.equal(hidden.observedBytes, '1')
  assert.doesNotMatch(JSON.stringify(hidden), /private-/)
  const invisible = await plan(fixture([file('a', { hidden: true })]).reader, request)
  assert.deepEqual(invisible.items, [])
  assert.equal(invisible.observedBytes, null)
})

test('requires explicit version when ambiguous, detects conflicting pins and absent pinned versions', async () => {
  const data = [file('a'), file('a', { version_id: 'v2', bytes: '2' })]
  const run = (versionId?: string) => plan(fixture(data).reader, { assets: [asset('a', versionId)] })
  const ambiguous = await run()
  assert.ok(ambiguous.issues.includes('ambiguous_version'))
  assert.equal(ambiguous.estimatedBytes, null)
  assert.equal((await run('v2')).estimatedBytes, '2')
  assert.deepEqual((await run('v3')).items, [])
  data.push(file('b', { dependencies: [needs('a', 'v2')] }))
  const conflict = await plan(fixture(data).reader, { assets: [asset('a', 'v1'), asset('b')] })
  assert.ok(conflict.issues.includes('version_conflict'))
  assert.equal(conflict.estimatedBytes, null)
})

test('cycle, depth, asset, edge and row limits fail closed with a finite number of queries', async () => {
  const chain = Array.from({ length: 10 }, (_, i) => file(String(i), { dependencies: [needs(String(i + 1))] }))
  const deep = fixture(chain)
  const p = await plan(deep.reader, { assets: [asset('0')] })
  assert.ok(p.issues.includes('depth_limit'))
  assert.equal(p.estimatedBytes, null)
  assert.equal(deep.calls.length, 9)
  chain[3]!.dependencies = [needs('0')]
  const cycle = await plan(fixture(chain).reader, { assets: [asset('0')] })
  assert.ok(cycle.issues.includes('cycle'))
  assert.equal(cycle.estimatedBytes, null)
  const wide = fixture([file('a', { dependencies: Array.from({ length: 128 }, (_, i) => needs(String(i))) })])
  const large = await plan(wide.reader, request)
  assert.ok(large.issues.includes('asset_limit'))
  assert.equal(wide.calls[1]!.length, 4)
  const repeated = fixture([file('a', { dependencies: Array(513).fill(needs('b')) }), file('b')])
  assert.ok((await plan(repeated.reader, request)).issues.includes('edge_limit'))
  const over = await plan(fixture(Array(257).fill(file('a'))).reader, request)
  assert.deepEqual(over.issues, ['row_limit'])
  assert.equal(over.estimatedBytes, null)
})

test('detects changes across reads and clears prior data even after access is lost', async () => {
  for (const edit of [{ hidden: true }, { bytes: '3' }, { dependencies: [] }, { coverage: 'failed' }, { row_id: '3' }]) {
    const { reader } = fixture([file('a', { dependencies: [needs('b')] }), file('b')], (rows, call) => {
      if (call === 2) Object.assign(rows[0]!, edit)
    })
    const r = await plan(reader, request)
    assert.deepEqual(r.issues, ['catalog_changed'])
    assert.deepEqual(r.items, [])
    assert.equal(r.estimatedBytes, null)
    assert.equal(r.observedBytes, null)
  }
})

test('all four queries share one final snapshot at the 128-asset boundary', async () => {
  const keys = Array.from({ length: 127 }, (_, i) => String(i))
  const data = [file('a', { dependencies: keys.map(key => needs(key)) }), ...keys.map(key => file(key))]
  const { reader, calls } = fixture(data)
  const p = await plan(reader, request)
  assert.equal(p.estimatedBytes, '128')
  assert.deepEqual(calls.map(batch => batch.length), [1, 4])
})

test('one zone per fault domain, same version only, explicit policy and role-local scope', async () => {
  const data = [file('a'), file('a', { root_key: '2', tier: 'pc' }),
    file('a', { zone: 'baidu' }), file('a', { zone: 'quark', version_id: 'v2' }),
    file('a', { zone: 'quark', hidden: true }), file('a', { zone: 'private-zone', purpose: 'working' })]
  const { reader, calls } = fixture(data)
  const c = await coverageByAsset(reader, asset('a'))
  assert.deepEqual(c.requiredZones, ['nas', 'baidu', 'quark'])
  assert.deepEqual(c.items.map(r => r.verifiedZones), [['nas', 'baidu'], ['quark']])
  assert.deepEqual(c.items[0]!.missingZones, ['quark'])
  assert.ok(c.items.every(r => !r.passed))
  assert.equal(calls.length, 1)
  assert.doesNotMatch(JSON.stringify(c), /private-|a{64}/)
  assert.ok(!['object_id', 'root_key', 'dependencies'].some(key => key in calls[0]![0]!.select))
  const custom = await coverageByAsset(reader, { ...asset('a', 'v1'), zones: ['nas', 'nas', 'baidu'] })
  assert.equal(custom.items.length, 1)
  assert.equal(custom.items[0]!.passed, true)
  assert.deepEqual(custom.requiredZones, ['nas', 'baidu'])
  assert.ok(calls[1]![0]!.where!.some(f => f.column === 'version_id' && f.op === 'eq'))
  data.push(file('a', { zone: 'quark' }))
  assert.equal((await coverageByAsset(reader, asset('a', 'v1'))).items[0]!.passed, true)
})

test('only complete, trusted, current backups satisfy coverage, including a true zero-byte file', async () => {
  for (const bad of [
    { purpose: 'working' }, { purpose: 'cold' }, { purpose: null }, { verified: false },
    { generation: null }, { bytes: null }, { kind: 'accepted' }, { kind: 'source' }, { kind: 'directory' },
    { coverage: 'failed' }, { coverage: 'partial' }, { manifest_key: null }, { manifest_key: 'bad' },
    { expires_at: now }, { expires_at: 'bad' }, { expires_at: null }, { expires_at: '2026-01-31' },
  ]) {
    const { reader } = fixture([file('a', bad), file('a', { zone: 'baidu', bytes: '0' }), file('a', { zone: 'quark' })])
    const [item] = (await coverageByAsset(reader, asset('a'))).items
    assert.equal(item!.passed, false)
    assert.deepEqual(item!.visibleZones, ['nas', 'baidu', 'quark'])
    assert.deepEqual(item!.missingZones, ['nas'])
    assert.ok(item!.issues.length)
  }
})

test('conflicting trusted manifests, missing assets and truncated coverage never pass', async () => {
  const data = ['nas', 'baidu', 'quark'].map(zone => file('a', { zone }))
  data.push(file('a', { zone: 'other', manifest_key: 'b'.repeat(64) }))
  const conflict = await coverageByAsset(fixture(data).reader, asset('a'))
  assert.deepEqual(conflict.items[0]!.verifiedZones, [])
  assert.ok(conflict.items[0]!.issues.includes('manifest_conflict'))
  for (const rows of [[], [file('a', { hidden: true })], Array(257).fill(file('a'))]) {
    const result = await coverageByAsset(fixture(rows).reader, asset('a'))
    assert.deepEqual(result.items, [])
    assert.ok(result.issues.length)
  }
})

test('empty policy, invalid requests and oversized input fail before reading; SDK denial propagates', async () => {
  const { reader, calls } = fixture([])
  await assert.rejects(coverageByAsset(reader, { assetId: 'a', zones: [] }))
  for (const assets of [[], [asset('')], [asset('a', '')], Array(33).fill(asset('a'))])
    await assert.rejects(plan(reader, { assets }))
  assert.equal(calls.length, 0)
  const denied = { async read(): Promise<never> { throw Error('FORBIDDEN') } }
  await assert.rejects(plan(denied, request), /FORBIDDEN/)
  await assert.rejects(coverageByAsset(denied, asset('a')), /FORBIDDEN/)
})
