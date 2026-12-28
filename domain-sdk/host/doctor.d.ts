export type CheckKind = 'required' | 'domain' | 'optional'
export interface Check {
  name: string
  ok: boolean
  detail: string
  kind: CheckKind
  hint?: string
}
export declare function checkWritable(dir: string): {
  ok: boolean
  detail: string
}
