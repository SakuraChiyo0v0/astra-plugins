import type { Database } from './index.ts'
import type { DialectName } from './adapter.ts'
export interface Migration {
  id: string
  summary: string
  renamedFrom?: string
  up: Record<DialectName, string[]>
  after?: (db: Database) => Promise<void>
}
export declare const MIGRATIONS: Migration[]
export interface AppliedMigration {
  id: string
  checksum: string
  applied_at: string
}
export interface MigrateResult {
  dialect: DialectName
  applied: string[]
  skipped: string[]
  current: number
  total: number
}
export declare function appliedMigrations(db: Database): Promise<AppliedMigration[]>
