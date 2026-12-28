export interface RunResult {
  code: number
  stdout: string
  stderr: string
}
export declare function ffmpegPath(configured: string): string
export declare function runBinary(
  bin: string,
  args: string[],
  signal?: AbortSignal,
  timeoutMs?: number,
): Promise<RunResult>
export declare function runFfmpeg(
  configured: string,
  args: string[],
  signal?: AbortSignal,
  timeoutMs?: number,
): Promise<RunResult>
export declare function runFfprobe(
  configured: string,
  args: string[],
  signal?: AbortSignal,
  timeoutMs?: number,
): Promise<RunResult>
export interface ProbeResult {
  durationSec: number | null
  videoCodec: string | null
  audioCodec: string | null
  width: number | null
  height: number | null
}
export declare function probe(file: string, configured: string, signal?: AbortSignal): Promise<ProbeResult>
