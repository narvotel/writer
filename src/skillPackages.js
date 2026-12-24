import {existsSync,lstatSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs'
import {join,resolve,dirname} from 'node:path'
import {unzipSync,zipSync} from 'fflate/browser'

export const root=resolve('skills')
const limit=20*1024*1024
const reserved=/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i
export const validName=name=>typeof name==='string'&&name.length<=64&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)&&!reserved.test(name)
export function directory(path){
  if(!lstatSync(path).isDirectory())throw Error('技能目录不能是链接或普通文件。')
}
function checkSize(n,total){
  if(n>1000||total>limit)throw Error('技能包最多 1000 个文件，解压前后均不能超过 20 MB。')
}
export function safePath(raw){
  if(typeof raw!=='string')throw Error('技能文件缺少路径。')
  const path=raw.replaceAll('\\','/').replace(/^(?:\.\/)+/,'')
  const parts=path.split('/')
  if(path.length>450||parts.length>24||parts.some(s=>!s||/[<>:"|?*\x00-\x1f]|[. ]$/.test(s)||reserved.test(s)||s==='__proto__'))
    throw Error('技能包中存在无效路径 '+path)
  return path
}
const ignore=path=>/(^|\/)(?:__MACOSX|\.DS_Store|\.git|\.env(?:\..*)?|node_modules|__pycache__|Thumbs\.db)(?:\/|$)/i.test(path)
export function inventory(folder){
  const files=[]
  let total=0
  function walk(prefix){
    const dir=join(folder,prefix)
    directory(dir)
    for(const entry of readdirSync(dir,{withFileTypes:true})){
      const path=safePath(prefix+entry.name)
      if(ignore(path))continue
      if(entry.isDirectory()){walk(path+'/');continue}
      if(!entry.isFile())throw Error('技能包不支持链接或特殊文件 '+path)
      const {size}=lstatSync(join(folder,path))
      files.push({path,size})
      checkSize(files.length,total+=size)
    }
  }
  walk('')
  return files
}

function unpack({archive,files,source}){
  if(typeof source==='string')return new Map([['SKILL.md',Buffer.from(source)]])
  const paths=new Set(),entries=new Map()
  let total=0
  function accept(raw,size){
    const path=safePath(raw)
    if(ignore(path))return false
    const key=path.toLowerCase()
    if(paths.has(key))throw Error('技能包文件重名 '+path)
    paths.add(key)
    checkSize(paths.size,total+=size)
    return true
  }
  if(typeof archive==='string'){
    const zip=Buffer.from(archive,'base64')
    checkSize(0,zip.length)
    const data=unzipSync(new Uint8Array(zip),{filter:f=>!f.name.endsWith('/')&&accept(f.name,f.compression===0?f.size:f.originalSize)})
    let actual=0
    for(const [key,bytes] of Object.entries(data)){
      checkSize(entries.size+1,actual+=bytes.length)
      entries.set(safePath(key),bytes)
    }
  }else if(Array.isArray(files)){
    for(const {path,data} of files){
      if(typeof data!=='string')throw Error('缺少技能文件数据。')
      const bytes=Buffer.from(data,'base64')
      if(accept(path,bytes.length))entries.set(safePath(path),bytes)
    }
  }else throw Error('请选择技能目录、ZIP、.skill 包或 SKILL.md。')
  return entries
}

// Discover SKILL.md roots in wrappers and multi-skill repositories. Each file
// belongs to its closest skill root. Ignore unrelated repository files.
export function installPackage(body,parseSkill,load){
  const files=unpack(body)
  const groups=new Map(),names=new Set()
  if(!existsSync(root))mkdirSync(root)
  directory(root)
  for(const [path,data] of files){
    if(!/(^|\/)SKILL\.md$/i.test(path))continue
    const {name,description}=parseSkill(new TextDecoder('utf-8',{fatal:true}).decode(data))
    if(description.length>1024)throw Error(name+' 的 description 不能超过 1024 个字符。')
    if(names.has(name)||existsSync(join(root,name)))throw Error('技能 '+name+' 已存在或包内重名。请调整 name，已有文件不会被覆盖。')
    names.add(name)
    groups.set(path.slice(0,path.lastIndexOf('/')+1),{name,entries:[]})
  }
  if(!groups.size)throw Error('未找到 SKILL.md，请检查所选文件夹或压缩包。')
  const prefixes=[...groups.keys()].sort((a,b)=>b.length-a.length)
  for(const [path,data] of files){
    const prefix=prefixes.find(p=>path.startsWith(p))
    if(prefix===undefined)continue
    const relative=path.slice(prefix.length)
    groups.get(prefix).entries.push([relative.toLowerCase()==='skill.md'?'SKILL.md':relative,data])
  }
  // Validate all packages in a fresh staging area before publishing any.
  const stage=mkdtempSync(join(root,'.import-'))
  const installed=[]
  try{
    for(const {name,entries} of groups.values()){
      for(const [relative,data] of entries){
        const target=join(stage,name,relative)
        mkdirSync(dirname(target),{recursive:true})
        writeFileSync(target,data,{flag:'wx'})
      }
      load(name,undefined,stage)
    }
    for(const name of names){
      renameSync(join(stage,name),join(root,name))
      installed.push(name)
    }
    return installed
  }catch(error){
    for(const name of installed.reverse())renameSync(join(root,name),join(stage,name))
    throw error
  }finally{
    rmSync(stage,{recursive:true,force:true})
  }
}

export function exportPackage(name){
  if(!validName(name))throw Error('无效的技能名。')
  directory(root)
  const folder=join(root,name)
  const entries=inventory(folder).map(({path})=>[name+'/'+path,readFileSync(join(folder,path))])
  return zipSync(Object.fromEntries(entries),{level:4})
}
