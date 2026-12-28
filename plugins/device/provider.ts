import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { AstraError, invalidInput } from '../../domain-sdk/host/errors.js'
import type { DeviceApi, ShrinkTarget } from '../../domain-sdk/providers/device.js'
import { ffmpegArgs } from '../../domain-sdk/shared/shrink.ts'
import { loadStore, pickDevice } from './store.ts'
import { remoteLine, run, sshBase, sshOnline, sshTarget } from './remote.ts'
import type { Device } from './types.ts'

async function runRemote(device: Device, input: string, output: string, height: number, bitrate: number) {
  const tmp = (device.tmpDir ?? '/tmp').replace(/\/+$/, '')
  const stamp = randomUUID()
  const remoteIn = `${tmp}/astra-in-${stamp}${/^\.[A-Za-z0-9]{1,12}$/.test(path.extname(input)) ? path.extname(input) : ''}`
  const remoteOut = `${tmp}/astra-out-${stamp}.mp4`

  const target = sshTarget(device)
  const scp = ['scp', '-o', 'BatchMode=yes']
  const up = await run([...scp, path.resolve(input), `${target}:${remoteIn}`], 600_000)
  if (up.code !== 0) {
    throw new AstraError('DEVICE_TRANSFER_FAILED', `上传到 ${device.name} 失败：${up.err.trim().slice(0, 200)}`, {
      exitCode: 5,
    })
  }

  try {
    const cmd = remoteLine(device, ['ffmpeg', ...ffmpegArgs(remoteIn, remoteOut, height, bitrate)])
    const enc = await run(['ssh', ...sshBase(device), cmd], 900_000)
    if (enc.code !== 0) {
      throw new AstraError(
        'FFMPEG_FAILED',
        `${device.name} 转码失败：${(enc.err || enc.out).trim().slice(0, 300)}`,
        { exitCode: 5 },
      )
    }

    const down = await run([...scp, `${target}:${remoteOut}`, path.resolve(output)], 600_000)
    if (down.code !== 0) {
      throw new AstraError(
        'DEVICE_TRANSFER_FAILED',
        `从 ${device.name} 取回失败：${down.err.trim().slice(0, 200)}`,
        { exitCode: 5 },
      )
    }
  } finally {
    const clean = device.os === 'windows' ? ['cmd', '/c', 'del', '/q'] : ['rm', '-f', '--']
    await run(['ssh', ...sshBase(device), remoteLine(device, [...clean, remoteIn, remoteOut])], 30_000)
  }
}

async function shrinkTargets(wanted: string): Promise<ShrinkTarget[]> {
  const store = loadStore()
  let device: Device | null = null
  if (wanted !== 'auto') {
    device = store.devices[wanted] ?? null
    if (!device) throw invalidInput(`没有这个设备：${wanted}`, `已登记：${Object.keys(store.devices).join(', ')}`)
  } else {
    const online: Record<string, boolean> = {}
    const busy: Record<string, boolean> = {}
    for (const d of Object.values(store.devices)) {
      if (d.kind === 'local') {
        online[d.name] = true
        continue
      }
      online[d.name] = await sshOnline(d)
      if (online[d.name] && d.busyCmd) {
        const r = await run(['ssh', ...sshBase(d), d.busyCmd], 20_000)
        busy[d.name] = /\bBUSY\b/.test(r.out)
      }
    }
    device = pickDevice(store, { requires: ['ffmpeg'], online, busy }) ?? store.devices.nas ?? null
  }

  const candidates = new Set([device, store.devices.nas])
  const targets: ShrinkTarget[] = []
  for (const candidate of candidates) {
    if (!candidate) continue
    if (candidate.kind === 'local') targets.push({ name: candidate.name })
    else
      targets.push({
        name: candidate.name,
        transcode: (input, output, height, bitrate) => runRemote(candidate, input, output, height, bitrate),
      })
  }
  return targets.length ? targets : [{ name: 'local' }]
}

export const api = Object.freeze({ shrinkTargets } satisfies DeviceApi)
