import { defineDomain } from '../../domain-sdk/host/domain.js'
import { weatherCommands } from './commands.ts'

export const domain = defineDomain({
  name: 'weather',
  commands: weatherCommands,
})
