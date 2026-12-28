import { defineDomain } from '../../domain-sdk/host/domain.js'
import { heyboxCommands } from './commands.ts'

export const domain = defineDomain({
  name: 'heybox',
  commands: heyboxCommands,
})
