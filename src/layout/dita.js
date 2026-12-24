import {parseDita} from '../dita'
import {resolveRef} from '../project'
import {el,alignment,length,webLink} from './tree'
import {ditaTable} from './ditaTable'
import {bookPlan,bookSegments} from '../book'

const names=s=>new Set(s.split(' '))
const topics=names('topic task concept reference troubleshooting glossentry glossgroup machineryTask')
const sections=names('section example refsyn sectiondiv')
const blocks=names('p abstract info itemgroup figgroup dlentry cmd stepresult stepxmp steptroubleshooting context result prereq postreq troubleSolution cause remedy condition div bodydiv related-links linklist linkpool')
const refs=names('topicref topichead topicgroup topicset chapter appendix mapref part frontmatter backmatter glossref')
const skip=names('prolog metadata topicmeta data data-about draft-comment foreign unknown indexterm keydef colspec titlealts alt')
const verbatim=names('pre codeblock lines msgblock screen')
const elementOnly=names('ol ul sl steps steps-unordered substeps choices dl dlentry step substep fig table simpletable taskbody body conbody refbody map bookmap')
const tables=names('table simpletable properties choicetable')
const tags=new Map(Object.entries({
  b:'strong',strong:'strong',i:'em',em:'em',u:'u',sup:'sup',sub:'sub',lineThrough:'s',q:'q',lq:'blockquote',
  codeph:'code',tt:'code',filepath:'code',userinput:'kbd',systemoutput:'samp',cmdname:'code',varname:'var',
  uicontrol:'strong',wintitle:'strong',term:'em',apiname:'code',parmname:'code',keyword:'span',
  ol:'ol',ul:'ul',steps:'ol','steps-unordered':'ul',substeps:'ol',choices:'ul',sl:'ul',
  step:'li',li:'li',sli:'li',choice:'li',substep:'li',dl:'dl',dt:'dt',dd:'dd',ph:'span',tm:'span'
}))
const notes={note:'注意',tip:'提示',fastpath:'快捷方式',important:'重要',warning:'警告',caution:'小心',danger:'危险',notice:'须知',remember:'提醒',trouble:'故障排查',restriction:'限制',attention:'注意'}
const labels={prereq:'开始之前',context:'背景',result:'结果',postreq:'后续操作',related_links:'相关链接',stepresult:'步骤结果',stepxmp:'示例',condition:'现象',cause:'原因',remedy:'解决方法'}
const child=(n,name)=>n?.children?.find(c=>c.name===name)
const raw=n=>typeof n==='string'?n:n?.children?.map(raw).join('')||''
const hasClass=(n,value)=>n.attrs.class?.split(/\s+/).includes(value)
function walk(node,callback){
  if(typeof node==='string')return
  callback(node)
  for(const c of node.children)walk(c,callback)
}

