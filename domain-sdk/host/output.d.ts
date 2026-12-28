import { AstraError } from './errors.ts'
export interface Ok<T> {
  ok: true
  data: T
  warnings?: string[]
}
export interface Fail {
  ok: false
  error: {
    code: string
    message: string
    hint: string | null
    retryable: boolean
    details?: unknown
  }
}
export declare function okResult<T>(data: T, warnings?: string[]): Ok<T>
export interface TableView {
  headers: string[]
  rows: (string | number | null)[][]
}
export declare function progress(event: string, fields?: Record<string, unknown>): void
