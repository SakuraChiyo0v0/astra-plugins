import { defineDomain } from '../../domain-sdk/host/domain.js'
import { quarkCommands } from './commands.ts'

export const domain = defineDomain({
  name: 'quark',
  commands: quarkCommands,
})
