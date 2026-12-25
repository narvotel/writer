import React,{useState,useRef,useEffect} from 'react'
import {createRoot} from 'react-dom/client'
import {BookOpen,Copy,FolderInput,Tag} from 'lucide-react'
import {nextVersion} from './versions'
import {Library,LibraryAction,fileTree} from './Library'
import {LOCAL_ROOT,ONLINE_ROOT} from './libraryRoots'
import {OnlineFolder} from './OnlineFolder'
import {libraryDocuments} from './book'
import {Skills} from './Skills'
import {Audits} from './Audits'
import {References,ReferenceButton,ReferenceChips,fileEvents} from './References.jsx'
import {Archive,ArrowRight,CheckCheck,ChevronDown,ChevronRight,ChevronsLeft,Download,Ellipsis,FileText,Files,Folder,History,LoaderCircle,PanelLeft,PanelRightClose,PenLine,Plus,RotateCcw,Search,Settings2,ShieldCheck,Sparkles,Upload,Square,FolderOpen,FilePlus2,FileUp} from 'lucide-react'
import {IconButton,Stats,Issues,time,Modal} from './ui'
import {count,defaultRule} from './compare'
import {Reader} from './Reader'
import {Templates} from './layout/Templates'
import * as D from './Dialogs'
import './style.css'
import './layout/layout.css'
import './references.css'

async function api(path,body,signal,onChecking) {
  let response
  try {
    const upload=path==='project'
    response=await fetch('/api/'+path,body?{method:'POST',body:upload?body.bytes:JSON.stringify(body),
      headers:upload?{'Content-Type':'application/zip','X-Project-Name':encodeURIComponent(body.name),'X-Parent':body.parent||'','X-Book':body.replace||'','X-Base':String(body.base||0)}:{'Content-Type':'application/json'},signal}:{cache:'no-store'})
  } catch {throw Error('无法连接枪手，请检查本地服务是否正在运行。')}
  if(response.headers.get('X-Draftline-Stage')==='checking')onChecking?.()
  const value=await response.json()
  if (!response.ok||value.error) throw Error(value.error||'操作失败，请重试。')
  return value
}
const loadConfig=()=>({
  url:'https://api.openai.com/v1',model:'',rule:defaultRule,ready:false,
  ...JSON.parse(localStorage.getItem('draftline-config')||'{}'),key:''
})

const sources={
  ai:[Sparkles,'AI 修改'],manual:[PenLine,'人工修改'],publish:[Tag,'已发布'],
  restore:[RotateCcw,'恢复版本'],import:[FileUp,'导入文件'],new:[FilePlus2,'新建文档']
}

function Timeline({doc,version,choose,open,granularity,shared}) {
  return <aside className="timeline" id="revision-history" aria-label="修改历史">
    <header><History/><h2>修改历史</h2><small>{doc.versions.length}</small></header>
    <div className="history-list">
      {[...doc.versions].reverse().map(v=>{
        const active=v.num===version.num,latest=v.num===doc.versions.length
        const published=v.kind==='publish'
        const [Symbol,source]=sources[v.kind]||[FileText,'版本记录']
        return <div key={v.num} data-source={v.kind} className={'event '+(active?'active ':'')+(published?'published':'')}>
          <div className="point"/>
          <div className="entry">
            <button className="event-main" aria-current={active?'step':undefined} onClick={()=>active?open('detail'):choose(v.num)}>
              <div className="event-meta"><strong>{v.label}</strong>{latest&&<span>最新</span>}<time title={time(v.created,true)}>{time(v.created)}</time></div>
              <div className="event-title"><span className="event-source"><Symbol/>{source}</span>{v.summary}</div>
              {v.sharedBy?<small className="ellipsis" title={v.sharedBy}>由 {v.sharedBy} 同步到共享空间</small>:shared&&<small>待同步 · 仅本机可见</small>}
              {published&&<small>来自 {doc.versions[v.num-2].label} · 相比 {doc.versions[v.releaseBase-1].label}</small>}
              {v.num===1?<small>{count(v.content)} 字</small>:<Stats s={v.stats} granularity={granularity}/>}
              {v.kind==='ai'&&(active||!!v.issues.length||v.checkState&&v.checkState!=='done')&&<Issues version={v} compact/>}
            </button>
            {active&&<div className="event-actions">
              <button onClick={()=>open('detail')}>查看详情<ChevronRight/></button>
              {!latest&&<button onClick={()=>open('restore')}><RotateCcw/>恢复</button>}
            </div>}
          </div>
        </div>
      })}
    </div>
  </aside>
}

