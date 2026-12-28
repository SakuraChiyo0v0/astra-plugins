export interface AuditEntry {
  action: string
  summary: string
  ok: boolean
  error?: string
  detail?: Record<string, unknown>
}
export interface AuditRecord extends AuditEntry {
  id: number
  at: string
  principal: string
  domain: string
}
export declare function audited<T>(entry: Omit<AuditEntry, 'ok' | 'error'>, fn: () => Promise<T>): Promise<T>
