import type { DatabaseReader } from '../../../sdk/index.ts'
import { type AssetRequest, type Row, evidenceIssue, hasVersion, id, locations,
  manifest, maxRows, validRequest } from './common.ts'

const defaultZones = ['nas', 'baidu', 'quark'] as const

function coverageForVersion(versionId: string, rows: Row[], zones: string[], checkedAt: Date) {
  const seen = new Set<string>()
  const verified = new Set<string>()
  const manifests = new Set<string>()
  const issues = new Set<string>()
  for (const row of rows) {
    if (!id(row.zone)) {
      issues.add('unknown_zone')
      continue
    }
    seen.add(row.zone)
    const issue = row.purpose === 'backup' ? evidenceIssue(row, checkedAt) : 'not_backup'
    if (issue) {
      if (zones.includes(row.zone)) issues.add(issue)
      continue
    }
    // Match storage.policy across ALL valid backups, even outside the requested zones.
    manifests.add(manifest(row)!)
    verified.add(row.zone)
  }
  if (manifests.size > 1) {
    verified.clear()
    issues.add('manifest_conflict')
  }
  const missingZones = zones.filter(zone => !verified.has(zone))
  return {
    versionId, visibleZones: zones.filter(zone => seen.has(zone)),
    verifiedZones: zones.filter(zone => verified.has(zone)), missingZones,
    passed: missingZones.length === 0, issues: [...issues],
  }
}

export type CoverageResult = {
  checkedAt: Date
  requiredZones: string[]
  items: ReturnType<typeof coverageForVersion>[]
  issues: string[]
}

export async function coverageByAsset(reader: DatabaseReader,
  request: AssetRequest & { zones?: readonly string[] }): Promise<CoverageResult> {
  const zones = request.zones ?? defaultZones
  if (!validRequest(request) || !zones.length || zones.length > 32 || !zones.every(id))
    throw Error('invalid coverage request')
  const requiredZones = [...new Set(zones)]
  const { checkedAt, results } = await reader.read([
    locations([request.assetId], ['zone', 'purpose'], request.versionId),
  ])
  const rows = results[0]!
  const empty = (reason: string) => ({ checkedAt, requiredZones, items: [], issues: [reason] })
  // A truncated version could have a conflicting manifest just beyond the boundary.
  if (rows.length > maxRows) return empty('row_limit')
  if (!rows.every(hasVersion) || rows.some(row => row.asset_id !== request.assetId ||
      (request.versionId !== undefined && row.version_id !== request.versionId)))
    return empty('invalid_snapshot')
  if (!rows.length) return empty('unresolved')
  const versions = Map.groupBy(rows, row => row.version_id)
  const items = [...versions.keys()].sort().map(version =>
    coverageForVersion(version, versions.get(version)!, requiredZones, checkedAt))
  return { checkedAt, requiredZones, items, issues: [] }
}
