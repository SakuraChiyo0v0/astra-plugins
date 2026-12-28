export type DialectName = 'postgres' | 'mysql' | 'sqlite'
export interface Conn {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>
  exec(sql: string, params?: unknown[]): Promise<number>
  tx<T>(fn: (conn: Conn) => Promise<T>): Promise<T>
  ping(): Promise<boolean>
  close(): Promise<void>
}
export interface DdlTypes {
  id: string
  text: string
  int: string
  bigint: string
  json: string
  bool: string
  ts: string
}
export interface Dialect {
  name: DialectName
  label: string
  ddl: DdlTypes
  convert(sql: string): string
  quoteIdent(name: string): string
  upsertClause(keys: string[], cols: string[]): string
  autoId: string
  backupKind: 'sqlite-vacuum' | 'pg-dump' | 'mysql-dump'
}
