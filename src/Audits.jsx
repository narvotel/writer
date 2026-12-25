import React,{useEffect,useState,useRef} from 'react'
import {BookOpen,ChevronDown,ChevronRight,FileText,Folder,History,Settings2,ListChecks,RotateCcw,Sparkles,LoaderCircle,ArrowLeft} from 'lucide-react'
import {Modal,IconButton} from './ui'
import {Settings,Review} from './Dialogs'
import {Skills,SkillSearch,filterSkills,displayName} from './Skills'
import {AuditHistory,AuditReport,AuditBasis,buildRepairs} from './AuditReport'
import './audits.css'

function ScopeRow({node,selected,change,query}){
  const [fold,setFold]=useState(false)
  const folder=!!node.children
  const rows=!node.id?node.children:folder?node.children.slice().sort((a,b)=>Number(!!b.children)-Number(!!a.children)||a.name.localeCompare(b.name,'zh-CN',{numeric:true})):[]
  const ids=leafIds(node)
  const count=ids.filter(id=>selected.has(id)).length
  const root=!node.id
  const open=!fold||!!query
  const Icon=folder?Folder:node.type==='project'?BookOpen:FileText
  const Branch=open?ChevronDown:ChevronRight
  if(!root&&query&&!matches(node,query))return null
  return <>
    <div className="audit-row" style={{'--indent':Math.min(8,node.depth+1)*15+'px'}}>
      {folder&&!root&&<IconButton label={(open?'折叠':'展开')+node.name} disabled={!!query} aria-expanded={open} onClick={()=>setFold(!fold)}><Branch/></IconButton>}
      <label className="audit-option" title={node.full}>
        <input type="checkbox" ref={el=>{if(el)el.indeterminate=count>0&&count<ids.length}}
          checked={!!count&&count===ids.length} disabled={!ids.length} onChange={e=>change(ids,e.target.checked)}/>
        {!root&&<Icon/>}<span className="ellipsis">{root?(query?'全选整个文档库':'全选'):node.name}</span>
        <small>{folder?count+' / '+ids.length:node.doc.versions.at(-1).label}</small>
      </label>
    </div>
    {open&&rows.map(n=><ScopeRow key={n.id} node={n} {...{selected,change,query}}/>)}
  </>
}
const leafIds=node=>node.children?node.children.flatMap(leafIds):[node.id]
const matches=(node,q)=>node.full.toLowerCase().includes(q)||node.children?.some(n=>matches(n,q))
const handle=name=>'audits?id='+encodeURIComponent(name)
const pin=({name,revision,resources})=>({name,revision,resources})

async function streamAudit(request,signal,update){
  const response=await fetch('/api/audits',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(request),signal})
  if(!response.ok)throw Error((await response.json()).error||'无法开始检查。')
  const reader=response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer=''
  while(true){
    const {value,done}=await reader.read()
    if(done)throw Error('检查连接中断，已完成的结果可在历史中查看。')
    const lines=(buffer+value).split('\n')
    buffer=lines.pop()
    for(const line of lines){
      const event=JSON.parse(line)
      if(event.error)throw Error(event.error)
      if(event.done)return event.id
      update(event)
    }
  }
}

