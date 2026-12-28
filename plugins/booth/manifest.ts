import { defineDomain } from '../../domain-sdk/host/domain.js'
import { boothCommands } from './commands.ts'

export const domain = defineDomain({
  name: 'booth',
  commands: boothCommands,
})
