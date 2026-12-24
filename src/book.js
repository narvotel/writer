import {parseDita,applyDitaEdits} from './dita.js'
import {resolveRef} from './project.js'
import {compare} from './compare.js'
import {numberHistory} from './versions.js'

const refs=new Set('topicref topichead topicgroup topicset chapter appendix mapref part frontmatter backmatter glossref'.split(' '))
const skip=new Set('prolog metadata topicmeta data data-about draft-comment foreign unknown indexterm keydef colspec titlealts alt'.split(' '))
const text=n=>typeof n==='string'?n:n?.children?.map(text).join('')||''
const titleOf=root=>root.children.find(n=>['title','booktitle','mainbooktitle','glossterm'].includes(n.name))
const caches=new WeakMap()
function parsed(part){
  if(!caches.has(part))caches.set(part,parseDita(part.content,part.format))
  return caches.get(part)
}
const isRef=n=>refs.has(n.name)||n.attrs.class?.split(/\s+/).includes('map/topicref')
function scan(n,fn){
  if(!n?.name)return
  fn(n)
  for(const child of n.children)scan(child,fn)
}

// Keep the source files distinct. Both the editor and publisher follow this
// ordered list, while unreferenced resources remain in the export package.
export function bookPlan(parts){
  const files=new Map(parts.map(p=>[p.path,p]))
  const maps=parts.filter(p=>p.ditaKind==='map')
  const keys=new Map(),linked=new Set()
  for(const map of maps)scan(parsed(map).root,n=>{
    const target=resolveRef(map.path,n.attrs.href)
    if(target&&isRef(n)&&target!==map.path)linked.add(target)
    for(const key of n.attrs.keys?.split(/\s+/)||[])if(key&&target&&!keys.has(key))keys.set(key,target)
  })
  const main=maps.find(m=>!linked.has(m.path))||maps[0]
  const plan=[],stack=new Set(),seen=new Set()
  function add(part,depth){
    if(!part||stack.has(part)||stack.size>=80)return
    if(plan.length>=10000)throw Error('DITA 地图展开后章节过多。')
    const {root,kind}=parsed(part)
    const heading=titleOf(root)
    const title=text(heading).trim()
    const map=kind==='map'
    plan.push({part,depth,title,map,heading})
    seen.add(part)
    if(!map)return
    stack.add(part)
    function traverse(node,level){
      if(!node.name||skip.has(node.name)||node.name==='reltable'||node.attrs['processing-role']==='resource-only')return
      let next=level
      if(isRef(node)&&node.attrs.scope!=='external'){
        const target=keys.get(node.attrs.keyref?.split('/')[0])||resolveRef(part.path,node.attrs.href)
        const file=files.get(target)
        if(file){
          add(file,level)
          next++
        }else if(node.attrs.href||node.attrs.keyref){
          plan.push({warning:'未能解析一个章节引用',depth:level})
        }else{
          const label=node.attrs.navtitle||text(node.children.find(n=>n.name==='topicmeta')?.children.find(n=>n.name==='navtitle'))
          if(label){plan.push({label,depth:level});next++}
        }
      }
      for(const c of node.children)traverse(c,next)
    }
    for(const child of root.children)traverse(child,depth+(title?1:0))
    stack.delete(part)
  }
  if(main)add(main,1)
  if(!main||!plan.some(p=>p.part&&!p.map))for(const p of parts)if(p.ditaKind!=='map'&&!seen.has(p))add(p,main?2:1)
  return plan
}

function plain(n){
  if(typeof n==='string')return n
  if(skip.has(n.name))return ''
  const body=n.children.map(plain).join('')
  return /^(title|p|shortdesc|cmd|li|entry|stentry|dt|dd|step|codeblock|note|section|fig|pre)$/.test(n.name)?body+'\n':body
}
export function bookText(parts){
  return bookPlan(parts).map(({part,map,title,label})=>!part?label||'':map?title:plain(parsed(part).root).trim())
    .filter(Boolean).join('\n\n').replace(/^[\t ]+|[\t ]+$/gm,'').replace(/\n{3,}/g,'\n\n')
}

// The first edition uses every member's first snapshot. Later editions advance
// all members of one save group together, even for pre-existing projects.
export function asBook(members,top){
  const first=members[0],versions=[],events=new Map()
  const part=(d,v)=>({id:d.id,path:d.path,format:d.format,content:v.content,num:v.num,ditaKind:v.ditaKind})
  const state=members.map(d=>part(d,d.versions[0]))
  const record=(v,initial=false)=>{
    const parts=state.slice()
    const content=bookText(parts)
    const stats=compare(versions.at(-1)?.content||'',content).stats
    versions.push({...v,title:top.name,num:versions.length+1,content,stats,parts,ditaKind:'book',
      summary:initial?'导入 DITA 文档':v.summary})
  }
  record(first.versions[0],true)
  members.forEach((d,index)=>{
    for(const v of d.versions.slice(1)){
      if(!events.has(v.group))events.set(v.group,[])
      events.get(v.group).push({index,v})
    }
  })
  for(const changes of [...events.values()].sort((a,b)=>a[0].v.created-b[0].v.created)){
    for(const {index,v} of changes)state[index]=part(members[index],v)
    const issues=[...new Set(changes.flatMap(c=>c.v.issues))]
    record({...changes[0].v,issues})
  }
  return {book:true,id:top.id,project:top.id,folder:top.parent,projectName:top.name,title:top.name,format:'dita',
    sample:members.every(d=>d.sample),archived:top.archived||top.hidden,hidden:top.hidden,versions:numberHistory(versions)}
}

export function libraryDocuments(docs,folders){
  const projects=new Map(),byId=new Map(folders.map(f=>[f.id,f]))
  for(const d of docs)if(d.project){
    if(!projects.has(d.project))projects.set(d.project,[])
    projects.get(d.project).push(d)
  }
  const result=[]
  for(const d of docs){
    if(!d.project)result.push(d)
    else if(projects.get(d.project)[0]===d)result.push(asBook(projects.get(d.project),byId.get(d.project)))
  }
  return result
}

// A document-wide text ID maps back to a specific editable XML text node.
// Edits are validated before any member is written, without XML reserialization.
export function bookSegments(parts){
  const seen=new Set(),segments=[]
  for(const {part,title,map} of bookPlan(parts)){
    if(!part||seen.has(part))continue
    seen.add(part)
    for(const s of parsed(part).segments){
      if(map&&!/^[^/]+\/(title|booktitle)(\/|$)/.test(s.path))continue
      if(/\/(prolog|metadata|topicmeta|draft-comment|titlealts|indexterm|data|foreign)(\/|$)/.test(s.path))continue
      segments.push({...s,part,local:s.id,id:segments.length+1,chapter:title})
    }
  }
  return segments
}
export function editBook(parts,edits){
  if(!Array.isArray(edits))throw Error('未收到整篇文档的文字修改。')
  const segments=bookSegments(parts),grouped=new Map()
  for(const {id,text} of edits){
    const s=segments[id-1]
    if(!Number.isInteger(id)||!s)throw Error('无效的正文位置。')
    if(!grouped.has(s.part))grouped.set(s.part,[])
    grouped.get(s.part).push({id:s.local,text})
  }
  return parts.map(p=>grouped.has(p)?{...p,content:applyDitaEdits(p.content,p.format,parsed(p).segments,grouped.get(p))}:p)
}
