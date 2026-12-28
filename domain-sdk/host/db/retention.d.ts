import { AstraError } from '../errors.ts'
import type { Database } from './index.ts'
export declare function holds(ids: string[], db?: Database): Promise<Map<string, string>>
export declare function guard(ids: string[]): Promise<void>
