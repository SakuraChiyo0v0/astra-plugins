import { defineDomain } from '../../domain-sdk/host/domain.js'
import { lolCommands } from './commands.ts'

export const domain = defineDomain({
  name: 'lol',
  commands: lolCommands,
})
