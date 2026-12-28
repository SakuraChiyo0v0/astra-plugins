import { type ParseArgsConfig } from 'node:util'
export type OptionSpec = NonNullable<ParseArgsConfig['options']>[string] & {
  description: string
  valueName?: string
}
export interface CommandContext {
  positionals: string[]
  values: Record<string, string | boolean | string[] | undefined>
  signal: AbortSignal
}
export interface CommandResult {
  data: unknown
  warnings?: string[]
  table?: {
    headers: string[]
    rows: (string | number | null)[][]
  }
}
export interface Command {
  name: string
  summary: string
  usage: string
  notes?: string[]
  options?: Record<string, OptionSpec>
  minArgs?: number
  maxArgs?: number
  hidden?: boolean
  localOnly?: boolean
  run: (ctx: CommandContext) => Promise<CommandResult>
}
