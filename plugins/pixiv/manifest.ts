import { defineDomain } from '../../domain-sdk/host/domain.js'
import { pixivCommands } from './commands.ts'

export const domain = defineDomain({
  name: 'pixiv',
  commands: pixivCommands,
})
