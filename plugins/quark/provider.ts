import type { QuarkApi, QuarkSession } from '../../domain-sdk/providers/quark.js'
import { maskSecret } from '../../domain-sdk/shared/mask.ts'
import { deleteFiles, downloadUrls, makeFolder, moveFiles, CLIENT_UA } from './api.ts'
import { cloudCredential, cloudSession } from './auth.ts'
import { childrenAll, resolveNode } from './fs.ts'
import { humanSize } from './index.ts'

export const api = Object.freeze({
  CLIENT_UA,
  humanSize,
  open() {
    const scoped = cloudSession()
    return Object.freeze({
      childrenAll: (...args) => scoped(() => childrenAll(...args)),
      resolveNode: (...args) => scoped(() => resolveNode(...args)),
      downloadUrls: (...args) => scoped(() => downloadUrls(...args)),
      makeFolder: (...args) => scoped(() => makeFolder(...args)),
      moveFiles: (...args) => scoped(() => moveFiles(...args)),
      deleteFiles: (...args) => scoped(() => deleteFiles(...args)),
    } satisfies QuarkSession)
  },
  credentialStatus() {
    const saved = cloudCredential()
    return { configured: !!saved, preview: maskSecret(saved?.cookie), savedAt: saved?.savedAt ?? null }
  },
} satisfies QuarkApi)
