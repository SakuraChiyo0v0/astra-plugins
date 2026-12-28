import { defineDomain } from '../../domain-sdk/host/domain.js'
import { epicCommands } from './commands.ts'

export const domain = defineDomain({
  name: 'epic',
  commands: epicCommands,
})
