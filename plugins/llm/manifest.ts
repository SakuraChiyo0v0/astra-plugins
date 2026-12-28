import { defineDomain } from '../../domain-sdk/host/domain.js'
import { llmCommands } from './commands.ts'

export const domain = defineDomain({
  name: 'llm',
  commands: llmCommands,
})
