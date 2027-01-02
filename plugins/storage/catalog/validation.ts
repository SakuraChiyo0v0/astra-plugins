import { z } from 'zod'

const id = z.string().min(1).max(256).regex(/^[^\x00-\x1f\x7f]+$/).refine(s => s.trim() === s && !s.includes('://'))
const path = z.string().min(1).max(4096).refine(s =>
  !/[\\\x00-\x1f\x7f]/.test(s) && !s.includes('://') &&
  !/^[a-z][a-z0-9+.-]*:/i.test(s) &&
  s.split('/').every(p => p && p !== '.' && p !== '..' && !/^[a-z]:/i.test(p)))
const digest = z.string().regex(/^[0-9a-f]{64}$/)
const date = z.string().datetime().refine(s => Number.isFinite(Date.parse(s)))
export const rootSchema = z.object({
  provider:id, account:id, rootId:id, scope:id, zone:id,
  tier:z.enum(['pc','nas','cloud']), purpose:z.enum(['backup','cold','working'])
}).strict()
const observation = z.object({
  objectId:id, path, kind:z.enum(['file','directory','source','accepted']),
  generation:id.optional(), bytes:z.string().regex(/^(0|[1-9][0-9]{0,18})$/)
    .refine(s => /^\d{1,19}$/.test(s) && BigInt(s) <= 9223372036854775807n).optional(),
  parentId:id.optional(), modifiedAt:date.optional(),
  assetId:id, versionId:id, title:id, type:id, license:id.optional(),
  tags:z.array(id).max(256).optional(),
  refs:z.array(z.object({system:id,id}).strict()).max(256).optional(),
  dependencies:z.array(z.object({
    assetId:id,versionId:id.optional(),required:z.boolean(),relation:id
  }).strict()).optional(),
  members:z.array(z.object({path,sha256:digest.optional(),required:z.boolean()}).strict()).optional(),
  verification:z.object({
    result:z.enum(['restored','failed','checked']),checkedAt:date,expiresAt:date,
    expected:digest,actual:digest,
    memberChecks:z.array(z.object({path,actual:digest}).strict()).optional()
  }).strict().optional()
}).strict()
const batch = z.object({
  schema:z.literal('observation/v1'),batchId:id,root:rootSchema,
  sequence:z.number().int().positive().safe(),observedAt:date,
  coverage:z.enum(['complete','partial','failed']),
  reason:z.string().regex(/^[a-zA-Z0-9_.-]{1,64}$/).optional(),
  observations:z.array(observation)
}).strict()
export type Root = z.infer<typeof rootSchema>
export type Observation = z.infer<typeof observation>
export type Batch = z.infer<typeof batch>
export type Access = { roots:Root[], write?:boolean, verify?:boolean }

export function parseBatch(input:unknown):Batch {
  const parsed = batch.safeParse(input)
  if (!parsed.success) throw Error('invalid observation/v1')
  const b = parsed.data
  if (b.coverage === 'failed' && b.observations.length) throw Error('failed scan contains rows')
  const objects = new Set<string>(), paths = new Set<string>()
  for (const o of b.observations) {
    if (objects.has(o.objectId) || paths.has(o.path)) throw Error('ambiguous identity')
    objects.add(o.objectId)
    paths.add(o.path)
    if (o.members && new Set(o.members.map(m => m.path)).size !== o.members.length)
      throw Error('duplicate member')
    const v = o.verification
    if (v?.result === 'restored') {
      const checks = new Map(v.memberChecks?.map(m => [m.path,m.actual]))
      const required = o.members?.filter(m => m.required) ?? []
      if (!required.length || checks.size !== v.memberChecks?.length || checks.size !== required.length ||
          required.some(m => !m.sha256 || checks.get(m.path) !== m.sha256))
        throw Error('incomplete restoration evidence')
    }
    if (v && (o.kind !== 'file' || !o.generation || o.bytes == null ||
        Date.parse(v.checkedAt) > Date.parse(b.observedAt) ||
        Date.parse(v.expiresAt) <= Date.parse(v.checkedAt) ||
        (v.result !== 'failed' && v.actual !== v.expected)))
      throw Error('invalid verification')
  }
  return b
}
