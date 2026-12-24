import React,{useState,useEffect,useMemo} from 'react'
import {isDita} from '../dita'
import {ditaLayout} from './dita'
import {markdown} from './markdown'
import {plainText} from './tree'
import {readWord,wordLayout} from './word'
import {compareLayout} from './compare'
import {usePublisher,publishedHtml,wrapTemplate} from './publishedHtml'

const adapters={
  dita:ditaLayout,md:markdown,txt:plainText,
  docx:(text,context)=>context.template?wordLayout(text,context.template):markdown(text)
}

export function layoutDocument(content,context) {
  const format=context.doc.format
  const adapter=isDita(format)?adapters.dita:adapters[format]||plainText
  return adapter(content,context)
}

function useWordSource(doc){
  const id=doc.hasWordSource?doc.id:null
  const [result,setResult]=useState(null)
  useEffect(()=>{
    if(!id){setResult(null);return}
    const controller=new AbortController()
    async function load(){
      try{
        const response=await fetch('/api/word-source?id='+encodeURIComponent(id),{signal:controller.signal})
        if(!response.ok)throw Error('Word 原件加载失败。')
        const template=readWord(new Uint8Array(await response.arrayBuffer()))
        if(!controller.signal.aborted)setResult({id,template})
      }catch(e){if(!controller.signal.aborted)setResult({id,warning:e.message})}
    }
    load()
    return ()=>controller.abort()
  },[id])
  return !id?{}:result?.id===id?result:{loading:true}
}

export function useLayout({doc,version,previous,docs,assets,navigate,source,theme,api,revision,byLine,only,highlight,fold}){
  const {loading,template,warning}=useWordSource(doc)
  const published=usePublisher({api,theme,doc,version,previous,source,revision})
  return useMemo(()=>{
    if(source||loading)return {loading,count:0}
    if(published?.loading)return {loading:true,message:'正在调用本机发布服务…',count:0}
    if(published?.error)return {error:published.error,count:0}
    try {
      const context={doc,docs,assets,navigate,template,theme}
      const options={byLine,only,highlight,fold}
      const render=(v,html)=>{
        if(byLine&&doc.format==='txt'&&!v.content)return []
        return html?publishedHtml(html,context):layoutDocument(v.content,{...context,parts:v.parts})
      }
      const after=render(version,published?.after)
      if(theme){
        const article=after[0]
        const page=wrapTemplate(theme,article)
        if(!previous)return {after:page,count:0,framed:true}
        const before=render(previous,published?.before)
        // Keep one continuous article per side for parent selectors and counters.
        const root=before[0]
        if(root.tag!==article.tag||JSON.stringify(root.props)!==JSON.stringify(article.props)){
          return {...compareLayout(wrapTemplate(theme,root),page,options),themed:true}
        }
        return {...compareLayout(root.children,article.children,options),theme,article,themed:true}
      }
      const message=doc.format==='docx'&&!template?(warning||'此文档没有保留 Word 原件。')+' 当前显示基础排版。':''
      if(!previous)return {after,count:0,message}
      const before=render(previous)
      return {...compareLayout(before,after,options),message}
    } catch(error) {
      return {error:'排版遇到问题，已显示原文。'+error.message,count:0}
    }
  },[source,loading,template,warning,doc,docs,assets,navigate,version,previous,theme,published,byLine,only,highlight,fold])
}

function display(node,index){
  if(typeof node==='string')return node
  const props={...node.props,key:index}
  return node.children.length?React.createElement(node.tag,props,node.children.map(display)):React.createElement(node.tag,props)
}

export function Published({layout,only,focus,split,format}){
  if(layout.loading)return <p className="notice" role="status">{layout.message||'正在读取 Word 排版…'}</p>
  const {after,rows,message}=layout
  if(layout.themed){
    const visible=rows.filter(row=>!only||row.changed||!layout.count)
    function side(key){
      const children=visible.flatMap(row=>row[key])
      const nodes=layout.article?wrapTemplate(layout.theme,{...layout.article,children}):children
      return nodes.map(display)
    }
    return split?<div className="dita-split"><div>{side('left')}</div><div>{side('right')}</div></div>:side('inline')
  }
  if(after&&layout.framed)return after.map(display)
  const className='publication format-'+format
  return <>
    {message&&<div className="layout-note">{message}</div>}
    {after?<article className={className}>{after.length?after.map(display):<p className="notice">文档暂无正文</p>}</article>:
      <div className={split?'pub-columns':'pub-inline'}>
        {rows.map((row,i)=>{
          if(only&&!row.changed&&layout.count)return null
          const active=focus>=row.first&&focus<row.last
          return <div className={'pub-pair'+(active?' active':'')} key={i}>
            {split?<><article className={className}>{row.left.map(display)}</article>
              <article className={className}>{row.right.map(display)}</article></>:
              <article className={className}>{row.inline.map(display)}</article>}
          </div>
        })}
      </div>}
  </>
}
