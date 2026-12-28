import { type Database } from './db/index.ts'
import type { Conn } from './db/adapter.ts'
export declare function one<T>(sql: string, params?: unknown[]): Promise<T | undefined>
export declare function all<T>(sql: string, params?: unknown[]): Promise<T[]>
export declare function run(sql: string, params?: unknown[]): Promise<number>
export declare function tx<T>(fn: (conn: Conn) => Promise<T>): Promise<T>
export declare function num(value: unknown): number
export declare function numOrNull(value: unknown): number | null
export declare function recordSubscriptionRun(
  subscriptionId: string,
  ranAt: string,
  newTracks: number,
  jobId: string | null,
  note: string | null,
): Promise<void>
