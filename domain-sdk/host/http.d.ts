export interface HttpOptions {
  redirect?: 'error' | 'manual'
  method?: string
  headers?: Record<string, string>
  body?: string
  timeoutMs?: number
  retries?: number
  signal?: AbortSignal
}
export declare function httpRequest(url: string, options?: HttpOptions): Promise<Response>
export declare function httpJson<T = unknown>(url: string, options?: HttpOptions): Promise<T>
export declare function safeHost(url: string): string
