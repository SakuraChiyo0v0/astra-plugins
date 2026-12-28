import { type Conn, type Dialect } from './adapter.ts'
export interface Database {
  conn: Conn
  dialect: Dialect
  url: string
}
export declare function redact(url: string): string
export declare function openDatabase(url?: string): Promise<Database>
