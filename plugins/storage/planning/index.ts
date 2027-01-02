import type { DatabaseQuery, DatabaseReader } from '../../../sdk/index.ts'
import { type AssetRequest, type Row, evidenceIssue, hasVersion, id, locations, manifest,
  maxRows, size, validRequest } from './common.ts'

export type { AssetRequest } from './common.ts'
export { coverageByAsset, type CoverageResult } from './coverage.ts'

const maxDepth = 8
const maxAssets = 128
const maxEdges = 512

function describe(assetId: string, versionId: string, rows: Row[], checkedAt: Date) {
  const kinds = ['source', 'accepted', 'directory', 'file'].filter(kind => rows.some(r => r.kind === kind))
  const candidates = rows.filter(r => r.kind === 'file').map(row => ({
    tier: row.tier === 'pc' || row.tier === 'nas' || row.tier === 'cloud' ? row.tier : null,
    bytes: size(row.bytes), verified: evidenceIssue(row, checkedAt) === null,
  }))
  return { assetId, versionId, kinds, candidates }
}

type Item = ReturnType<typeof describe>

function result(checkedAt: Date, issues: string[], items: Item[] = [], observedBytes: string | null = null) {
  const complete = !issues.length && observedBytes !== null
  return {
    checkedAt, items, issues, complete, observedBytes, estimatedBytes: complete ? observedBytes : null,
    unpackBytes: null, stagingBytes: null, importBytes: null, executable: false,
    checks: ['confirm_rights', 'recheck_source', 'check_destination_conflicts', 'check_free_space'],
  }
}

export type PlanResult = ReturnType<typeof result>

// Within a login scope root_key uniquely identifies (provider, account, root_id).
// The opaque object and generation are used only here and never leave this module.
function objectKey(row: Row) {
  const root = Number.isSafeInteger(row.root_key) ? String(row.root_key) : row.root_key
  if (!id(root) || !id(row.object_id)) return null
  return JSON.stringify([root, row.object_id, row.generation ?? null])
}

function countFile(row: Row, objects: Map<string, string | null>, issues: Set<string>) {
  const key = objectKey(row)
  if (!key) {
    issues.add('unknown_identity')
    return
  }
  const bytes = size(row.bytes)
  if (bytes === null) issues.add('unknown_size')
  if (objects.has(key) && objects.get(key) !== bytes) {
    issues.add('size_conflict')
    objects.set(key, null)
  } else objects.set(key, bytes)
}

function inspect(assets: AssetRequest[], known: Set<string>, rows: Row[], checkedAt: Date) {
  const byAsset = Map.groupBy(rows, r => r.asset_id)
  const pending = new Set<string>()
  const issues = new Set<string>()
  const items = new Map<string, Item>()
  const objects = new Map<string, string | null>()
  const selected = new Map<string, string>()
  const active = new Set<string>()
  const heights = new Map<string, number>()
  let edges = 0

  function visit({ assetId, versionId }: AssetRequest, depth: number): number {
    if (depth > maxDepth) {
      issues.add('depth_limit')
      return 0
    }
    if (!known.has(assetId)) {
      if (known.size + pending.size < maxAssets || pending.has(assetId)) pending.add(assetId)
      else issues.add('asset_limit')
      return 0
    }

    const matches = (byAsset.get(assetId) ?? []).filter(r => versionId === undefined || r.version_id === versionId)
    if (!matches.length) {
      // Missing and outside the reader's scope must remain indistinguishable.
      issues.add('unresolved')
      return 0
    }
    const versions = Map.groupBy(matches, r => r.version_id)
    for (const [version, group] of versions) {
      const key = JSON.stringify([assetId, version])
      if (!items.has(key)) items.set(key, describe(assetId, version, group, checkedAt))
    }
    if (versions.size !== 1) {
      issues.add('ambiguous_version')
      return 0
    }
    const version = matches[0]!.version_id
    if (selected.has(assetId) && selected.get(assetId) !== version) {
      issues.add('version_conflict')
      return 0
    }
    if (active.has(assetId)) {
      issues.add('cycle')
      return 0
    }
    // Cache subgraph height as well as membership: a second, deeper path can exceed the limit.
    const cached = heights.get(assetId)
    if (cached !== undefined) {
      if (depth + cached > maxDepth) issues.add('depth_limit')
      return cached
    }
    active.add(assetId)
    selected.set(assetId, version)
    const files = matches.filter(row => row.kind === 'file')
    if (!files.length) issues.add('not_file')
    else if (new Set(files.map(objectKey)).size > 1) issues.add('ambiguous_location')
    else {
      if (new Set(files.map(manifest)).size > 1) issues.add('manifest_conflict')
      for (const file of files) countFile(file, objects, issues)
    }

    let height = 0
    for (const row of matches) {
      // A hint is never a file. Preserve explicit required links it contributes to this version.
      if (row.kind === 'file') {
        const issue = evidenceIssue(row, checkedAt)
        if (issue) issues.add(issue)
      } else if (files.length && row.dependencies == null) continue
      if (!Array.isArray(row.dependencies)) {
        issues.add('unknown_dependencies')
        continue
      }
      for (const dep of row.dependencies) {
        if (++edges > maxEdges) {
          issues.add('edge_limit')
          break
        }
        if (dep?.required === false) continue
        if (dep?.required !== true || !validRequest(dep)) {
          issues.add('unknown_dependencies')
          continue
        }
        height = Math.max(height, 1 + visit(dep, depth + 1))
      }
    }
    active.delete(assetId)
    heights.set(assetId, height)
    return height
  }

  for (const request of assets) visit(request, 0)
  let observed: bigint | null = null
  for (const bytes of objects.values()) if (bytes !== null) observed = (observed ?? 0n) + BigInt(bytes)
  return { pending, data: result(checkedAt, [...issues], [...items.values()], observed?.toString() ?? null) }
}

export async function plan(reader: DatabaseReader, request: { assets: AssetRequest[] }): Promise<PlanResult> {
  const { assets } = request
  if (!assets.length || assets.length > 32 || !assets.every(validRequest)) throw Error('invalid plan request')
  const known = new Set(assets.map(a => a.assetId))
  let previous: { ids: Set<string>, snapshot: string } | undefined
  // One repeatable-read transaction per expansion. Re-read the whole bounded closure
  // in every round, so the answer never combines observations from different snapshots.
  for (let depth = 0; ; depth++) {
    const ids = [...known]
    const queries: DatabaseQuery[] = []
    for (let i = 0; i < ids.length; i += 32) {
      const query = locations(ids.slice(i, i + 32), ['row_id', 'root_key', 'object_id', 'tier', 'dependencies'])
      queries.push({ ...query, descending: ['row_id'] })
    }
    const { checkedAt, results } = await reader.read(queries)
    const rows = results.flat()
    if (rows.length > maxRows) return result(checkedAt, ['row_limit'])
    if (results.length !== queries.length || !rows.every(hasVersion) || rows.some(r => !known.has(r.asset_id)))
      return result(checkedAt, ['invalid_snapshot'])
    const prior = previous
    if (prior && JSON.stringify(rows.filter(r => prior.ids.has(r.asset_id))) !== prior.snapshot)
      return result(checkedAt, ['catalog_changed'])

    const { pending, data } = inspect(assets, known, rows, checkedAt)
    if (!pending.size) return data
    if (depth >= maxDepth) return result(checkedAt, ['depth_limit'])
    previous = { ids: new Set(known), snapshot: JSON.stringify(rows) }
    for (const assetId of pending) known.add(assetId)
  }
}
