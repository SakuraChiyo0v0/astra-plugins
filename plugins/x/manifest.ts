import { defineDomain } from '../../domain-sdk/host/domain.js'
import { xCommands } from './commands.ts'

export const domain = defineDomain({
  name: 'x',
  commands: xCommands,
})
