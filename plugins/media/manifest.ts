import { defineDomain } from '../../domain-sdk/host/domain.js'
import { mediaCommands } from './commands.ts'

export const domain = defineDomain({
  name: 'media',
  commands: mediaCommands,
})
