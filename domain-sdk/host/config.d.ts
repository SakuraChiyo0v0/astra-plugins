export interface ConfigKey {
  key: string
  description: string
  default: string
  secret?: boolean
  validate?: (value: string) => string | null
}
export declare function getConfig(key: string): string
export declare function setConfig(key: string, value: string): void
export declare function musicRoot(): string
