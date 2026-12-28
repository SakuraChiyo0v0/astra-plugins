import { defineDomain } from '../../domain-sdk/host/domain.js'
import { novelCommands } from './commands.ts'

export const domain = defineDomain({
  name: 'novel',
  commands: novelCommands,
})
