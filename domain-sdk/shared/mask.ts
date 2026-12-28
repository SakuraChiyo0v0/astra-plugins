/** 只显示前后各 4 位，够判断"是不是换了 token"，又不会把凭证写进聊天记录。 */
export function maskSecret(value: string | undefined): string {
  if (!value) return '（未配置）'
  const v = value.trim()
  if (v.length <= 2) return '***'
  if (v.length <= 10) return v.slice(0, 2) + '***'
  return `${v.slice(0, 4)}…${v.slice(-4)}（${v.length} 字符）`
}
