export type PrincipalKind = 'owner' | 'user' | 'bot' | 'service'
export interface Identity {
  id: string
  kind: PrincipalKind
  name: string
  source: 'env' | 'file' | 'local'
  tokenId?: string
  readOwnerAssets?: boolean
  readBiliHistory?: boolean
  pluginScopes?: string[]
  readPublicGithub?: boolean
}
export declare function currentIdentity(): Identity
