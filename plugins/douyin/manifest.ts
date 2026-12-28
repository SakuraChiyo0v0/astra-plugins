import { defineDomain } from '../../domain-sdk/host/domain.js'
import { douyinCommands } from './commands.ts'

export const domain = defineDomain({
  name: 'douyin',
  commands: douyinCommands,
})
