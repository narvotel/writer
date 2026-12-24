import {existsSync,lstatSync,readFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {parse} from 'yaml'
import {root,directory,validName,inventory,installPackage,safePath} from './skillPackages.js'

const maxLength=64000
function readText(path){
  const stat=lstatSync(path)
  if(!stat.isFile()||stat.size>4*maxLength) throw Error('技能文件需为普通文本，最多 64000 字符。')
  const text=new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(path))
  if(text.length>maxLength||text.includes('\0')) throw Error('请使用不超过 64000 字符的 UTF-8 文本。')
  return text
}
function parseSkill(source) {
  if(typeof source!=='string'||source.length>maxLength||source.includes('\0')) throw Error('SKILL.md 须是 64000 字符以内的 UTF-8 文件。')
  const match=source.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*\n([\s\S]*)$/)
  if(!match) throw Error('文件顶部需要用两行 --- 围住 YAML 名称和描述。')
  const {name,description,metadata,license,compatibility,'allowed-tools':tools}=parse(match[1],{maxAliasCount:0,logLevel:'error'})||{}
  if(!validName(name))throw Error('name 应为 1 至 64 位小写英文、数字和连字符组成的技能名。')
  if(typeof description!=='string'||!description.trim()||description.length>2048||!match[2].trim())throw Error('请填写 description 和技能正文。')
  const info={author:metadata?.author,version:metadata?.version,license,compatibility,tools}
  for(const key in info)if(!['string','number'].includes(typeof info[key]))delete info[key]
  return {name,description:description.trim(),instructions:match[2].trim(),info}
}

const eligible=path=>/^(?:(?:references|assets)\/.+|[^/]+)\.(?:md|mdx|txt|csv|tsv|json|jsonl|ya?ml|xml|dita|ditamap|html|css|rst|toml)$/i.test(path)&&!/^skill\.md$/i.test(path)
function links(text,files) {
  const paths=new Set()
  for(const [,href] of text.matchAll(/\]\(\s*(?:\.\/)?<?([^)\r\n>]+)>?\)/g)){
    let path=href.split(/[?#]/)[0].replace(/\s+["'].*$/,'').trim()
    try{path=decodeURIComponent(path)}catch{continue}
    if(eligible(path)&&(/^(references|assets)\//.test(path)||files.some(f=>f.path===path)))paths.add(safePath(path))
  }
  const selectable=new Set(files.filter(f=>f.selectable).map(f=>f.path))
  for(const [,file,code] of text.matchAll(/(?:#file:(?:\.\/)?([^\s`"'<>]+)|`(?:\.\/)?([^`\r\n]+)`)/g)){
    const path=file||code
    if(selectable.has(path))paths.add(path)
  }
  return [...paths]
}

export function previewSkill(name,resources,base=root){
  if(!validName(name))throw Error('无效的技能名称。')
  if(resources!==undefined&&(!Array.isArray(resources)||resources.length>1000))throw Error('参考资料列表无效。')
  directory(base)
  const folder=join(base,name)
  const files=inventory(folder)
  const {info,...skill}=parseSkill(readText(join(folder,'SKILL.md')))
  if(skill.name!==name)throw Error('技能目录名与 name 不一致。')
  for(const file of files)file.selectable=eligible(file.path)&&file.size<=maxLength*4
  const linked=links(skill.instructions,files)
  const included=[],warnings=[]
  // Omitted selection follows the entrypoint's links. An explicit selection
  // pins the exact files the user saw, even if new resources are later added.
  for(const path of new Set(resources??linked)){
    const file=files.find(f=>f.path===path)
    if(!file)throw Error('缺少参考文件 '+path+'，请导入完整技能包。')
    try{
      if(!file.selectable)throw Error('文件过大或不支持作为文本发送。')
      const reference='\n\n## '+path+'\n'+readText(join(folder,path))
      if(skill.instructions.length+reference.length>maxLength)throw Error('技能及参考文件合计超过 64000 字符。')
      skill.instructions+=reference
      included.push(path)
    }catch(e){
      if(resources!==undefined)throw Error(path+' · '+e.message)
      warnings.push(path+' 未附加。'+e.message)
    }
  }
  skill.revision=createHash('sha256').update(JSON.stringify(skill)).digest('hex')
  return {...skill,files,linked,resources:included,info,warnings}
}

export function listSkills() {
  const skills=[],errors=[]
  if(!existsSync(root)) return {skills,errors}
  directory(root)
  for(const entry of readdirSync(root,{withFileTypes:true})){
    if(!entry.isDirectory()||!existsSync(join(root,entry.name,'SKILL.md')))continue
    try {skills.push(previewSkill(entry.name))}
    catch(e){errors.push(entry.name+' · '+e.message)}
  }
  return {skills,errors}
}

export function importSkill(body){
  if(typeof body==='string')body={source:body}
  const names=installPackage(body,parseSkill,previewSkill)
  return typeof body.source==='string'?previewSkill(names[0]):{names}
}

export function resolveSkills(selection=[]) {
  if(!Array.isArray(selection)||selection.length>20) throw Error('最多选择 20 个技能。')
  const used=new Set(),selected=[]
  let size=0
  for (const choice of selection){
    const name=typeof choice==='string'?choice:choice?.name
    if(used.has(name))continue
    let skill
    try {
      const {name:id,description,instructions,revision,warnings}=previewSkill(name,choice?.resources)
      if(warnings.length)throw Error(warnings.join(' '))
      skill={name:id,description,instructions,revision}
    }catch(e){throw Error('技能 '+name+' 无法加载，请重新选择。'+e.message)}
    if(choice?.revision && choice.revision!==skill.revision) throw Error('技能 '+name+' 已更新，请查看新内容并重新确认。')
    used.add(name)
    size+=skill.instructions.length
    if(size>maxLength) throw Error('所选技能正文总长超过 64000 字符，请减少选择。')
    selected.push(skill)
  }
  return selected
}

// Keep the exact text used for the preview, even if its source file changed before saving.
export function skillSnapshot(items=[]){
  if(!Array.isArray(items)||items.length>20) throw Error('技能记录格式错误。')
  let size=0
  return items.map(({name,description,instructions,revision})=>{
    if(!validName(name)||typeof description!=='string'||description.length>2048||
      typeof instructions!=='string'||(size+=instructions.length)>maxLength||
      typeof revision!=='string'||revision!==createHash('sha256').update(JSON.stringify({name,description,instructions})).digest('hex'))
      throw Error('技能记录不完整，请重新生成。')
    return {name,description,instructions,revision}
  })
}
