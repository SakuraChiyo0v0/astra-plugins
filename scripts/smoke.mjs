import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const read = file => readFileSync(file,'utf8')
const meta = JSON.parse(read('plugin.json'))
const commands = JSON.parse(read('commands.json'))
const { default:plugin } = await import('data:text/javascript;base64,' + Buffer.from(read(meta.entry)).toString('base64'))
if (meta.hooks.includes('domain')) {
  assert.deepEqual(Object.keys(plugin), ['domain'])
  assert.equal(typeof plugin.domain, 'function')
  assert.ok(commands.length > 0 && commands.every((c,i)=>c.handler==='run'+i))
} else {
  assert.deepEqual(Object.keys(plugin.handlers).sort(), commands.map(c=>c.handler).sort())
}
assert.deepEqual(Object.keys(plugin.library??{}).sort(), [...(meta.exports??[])].sort())
assert.equal(typeof plugin.worker==='function',meta.hooks.includes('worker'))
if(meta.id==='bili-media') {
  assert.equal(plugin.library.qualityName(80),'1080P')
  assert.deepEqual(plugin.library.parsePageSelection('3-1,1').indexes,[0,1,2])
}
if(meta.id==='bili') {
  assert.equal(commands.length,44)
  const result=await plugin.handlers.account({services:{native:{session:{view:()=>null}}}})
  assert.equal(result.data.loggedIn,false)
}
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
