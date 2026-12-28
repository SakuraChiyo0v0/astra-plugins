import type { Command } from './command.ts'
export interface DoctorCheck {
  name: string
  ok: boolean
  detail: string
  kind: 'required' | 'domain' | 'optional'
  hint?: string
}
export interface DoctorContext {
  add: (check: DoctorCheck) => void
  checkWritable: (dir: string) => {
    ok: boolean
    detail: string
  }
  ensureExists: (dir: string) => void
  watchDisk: (name: string, dir: string) => void
}
export interface SessionView {
  domain: string
  label: string
  state: 'logged_in' | 'not_logged_in' | 'stale_file'
  account: string | null
  digest: string | null
  savedAt: string | null
  fileIssue: string | null
  howToLogin: string
}
export interface SessionProvider {
  domain: string
  view: () => SessionView
  clear: () => void
}
export interface AdoptIdentity {
  platform: string
  nativeId: string
  title: string
  artists: string | null
  album: string | null
  meta: Record<string, unknown>
  via: string
}
export type AdoptIdentityResolver = (file: {
  abs: string
  base: string
  ext: string
  kind: string
}) => AdoptIdentity | null
export interface DomainModule {
  replaceable?: boolean
  name: string
  dependsOn?: string[]
  commands: Command[]
  doctor?: (ctx: DoctorContext) => Promise<void>
  sessions?: SessionProvider[]
  adoptIdentity?: AdoptIdentityResolver
}
export declare function defineDomain(domain: DomainModule): DomainModule
