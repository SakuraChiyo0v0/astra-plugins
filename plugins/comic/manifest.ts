import { defineDomain } from '../../domain-sdk/host/domain.js'
import { comicCommands } from './commands.ts'

export const domain = defineDomain({
  name: 'comic',
  commands: comicCommands,
})
