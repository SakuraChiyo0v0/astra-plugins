export interface ShrinkTarget {
  name: string
  /** 缺省由消费者在本地处理。远端目标只能用给定参数压视频，不暴露 SSH 配置。 */
  transcode?: (input: string, output: string, height: number, bitrate: number) => Promise<void>
}

export interface DeviceApi {
  shrinkTargets(wanted: string): Promise<ShrinkTarget[]>
}

export declare const device: Readonly<DeviceApi> | undefined
