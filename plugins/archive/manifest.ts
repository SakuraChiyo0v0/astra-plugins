import { defineDomain } from '../../domain-sdk/host/domain.js'
import { archiveCommands } from './commands.ts'

export const domain = defineDomain({
  name: 'archive',
  commands: archiveCommands,
})
