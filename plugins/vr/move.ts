type Snapshot = {
  groups: { name: string; type: string; count: number; capacity: number | null; displayName: string }[]
  favorites: { id: string; favoriteId: string; type: string; tags: string[] }[]
}

export function planMove(data: Snapshot, world: string, group: string) {
  const matches = data.favorites.filter(x => x.favoriteId === world)
  const row = matches[0]
  const from = data.groups.find(x => x.name === row?.tags[0])
  const to = data.groups.find(x => x.name === group)
  if (!world.startsWith('wrld_') || matches.length !== 1 || !row?.id.startsWith('fvrt_') ||
      row.tags.length !== 1 || !from || !to || from.name === group ||
      !['world', 'vrcPlusWorld'].includes(row.type) || row.type !== from.type || to.type !== row.type ||
      !to.capacity || !(to.count < to.capacity)) throw Error('收藏不唯一、分组无效、跨类型或目标已满')
  return { world, record: row.id, type: row.type, from: from.name, group,
    sourceName: from.displayName, targetName: to.displayName }
}

export async function moveFavorite(plan: ReturnType<typeof planMove>, io: {
  read(): Promise<Snapshot>
  remove(id: string): Promise<unknown>
  add(group: string): Promise<unknown>
}) {
  const current = planMove(await io.read(), plan.world, plan.group)
  if (Object.entries(current).some(([key, value]) => plan[key as keyof typeof plan] !== value))
    throw Error('收藏已变化，请重新预览')
  async function locate() {
    const snapshot = await io.read().catch(() => { throw Error('无法回查，请核对 ' + plan.world + ' 原组 ' + plan.from) })
    const rows = snapshot.favorites.filter(x => x.favoriteId === plan.world)
    if (!rows.length) return null
    if (rows.length !== 1 || rows[0]?.tags.length !== 1 || rows[0].type !== plan.type)
      throw Error('收藏状态异常，请核对 ' + plan.world)
    return rows[0].tags[0]
  }
  try {
    await io.remove(plan.record)
    await io.add(plan.group)
  } catch {
    // A timeout may occur after the server committed the change.
  }
  let at = await locate()
  if (at === plan.group) return { ok: true, detail: plan }
  if (at === null) {
    try { await io.add(plan.from) } catch { /* Verify even after a lost response. */ }
    at = await locate()
    if (at === plan.group) return { ok: true, detail: plan }
  }
  throw Error((at === plan.from ? '移动失败，已确认收藏在原组 ' : '移动未确认，请立即核对 ') + plan.world + ' ' + plan.from)
}
