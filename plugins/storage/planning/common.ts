import type { DatabaseQuery } from '../../../sdk/index.ts'

export type AssetRequest = { assetId: string, versionId?: string }
export type Row = Record<string, unknown> & { asset_id: string, version_id: string }
export const maxRows = 256

export function id(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256 &&
    value === value.trim() && !/[\x00-\x1f\x7f]|:\/\//.test(value)
}

export function validRequest(request: AssetRequest) {
  return id(request.assetId) && (request.versionId === undefined || id(request.versionId))
}

// The reader's login has a single RLS scope. No caller-controlled scope or table.
export function locations(ids: string[], columns: string[], version?: string): DatabaseQuery {
  const where: DatabaseQuery['where'] = [ids.length === 1
    ? { column: 'asset_id', op: 'eq', value: ids[0]! }
    : { column: 'asset_id', op: 'in', value: ids }]
  if (version !== undefined) where.push({ column: 'version_id', op: 'eq', value: version })
  const fields = ['asset_id', 'version_id', 'kind', 'coverage', 'generation', 'bytes',
    'verified', 'expires_at', 'manifest_key', ...columns]
  return {
    from: 'storage.locations', where, limit: maxRows + 1,
    select: Object.fromEntries(fields.map(column => [column, { column }])),
  }
}

export function hasVersion(row: Record<string, unknown>): row is Row {
  return id(row.asset_id) && id(row.version_id)
}

export function size(value: unknown): string | null {
  return typeof value === 'string' && /^(?:0|[1-9]\d{0,18})$/.test(value) &&
    BigInt(value) <= 9223372036854775807n ? value : null
}

export function manifest(row: Row): string | null {
  const key = row.manifest_key
  return typeof key === 'string' && /^[0-9a-f]{64}$/.test(key) ? key : null
}

export function evidenceIssue(row: Row, checkedAt: Date) {
  if (row.kind !== 'file') return 'not_file'
  if (row.coverage !== 'complete') return 'incomplete_scan'
  if (!id(row.generation)) return 'unknown_generation'
  if (size(row.bytes) === null) return 'unknown_size'
  if (!manifest(row)) return 'missing_manifest'
  const expires = row.expires_at
  const until = expires instanceof Date ? expires.getTime()
    : typeof expires === 'string' ? Date.parse(expires) : NaN
  if (!Number.isFinite(until) || !Number.isFinite(checkedAt.getTime())) return 'unverified'
  if (until <= checkedAt.getTime()) return 'expired'
  // Only a trusted, complete restoration including required members sets verified.
  if (row.verified !== true) return 'unverified'
  return null
}
