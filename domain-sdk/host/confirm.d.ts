export interface PendingAction {
  token: string
  action: string
  binding: string
  preview: unknown
  createdAt: number
}
export interface PreparedPreview {
  status: 'needs_confirmation'
  action: string
  token: string
  expiresInSeconds: number
  preview: unknown
  next: string
}
export declare function prepare(
  purpose: string,
  action: string,
  params: unknown,
  preview: unknown,
  instruction: string,
): PreparedPreview
export declare function readPending(purpose: string): PendingAction | null
export declare function clearPending(purpose: string): boolean
export declare function consume(purpose: string, token: string, expectedAction?: string): PendingAction
export declare function bindingMatches(pending: PendingAction, params: unknown): boolean
