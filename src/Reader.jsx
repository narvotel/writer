import React,{useState,useEffect,useMemo,useRef} from 'react'
import {ArrowRight,ArrowUp,ArrowDown,Columns2,FileText,FileDiff,Filter,PenLine,RotateCcw,Monitor,FoldVertical} from 'lucide-react'
import {foldUnchanged} from './diffAlignment'
import {compare} from './compare'
import {ChangeCounts,IconButton,VersionSelect} from './ui'
import {isDita} from './dita'
import {Published,useLayout} from './layout'
import {TemplateButton,TemplateFrame,useDitaTemplate} from './layout/Templates'
import {ChangeOverview} from './ChangeOverview'

function Line({row,side,numbered}) {
  const source=side==='left'?row.old:row.next??row.old
  const n=side==='left'?row.left:row.right
  const empty=numbered && n==null
  return <div className={'line '+(empty?'missing':'')}>
    {numbered&&<span className="number">{n}</span>}
    {!empty&&<p>{row.runs.map((run,i)=>{
      if(!run.kind)return run.value
      if(side==='left'&&run.side==='new'||side==='right'&&run.side==='old')return null
      const Mark=run.side==='old'?'del':'ins'
      return <Mark key={i} data-kind={run.kind} data-side={run.side} data-edit={run.id}>{run.value||'↵'}</Mark>
    })}{!source&&row.kind==='same'?'\u00a0':''}</p>}
  </div>
}
function WholeLines({row,split,highlight}){
  function line(side){
    const value=side==='old'?row.old:row.next
    if(value==null)return <div className="line missing" aria-hidden="true"/>
    const changed=row.kind!=='same'
    const mark=changed?{'data-line-edit':highlight==='none'?'plain':'layered','data-edit':row.first,'data-kind':row.tone,'data-side':side}:{}
    return <div className="line whole-line" {...mark}>
      {(!split||side==='old')&&<span className="number" aria-hidden="true">{!changed||side==='old'?row.left:''}</span>}
      {(!split||side==='new')&&<span className="number" aria-hidden="true">{!changed||side==='new'?row.right:''}</span>}
      <span className="line-sign" aria-hidden="true">{changed?(side==='old'?'−':'+'):''}</span>
      <p>{row.kind!=='changed'||highlight==='none'?(value||'\u00a0'):row.runs.map((run,i)=>{
        if(!run.side)return run.value
        if(run.side!==side&&run.kind!=='modify')return <span key={i} data-line-anchor="" aria-hidden="true"/>
        return run.side===side?<span key={i} data-line-fragment="">{run.value}</span>:null
      })}{!value&&row.kind==='changed'&&highlight!=='none'?'\u00a0':''}</p>
    </div>
  }
  if(split||row.kind==='changed')return <>{line('old')}{line('new')}</>
  return line(row.kind==='removed'?'old':'new')
}
const showAutoMode=false
const modes=[['read','正文',FileText],['auto','自动',Monitor],['inline','行内对比',FileDiff],['split','分栏对比',Columns2]]
  .filter(([name])=>showAutoMode||name!=='auto')