function SkillSwitch({label,description,icon:Icon,items,enabled,busy,toggle,configure}){
  return <div className="skill-switch" data-enabled={enabled}>
    <input type="checkbox" aria-label={'启用'+label} title={description} checked={enabled}
      disabled={busy} onChange={e=>toggle(e.target.checked)}/>
    <button type="button" className="plain skill-pick" disabled={busy} onClick={configure}
      title={(enabled?'':'已关闭 · ')+(items.map(s=>s.name).join('、')||'选择'+label)+'。点击配置'}>
      <Icon/>{label}{items.length>0&&<b>{items.length}</b>}
    </button>
  </div>
}

function App() {
  const [folders,setFolders]=useState([]),[job,setJob]=useState(null)
  const [revealItem,setRevealItem]=useState(null)
  const [online,setOnline]=useState({})
  const [resources,setResources]=useState({})
  const [skillsByScope,setSkillsByScope]=useState(()=>JSON.parse(localStorage.getItem('draftline-skills')||'{}'))
  const [checksByScope,setChecksByScope]=useState(()=>JSON.parse(localStorage.getItem('draftline-checks')||'{}'))
  const [skillFlags,setSkillFlags]=useState(()=>JSON.parse(localStorage.getItem('draftline-skill-flags')||'{}'))
  const [data,setData]=useState(null), [id,setId]=useState(localStorage.getItem('last-doc'))
  const [num,setNum]=useState(0), [base,setBase]=useState(0)
  const [granularity,setGranularity]=useState('line')
  const [modal,open]=useState(''),[config,setConfig]=useState(loadConfig)
  const [targets,setTargets]=useState([]),[prompt,setPrompt]=useState('')
  const [references,setReferences]=useState([]),[picker,setPicker]=useState(null)
  const [progress,setProgress]=useState(''),[results,setResults]=useState([])
  const [error,setError]=useState(''),[notice,setNotice]=useState('')
  const [library,showLibrary]=useState(()=>innerWidth>=1000), [timeline,showTimeline]=useState(()=>innerWidth>=820)
  const controller=useRef(null),timer=useRef(null)
  const close=()=>{open('');setError('');setJob(null);setPicker(null)}
  const editReferences=(focus,files)=>{setPicker({focus,files});open('references')}
  const notify=msg=>{clearTimeout(timer.current);setNotice(msg);timer.current=setTimeout(()=>setNotice(''),3200)}
  const available=React.useMemo(()=>data?.filter(d=>!d.archived)||[],[data])
  const tree=React.useMemo(()=>fileTree(folders,available),[folders,available])
  const doc=available.find(d=>d.id===id||d.book&&d.versions[0].parts.some(p=>p.id===id))||available[0]
  const currentNode=tree.byId.get(doc?.id)
  const folderTrail=tree.byId.get(doc?.folder||null)?.full||'我的文档'
  const scopeId=doc?.project||doc?.id
  const skills=skillsByScope[scopeId]||[]
  const {checkSkills,rule}=checksByScope[scopeId]||{checkSkills:[{name:'document-check'}],rule:config.rule===defaultRule?'':config.rule}
  const {skillsEnabled=true,checkEnabled=true}=skillFlags[scopeId]||{}
  function toggleSkill(key,value){
    const updated={...skillFlags,[scopeId]:{...skillFlags[scopeId],[key]:value}}
    localStorage.setItem('draftline-skill-flags',JSON.stringify(updated))
    setSkillFlags(updated)
  }
  const selected=targets.length?available.filter(d=>targets.includes(d.id)):(doc?[doc]:[])
  const version=doc?.versions[num-1]||doc?.versions.at(-1)
  const latest=version?.num===doc?.versions.length
  const previous=doc?.versions[base-1]||doc?.versions[(version?.releaseBase??(version?.num-1))-1]
  const updatePanels=()=>{showLibrary(innerWidth>=1000);showTimeline(innerWidth>=820)}
  const dismiss=()=>{if(innerWidth<1000)showLibrary(false);if(innerWidth<820)showTimeline(false)}
  useEffect(()=>{
    api('docs').then(sync).catch(e=>setError(e.message))
    const esc=e=>{if(e.key==='Escape'&&!document.querySelector('dialog[open]'))dismiss()}
    window.addEventListener('resize',updatePanels)
    window.addEventListener('keydown',esc)
    return ()=>{window.removeEventListener('resize',updatePanels);window.removeEventListener('keydown',esc)}
  },[])
  const select=React.useCallback((d,n=0)=>{
    setId(d?.id)
    localStorage.setItem('last-doc',d?.id||'')
    setNum(n);setBase(0);setTargets([]);setPrompt('');setReferences([])
    dismiss();close()
  },[])
  function choose(n,keepBase=false) {
    setNum(n)
    setBase(keepBase?(previous?.num===n?version.num:previous?.num):0)
    if(innerWidth<820)showTimeline(false)
  }
  function sync(response) {
    const docs=libraryDocuments(response.docs,response.folders)
    setOnline(response.online||{})
    setResources(response.resources)
    setFolders(response.folders)
    setData(docs)
    return docs
  }
  function run(action,node=tree.byId.get(doc?.folder||LOCAL_ROOT),target){
    close()
    setJob({action,node,target})
  }
  const queue=useRef(Promise.resolve())
  function unarchive(docId,type='file') {
    const pending=queue.current.then(async()=>{
      const result=await api('library',{action:'restore',type,id:docId})
      if(doc&&doc.id!==id)setId(doc.id)
      sync(result)
    })
    queue.current=pending.catch(()=>{})
    return pending
  }
  async function save(path,body) {
    const response=await api(path,body)
    const docs=sync(response).filter(d=>!d.archived)
    const requested=response.ids?.[0]||body.items?.[0]?.id
    const target=response.docs.find(d=>d.id===requested)?.project||requested
    if(path==='library'&&['move','copy','mkdir'].includes(body.action)){
      setRevealItem({id:response.folder||target||body.id})
    }else if(path==='create'||path==='project'&&!body.replace){
      setRevealItem({id:target})
    }
    const current=docs.find(d=>d.id===doc?.id)
    if(target||!current)select(docs.find(d=>d.id===target)||current||docs[0])
    else {
      if(current.versions.length!==doc.versions.length){setNum(0);setBase(0)}
      setTargets(items=>items.filter(id=>docs.some(d=>d.id===id)))
    }
    setResults([])
    close()
    const info={move:'已移动',copy:'已另存副本',mkdir:'已创建文件夹',archive:'已移入归档箱',rename:'已重命名'}
    notify(path==='publish'?'已发布 '+current.versions.at(-1).label:path==='library'?info[body.action]+(response.revised?'，已更新 '+response.revised+' 篇文档中的引用':''):
      path==='project'?(body.replace?'已保存整篇新版本':'已导入一篇 DITA 文档'):path==='commit'?'已保存 '+body.items.length+' 个新版本':path==='create'?'已添加 '+body.items.length+' 篇文档':'已保存')
  }
  async function executeEdits(jobs,ctrl,reportProgress){
    const list=[],batchId=crypto.randomUUID()
      for(const [i,{doc:d,request,options}] of jobs.entries()){
        reportProgress('正在修改 '+(i+1)+' / '+jobs.length+' · '+d.title)
        const row={doc:d}
        list.push(row)
        try {
          await api('revise',{...config,...options,request,id:d.id,base:d.versions.length,record:true,batchId},ctrl.signal,
            ()=>reportProgress('正在检查异常 '+(i+1)+' / '+jobs.length))
        } catch(e) {row.error=ctrl.signal.aborted?'已停止本篇修改。':e.message}
        if(ctrl.signal.aborted)break
      }
      reportProgress('正在读取修改记录…')
      const response=await api('docs')
      const docs=sync(response)
      const reviewed=list.map(({doc:original,error})=>{
        const updated=docs.find(d=>d.id===original.id)
        const item=updated?.versions.find(v=>v.group===batchId)
        if(!item)return {doc:original,error:error||'未找到本轮版本，请刷新后核对历史。'}
        return {doc:updated,item,docs,assets:response.resources[updated.project]}
      })
      return reviewed
  }
  async function repair(jobs,ctrl,reportProgress){
    const reviewed=await executeEdits(jobs.map(({doc:d,request})=>{
      const key=d.project||d.id
      const {skillsEnabled=true,checkEnabled=true}=skillFlags[key]||{}
      const chosen=checksByScope[key]||{checkSkills:[{name:'document-check'}],rule:config.rule===defaultRule?'':config.rule}
      return {doc:d,request,options:{skillsEnabled,checkEnabled,skills:skillsEnabled?(skillsByScope[key]||[]):[],
        checkSkills:checkEnabled?chosen.checkSkills:[],rule:checkEnabled?chosen.rule:''}}
    }),ctrl,reportProgress)
    if(latest&&reviewed.some(r=>r.item&&r.doc.id===doc?.id)){setNum(0);setBase(0)}
    return reviewed
  }
  const canRevise=!!selected.length&&(!!prompt.trim()||!!references.length)
  async function revise(){
    if(progress||!canRevise)return
    if(!config.ready) {open('settings');return}
    const ctrl=controller.current=new AbortController()
    try {
      const options={references:references.map(({name,text,image})=>({name,text,image})),
        skillsEnabled,checkEnabled,skills:skillsEnabled?skills:[],
        checkSkills:checkEnabled?checkSkills:[],rule:checkEnabled?rule:''}
      const reviewed=await executeEdits(selected.map(doc=>({doc,request:prompt.trim(),options})),ctrl,setProgress)
      if(reviewed.some(r=>r.item)){
        setNum(0);setBase(0)
        if(!reviewed.some(r=>r.error)&&!ctrl.signal.aborted){setPrompt('');setReferences([])}
      }
      if(ctrl.signal.aborted)notify('已停止，已完成的修改保留在历史中')
      setResults(reviewed);open('review')
    }catch(e){
      setResults([{doc,error:'读取本轮记录失败，已完成的修改可能已入库。请刷新并核对历史后再试。'+e.message}])
      open('review')
    }finally{setProgress('');controller.current=null}
  }
  function saveConfig(next){
    const {key,...persist}=next
    localStorage.setItem('draftline-config',JSON.stringify({...persist,ready:next.ready&&!key}))
    setConfig(next)
  }
  const common={close,save}
  const busy=!!progress
  if(!data)return <div className="empty">{error?<><p>{error}</p><button className="outline" onClick={()=>location.reload()}>重新加载</button></>:<LoaderCircle className="spin"/>}</div>
  return <div className="app">
    {library&&<Library tree={tree} active={doc?.id} revealItem={revealItem} online={online} open={open} select={d=>select(d)} toggle={()=>showLibrary(false)} config={config} run={run} hasSamples={available.some(d=>d.sample)}/>}
    {library&&<button aria-label="关闭文档库" className="cover left-cover" onClick={dismiss}/>}
    <div className="workspace">
      <header className="top">
        {!library&&<IconButton label="展开文档库" onClick={()=>showLibrary(true)}><PanelLeft/></IconButton>}
        <span className="crumb" title={folderTrail}><Folder/><span className="ellipsis">{folderTrail.replace(/^我的文档 \/ /,'')}</span><ChevronRight/></span>
        {doc?<><button className="doc-title" onClick={()=>run('rename',currentNode)} title="重命名"><span className="ellipsis">{doc.title}</span></button>
        <IconButton label="更多文档操作" onClick={()=>open('more')}><Ellipsis/></IconButton>
        <span className="saved"><CheckCheck/>{version.label} · {version.kind==='publish'?'已发布':latest?'已保存':'历史版本'}</span>
        <div className="spacer"/>
        {latest&&<button className="plain edit-button" onClick={()=>open('manual')} title="手动编辑"><PenLine/><span>编辑</span></button>}
        <button className="outline export" onClick={()=>open('export')}><Download/>导出</button>
        {latest&&<button className={'publish-button '+(version.kind==='publish'?'plain':'primary')}
          disabled={busy||version.kind==='publish'} onClick={()=>open('publish')}
          title={version.kind==='publish'?'当前版本已发布，下一轮修改后可再次发布':'发布为 '+nextVersion(version,true).label}>
          <Tag/>{version.kind==='publish'?'已发布':'发布'}</button>}
        <IconButton className="history-toggle" label={timeline?'收起修改历史':'展开修改历史'}
          aria-expanded={timeline} aria-controls={timeline?'revision-history':undefined} onClick={()=>showTimeline(shown=>!shown)}>
          {timeline?<PanelRightClose/>:<History/>}
        </IconButton></>:<b>文档工作台</b>}
      </header>
      {doc?<div className="work">
        <main>
          <Reader key={doc.id+'-'+!!previous} doc={doc} docs={data} assets={resources[doc.project]} navigate={select} previous={previous} version={version} versions={doc.versions} granularity={granularity} setGranularity={setGranularity}
            changeBase={setBase} choose={choose} edit={()=>open('manual')} restore={!latest?()=>open('restore'):null}/>
          {latest?<div className="compose-area">
            <div className="compose" {...fileEvents(files=>{if(!busy)editReferences(null,files)})}>
              <ReferenceChips items={references} disabled={busy} edit={editReferences} remove={i=>setReferences(references.filter((_,n)=>i!==n))}/>
              <div className="input-row"><Sparkles/><textarea rows={2} disabled={busy} aria-label="AI 修改要求" maxLength={20000} value={prompt}
                placeholder={references.length?'留空时 AI 会根据参考资料核对并修改，也可补充要求…':'描述修改要求，每轮 AI 修改自动生成一个小版本…'} onChange={e=>setPrompt(e.target.value)}
                onKeyDown={e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)&&!e.nativeEvent.isComposing){e.preventDefault();revise()}}}/>
                <ReferenceButton items={references} edit={()=>editReferences()} disabled={busy}/>
              </div>
              <div className="compose-actions">
                <button className="plain" disabled={busy} onClick={()=>open('scope')}><Files/>{selected.length===1&&selected[0].id===doc.id?'当前文档':'已选 '+selected.length+' 篇'}<ChevronDown/></button>
                <i/>
                <SkillSwitch label="修改技能" description="修改正文时使用所选技能，取消勾选仍可按要求修改" icon={BookOpen}
                  items={skills} enabled={skillsEnabled} busy={busy} toggle={v=>toggleSkill('skillsEnabled',v)} configure={()=>open('skills')}/>
                <SkillSwitch label="异常检查" description="修改完成后，再调用一次模型检查异常" icon={ShieldCheck}
                  items={checkSkills} enabled={checkEnabled} busy={busy} toggle={v=>toggleSkill('checkEnabled',v)} configure={()=>open('rule')}/>
                <div className="spacer"/>
                {busy?<button className="primary" onClick={()=>controller.current?.abort()} title="停止修改"><Square/>{progress}</button>:
                <button className="primary send" disabled={config.ready&&!canRevise} title="Ctrl + Enter" onClick={()=>config.ready?revise():open('settings')}>AI 修改<ArrowRight/></button>}
              </div>
            </div>
          </div>:<div className="old-bar">正在查看 {version.label}<div className="spacer"/><button className="outline" onClick={()=>choose(doc.versions.length)}>回到最新版</button><button className="primary" onClick={()=>open('restore')}>恢复此版</button></div>}
        </main>
        {timeline&&<Timeline doc={doc} version={version} choose={choose} open={open} granularity={granularity} shared={currentNode?.rootId===ONLINE_ROOT}/>}
        {timeline&&<button aria-label="收起历史" className="cover right-cover" onClick={dismiss}/>}
      </div>:<div className="empty"><FolderOpen/><h2>文档库为空</h2>
        <button className="primary" onClick={()=>run('new')}><FilePlus2/>新建文档</button>
        <button className="outline" onClick={()=>run('import')}><FileUp/>导入文档</button>
        <button className="plain" onClick={()=>open('archives')}>查看归档箱</button>
      </div>}
    </div>
    {notice&&<div role="status" className="toast">{notice}</div>}
    {busy&&<div className="busy" role="status"><div><LoaderCircle className="spin"/>{progress}<button className="outline" onClick={()=>controller.current?.abort()}>停止</button></div></div>}
    {job&&<LibraryAction {...common} online={online} tree={tree} job={job} version={job.node.doc?.id===doc?.id?version:job.node.doc?.versions.at(-1)}/>}
    {modal==='online'&&<OnlineFolder {...{api,online,close}} refresh={response=>{
      const updated=sync(response)
      if(latest&&updated.find(d=>d.id===doc?.id)?.versions.length!==version?.num){setNum(0);setBase(0)}
    }}/>}
    {modal==='more'&&<Modal title={doc.title} close={close}>
      <button className="option" onClick={()=>run('rename',currentNode)}><PenLine/>重命名</button>
      <button className="option" onClick={()=>run('move',currentNode)}><FolderInput/>移动到…</button>
      <button className="option" onClick={()=>run('copy',currentNode)}><Copy/>另存 {version.label} 为新文档…</button>
      <button className="option" onClick={()=>run('replace',currentNode)}><Upload/>导入为新版本</button>
      <button className="option" onClick={()=>open('detail')}><History/>当前版本详情</button>
      <button className="option" onClick={()=>run('archive',currentNode)}><Archive/>归档文档</button>
      {error&&<p className="error">{error}</p>}
    </Modal>}
    {modal==='samples'&&<Modal title="收起示例文档" close={close}>
      <p>将所有示例文档（含对它们的修改）移入归档箱，之后可以随时移回。</p>
      <button className="primary" onClick={()=>save('hide-examples',{}).catch(e=>setError(e.message))}>移入归档箱</button>
      {error&&<p className="error">{error}</p>}
    </Modal>}
    {modal==='manual'&&(doc.book?<D.BookEditor {...common} doc={doc} assets={resources[doc.id]}/>:<D.Write {...common} doc={doc} kind="manual"/>)}
    {modal==='archives'&&<D.Archives close={close} docs={data} folders={folders} unarchive={unarchive}/>}
    {modal==='restore'&&<D.Restore {...common} doc={doc} version={version} granularity={granularity}/>}
    {modal==='publish'&&<D.Publish {...common} doc={doc} granularity={granularity}/>}
    {modal==='export'&&<D.Export close={close} doc={doc} version={version}/>}
    {modal==='references'&&<References {...{tree,selected,close,...picker}} initial={references} apply={items=>{setReferences(items);close()}}/>}
    {modal==='scope'&&<D.Scope close={close} docs={available} project={doc.project} selected={selected.map(d=>d.id)} apply={ids=>{setTargets(ids);close()}}/>}
    {modal==='detail'&&<D.Details close={close} doc={doc} version={version} docs={data} choose={select} restore={()=>open('restore')} granularity={granularity}/>}
    {modal==='review'&&<D.Review results={results} granularity={granularity} setGranularity={setGranularity}
      restore={(d,n)=>{setResults([]);select(d,n);open('restore')}} close={()=>{setResults([]);close()}}/>}
    {modal==='skills'&&<Skills api={api} scope={doc.projectName||doc.title} selection={skills} close={close} onApply={next=>{
      const updated={...skillsByScope,[scopeId]:next}
      localStorage.setItem('draftline-skills',JSON.stringify(updated))
      setSkillsByScope(updated)
      close()
    }}/>}
    {modal==='rule'&&<Skills api={api} scope={doc.projectName||doc.title} selection={checkSkills} checking rule={rule} close={close} onApply={(next,supplement)=>{
      const updated={...checksByScope,[scopeId]:{checkSkills:next,rule:supplement}}
      localStorage.setItem('draftline-checks',JSON.stringify(updated))
      setChecksByScope(updated)
      close()
    }}/>}
    {modal==='audit'&&<Audits {...{api,tree,config,saveConfig,close,repair,granularity,setGranularity}} docs={data}
      restore={(d,n)=>{select(d,n);open('restore')}}/>}
    {modal==='settings'&&<D.Settings close={close} config={config} save={next=>{
      saveConfig(next);close();dismiss();notify('设置已保存')
    }}/>}
  </div>
}
createRoot(document.getElementById('root')).render(<Templates api={api}><App/></Templates>)
