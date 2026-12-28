import { defineDomain } from '../../domain-sdk/host/domain.js'
import { deviceCommands } from './commands.ts'

export const domain = defineDomain({
  name: 'device',
  commands: deviceCommands,
})
