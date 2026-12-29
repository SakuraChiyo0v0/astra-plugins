import { definePlugin, type CommandSpec } from '../../sdk/index.ts'
import { execute } from './sync.ts'

const limit = { page:{ type:'string' as const, description:'页码，从 1 开始' }, limit:{ type:'string' as const, description:'最多返回 1 到 50 条，默认 10' } }
function command(action:string, summary:string, args='', options:CommandSpec['options']={}, count=0) {
  const name = 'bili-music-sync '+action
  return { name, summary, usage:('astra '+name+' '+args).trim(), options, minArgs:count, maxArgs:count }
}
export default definePlugin([
  command('add','绑定音乐收藏夹，只记录当前基线','--folder <ID>',{
    folder:{ type:'string',description:'B 站收藏夹 ID' },
  }),
  command('run','扫描新增并匹配曲目，正式执行可能产生模型用量','[--due] [--dry-run]',{
    due:{ type:'boolean',description:'仅在退避到期后执行' },
    'dry-run':{ type:'boolean',description:'仅列新增，不写状态或调用模型' },
  }),
  command('status','查看音乐收藏同步状态、退避时间和错误'),
  command('pending','查看待确认曲目及候选版本','[--limit <n>] [--page <n>]',limit),
  command('history','查看已处理的视频、匹配结果和平台链接','[--limit <n>] [--page <n>]',limit),
  command('resolve','确认候选、跳过或重试','<BV号> <wy:ID|skip|retry>',{},2),
].map(spec => ({ ...spec, run:ctx => execute(ctx,spec.name.split(' ')[1]!) })))