export function Reader({version,previous,versions,choose,changeBase,edit,restore,preview=false,doc,docs,assets,navigate,granularity,setGranularity}) {
  const xml=isDita(doc?.format)
  const [source,setSource]=useState(false)
  const [mode,setMode]=useState(previous&&(!doc.book||preview)?'auto':'read')
  const [wide,setWide]=useState(false)
  const [highlight,setHighlight]=useState('word')
  const [focus,setFocus]=useState(-1)
  const [only,setOnly]=useState(false)
  const [collapsed,setCollapsed]=useState(false)
  const [expanded,setExpanded]=useState(()=>new Set())
  useEffect(()=>setExpanded(new Set()),[previous,version,source,granularity,collapsed])
  const fold=useMemo(()=>collapsed?{open:expanded,reveal:id=>setExpanded(old=>new Set(old).add(id))}:null,[collapsed,expanded])
  const paper=useRef(null)
  useEffect(()=>{
    const observer=new ResizeObserver(([entry])=>setWide(entry.contentRect.width>=900))
    observer.observe(paper.current.closest('.reader'))
    return ()=>observer.disconnect()
  },[])
  const settings=useDitaTemplate(doc)
  const [frame,setFrame]=useState(null)
  const theme=xml?settings.theme:null
  const diff=Boolean(previous)&&mode!=='read'
  const split=diff&&(mode==='split'||mode==='auto'&&wide)
  const activeMode=!diff?'read':mode==='auto'&&!showAutoMode?(split?'split':'inline'):mode
  const byLine=diff&&granularity==='line'
  const layout=useLayout({doc,docs,assets,version,previous:diff?previous:null,source,navigate,theme,api:settings.api,revision:settings.revision,byLine,only,highlight,fold})
  const raw=source||!!layout.error
  const framed=theme&&!raw&&!layout.loading
  const publication=<Published {...{layout,only,focus,split}} format={doc.format}/>
  const {rows,stats,kinds:textKinds,blocks:rawBlocks}=useMemo(()=>raw?compare(diff?previous.content:version.content,version.content,byLine?'line':'detail',highlight):{rows:[],stats:null},[previous,version,diff,raw,byLine,highlight])
  const kinds=(raw?textKinds:layout.kinds)||[]
  const visible=useMemo(()=>foldUnchanged(rows,diff?fold:null,'raw',(hidden,reveal,id)=>({hidden,reveal,id})),[rows,diff,fold])
  const counts=raw?stats?.edits:layout.edits
  const changes=kinds.length
  const blocks=byLine?(raw?rawBlocks:layout.blocks):null
  const stops=blocks?.length??changes
  const current=blocks?blocks.findLastIndex(start=>start<=focus):focus
  const unit=byLine?'行':'处'
  useEffect(()=>setFocus(-1),[byLine])
  useEffect(()=>{
    setFocus(-1)
    paper.current.scrollTop=0
    if(frame?.scrollingElement)frame.scrollingElement.scrollTop=0
  },[mode,only,previous,version,raw,frame,theme])
  useEffect(()=>{
    if(focus<0)return
    const marks=(frame||paper.current).querySelectorAll('[data-edit="'+focus+'"]')
    marks.forEach(m=>m.classList.add('current-edit'))
    return ()=>marks.forEach(m=>m.classList.remove('current-edit'))
  },[focus,raw,layout,frame,split,only,visible])
  function jump(direction,kind) {
    if(!changes)return
    const stop=current<0?(direction>0?0:stops-1):(current+direction+stops)%stops
    let index=blocks?blocks[stop]:stop
    if(kind){
      index=kinds.indexOf(kind,focus+1)
      if(index<0)index=kinds.indexOf(kind)
      if(index<0)return
    }
    goTo(index)
  }
  useEffect(()=>{
    if(!diff||!changes)return
    function shortcut(e){
      if(e.key!=='F7'||e.altKey||e.ctrlKey||e.metaKey||e.isComposing||e.defaultPrevented)return
      if(e.target?.isContentEditable||e.target?.matches?.('textarea,input,select'))return
      const dialog=Array.from(document.querySelectorAll('dialog[open]')).at(-1)
      if(dialog&&!dialog.contains(paper.current))return
      e.preventDefault()
      jump(e.shiftKey?-1:1)
    }
    window.addEventListener('keydown',shortcut)
    frame?.addEventListener('keydown',shortcut)
    return ()=>{window.removeEventListener('keydown',shortcut);frame?.removeEventListener('keydown',shortcut)}
  })
  function goTo(index){
    if(index<0||index>=changes)return
    const root=framed?frame:paper.current
    const element=root?.querySelector('[data-edit="'+index+'"]')
    setFocus(index)
    element?.scrollIntoView({block:'center',inline:'nearest',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
  }
  return <section className={'reader '+(preview?'preview':'')}>
    <div className="tools">
      <div className="switch">
        {modes.map(([name,label,Symbol])=>
          <button key={name} disabled={name!=='read'&&!previous} aria-pressed={activeMode===name}
            title={!previous?'需要至少两个版本才能对比':name==='auto'?'自动对比 · 视图宽度达到 900 像素时分栏，否则行内显示':label} onClick={()=>setMode(name)}><Symbol/>{label}</button>)}
      </div>
      {diff && !preview && <div className="versions">
        <VersionSelect label="对比起始版本" versions={versions.filter(v=>v.num!==version.num)} value={previous.num} change={changeBase}/>
        <ArrowRight/>
        <VersionSelect label="对比目标版本" versions={versions} value={version.num} change={n=>choose(n,true)}/>
      </div>}
      <div className="spacer"/>
      {diff && <div className="steps">
        <IconButton label={collapsed?'展开全部未改动区域':'折叠未改动区域，保留前后文'} disabled={!changes}
          aria-pressed={collapsed&&!!changes} onClick={()=>{setOnly(false);setCollapsed(!collapsed)}}><FoldVertical/></IconButton>
        <IconButton label={only?'显示全部正文':'仅显示有改动的段落或行'} disabled={!changes}
          aria-pressed={only&&!!changes} onClick={()=>{setCollapsed(false);setOnly(!only)}}><Filter/></IconButton>
        <i/>
        <IconButton label="上一处改动" title="上一处改动（Shift + F7）" disabled={!changes} onClick={()=>jump(-1)}><ArrowUp/></IconButton>
        <span aria-live="polite" title={byLine?'连续改动的行合并为一个变更块':'按改动位置跳转'}>{current<0?stops+(byLine?' 个变更块':' 处改动'):(current+1)+' / '+stops}</span>
        <IconButton label="下一处改动" title="下一处改动（F7）" disabled={!changes} onClick={()=>jump(1)}><ArrowDown/></IconButton>
      </div>}
      {!diff&&!preview&&<button className="plain" onClick={restore||edit}>{restore?<><RotateCcw/>恢复此版</>:<><PenLine/>手动编辑</>}</button>}
    </div>
    <div className="layout-bar">
      <span className="layout-type">{xml?(version.ditaKind==='map'?'DITA 地图':'DITA'):doc.format.toUpperCase()}</span>
      <span className="ellipsis" title={doc.path}>{doc.path||doc.title}</span>
      <span className="spacer"/>
      {xml&&<TemplateButton settings={settings} doc={doc} preview={preview}/>}
      <div className="layout-pick" role="group" aria-label="显示方式">
        <button aria-pressed={!raw} onClick={()=>setSource(false)}>排版</button>
        <button aria-pressed={raw} onClick={()=>setSource(true)}>{doc.book?'纯文本':xml?'XML 源码':doc.format==='md'?'Markdown 源码':'原文'}</button>
      </div>
    </div>
    {diff&&counts&&<div className="change-summary" aria-label="按类型定位改动">
      <div className="diff-granularity" role="group" aria-label="对比颗粒度">
        <button aria-pressed={byLine} title="按行统计，上下箭头按连续变更块跳转" onClick={()=>setGranularity('line')}>按行</button>
        <button aria-pressed={!byLine} title="高亮具体改动的汉字、单词和数字" onClick={()=>setGranularity('detail')}>按字词</button>
      </div>
      {byLine&&<select className="diff-highlight" aria-label="行内高亮" title="行内高亮方式" value={highlight} onChange={e=>setHighlight(e.target.value)}>
        <option value="word">高亮字词</option>
        <option value="character">高亮字符</option>
        <option value="none">仅标整行</option>
      </select>}
      <ChangeCounts counts={counts} unit={unit} onJump={kind=>jump(1,kind)} active={kinds[focus]}/>
      <small>{raw?'原文':'排版'} · 共 {changes} {unit}</small>
      {raw&&stats.coarse&&<small>大段按整行统计</small>}
    </div>}
    <div className={'reader-viewport'+(diff&&changes?' with-overview':'')}>
      <div className={'paper'+(framed?' themed-paper':'')} ref={paper} tabIndex={0} aria-label="文档内容">
        {xml&&settings.missing&&!raw&&<p className="layout-note" role="alert">所选模板已移除或配置发生变化，暂用内置排版。请打开模板设置重新选择。</p>}
        {layout.error&&<p className="layout-note" role="alert">{layout.error}</p>}
        {split&&<div className="diff-info split-info">
          <b>原文 · {previous.label}</b><b>修改后 · {version.label}</b>
        </div>}
        {diff&&!changes&&!layout.loading&&<p className="notice">{!raw&&previous.content!==version.content?'排版内容相同，切换到原文或源码查看差异。':'两个版本内容一致'}</p>}
        {!raw?framed?<TemplateFrame key={theme.id+'-'+settings.revision} theme={theme} onFrame={setFrame}>{publication}</TemplateFrame>:publication:<>
        {!rows.length && <p className="notice">文档暂无正文</p>}
        <article className={(split?'split':'single')+' xml'+(byLine?' line-diff':'')}>
          {visible.map((row,i)=>{
            if(row.hidden)return <button key={row.id} className="diff-fold" onClick={row.reveal}>展开 {row.hidden} 行未改动的内容</button>
            const altered=row.kind!=='same'
            if (!altered&&only&&diff&&changes) return null
            return <div key={i} data-tone={row.tone} className={'doc-row '+row.kind+(altered?' altered':'')+(focus>=row.first&&focus<row.last?' focused':'')+(!row.old&&!row.next?' blank':'')}>
              {byLine?<WholeLines row={row} split={split} highlight={highlight}/>:split?<><Line row={row} numbered side="left"/><Line row={row} numbered side="right"/></>:<Line row={row}/>}
            </div>
          })}
        </article>
        </>}
      </div>
      {diff&&changes>0&&<ChangeOverview {...{paper,framed,frame,kinds,focus,goTo,split,only,byLine,blocks,fold}}/>}
    </div>
  </section>
}
