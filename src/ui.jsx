import React,{useEffect,useRef} from 'react'
import {X,ChevronDown,TriangleAlert,CheckCircle2} from 'lucide-react'
export const changeTypes=[['modify','修改','modified'],['add','新增','positive'],['remove','删除','negative']]

export function ChangeCounts({counts,onJump,active,unit='处'}){
  return changeTypes.map(([kind,label,color])=>{
    const n=counts[kind]
    if(!onJump)return <span key={kind} className={color}>{label} {n}</span>
    return <button type="button" className={'count-link '+color} key={kind}
      title={n?'定位下一'+unit+label:'没有'+label} aria-label={label+' '+n+' '+unit+'，定位下一'+unit+label}
      disabled={!n} aria-current={active===kind?'true':undefined} onClick={()=>onJump(kind)}>
      {label} <b>{n}</b>
    </button>
  })
}

export function IconButton({label,children,...props}) {
  return <button type="button" aria-label={label} title={label} {...props} className={'icon '+(props.className||'')}>{children}</button>
}
export function Modal({title,close,children,large=false,footer,onSubmit,busy=false,onPaste}) {
  const ref=useRef(null)
  const Layout=onSubmit?'form':'div'
  useEffect(()=>{
    const dialog=ref.current
    dialog.showModal()
    if(onSubmit)dialog.querySelector('input:not([type=hidden]):enabled')?.focus()
    return ()=>dialog.close()
  },[])
  return <dialog ref={ref} aria-label={title} className={large?'large':''} onPaste={onPaste}
    onCancel={e=>{e.preventDefault();close()}}>
    <Layout className="dialog-layout" onSubmit={onSubmit}>
      <header><h2>{title}</h2><IconButton label="关闭" disabled={busy} onClick={close}><X/></IconButton></header>
      <div className="dialog-body">{children}</div>
      {footer&&<footer>{footer}</footer>}
    </Layout>
  </dialog>
}
export function VersionSelect({value,versions,change,label}) {
  return <label className="select">
    {versions.find(v=>v.num===value)?.label}<ChevronDown/>
    <select aria-label={label} value={value} onChange={e=>change(Number(e.target.value))}>
      {versions.map(v=><option key={v.num} value={v.num}>{v.label}{v.kind==='publish'?'（已发布）':''} · {v.summary.slice(0,24)}</option>)}
    </select>
  </label>
}
export function time(ms,full=false) {
  const d=new Date(ms),now=new Date()
  const date=d.toLocaleDateString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit'})
  now.setHours(0,0,0,0)
  const when=full ? date : ms>=+now?'今天':ms>=+now-86400000?'昨天':date.slice(5)
  return when+' '+d.toLocaleTimeString('zh-CN',{hour12:false,hour:'2-digit',minute:'2-digit'})
}
export function Stats({s,expanded=false,granularity}) {
  const byLine=granularity==='line'
  const counts=byLine?{modify:s.changed,add:s.added,remove:s.removed}:s.edits
  return <div className="stats" title={'按原文统计变更'+(byLine?'行数':'处数')+'。含替换在内，写入 '+s.plus+' 字，移除 '+s.minus+' 字。'}>
    <ChangeCounts counts={counts}/>
    {expanded && <p>在原有 {s.changed} 行内编辑，另新增 {s.added} 行，删除 {s.removed} 行。含替换在内，共写入 {s.plus} 字，移除 {s.minus} 字。{s.coarse?'大段改写按整行替换统计。':''}</p>}
  </div>
}
export function Issues({version,compact=false}) {
  const {issues:items,checkState,checkError}=version
  if(checkState==='skipped')return <small className="check-status">未检查 · 异常检查已关闭</small>
  if(checkState==='pending')return <small className="check-status">异常检查尚未完成</small>
  if(checkState==='stopped')return <small className="check-status">异常检查已停止 · 修改已保留</small>
  if(checkState==='failed')return <div className="issues"><b><TriangleAlert/>异常检查失败</b>
    {!compact&&<p>本轮修改已保留。{checkError}</p>}</div>
  if (!items.length) return <div className="ok"><CheckCircle2/> 未发现异常</div>
  return <div className="issues">
    <b><TriangleAlert/>{items.length} 项异常</b>
    {(compact?items.slice(0,1):items).map((s,i)=><p key={i}>{s}</p>)}
  </div>
}
