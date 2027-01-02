import { createHash } from 'node:crypto'
import { z } from 'zod'
import { parseBatch, rootSchema, type Batch, type Observation } from '../../catalog/validation.ts'

const boothId = z.string().regex(/^[1-9][0-9]{0,18}$/)
const row = z.object({
  path: z.string().min(1).max(4096).transform(p => p.replaceAll('\\', '/'))
    .refine(p => !/[\x00-\x1f\x7f]|(?:^|\/)[a-z]:|:\/\//i.test(p) &&
      p.split('/').every(s => s.trim() && s !== '.' && s !== '..')),
  category: z.string().min(1).max(128).regex(/^[\p{L}\p{M}\p{N} _·&-]+$/u)
    .refine(s => s.trim() === s && !['review-required', 'booth-cached'].includes(s)),
  booth: boothId.optional(),
  modifiedAt: z.string().datetime().optional(),
}).strict()

const manifest = z.object({
  root: rootSchema, batchId: z.string(), sequence: z.number(), observedAt: z.string(),
  products: z.array(row.extend({ count: z.number().int().safe().nonnegative() })),
  packages: z.array(row.extend({
    bytes: z.string().regex(/^(0|[1-9][0-9]{0,18})$/),
    review: z.boolean().optional(),
  })),
  cachedBoothIds: z.array(boothId).optional(),
}).strict()

// Only the last component is eligible for display. Suppress suspicious tails
// before truncation so a cut cannot turn a private token into a visible prefix.
function displayTitle(path: string): string {
  const leaf = path.slice(path.lastIndexOf('/') + 1).normalize('NFKC')
    .replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '')
    .replace(/\.unitypackage$/i, '')
  const clean = leaf
    .replace(/【[^【】]*(?:淘宝|闲鱼|微信|群号|微博|抖音)[^【】]*】/g, ' ')
    .replace(/[\p{L}\p{N}_.+-]*@.*|(?:https?|ftp|www\.).*$/iu, '')
    .replace(/[a-z0-9-]+\.(?:com|net|org|jp|cn|pm|io|gg|me|cc|ly|xyz|co|ru|to|site|app|link|example|invalid)\b.*$/i, '')
    .replace(/(?:密码|密碼|口令|提取|解压|密钥|账号|帐号|账户|用户|姓名|地址|手机(?=号码?|\s*[:=+(\d])|电话|邮箱|微信|群号|分享|订单).*$/, '')
    .replace(/(?:淘宝|闲鱼|微博|抖音|联系|网盘|客户|私密|买家|收货|实名|轉載|提碼|通行码|パスワード|メール|電話|アカウント|連絡先|連絡方法).*$/, '')
    .replace(/(?:discord|wechat|telegram|cookie|(?:^|[^a-z])(?:qq|wx|tel(?:ephone)?(?![a-z])|mobile(?![a-z])|phone(?![a-z])|e-?mail|uid|user(?:name)?|account)).*$/i, '')
    .replace(/(?:^|[^a-z])(?:api[ _-]?key|key|secret|token|pass(?:word|code)?(?![a-z])|pwd|license|auth|bearer|sk-|gh[pousr]_|github_pat_).*$/i, '')
    .replace(/[\\/:=%?#&<>|⁄∕].*$/, '')
    .replace(/[a-f0-9]{16,}|[a-z0-9]{24,}|(?:\p{Nd}[\s.()_+-]*){5,}/giu, ' ')
    .replace(/\s+/g, ' ').trim()
  const title = clean.slice(0, 256).replace(/[\uD800-\uDBFF]$/, '').trim()
  return /[\p{L}\p{N}]/u.test(title) ? title : '未命名素材'
}

function fingerprint(parts: unknown[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

// No inference of compatibility, license or content equality from inventory data.
export function convert(input: unknown): Batch {
  const parsed = manifest.safeParse(input)
  if (!parsed.success) throw Error('invalid VRChat manifest')
  const { products, packages, cachedBoothIds, ...header } = parsed.data
  const cached = new Set(cachedBoothIds)
  const { provider, account, rootId, scope } = header.root
  const observations: Observation[] = []
  const directories = new Map<string, { id:string, category:string, booth?:string, remaining:number }>()
  const files = new Set(packages.map(p => p.path))

  function make(r: z.infer<typeof row>, kind: 'directory' | 'file', bytes?: string): Observation {
    const key = fingerprint([provider, account, rootId, scope, kind, r.path])
    // This is a stable inventory candidate only. Never populate generation
    // or verification from a path, observed length, or modification timestamp.
    const versionId = 'candidate-' + fingerprint([key, bytes, r.modifiedAt])
    const tags = [r.category]
    if (r.booth && cached.has(r.booth)) tags.push('booth-cached')
    return {
      objectId: 'vrc-' + key, path: r.path, kind,
      assetId: 'vrchat-' + key, versionId,
      ...(r.modifiedAt ? { modifiedAt: r.modifiedAt } : {}),
      title: displayTitle(r.path), type: kind === 'file' ? 'vrchat.package' : 'vrchat.product',
      tags, refs: r.booth ? [{ system: 'booth', id: r.booth }] : [],
    }
  }

  for (const r of products) {
    const item = make(r, 'directory')
    if (directories.has(r.path)) throw Error('duplicate product path')
    directories.set(r.path, { id: item.objectId, category: r.category, booth: r.booth, remaining: r.count })
    observations.push(item)
  }
  for (const r of [...products, ...packages]) {
    for (let i = r.path.indexOf('/'); i !== -1; i = r.path.indexOf('/', i + 1)) {
      if (files.has(r.path.slice(0, i))) throw Error('file used as directory')
    }
  }
  for (const r of packages) {
    let parent
    for (let i = r.path.lastIndexOf('/'); i > 0; i = r.path.lastIndexOf('/', i - 1)) {
      const match = directories.get(r.path.slice(0, i))
      if (!match) continue
      if (parent || r.category !== match.category || (r.booth && match.booth && r.booth !== match.booth))
        throw Error('ambiguous product association')
      parent = match
    }
    const item = make({ ...r, booth: r.booth ?? parent?.booth }, 'file', r.bytes)
    if (parent) {
      parent.remaining--
      item.parentId = parent.id
    }
    item.bytes = r.bytes
    if (r.review) item.tags!.push('review-required')
    observations.push(item)
  }
  for (const d of directories.values()) {
    if (d.remaining !== 0) throw Error('product count mismatch')
  }
  return parseBatch({ ...header, schema: 'observation/v1', coverage: 'partial',
    reason: 'manifest_only', observations })
}
