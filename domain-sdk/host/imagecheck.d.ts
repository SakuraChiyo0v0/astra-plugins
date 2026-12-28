export interface VerifyResult {
  ok: boolean
  reason?: string
}
export declare function verifyImage(buf: Buffer, ext?: string): VerifyResult
