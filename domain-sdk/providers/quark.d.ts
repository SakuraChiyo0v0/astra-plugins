interface QuarkNode {
  fid: string
  name: string
  dir: boolean
  size: number
}

/** 只暴露网盘操作和脱敏状态。调用方不能读取现有 cookie。 */
export interface QuarkApi {
  readonly CLIENT_UA: string
  humanSize(bytes: number): string
  credentialStatus(): { configured: boolean; preview: string; savedAt: string | null }
  open(): Readonly<QuarkSession>
}

export interface QuarkSession {
  childrenAll(fid: string, signal?: AbortSignal): Promise<QuarkNode[]>
  resolveNode(path: string, signal?: AbortSignal): Promise<QuarkNode | null>
  downloadUrls(fids: string[], signal?: AbortSignal): Promise<Map<string, string>>
  makeFolder(parentFid: string, name: string, signal?: AbortSignal): Promise<string>
  moveFiles(fids: string[], toPdirFid: string, signal?: AbortSignal): Promise<void>
  deleteFiles(fids: string[], signal?: AbortSignal): Promise<void>
}

export declare const quark: Readonly<QuarkApi>
