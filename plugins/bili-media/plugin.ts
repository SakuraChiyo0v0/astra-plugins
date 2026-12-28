import { parsePageSelection } from './pages.ts'

const QUALITY_NAMES: Record<number, string> = {
  127: '8K',
  126: '杜比视界',
  125: 'HDR',
  120: '4K',
  116: '1080P60',
  112: '1080P+',
  80: '1080P',
  74: '720P60',
  64: '720P',
  32: '480P',
  16: '360P',
  6: '240P',
}

export default {
  descriptors: [],
  handlers: {},
  library: {
    parsePageSelection,
    qualityName: (id: number) => QUALITY_NAMES[id] ?? String(id) + 'P',
    qualityNames: () => ({ ...QUALITY_NAMES }),
  },
}
