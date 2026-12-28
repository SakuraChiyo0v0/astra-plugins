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
} else if (['sign','sign-stable','sign-cli'].includes(process.argv[2])) {
  const key = createPrivateKey({key:Buffer.from(readFileSync(0,'utf8').trim(),'base64'),type:'pkcs8',format:'der'})
  const root = rootOf(createPublicKey(key))
  if (!isDeepStrictEqual(root,JSON.parse(readFileSync(rootFile,'utf8')))) throw new Error('签名身份不匹配')
  const release = process.argv[2]==='sign-cli'
  const stable = process.argv[2]==='sign-stable'
  const payload = readFileSync(release?'.artifacts/cli-payload.json':stable?'.artifacts/stable-payload.json':'.artifacts/payload.json')
  const hash = bytes => createHash('sha256').update(bytes).digest('hex')
  if ((stable||release) && hash(payload)!==process.argv[3]) throw new Error('签名材料与已审核摘要不符')
  const doc = JSON.parse(payload)
  const target = release?'.artifacts/cli-signature.json':stable?'registry/stable.json':'registry/index.json'
  const prefix = release?'astra-cli-release/v1\n':'astra-plugin-index/v2\n'
  if(release) {
    if(doc.repository!=='SakuraChiyo0v0/astra-cli' || !/^2\.\d+\.\d+$/.test(doc.version) || !doc.assets ||
       !Object.keys(doc.assets).length || Object.values(doc.assets).some(d=>!/^[0-9a-f]{64}$/.test(d)))
      throw new Error('主仓发行信息不正确')
  } else {
    const previous = existsSync(target) ? target : 'registry/index.json'
    const old = existsSync(previous) ? JSON.parse(Buffer.from(JSON.parse(readFileSync(previous,'utf8')).signed,'base64')) : undefined
    if(doc.repository!=='SakuraChiyo0v0/astra-plugins' || doc.channel!==(stable?'stable':'preview') ||
       doc.sequence!==(old?.sequence??0)+1 || old && (!isDeepStrictEqual(doc.packages.slice(0,old.packages.length),old.packages) ||
       old.revoked.some(v=>!doc.revoked.includes(v)))) throw new Error('索引历史或来源不符合预期')
  }
  const signature = sign(null,Buffer.concat([Buffer.from(prefix),payload]),key)
  const envelope = {schemaVersion:release?1:2,keyId:root.keyId,signed:payload.toString('base64'),signature:signature.toString('base64')}
  writeFileSync(target+'.tmp',JSON.stringify(envelope,null,2)+'\n',{flag:'wx'})
  renameSync(target+'.tmp',target)
  console.log('已签名 '+(release?'astra-cli '+doc.version:doc.channel+' #'+doc.sequence))
} else throw new Error('请使用维护者签名脚本')
