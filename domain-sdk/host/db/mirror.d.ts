export interface MirrorTrack {
  platform: string
  id: string
  title: string
  artists: string[]
  album: string | null
  durationMs: number | null
  path: string
  bytes?: number | null
  audioSha256?: string | null
}
export interface MirrorFile {
  platform: string
  nativeId: string
  kind: string
  title: string
  artists?: string | null
  album?: string | null
  durationMs?: number | null
  meta?: unknown
  path: string
  bytes?: number | null
  sha256?: string | null
}
export declare function mirrorFile(entry: MirrorFile): Promise<boolean>
export declare function mirrorTrack(entry: MirrorTrack): Promise<boolean>