export function Audits({api,tree,config,saveConfig,close,repair,docs,restore,granularity,setGranularity}){
  const [page,setPage]=useState('setup'),[panel,setPanel]=useState('')
  const [catalog,setCatalog]=useState([]),[selection,setSelection]=useState([])
  const [skillQuery,setSkillQuery]=useState('')
  const filteredSkills=filterSkills(catalog,skillQuery)
  const [selected,setSelected]=useState(new Set()),[query,setQuery]=useState('')
  const [rule,setRule]=useState(''),[cross,setCross]=useState(false)
  const [report,setReport]=useState(null),[history,setHistory]=useState([])
  const [progress,setProgress]=useState(''),[error,setError]=useState('')
  const [chosen,setChosen]=useState(new Set()),[results,setResults]=useState([])
  const ctrl=useRef(null)
  const historyMode=page==='history',setup=page==='setup'
  const jobs=report?buildRepairs(report,tree,chosen):[]
  const count=jobs.reduce((n,j)=>n+j.count,0)
  const useCross=cross&&selected.size>1
  const tooLarge=jobs.some(j=>j.request.length>20000)
  const missing=report?.docs.some(d=>!tree.byId.get(d.id)?.doc)
  const dismiss=()=>setPanel('')
  const title=setup?'全局异常检查':historyMode?'检查历史':report?.parent?'复查报告':'检查报告'
  async function loadSkills(initial=false){
    try{
      const {skills}=await api('skills')
      setCatalog(skills)
      if(initial){
        const first=skills.find(s=>s.name==='document-check')
        if(first)setSelection([pin(first)])
      }
    }catch(e){setError(e.message)}
  }
  useEffect(()=>{loadSkills(true)},[])
  function change(ids,value){
    const next=new Set(selected)
    for(const id of ids)value?next.add(id):next.delete(id)
    setSelected(next)
  }
  function switchPage(to){setPage(to);setError('')}
  async function show(id){
    try{
      if(id){
        setReport(await api(handle(id)))
        setChosen(new Set())
        switchPage('report')
      }else{
        setHistory(await api('audits'))
        switchPage('history')
      }
    }catch(e){setError(e.message)}
  }
  async function run(recheck=false){
    if(ctrl.current)return
    const ids=recheck?report.docs.map(d=>d.id):[...selected]
    const targets=ids.map(id=>({id,base:tree.byId.get(id).doc.versions.length}))
    const {url,model,key}=config
    const controller=ctrl.current=new AbortController()
    dismiss()
    setError('')
    setProgress('正在准备检查…')
    let batch
    try{
      const id=await streamAudit({url,model,key,targets,...(recheck?{parent:report.id}:{skills:selection,rule,cross:useCross})},controller.signal,event=>{
        batch=event.id
        setProgress(event.step?'正在检查 '+event.step+' / '+ids.length+' · '+tree.byId.get(ids[event.step-1]).name:'正在核对跨文档一致性…')
      })
      await show(id)
    }catch(e){
      if(batch)await show(batch)
      setError(controller.signal.aborted?'已停止检查。已完成的结果会保留在检查历史中。':e.message)
    }finally{setProgress('');ctrl.current=null}
  }
  async function fix(){
    if(ctrl.current||!count||tooLarge)return
    const controller=ctrl.current=new AbortController()
    dismiss()
    setError('')
    setProgress('正在准备修复…')
    try{
      const rows=await repair(jobs,controller,setProgress)
      setChosen(new Set())
      setResults(rows)
      setPanel('review')
    }catch(e){setError('请核对修改历史，已保存的版本不会撤销。'+e.message)}
    finally{setProgress('');ctrl.current=null}
  }
  const settingsButton=<button className="outline" onClick={()=>setPanel('model')}><Settings2/>配置模型</button>
  const footer=progress?<><LoaderCircle className="spin"/><span role="status" className="ellipsis">{progress}</span>
    <div className="spacer"/><button className="outline" onClick={()=>ctrl.current?.abort()}>停止</button></>:<>
    {!historyMode&&<button className="plain" onClick={()=>show()}><History/>检查历史</button>}
    {!setup&&<button className="plain" onClick={()=>switchPage('setup')}><ArrowLeft/>新检查</button>}
    {setup&&<small className="audit-totals">已选 {selected.size} 篇 · {selection.length} 个技能</small>}
    <div className="spacer"/>
    {historyMode?<button className="outline" onClick={close}>关闭</button>:!config.ready?settingsButton:setup?
      <button className="primary" disabled={!selected.size||!selection.length} onClick={()=>run()}><ListChecks/>开始检查</button>:<>
      {!report.shared&&<button className="outline" onClick={()=>setPanel('again')}><RotateCcw/>重新检查</button>}
      <button className="primary" disabled={!count} onClick={()=>setPanel('fix')}><Sparkles/>AI 修复{count?'（'+count+'）':''}</button>
    </>}
  </>
  const manager=async next=>{
    if(next)setSelection(next)
    dismiss()
    await loadSkills()
  }
  return <>
    <Modal title={title} large busy={!!progress} close={()=>{if(!progress)close()}} footer={footer}>
      {error&&<p role="alert" className="error">{error}</p>}
      <div className="audit-body" inert={!!progress}>
        {setup?<div className="audit-grid">
          <div className="audit-scope">
            <div className="audit-heading"><h3>检查范围</h3><small>仅检查最新版</small></div>
            <input type="search" aria-label="查找检查范围" placeholder="查找文档或文件夹" value={query} onChange={e=>setQuery(e.target.value)}/>
            {query&&<small>勾选文件夹会包含文件夹内全部文档。</small>}
            <div className="audit-tree">
              <ScopeRow node={tree.root} selected={selected} change={change} query={query.trim().toLowerCase()}/>
              {!tree.root.count&&<p>文档库为空</p>}
              {!!query&&!matches(tree.root,query.trim().toLowerCase())&&<p>没有匹配的文档。</p>}
            </div>
          </div>
          <div className="audit-options">
            <div className="audit-heading"><h3>检查技能</h3><button className="plain" onClick={()=>setPanel('skills')}><Settings2/>添加与管理</button></div>
            <SkillSearch value={skillQuery} onChange={setSkillQuery} label="搜索检查技能"/>
            <small>{selection.length?'已选 '+selection.length+' 个技能':'至少选择一个技能'}，仅用于本次检查。</small>
            <div className="audit-catalog">
              {filteredSkills.map(s=>{
                const checked=selection.some(c=>c.name===s.name)
                return <label className="audit-option" key={s.name}>
                  <input type="checkbox" checked={checked} onChange={()=>setSelection(checked?selection.filter(c=>c.name!==s.name):[...selection,pin(s)])}/>
                  <span>{displayName(s.name)}<small>{s.description}</small></span>
                </label>
              })}
              {!filteredSkills.length&&<p role="status">{catalog.length?'没有匹配的技能。':'可在「添加与管理」中导入或新建检查技能。'}</p>}
            </div>
            <details><summary>补充检查要求（可选）</summary>
              <textarea rows={3} aria-label="补充检查要求" maxLength={10000} value={rule} onChange={e=>setRule(e.target.value)}
                placeholder="例如，检查是否还在使用旧型号 ABC-100。"/>
            </details>
            <label className="audit-option"><input type="checkbox" checked={useCross} disabled={selected.size<2} onChange={e=>setCross(e.target.checked)}/>
              跨文档核对<small>至少两篇</small></label>
            <small>逐篇发送标题、正文和检查规则。跨文档核对会将所选正文合并后再发送一次。检查不会生成新版本。</small>
            <button className="plain" onClick={()=>setPanel('model')}><Settings2/><span className="ellipsis">{config.ready?config.model:'请先配置模型'}</span></button>
          </div>
        </div>:historyMode?<AuditHistory items={history} show={show}/>:
        <AuditReport key={report.id} {...{report,tree,docs,chosen,setChosen,show}} settings={()=>setPanel('basis')}/>}
      </div>
    </Modal>
    {panel==='skills'&&<Skills api={api} selection={selection} standalone checking close={()=>manager()} onApply={manager}/>}
    {panel==='model'&&<Settings config={config} close={dismiss} save={next=>{saveConfig(next);dismiss()}}/>}
    {panel==='basis'&&<AuditBasis report={report} close={dismiss}/>}
    {panel==='again'&&<Modal title="重新检查" close={dismiss} footer={<>
      <button className="outline" onClick={dismiss}>取消</button>
      <button className="primary" disabled={missing} onClick={()=>run(true)}>开始复查</button></>}>
      <p>使用 {config.model} 复查原来的 {report.docs.length} 篇文档的最新版，沿用原报告中的技能和补充要求，附带上次问题。{report.cross?'包含跨文档核对，所选正文将合并发送。':''}复查结果会单独保存。</p>
      {missing&&<p className="error">原范围中有不可用的文档，请先从归档箱移回，或发起新检查。</p>}
    </Modal>}
    {panel==='fix'&&<Modal title="确认 AI 修复" close={dismiss} footer={<>
      <button className="outline" onClick={dismiss}>取消</button>
      <button className="primary" disabled={tooLarge||!count} onClick={fix}>修复并生成小版本</button></>}>
      <p>将 {count} 项问题交给 {config.model} 修改。每篇沿用各自的修改技能和修改后检查设置，每轮成功的修复会生成一个小版本。可在核对窗口恢复。</p>
      {jobs.map(j=><details key={j.doc.id}><summary>{j.doc.title} · {j.count} 项</summary><p>{j.request}</p></details>)}
      {tooLarge&&<p className="error">单篇的修改要求超过 20000 字，请减少所选问题。</p>}
    </Modal>}
    {panel==='review'&&<Review {...{results,restore,granularity,setGranularity}} close={dismiss}/>}
  </>
}
