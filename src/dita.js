import {SaxesParser} from 'saxes'

export const ditaFormats=['dita','dita2','ditamap','xml']
export const isDita=format=>ditaFormats.includes(format)
const topics=new Set(['topic','concept','task','reference','troubleshooting','glossentry','glossgroup','machineryTask','learningBase','learningContent','learningOverview','learningPlan','learningSummary','learningAssessment'])
const maps=new Set(['map','bookmap','subjectScheme','learningMap','learningBookmap'])
const locked=new Set(['codeblock','codeph','pre','filepath','cmdname','userinput','systemoutput','syntaxdiagram','foreign','unknown','prolog','data','data-about','draft-comment','required-cleanup','mathml','svg-container','object','apiname','varname','parmname'])
const xmlEscape=text=>text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const fail=message=>{throw Error(message)}

// Parse once, retaining offsets into the original XML. Never reserialize a document tree.
export function parseDita(xml,format,markText) {
  const parser=new SaxesParser({xmlns:true})
  const stack=[], segments=[], refs=[], ids=new Set()
  let start=0,root,doctype,kind
  parser.on('error',e=>fail('XML 解析失败（行:列）'+e.message))
  parser.on('xmldecl',d=>{
    if(d.encoding&&!/^utf-?8$/i.test(d.encoding)) fail('请先将 XML 转为 UTF-8 并更新编码声明。')
  })
  parser.on('doctype',s=>{doctype=s.trim().split(/\s/)[0]})
  parser.on('opentag',tag=>{
    if(stack.length>=200) fail('XML 嵌套超过 200 层。')
    const parent=stack.at(-1)
    const attrs=Object.fromEntries(Object.values(tag.attributes).map(a=>[a.name,a.value]))
    const name=tag.local
    const classes=(attrs.class||'').split(/\s+/)
    const topic=topics.has(name)||classes.includes('topic/topic')
    const map=maps.has(name)||classes.includes('map/map')
    if(!parent){
      if(doctype && doctype!==tag.name) fail('DOCTYPE 与根元素名称不匹配。')
      kind=map?'map':topic||name==='dita'?'topic':null
      if(!kind) fail('未识别的 DITA 根元素 <'+name+'>。专用类型请提供 topic/topic 或 map/map 的 class。')
      if(format==='ditamap'&&!map) fail('.ditamap 需要地图根元素。')
    }
    if(topic) {
      if(!attrs.id?.trim()) fail('主题 <'+name+'> 缺少 id。')
      if(ids.has(attrs.id)) fail('主题 id 重复：'+attrs.id)
      ids.add(attrs.id)
    }
    const protectedText=!!(parent?.protectedText||locked.has(name)||attrs.conref||attrs.conkeyref||attrs.keyref||
      attrs.translate==='no'||attrs['xml:space']==='preserve'||tag.uri)
    const node={name,attrs,children:[],protectedText}
    if(parent) parent.children.push(node)
    else root=node
    for(const key of ['href','conref','conrefend','keyref','conkeyref']) {
      if(attrs[key]) refs.push({key,target:attrs[key],scope:attrs.scope,level:stack.length})
    }
    stack.push(node)
    start=parser.position
  })
  parser.on('closetag',()=>{stack.pop();start=parser.position})
  parser.on('processinginstruction',()=>{start=parser.position})
  // saxes fires the comment event before reading the final '>'.
  parser.on('comment',()=>{start=parser.position+1})
  parser.on('cdata',text=>{
    stack.at(-1)?.children.push(text)
    start=parser.position
  })
  parser.on('text',text=>{
    const parent=stack.at(-1)
    if(!parent) return
    parent.children.push(text)
    if(parent.protectedText||!text.trim()) return
    const end=parser.position-1
    const raw=xml.slice(start,end)
    if(xml[end]!=='<'||raw.includes('<')||xml[start-1]!=='>') fail('无法安全定位 XML 文本。')
    const head=raw.match(/^[\x20\t\r\n]*/)[0].length
    const tail=raw.match(/[\x20\t\r\n]*$/)[0].length
    segments.push({id:segments.length+1,start:start+head,end:end-tail,
      path:stack.map(n=>n.name).join('/'),text:text.replace(/^[\x20\t\r\n]+|[\x20\t\r\n]+$/g,'')})
    if(markText){
      const id=markText(segments.length)
      if(id)parent.children[parent.children.length-1]={name:'editable',editId:id,attrs:{},children:[text]}
    }
  })
  parser.write(xml).close()
  if(!root||root.name==='dita'&&!ids.size) fail('未找到 DITA 主题或地图。')
  return {root,segments,kind,refs}
}

export function applyDitaEdits(xml,format,segments,edits) {
  if(!Array.isArray(edits)) fail('模型未返回 DITA 文本修改列表。')
  const changes=new Map()
  for(const entry of edits){
    const {id,text}=entry||{}
    if(!Number.isInteger(id)||!segments[id-1]||changes.has(id)||typeof text!=='string'||!text.trim())
      fail('模型返回了无效、重复或空的文本节点，未改动 XML。')
    changes.set(id,text.replace(/^[\x20\t\r\n]+|[\x20\t\r\n]+$/g,''))
  }
  let cursor=0
  const output=[]
  for(const segment of segments){
    const text=changes.get(segment.id)
    if(text==null||text===segment.text) continue
    output.push(xml.slice(cursor,segment.start),xmlEscape(text))
    cursor=segment.end
  }
  const result=output.join('')+xml.slice(cursor)
  if(result.length>1000000) fail('修改后的 DITA 文件超过 100 万字符。')
  parseDita(result,format)
  return result
}

// An AI commit may only replace the same editable ranges offered to the model.
export function checkStructure(before,after){
  function scaffold(xml){
    const {segments}=parseDita(xml)
    const parts=[]
    let pos=0
    for(const {start,end} of segments){ parts.push(xml.slice(pos,start));pos=end }
    parts.push(xml.slice(pos))
    return parts.join('\0')
  }
  if(scaffold(before)!==scaffold(after)) fail('AI 改动涉及受保护的 XML 内容，未保存。')
}

export function plainDita(node) {
  if(typeof node==='string') return node
  const body=node.children.map(plainDita).join('')
  const content=body||node.attrs.href||node.attrs.keyref||node.attrs.conref||''
  return /^(title|p|shortdesc|cmd|li|entry|stentry|note|topicref|mapref|step|section|codeblock|navtitle)$/.test(node.name)?content+'\n':content
}

export function ditaTemplate(type,title) {
  const map=type==='map'
  const label=map?'Map':'Topic'
  const heading='<title>'+xmlEscape(title.trim()||'未命名')+'</title>'
  const body=map?heading:heading+'\n  <body>\n    <p>在这里撰写正文。</p>\n  </body>'
  return '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE '+type+' PUBLIC "-//OASIS//DTD DITA 2.0 '+label+'//EN" "'+type+'.dtd">\n<'+type+' id="'+type+'_'+crypto.randomUUID()+'" xml:lang="zh-CN">\n  '+body+'\n</'+type+'>\n'
}
