import { coverageByAsset, plan } from './planning/index.ts'
import { definePlugin, type DatabaseQuery, type PluginCommand } from '../../sdk/index.ts'

type Mode = 'search' | 'where' | 'coverage' | 'plan'
type Row = Record<string, unknown>
const fold = (value: string) => value.normalize('NFKC').toLowerCase()
const option = (description: string) => ({ type: 'string' as const, description })
const identity = ['asset_id', 'version_id']
const location = [...identity, 'root_key', 'parent_asset_id', 'parent_version_id', 'provider', 'tier', 'zone', 'kind', 'bytes', 'coverage', 'observed_at', 'verified', 'expires_at']
const fields = {
  search: [...identity, 'title', 'type', 'tags', 'refs'],
  coverage: ['provider', 'tier', 'zone', 'coverage', 'observed_at', 'sequence', 'last_complete'],
  where: location,
}

function command(mode: Mode, summary: string): PluginCommand {
  const search = mode === 'search'
  const locate = mode === 'where' || mode === 'plan'
  return {
    name: 'storage ' + mode, summary,
    usage: 'astra storage ' + mode + (search ? ' [名称片段] [--tag 标签 | --booth 商品编号 | --asset 资产ID] [--parent 父资产ID [--parent-version 父版本ID]] [--type 类型]'
      : mode === 'plan' ? ' <资产ID> [其他资产ID...] [--version-id 单项版本ID]'
      : locate ? ' <资产ID> [--version-id 版本ID]' : ' [--asset 资产ID [--version-id 版本ID]]') +
      (mode === 'plan' ? '' : ' [--limit 20] [--before 游标]'),
    notes: ['仅查授权快照，不访问素材。未命中不能证明不存在。重新导入后请从第一页开始。'],
    minArgs: locate ? 1 : 0, maxArgs: mode === 'coverage' ? 0 : mode === 'plan' ? 32 : 1,
    options: {
      ...(mode === 'plan' ? {} : {limit: option('每页 1 到 50 条'), before: option('上一页 next 值')}),
      ...(mode === 'coverage' ? {asset: option('按资产检查版本的三区备份状态')} : {}),
      ...(search ? { tag: option('分类标签精确匹配'), booth: option('BOOTH 商品编号'),
        parent: option('只列出已确认归属的子项，未命中不能证明目录为空'),
        'parent-version': option('限定父资产版本，须同时给出 --parent'),
        asset: option('资产 ID'), type: option('资产类型') } : {}),
      ...(!search ? { 'version-id': option('精确版本 ID') } : {}),
    },
    async run(ctx) {
      const invalid = (): never => ctx.fail('INVALID_INPUT', '请检查筛选条件、页大小和游标', { exitCode: 2 })
      const db = ctx.services.database
      if (!db) return ctx.fail('FORBIDDEN', '需要本机 owner 和已批准的目录读取权限')
      const options = ctx.values
      const arg = ctx.positionals[0]
      for (const value of [...ctx.positionals, ...Object.values(options)]) {
        if (value !== undefined && (typeof value !== 'string' || !value.trim() || value.length > 256 || /[\x00-\x1f]/.test(value))) invalid()
      }
      const versionId = options['version-id'] as string | undefined
      if (mode === 'plan') {
        if (!arg || ctx.positionals.length > 32 || (versionId && ctx.positionals.length !== 1)) invalid()
        return { data: await plan(db, { assets: ctx.positionals.map(assetId => ({ assetId, versionId })) }) }
      }
      if (mode === 'coverage') {
        if (options.asset) {
          if (options.limit || options.before) invalid()
          return { data: await coverageByAsset(db, { assetId: String(options.asset), versionId }) }
        }
        if (versionId) invalid()
      }
      const size = String(options.limit ?? '20')
      if (!/^(?:[1-9]|[1-4]\d|50)$/.test(size)) invalid()
      const limit = Number(size)
      const where: NonNullable<DatabaseQuery['where']> = []
      function eq(column: string, value: unknown) {
        if (typeof value === 'string') where.push({ column, op: 'eq', value })
      }
      const needle = search && arg ? fold(arg.trim()) : undefined
      if (search) {
        if ([arg, options.tag, options.booth].filter(Boolean).length > 1) invalid()
        if (!needle && !options.tag && !options.booth && !options.asset && !options.type && !options.parent) invalid()
        if (options['parent-version'] && !options.parent) invalid()
        eq('parent_asset_id', options.parent)
        eq('parent_version_id', options['parent-version'])
        eq('asset_id', options.asset)
        eq('type', options.type)
        eq('tag', options.tag)
        if (options.booth) {
          if (!/^\d{1,20}$/.test(String(options.booth))) invalid()
          eq('ref_system', 'booth')
          eq('ref_id', options.booth)
        }
        if (needle) eq('term', [...needle].slice(0, 2).join(''))
      }
      if (locate) {
        if (!arg) invalid()
        eq('asset_id', arg)
        eq('version_id', options['version-id'])
      }
      const cursor = search ? 'version_key' : 'row_id'
      const lookup = search && Boolean(needle || options.booth || options.tag)
      if (options.before) {
        const value = String(options.before)
        if (!/^[1-9]\d{0,18}$/.test(value) || BigInt(value) > 9223372036854775807n) invalid()
        where.push({ column: cursor, op: 'beforeInteger', value })
      }
      const columns = fields[mode]
      const bound = needle && [...needle].length > 2 ? 500 : limit
      const { checkedAt, results } = await db.read([{
        from: lookup ? 'storage.search' : locate || search ? 'storage.locations' : 'storage.coverage',
        ...(lookup ? { join: { table: 'storage.locations', using: ['scope', 'version_key'] } } : {}),
        select: { ...Object.fromEntries(columns.map(column => [column, { column }])), row_id: { column: cursor } },
        where, distinct: search, descending: ['row_id'], limit: bound + 1,
      }])
      const rows = results[0]!
      const items: Row[] = []
      let scanned = 0
      for (const row of rows) {
        if (scanned >= bound || items.length === limit) break
        scanned++
        if (needle && !fold(String(row.title)).includes(needle)) continue
        const item: Row = Object.fromEntries(columns.map(key => [key, row[key]]))
        if (search) {
          const refs = Array.isArray(row.refs) ? row.refs : []
          item.booth = refs.filter(r => r?.system === 'booth' && /^\d{1,20}$/.test(r.id)).map(r => r.id)
          delete item.refs
        } else {
          item.root = 'root-' + String(locate ? row.root_key : row.row_id)
          delete item.root_key
        }
        if (locate) {
          if (!row.parent_asset_id || !row.parent_version_id) {
            item.parent_asset_id = null
            item.parent_version_id = null
          }
          item.verified = row.verified === true && Date.parse(String(row.expires_at)) > checkedAt.getTime()
          delete item.expires_at
        }
        items.push(item)
      }
      const truncated = scanned < rows.length
      const next = truncated ? String(rows[scanned - 1]!.row_id) : null
      return { data: { checkedAt, items, truncated, next },
        ...(truncated ? { warnings: ['结果未列完，请用 --before 继续或缩小范围。'] } : {}) }
    },
  }
}

export default definePlugin([
  command('search', '按名称、分类、类型、父资产、资产或 BOOTH 编号查目录'),
  command('where', '查询资产版本所在存储层和验证状态'),
  command('coverage', '查询授权目录扫描覆盖和最近完整批次'),
  command('plan', '为一个或多个资产估算取回需求并检查依赖，不执行操作'),
])
