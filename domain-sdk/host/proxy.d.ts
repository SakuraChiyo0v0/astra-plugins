export interface ProxyConfig {
  url: string
  include: string[]
  exclude: string[]
}
export declare function proxyConfig(): ProxyConfig | null
export declare function shouldProxy(host: string, config?: ProxyConfig | null): boolean
export interface ProxiedResponse {
  status: number
  headers: Record<string, string>
  body: Buffer
}
export interface ProxiedRequestOptions {
  method?: string
  headers?: Record<string, string>
  body?: string | Buffer
  timeoutMs?: number
  proxyUrl?: string
  signal?: AbortSignal
}
export declare function proxiedRequest(url: string, options?: ProxiedRequestOptions): Promise<ProxiedResponse>
