import { host } from './host.ts'

interface Media {
  parsePageSelection(input: string, total?: number): { indexes: number[]; outOfRange: number[] }
  qualityName(id: number): string
  qualityNames(): Record<number, string>
}
function media(): Media {
  const library = host().dependencies['bili-media']
  if (!library?.parsePageSelection || !library.qualityName || !library.qualityNames)
    throw host().error('PLUGIN_DEPENDENCY', '缺少 bili-media 1.x 的分 P 或画质接口')
  return library as unknown as Media
}
export const parsePageSelection: Media['parsePageSelection'] = (...args) => media().parsePageSelection(...args)
export const qualityName = (id: number) => media().qualityName(id)
export const qualityNames = () => media().qualityNames()
