// 此文件只依赖 Node 标准库，不加载插件或运行项目脚本。私钥只通过受控管道传递。
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
const rootFile = 'registry/root.json'
const rootOf = pub => {
  const der = pub.export({type:'spki',format:'der'})
  return {keyId:createHash('sha256').update(der).digest('hex'),spki:der.toString('base64')}
}
if (process.argv[2] === 'init') {
  if (process.stdout.isTTY || existsSync(rootFile)) throw new Error('仅允许从初始化脚本创建新签名材料')
  const pair = generateKeyPairSync('ed25519')
  mkdirSync('registry',{recursive:true})
  writeFileSync(rootFile,JSON.stringify(rootOf(pair.publicKey),null,2)+'\n',{flag:'wx'})
  process.stdout.write(pair.privateKey.export({type:'pkcs8',format:'der'}).toString('base64'))
} else if (process.argv[2] === 'sign') {
  const key = createPrivateKey({key:Buffer.from(readFileSync(0,'utf8').trim(),'base64'),type:'pkcs8',format:'der'})
  const root = rootOf(createPublicKey(key))
  if (!isDeepStrictEqual(root,JSON.parse(readFileSync(rootFile,'utf8')))) throw new Error('签名身份不匹配')
  const payload = readFileSync('.artifacts/payload.json')
  const doc = JSON.parse(payload)
  if (doc.repository !== 'SakuraChiyo0v0/astra-plugins' || doc.channel !== 'preview' ||
    doc.sequence !== (existsSync('registry/index.json')
      ? JSON.parse(Buffer.from(JSON.parse(readFileSync('registry/index.json','utf8')).signed,'base64')).sequence+1 : 1)) {
    throw new Error('索引来源或序号错误')
  }
  const signature = sign(null,Buffer.concat([Buffer.from('astra-plugin-index/v2\n'),payload]),key)
  const envelope = {schemaVersion:2,keyId:root.keyId,signed:payload.toString('base64'),signature:signature.toString('base64')}
  writeFileSync('registry/index.tmp',JSON.stringify(envelope,null,2)+'\n',{flag:'wx'})
  renameSync('registry/index.tmp','registry/index.json')
  console.log('已签名 '+doc.channel+' #'+doc.sequence)
} else throw new Error('请使用维护者签名脚本')
