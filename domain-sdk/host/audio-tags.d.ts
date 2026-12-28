export type AudioFormat = 'flac' | 'mp3' | 'm4a' | 'ogg' | 'unknown'
export interface TagData {
  title: string
  artists: string[]
  album: string | null
  albumArtists: string[]
  date: string | null
  trackNo: number | null
  trackTotal: number | null
  discNo: number | null
  publisher: string | null
  lyrics: string | null
  cover: {
    mime: string
    data: Buffer
  } | null
  source: {
    platform: string
    id: string
  }
  extra?: Record<string, string>
}
interface FlacBlock {
  type: number
  data: Buffer
}
export declare function hasCoverArt(file: Buffer): boolean
export declare function extractCoverArt(file: Buffer): {
  mime: string
  data: Buffer
} | null
export interface ExistingTags {
  title: string | null
  artists: string[]
  album: string | null
  albumArtists: string[]
  lyrics: string | null
}
export declare function readTags(file: Buffer): ExistingTags
export declare function audioPayload(file: Buffer, format: AudioFormat): Buffer
export declare function writeTags(
  path: string,
  format: AudioFormat,
  tags: TagData,
): Promise<{
  written: boolean
  reason: string | null
}>
