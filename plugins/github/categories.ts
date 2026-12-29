// 按场景优先级选主分类。SakuraRepo 是用户手动维护的个人集合，不按仓库作者自动扩充。
const categories: [string, string, RegExp][] = [
  ['AI', 'DSH - 插件', /\bdsh\b|deepseek.harness.*plugin/i],
  ['游戏与 VR', 'VRChat 与 VR', /vrchat|\bvrcx\b|openvr|virtual.reality/i],
  ['影音阅读', '哔哩哔哩', /bilibili|哔哩哔哩|b\s*站|bili-sync/i],
  ['AI', '模型网关', /(?:llm|ai|model).{0,12}(gateway|proxy)|模型网关|模型中转|litellm|cli.?proxy.?api|one-api|new-api/i],
  ['AI', 'Skill', /\b(skills?|mcp|agent-memory)\b|智能体技能/i],
  ['影音阅读', '阅读与电子书', /ebook|epub|电子书|阅读器|书源/i],
  ['游戏与 VR', '游戏与工具', /\b(game|gaming|minecraft|steam|lol)\b|游戏|英雄联盟/i],
  ['开发与部署', '机器人与自动化', /\b(automation|n8n|rpa|onebot)\b|astrbot|机器人|自动回复/i],
  ['实用软件', '浏览器增强', /browser.extension|chrome.extension|webextension|userscript|tampermonkey|油猴/i],
  ['实用软件', '设计与创作', /image.generation|image.edit|text.to.speech|design.system|3d.editor|生图|白板|绘图/i],
  ['开发与部署', 'NAS 与自部署', /self.host|docker|homelab|\bnas\b|webdav|自部署|网盘/i],
  ['影音阅读', '影音娱乐', /\b(music|video|audio|iptv|media-player)\b|音乐|视频|番剧/i],
  ['AI', 'AI', /\b(ai|llm|agents?|gpt|rag)\b|大模型|智能体/i],
  ['开发与部署', '开发工具与教程', /\b(cli|sdk|ide|developer|devtools|terminal|framework|tutorial)\b|开发工具|教程/i],
  ['实用软件', 'OpenSoftware', /desktop|electron|tauri|windows|macos|桌面/i],
]

export function suggest(repo: string, description: string | null | undefined, topics: string[], existing: string[] = []) {
  const text = [repo.split('/')[1]?.replaceAll('_', '-'), description, ...topics].join(' ')
  const matches = categories.filter(([, , pattern]) => pattern.test(text))
  const tags = matches.map(([, tag]) => tag)
  const first = existing[0]
  // 仅合并已知旧名称。保留用户自建列表，已有的多重归属也不做删除。
  const primary = first ? categories.find(([, tag]) => tag === first)?.[0] ?? first : matches[0]?.[0] ?? '待分类'
  return { primary, tags }
}
