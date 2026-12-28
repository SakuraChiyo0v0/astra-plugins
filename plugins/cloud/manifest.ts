import { defineDomain } from '../../domain-sdk/host/domain.js'
import { cloudCommands } from './commands.ts'

export const domain = defineDomain({
  name: 'cloud',
  dependsOn: ['quark'],
  commands: cloudCommands,
})
