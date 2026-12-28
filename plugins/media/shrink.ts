/**
 * 按目标体积压视频（"压到 30MB 以内发得出去"），可选设备。
 *
 * 与 `media transcode` 的区别：那边是「改格式/分辨率」，这边是「给定体积上限，自己挑码率」，
 * 并且可以在别的设备上跑（PC 在线就用 PC，不在就用本机）。
 */
import { mkdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { AstraError, invalidInput } from '../../domain-sdk/host/errors.js'
import { getConfig } from '../../domain-sdk/host/config.js'
import { runFfmpeg } from '../../domain-sdk/host/ffmpeg.js'
import { device, type ShrinkTarget } from '../../domain-sdk/providers/device.js'
import { ffmpegArgs } from '../../domain-sdk/shared/shrink.ts'
import { mediaInfo, type MediaInfo } from './tools.ts'

export interface ShrinkOptions {
  input: string
  output?: string
  /** 目标体积（MB），默认 28（飞书单条上限 30MB） */
  targetMb?: number
  /** auto / 设备名 */
  device?: string
  /** 起始高度，缺省按源视频高度（不超过 1080） */
  maxHeight?: number
  signal?: AbortSignal
}

interface ShrinkResult {
  output: string
  device: string
  fallback: boolean
  bytes: number
  height: number
  bitrateKbps: number
  info: MediaInfo
}

/** 算一档码率：目标体积留 8% 余量，扣掉音轨。 */
export function bitrateForTarget(targetMb: number, durationSec: number, audioKbps = 96): number {
  if (!(durationSec > 0)) return 1500
  const budgetKbps = (targetMb * 8 * 1024) / durationSec
  const kbps = Math.floor(budgetKbps * 0.92 - audioKbps)
  return Math.min(20000, Math.max(120, kbps))
}

/** 高度阶梯：从源高度往下退，最高 1080。 */
export function heightLadder(sourceHeight: number | null, maxHeight = 1080): number[] {
  const start = Math.min(sourceHeight && sourceHeight > 0 ? sourceHeight : maxHeight, maxHeight)
  const ladder = [start, 1080, 720, 480].filter((h) => h <= start && h >= 240)
  return [...new Set(ladder)].sort((a, b) => b - a)
}

async function runLocal(input: string, output: string, height: number, bitrate: number, signal?: AbortSignal) {
  const r = await runFfmpeg(getConfig('music.ffmpeg'), ffmpegArgs(input, output, height, bitrate), signal, 900_000)
  if (r.code !== 0)
    throw new AstraError('FFMPEG_FAILED', `转码失败：${r.stderr.trim().slice(0, 300)}`, { exitCode: 5 })
}

async function targets(wanted: string): Promise<ShrinkTarget[]> {
  if (wanted === 'local') return [{ name: 'local' }]
  if (device) return device.shrinkTargets(wanted)
  if (wanted === 'auto') return [{ name: 'local' }]
  throw new AstraError('PLUGIN_DEPENDENCY_REQUIRED', '指定远端转码需要启用 device 插件', {
    exitCode: 3,
    hint: '请先安装并启用 device，或改用 --device local',
  })
}

export async function shrink(options: ShrinkOptions, signal?: AbortSignal): Promise<ShrinkResult> {
  const targetMb = options.targetMb ?? 28
  if (!(targetMb > 1 && targetMb <= 2048)) throw invalidInput('--target-mb 应在 1..2048 之间')

  const source = await mediaInfo(options.input, signal)
  const duration = Number(source.durationSec ?? 0)
  if (!duration) throw invalidInput('读不到时长，没法按体积压', '换 --width/--bitrate 走 media transcode')

  const out = options.output ?? options.input.replace(/\.[^.]+$/, '.small.mp4')
  await mkdir(path.dirname(path.resolve(out)), { recursive: true })

  const candidates = await targets((options.device ?? 'auto').trim())

  const targetBytes = targetMb * 1024 * 1024
  const heights = heightLadder(Number(source.height ?? 0) || null, options.maxHeight ?? 1080)
  let lastError: unknown = null
  let fallback = false

  for (const [idx, height] of heights.entries()) {
    for (const candidate of candidates) {
      const bitrate = bitrateForTarget(targetMb, duration)
      try {
        if (candidate.transcode) await candidate.transcode(options.input, out, height, bitrate)
        else await runLocal(options.input, out, height, bitrate, signal)
        const st = await stat(out)
        if (st.size <= targetBytes * 1.02) {
          return {
            output: out,
            device: candidate.name,
            fallback: fallback || idx > 0,
            bytes: st.size,
            height,
            bitrateKbps: bitrate,
            info: await mediaInfo(out, signal),
          }
        }
        fallback = true // 还是太大 → 降到下一档
      } catch (error) {
        lastError = error
        fallback = true
      }
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new AstraError('SHRINK_FAILED', `压不到 ${targetMb}MB 以内`, { exitCode: 5 })
}
