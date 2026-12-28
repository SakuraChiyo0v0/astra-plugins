export type ExitCode = 1 | 2 | 3 | 4 | 5 | 130
export declare class AstraError extends Error {
  readonly code: string
  readonly exitCode: ExitCode
  readonly hint: string | null
  readonly retryable: boolean
  readonly details: unknown
  constructor(
    code: string,
    message: string,
    options?: {
      exitCode?: ExitCode
      hint?: string
      retryable?: boolean
      details?: unknown
      cause?: unknown
    },
  )
}
export declare function invalidInput(message: string, hint?: string): AstraError
export declare function toAstraError(err: unknown): AstraError
