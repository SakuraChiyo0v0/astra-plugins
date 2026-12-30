import { invalidInput } from '../../domain-sdk/host/errors.js'
import type { Command } from '../../domain-sdk/host/command.js'
import { toUser } from './data.ts'

// 旧账号的短 ID 区分大小写，不做 trim 或大小写转换。
export const isShortUserId = (value: string) => /^[A-Za-z0-9]{10}$/.test(value)

export function id(value: string, prefix: 'usr' | 'wrld') {
  if (prefix === 'usr' && isShortUserId(value)) return value
  if (!new RegExp('^' + prefix + '_[a-zA-Z0-9][a-zA-Z0-9-]*$').test(value)) throw invalidInput(prefix === 'usr' ? '需要 usr_ 开头的用户 ID 或 10 位字母数字短 ID' : '需要 wrld_ 开头的有效 ID')
  return value
}

export function launch(location: string, shortName?: string) {
  const [worldId, instanceId, ...extra] = location.split(':')
  if (!worldId || !instanceId || extra.length || /[\s/?#&]/.test(instanceId)) throw invalidInput('需要完整的 wrld_xxx:instanceId')
  const query = new URLSearchParams({ worldId: id(worldId, 'wrld'), instanceId })
  if (shortName) query.set('shortName', shortName)
  return 'https://vrchat.com/home/launch?' + query
}

export function profilePatch(values: Record<string, unknown>) {
  const patch: {bio?: string; bioLinks?: string[]} = {}
  if (typeof values.bio === 'string') patch.bio = values.bio
  if (values.links !== undefined) {
    let links: unknown
    try { links = JSON.parse(String(values.links)) } catch { throw invalidInput('--links 需要 JSON 数组') }
    if (!Array.isArray(links) || !links.every(link => {
      if (typeof link !== 'string' || !URL.canParse(link)) return false
      const url = new URL(link)
      return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password
    })) throw invalidInput('个人链接需为 HTTP(S) 地址数组')
    patch.bioLinks = links
  }
  if (!Object.keys(patch).length) throw invalidInput('请指定 --bio 或 --links')
  return patch
}

export function room(world: string, ownerId: string, values: Record<string, unknown>) {
  const type = String(values.type ?? 'private')
  const region = String(values.region ?? 'jp')
  if (!['private','friends','hidden','public'].includes(type) || !['us','use','eu','jp'].includes(region))
    throw invalidInput('不支持的房间类型或区域')
  if (values['invite-plus'] && type !== 'private') throw invalidInput('--invite-plus 仅适用于 private')
  return { worldId: id(world, 'wrld'), type, region, ...(type === 'public' ? {} : {ownerId}),
    ...(type === 'private' ? {canRequestInvite: Boolean(values['invite-plus'])} : {}) }
}

export type Profile = Parameters<typeof toUser>[0] & {bio?: string; bioLinks?: string[]; date_joined?: string}
export function profile(raw: Profile) {
  return {...toUser(raw), bio: raw.bio ?? null, bioLinks: raw.bioLinks ?? [], joined: raw.date_joined ?? null}
}

export const linkCommand: Command = {
  name: 'vr instance link', summary: '生成房间启动链接，不授予额外访问权限',
  usage: 'astra vr instance link <wrld_xxx:instanceId> [--short-name 名称]',
  minArgs: 1, maxArgs: 1, options: {'short-name': {type:'string',description:'已有的 shortName'}},
  async run({positionals,values}) {
    return {data:{url: launch(positionals[0]!, values['short-name'] as string | undefined)}}
  },
}
