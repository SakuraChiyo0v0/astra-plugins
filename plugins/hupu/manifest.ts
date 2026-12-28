import { defineDomain } from '../../domain-sdk/host/domain.js'
import { hupuCommands } from './commands.ts'

export const domain = defineDomain({
  name: 'hupu',
  commands: hupuCommands,
})
