export interface QrImage {
  path: string
  size: number
  base64: string
  content: string
}
export interface QrText {
  art: string
  content: string
}
export declare function writeQrPng(
  content: string,
  filePath: string,
  options?: {
    scale?: number
    margin?: number
  },
): QrImage
export declare function renderQrText(
  content: string,
  options?: {
    margin?: number
  },
): QrText
