import {useEffect,useMemo,useState} from 'react'
import {el,cellSpan,webLink} from './tree'
import {resolveRef} from '../project'
import {bookPlan} from '../book'

const allowed=new Set(('main article section header footer nav aside div span p h1 h2 h3 h4 h5 h6 ol ul li dl dt dd strong b i em mark u small sub sup s br hr img figure figcaption blockquote q pre code kbd var samp abbr cite time details summary a table caption colgroup col thead tbody tfoot tr th td address fieldset legend bdi bdo wbr').split(' '))
const blocked=new Set('script style noscript iframe frame object embed form input button template svg math canvas audio video link meta base title'.split(' '))

// Parse in an inert template, then rebuild exclusively from supported layout
// nodes. Neither the original DOM nor any inline event or CSS is mounted.
function fragment(html,theme,context,content){
  const template=document.createElement('template')
  template.innerHTML=html
  const shell=content!==undefined
  const assets=new Set(context?.assets)
  let slots=0
  function visit(node,depth=0){
    if(depth>160)throw Error('发布 HTML 嵌套层数过多。')
    if(node.nodeType===3){
      if(shell&&node.data.trim()==='{{content}}'){slots++;return content}
      return node.data
    }
    const tag=node.localName
    if(!tag||blocked.has(tag)||node.namespaceURI!=='http://www.w3.org/1999/xhtml')return null
    const children=Array.from(node.childNodes,c=>visit(c,depth+1))
    if(!allowed.has(tag))return children
    const props={}
    for(const {name,value} of node.attributes){
      if(name==='class')props.className=value
      else if(['id','lang','dir','title','alt','scope','role','start','type','width','height','aria-label'].includes(name))props[name]=value
      else if(name==='rowspan'||name==='colspan')props[name==='rowspan'?'rowSpan':'colSpan']=cellSpan(value)
      else if(/^data-[a-z0-9-]+$/.test(name)&&!['data-edit','data-kind'].includes(name))props[name]=value
    }
    if(tag==='img'){
      const src=node.getAttribute('src')
      const local=!shell&&resolveRef(context.doc.path||'',src)
      const path=resolveRef('',src)
      if(local&&assets.has(local))props.src='/api/image?'+new URLSearchParams({project:context.doc.project,path:local})
      else if(path&&/\.(?:svg|png|jpe?g|webp|avif|gif|bmp|ico)$/i.test(path))props.src='/api/dita-styles/'+[theme.id,...path.split('/')].map(encodeURIComponent).join('/')
      else return el('span',{className:'unresolved'},props.alt||'图片不可用')
    }
    if(tag==='a'){
      const href=node.getAttribute('href')||''
      const target=!shell&&resolveRef(context.doc.path||'',href)
      const file=target&&context.docs?.find(d=>d.project===context.doc.project&&d.path===target&&!d.archived)
      if(file&&context.navigate)return el('button',{...props,type:'button',onClick:()=>context.navigate(file)},children)
      if(href.startsWith('#'))props.href=href
      else Object.assign(props,webLink(href))
    }
    return el(tag,props,children)
  }
  const nodes=Array.from(template.content.childNodes,n=>visit(n)).flat(Infinity).filter(n=>n&&(typeof n!=='string'||n.trim()))
  if(shell&&slots!==1)throw Error('请将 {{content}} 单独放在模板的正文容器中。')
  if(!nodes.length)throw Error('没有可显示的 HTML 内容。')
  return nodes
}
export function wrapTemplate(theme,article){
  return theme.shell?fragment(theme.shell,theme,null,article):[article]
}
export function publishedHtml(html,context){
  const {theme,doc}=context
  if(Array.isArray(html)){
    const body=html.flatMap(({part,title,depth,content})=>content?
      [el('section',{'data-chapter':part.id},fragment(content,theme,{...context,doc:part,docs:[]}))]:
      title?[el('h'+Math.min(depth,6),null,title)]:[])
    return [el('article',{className:'publication format-dita dita-book '+theme.articleClass},body)]
  }
  return [el('article',{className:'publication format-'+doc.format+' '+theme.articleClass},fragment(html,theme,context))]
}

export function usePublisher({api,theme,doc,version,previous,source,revision}){
  const path=doc.path||'',format=doc.format,xml=version.parts||version.content,base=previous?.parts||previous?.content
  const request=useMemo(()=>!source&&theme?.publisher?{id:theme.id,path,format,xml,base}:null,
    [source,theme,path,format,xml,base,revision])
  const [result,setResult]=useState(null)
  useEffect(()=>{
    if(!request){setResult(null);return}
    const controller=new AbortController()
    const {base,...args}=request
    const run=async xml=>{
      if(!Array.isArray(xml))return (await api('dita-publish',{...args,xml},controller.signal)).html
      const result=[]
      for(const {part,map,title,depth,label,warning} of bookPlan(xml)){
        if(!part||map)result.push({title:title||label||warning,depth})
        else{
          const response=await api('dita-publish',{id:args.id,path:part.path,format:part.format,xml:part.content},controller.signal)
          result.push({part,depth,content:response.html})
        }
      }
      return result
    }
    async function render(){
      try{
        const after=await run(args.xml)
        const before=base!=null?await run(base):null
        if(!controller.signal.aborted)setResult({request,after,before})
      }catch(e){
        if(!controller.signal.aborted)setResult({request,error:'本机发布失败，已显示原文。'+e.message})
      }
    }
    render()
    return ()=>controller.abort()
  },[request,api])
  return !request?null:result?.request===request?result:{loading:true}
}
