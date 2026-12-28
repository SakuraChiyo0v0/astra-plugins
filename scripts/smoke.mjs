import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const read = file => readFileSync(file,'utf8')
const meta = JSON.parse(read('plugin.json'))
const commands = JSON.parse(read('commands.json'))
const { default:plugin } = await import('data:text/javascript;base64,' + Buffer.from(read(meta.entry)).toString('base64'))
assert.deepEqual(Object.keys(plugin.handlers).sort(), commands.map(c=>c.handler).sort())
if (meta.id==='beatsaver') {
  const result = await plugin.handlers.info({
    positionals:['14ec2'], values:{}, signal:new AbortController().signal,
    services:{http:{ async getJson(_url,headers) {
      assert.equal(headers['User-Agent'],'astra-beatsaver/'+meta.version)
      return {id:'14ec2',metadata:{songName:'fixture',duration:293}}
    }}},
  })
  assert.equal(result.data.id,'14ec2')
  assert.equal(result.data.url,'https://beatsaver.com/maps/14ec2')
  assert.equal(result.data.durationText,'4:53')
}
console.log(JSON.stringify({id:meta.id,version:meta.version,node:process.version,platform:process.platform,commands:commands.length}))
