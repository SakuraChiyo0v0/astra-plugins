import { defineDomain } from '../../domain-sdk/host/domain.js'
import { mailCommands } from './commands.ts'

export const domain = defineDomain({
  name: 'mail',
  commands: mailCommands,
})
