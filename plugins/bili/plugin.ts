import { withServices } from './host.ts'
import { definePlugin, type PluginV1 } from '../../sdk/index.ts'
import { biliCommands } from './commands.ts'
import { worker } from './jobs.ts'

const commands = definePlugin(
  biliCommands.map(({ run, ...spec }) => ({
    ...spec,
    run: (ctx) => withServices(ctx.services.native, () => run(ctx)),
  })),
)

export default {
  ...commands,
  worker: (services, start) => withServices(services, () => start(worker)),
} satisfies PluginV1
