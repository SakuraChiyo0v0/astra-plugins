import { defineDomain } from '../../domain-sdk/host/domain.js'
import { modelCommands } from './commands.ts'

export const domain = defineDomain({
  name: 'model',
  commands: modelCommands,
})
