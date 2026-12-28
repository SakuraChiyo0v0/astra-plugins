import { defineDomain } from '../../domain-sdk/host/domain.js'
import { xianyuCommands } from './commands.ts'

export const domain = defineDomain({
  name: 'xianyu',
  commands: xianyuCommands,
})
