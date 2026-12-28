import type { DomainPlugin } from '../sdk/index.ts'
import type { DomainModule } from './host/domain.js'
import type { DeviceApi } from './providers/device.js'
import type { QuarkApi } from './providers/quark.js'

/** 由 Astra 2 为已授权的原生业务域提供。entry 仅授予 Steam。 */
export interface DomainServices {
  readonly 'audio-tags': Readonly<typeof import('./host/audio-tags.js')>
  readonly audit: Readonly<typeof import('./host/audit.js')>
  readonly config: Readonly<typeof import('./host/config.js')>
  readonly confirm: Readonly<typeof import('./host/confirm.js')>
  readonly 'db/index': Readonly<typeof import('./host/db/index.js')>
  readonly 'db/migrations': Readonly<typeof import('./host/db/migrations.js')>
  readonly 'db/mirror': Readonly<typeof import('./host/db/mirror.js')>
  readonly 'db/retention': Readonly<typeof import('./host/db/retention.js')>
  readonly doctor: Readonly<typeof import('./host/doctor.js')>
  readonly domain: Readonly<typeof import('./host/domain.js')>
  readonly entry?: Readonly<typeof import('./host/entry.js')>
  readonly errors: Readonly<typeof import('./host/errors.js')>
  readonly ffmpeg: Readonly<typeof import('./host/ffmpeg.js')>
  readonly http: Readonly<typeof import('./host/http.js')>
  readonly identity: Readonly<typeof import('./host/identity.js')>
  readonly imagecheck: Readonly<typeof import('./host/imagecheck.js')>
  readonly jobs: Readonly<typeof import('./host/jobs.js')>
  readonly notify: Readonly<typeof import('./host/notify.js')>
  readonly output: Readonly<typeof import('./host/output.js')>
  readonly paths: Readonly<typeof import('./host/paths.js')>
  readonly 'private-file': Readonly<typeof import('./host/private-file.js')>
  readonly proxy: Readonly<typeof import('./host/proxy.js')>
  readonly qr: Readonly<typeof import('./host/qr.js')>
  readonly sessions: Readonly<typeof import('./host/sessions.js')>
  readonly state: Readonly<typeof import('./host/state.js')>
  readonly template: Readonly<typeof import('./host/template.js')>
}

export interface ProviderApis {
  device: Readonly<DeviceApi>
  quark: Readonly<QuarkApi>
}

export type DomainFactory<Api extends object = Record<string, unknown>> = DomainPlugin<
  DomainServices,
  DomainModule,
  Api
>
