import { defineDomain } from '../../domain-sdk/host/domain.js'
import { steamCommands } from './commands.ts'

export const domain = defineDomain({
  name: 'steam',
  commands: steamCommands,
})