export function ditaLayout(content,{doc,docs=[],assets=[],navigate,theme,parts,edit}){
  const plan=parts&&bookPlan(parts)
  const source=plan?.[0]?.part.path||doc.path||''
  const files=new Map(parts?parts.map(p=>[p.path,p]):docs.filter(d=>doc.project&&d.project===doc.project).map(d=>[d.path,d]))
  const resources=new Set(assets),cache=new Map()
  const slots=new Map()
  if(edit)for(const segment of bookSegments(parts))slots.set(segment.part.id+'/'+segment.local,segment.id)
  const root=parts?read(source):parseDita(content,doc.format).root
  cache.set(source,root)
  let chapter=root
  const publish=theme?.publish
  const roleNames={...labels,...publish?.labels},noteNames={...notes,...publish?.notes}
  function decorate(n,node){
    if(!publish||!node)return node
    const {name,attrs}=n
    const rule=Object.hasOwn(publish.elements,name)?publish.elements[name]:{}
    if(Array.isArray(node)){
      const wrap=publish.keepContainers&&(topics.has(name)||sections.has(name)||elementOnly.has(name)||name.endsWith('body'))
      if(!wrap&&!rule.tag&&!rule.className)return node
      node=el(sections.has(name)||topics.has(name)?'section':'div',null,node)
    }
    const className=[node.props.className,name,rule.className,publish.outputclass&&attrs.outputclass].filter(Boolean).join(' ')
    const props={...node.props,className,'data-dita':name,'data-outputclass':attrs.outputclass,'data-type':attrs.type}
    return {...node,tag:rule.tag||node.tag,props}
  }
  const keys=new Map(),warnings=new Set(),active=new Set()
  let figures=0,tableNo=0,expansions=0
  function read(path){
    if(cache.has(path))return cache.get(path)
    const file=files.get(path)
    if(!file)return null
    const parsed=parseDita(file.content??file.versions.at(-1).content,file.format,edit?local=>slots.get(file.id+'/'+local):null).root
    cache.set(path,parsed)
    return parsed
  }
  function scanKeys(path){
    const map=read(path)
    if(!map)return
    walk(map,node=>{
      for(const id of node.attrs.keys?.trim().split(/\s+/)||[]){
        if(id&&!keys.has(id))keys.set(id,{node,path})
      }
    })
  }
  if(doc.project){
    if(root.name==='map'||root.name==='bookmap')scanKeys(source)
    for(const [path,file] of files)if(path!==source&&(file.ditaKind||file.versions?.at(-1).ditaKind)==='map')scanKeys(path)
  }
  function reference(node,path){
    const a=node.attrs
    const [key,id]=(a.conkeyref||a.keyref||'').split('/')
    const def=keys.get(key)
    const target=def?.node.attrs.href
    const href=target?(id?target+(target.includes('#')?'/':'#./')+id:target):a.conref||a.href
    const base=target?def.path:path
    const local=href&&a.scope!=='external'&&def?.node.attrs.scope!=='external'?resolveRef(base,href):null
    if(doc.project&&local&&!files.has(local)&&!resources.has(local))warnings.add('未找到文件 '+href)
    if(key&&!def&&!href)warnings.add('未解析键 '+key)
    return {href,local,def,key}
  }
  function anchor(path,fragment){
    let target=read(path)
    if(!target||!fragment)return target
    for(const id of fragment.split('/')){
      if(!id||id==='.')continue
      let found
      walk(target,n=>{if(n.attrs.id===id&&!found)found=n})
      if(!found)return null
      target=found
    }
    return target
  }
  function linked(ref,caption){
    const {href,local,key,def}=ref
    const file=files.get(local)
    const meta=child(def?.node,'topicmeta')
    const hint=raw(child(meta,'navtitle')||child(meta,'linktitle')||child(child(meta,'keywords'),'keyword')).trim()
    const destination=read(local)
    const label=caption?.length?caption:hint||raw(child(destination,'title')).trim()||href||key||'未指定目标'
    if(parts&&file){
      if(edit||!plan.some(c=>c.part===file))return el('span',{className:'fixed-ref'},label)
      return el('button',{className:'dita-link',onClick:event=>{
        const scope=event.currentTarget.closest('.publication')||event.currentTarget.ownerDocument
        const selector='[data-chapter="'+file.id+'"]'
        const target=scope.querySelector(selector)||event.currentTarget.ownerDocument.querySelector(selector)
        target?.scrollIntoView({block:'start'})
      }},label)
    }
    if(file&&!file.archived&&navigate&&doc.id!==file.id)return el('button',{className:'dita-link',title:href,onClick:()=>navigate(file)},label)
    if(/^https?:\/\//i.test(href||''))return el('a',webLink(href),label)
    return el('span',{className:file?.archived||(!destination&&local&&!resources.has(local))?'unresolved':'fixed-ref',title:href},label,file?.archived?'（已归档）':'')
  }
  function render(n,path=source,depth=1,preserve=false){
    if(typeof n==='string')return preserve?n:n.replace(/[\t\r\n ]+/g,' ')
    if(n.editId){
      const value=n.children[0],inner=value.trim()
      return [value.slice(0,value.indexOf(inner)),el('span',{contentEditable:'plaintext-only',suppressContentEditableWarning:true,
        className:'book-editable','data-slot':n.editId,onInput:e=>edit(n.editId,e.currentTarget,inner),
        onKeyDown:e=>{if(e.key==='Enter')e.preventDefault()}},inner),value.slice(value.indexOf(inner)+inner.length)]
    }
    const result=renderElement(n,path,depth,preserve)
    if(n===chapter||n.attrs.conref||n.attrs.conkeyref)return result
    return decorate(n,result)
  }
  function renderElement(n,path,depth,preserve){
    const {name,attrs:a,children}=n
    if(skip.has(name))return null
    const localSpace=a['xml:space']==='preserve'||preserve
    const many=(items,level=depth)=>items.map(c=>
      !localSpace&&elementOnly.has(name)&&typeof c==='string'&&!c.trim()?null:render(c,path,level,localSpace))
    const inside=()=>many(children)
    const ref=reference(n,path)
    if(a.conref||a.conkeyref){
      const target=anchor(ref.local,ref.href?.split('#')[1])
      if(target&&!active.has(target)&&expansions++<1000&&active.size<32){
        active.add(target)
        const resolved=render(target,ref.local,depth,localSpace)
        active.delete(target)
        return resolved
      }
      const label=a.conref||a.conkeyref
      warnings.add('内容引用无法展开 '+label)
      return el('span',{className:'unresolved'},'引用 · '+label)
    }
    if(name==='image'){
      const {local,href}=ref
      const alt=raw(child(n,'alt')).trim()||a.alt||href||a.keyref||'插图'
      if(!resources.has(local)||!/\.(png|jpe?g|gif|bmp|webp|avif|svg)$/i.test(local))return el('span',{className:'unresolved'},'图片 · '+alt)
      const style={width:length(a.width),height:length(a.height)}
      if(!style.width&&!style.height&&Number(a.scale)>0)style.width=Math.min(Number(a.scale),100)+'%'
      const image=el('img',{alt,style,loading:'lazy',src:'/api/image?'+new URLSearchParams({project:doc.project,path:local})})
      return a.placement==='break'?el('div',{style:{textAlign:alignment(a.align)||'center'}},image):image
    }
    if(refs.has(name)||hasClass(n,'map/topicref')){
      if(a['processing-role']==='resource-only')return null
      const meta=child(n,'topicmeta')
      const label=raw(child(meta,'navtitle')||child(meta,'titlehint')).trim()||a.navtitle
      const nested=children.filter(c=>c.name&&c.name!=='topicmeta')
      const parts=many(nested,depth+1)
      if(a.toc==='no'||(!ref.href&&!ref.key&&!label))return parts
      return el('div',{className:'toc-item'},el('div',{className:'toc-label'},linked(ref,label)),
        parts.length?el('div',{className:'toc-sub'},parts):null)
    }
    if(name==='xref'||name==='link'||(a.keyref&&!raw(n).trim())){
      const label=raw(n).trim()?inside():null
      return el(name==='link'?'div':'span',null,linked(ref,label))
    }
    if(tables.has(name)){
      const number=child(n,'title')?++tableNo:0
      return ditaTable(n,cell=>many(cell.children),(publish?.tablePrefix??'表 {n}　').replaceAll('{n}',number),decorate)
    }
    if(name==='fig'){
      const title=child(n,'title')
      const no=title?++figures:0
      return el('figure',null,many(children.filter(c=>c!==title)),
        title&&el('figcaption',null,(publish?.figurePrefix??'图 {n}　').replaceAll('{n}',no),many(title.children)))
    }
    if(name==='note'){
      const type=a.type||'note'
      const heading=a.othertype||(Object.hasOwn(noteNames,type)?noteNames[type]:'提示')
      return el('aside',{className:'pub-note '+(['warning','danger','caution'].includes(type)?'warning':type==='tip'?'tip':'')},
        heading&&el('strong',null,heading),el('div',null,inside()))
    }
    if(verbatim.has(name))return el('pre',null,el('code',null,children.map(c=>render(c,path,depth,true))))
    if(name==='menucascade')return el('span',null,many(children.filter(c=>c.name)).flatMap((v,i)=>i?[' › ',v]:[v]))
    if(name==='title'||name==='navtitle'||name==='mainbooktitle'||name==='glossterm')return el('h'+Math.min(depth,6),null,inside())
    if(name==='shortdesc')return el('p',{className:'lead'},inside())
    if(name==='desc')return el('div',{className:'description'},inside())
    if(name==='linebreak')return el('br')
    if(tags.has(name))return el(tags.get(name),{className:'d-'+name},inside())
    if(topics.has(name)||hasClass(n,'topic/topic')||sections.has(name)){
      const level=n===chapter||n.name==='topic'&&chapter.name==='dita'&&depth===1?depth:depth+1
      return many(children,level)
    }
    if(blocks.has(name)){
      const key=name.replace('-','_')
      const label=Object.hasOwn(roleNames,key)?roleNames[key]:null
      return el('div',{className:'d-'+name,style:localSpace?{whiteSpace:'pre-wrap'}:undefined},
        label&&!child(n,'title')?el('strong',{className:'role-label'},label):null,inside())
    }
    return inside()
  }
  const clean=nodes=>[nodes].flat(Infinity).filter(v=>v&&!(typeof v==='string'&&!v.trim()))
  if(parts){
    const body=[]
    for(const {part,depth,map,warning,label} of plan){
      if(!part){
        body.push(warning?el('aside',{className:'unresolved'},warning):el('h'+Math.min(depth,6),null,label))
        continue
      }
      chapter=read(part.path)
      const nodes=map?chapter.children.filter(n=>['title','booktitle','mainbooktitle'].includes(n.name)).map(n=>render(n,part.path,depth)):render(chapter,part.path,depth)
      const blocks=clean(nodes)
      if(!blocks.length)continue
      const attrs={'data-chapter':part.id}
      if(theme){
        body.push(decorate(chapter,el('section',attrs,blocks)))
      }else{
        if(typeof blocks[0]==='string')blocks[0]=el('span',null,blocks[0])
        blocks[0]={...blocks[0],props:{...blocks[0].props,...attrs}}
        body.push(...blocks)
      }
    }
    if(warnings.size)body.unshift(el('aside',{className:'unresolved'},'有 '+warnings.size+' 处引用或资源未能解析，请核对原始文档。'))
    return theme?[el('article',{className:'publication format-dita dita-book '+theme.articleClass},body)]:body
  }
  const tree=clean(render(root))
  if(warnings.size)tree.unshift(el('aside',{className:'unresolved'},Array.from(warnings).join('；')))
  if(theme)return [decorate(root,el('article',{className:'publication format-'+doc.format+' '+theme.articleClass},tree))]
  return tree
}
