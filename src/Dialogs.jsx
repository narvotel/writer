import React,{useState,useRef,useMemo} from 'react'
import {Check,FileText,FileDown,Undo2,TriangleAlert,Files,LoaderCircle,Upload,ArchiveRestore,Folder} from 'lucide-react'
import {Modal,Issues,Stats,time} from './ui'
import {exportVersion,exportProject,fileItem,packageFiles} from './files'
import {ditaTemplate,isDita} from './dita'
import {compare,count} from './compare'
import {Reader} from './Reader'
import {Published} from './layout'
import {ditaLayout} from './layout/dita'
import {TemplateFrame,useDitaTemplate} from './layout/Templates'
import {wrapTemplate} from './layout/publishedHtml'
import {SkillHistory} from './Skills'
import {nextVersion} from './versions'

export function Form({title,close,action,submit,children,large,disabled,extra,submitOnEnter=false}) {
  const [error,setError]=useState('')
  const [saving,setSaving]=useState(false)
  async function save(event){
    event.preventDefault()
    if(saving||disabled)return
    setError('')
    setSaving(true)
    try {await action()}
    catch(e) {setError(e.message)}
    finally {setSaving(false)}
  }
  return <Modal title={title} close={()=>!saving&&close()} large={large} onSubmit={submitOnEnter?save:undefined} footer={<>
    {extra}<div className="spacer"/>
    <button type="button" className="outline" disabled={saving} onClick={close}>取消</button>
    <button type={submitOnEnter?'submit':'button'} className="primary" disabled={saving||disabled} onClick={submitOnEnter?undefined:save}>{saving?<LoaderCircle className="spin"/>:null}{submit}</button>
  </>}>
    {children}
    {error&&<p role="alert" className="error">{error}</p>}
  </Modal>
}
export function Settings({close,config,save}) {
  const [form,set]=useState(config)
  const field=name=>({value:form[name],onChange:e=>set({...form,[name]:e.target.value})})
  function apply() {
    const next=Object.fromEntries(Object.entries(form).map(([k,v])=>[k,typeof v==='string'?v.trim():v]))
    if (!next.url||!next.model) throw Error('请填写接口地址和模型名称。')
    const addr=new URL(next.url)
    if(addr.protocol!=='https:' && !(addr.protocol==='http:' && ['127.0.0.1','localhost','[::1]'].includes(addr.hostname))) throw Error('请使用 HTTPS 或本机 HTTP 接口。')
    if(addr.password||addr.username||addr.search||addr.hash) throw Error('请从接口地址中移除密码、查询参数和锚点。')
    next.ready=true
    save(next)
  }
  return <Form title="模型设置" submit="保存设置" action={apply} close={close}>
      <p>支持兼容 OpenAI Chat Completions 的服务。修改时发送标题、可编辑内容、修改要求和启用的修改技能。勾选异常检查后，另发一次请求，包含原文、修改后的正文、修改要求、检查技能和补充要求。两次请求都会附上本轮参考资料的名称、文字和单独添加的图片。请使用可信的服务。</p>
      <p>全局检查会逐篇发送所选文档的标题、版本、正文和检查规则。启用跨文档核对时会再合并发送一次，复查会附带上次的问题。</p>
      <label>接口地址（Base URL）<input type="url" maxLength={2048} placeholder="https://api.openai.com/v1" {...field('url')}
        onChange={e=>set({...form,url:e.target.value,key:''})}/></label>
      <label>模型名称<input placeholder="输入服务商提供的模型 ID" maxLength={200} {...field('model')}/></label>
      <label>API 密钥<input autoComplete="off" type="password" placeholder="本地免密模型可留空" maxLength={4096} {...field('key')}/></label>
      <small>密钥仅保存在当前页面内存中，刷新后需要重新输入。修改地址时密钥会清空。</small>
  </Form>
}

const ignoreFrame=()=>{}
export function BookEditor({doc,assets,close,save}){
  const latest=doc.versions.at(-1)
  const changes=useRef(new Map())
  const [summary,setSummary]=useState('')
  const settings=useDitaTemplate(doc)
  const theme=settings.theme?.publisher?null:settings.theme
  const layout=useMemo(()=>{
    function edit(id,element,initial){
      const text=element.textContent.trim()
      if(text===initial)changes.current.delete(id)
      else changes.current.set(id,text)
      const page=element.closest('.publication')
      for(const other of page.querySelectorAll('[data-slot="'+id+'"]')){
        if(other!==element)other.textContent=text
      }
    }
    const tree=ditaLayout(latest.content,{doc,parts:latest.parts,assets,theme,edit})
    return {after:theme?wrapTemplate(theme,tree[0]):tree,framed:!!theme}
  },[doc,latest,theme,assets])
  const publication=<Published layout={layout} format="dita"/>
  function apply(){
    const edits=Array.from(changes.current,([id,text])=>({id,text}))
    if(!edits.length)throw Error('尚未修改正文。')
    if(edits.some(e=>!e.text))throw Error('不能清空整段文字，请在标记处补充内容。')
    return save('commit',{items:[{id:doc.id,kind:'manual',base:latest.num,edits,summary:summary.trim()||'手动修改整篇正文',request:summary.trim()}]})
  }
  return <Form title={'编辑正文 · '+doc.title} large close={close} submit={'确认修改 · '+nextVersion(latest).label} action={apply}>
    <label>修改说明<input maxLength={300} placeholder="概括本次改动（可选）" value={summary} onChange={e=>setSummary(e.target.value)}/></label>
    <p>直接点击正文中的文字修改。所有章节一次保存。图片、代码和受保护的引用保持原样。{settings.theme?.publisher?'编辑时使用内置排版。':''}</p>
    <div className={'paper book-editor'+(theme?' themed-paper':'')}>
      {theme?<TemplateFrame theme={theme} onFrame={ignoreFrame}>{publication}</TemplateFrame>:publication}
    </div>
  </Form>
}

export function Write({doc,kind,close,save,dest,picker}) {
  const isEdit=kind==='manual', rename=kind==='rename'
  const old=doc?.versions.at(-1)
  const [title,setTitle]=useState(kind==='new'?'':doc?.title)
  const [content,setContent]=useState(isEdit?old.content:'')
  const [summary,setSummary]=useState('')
  const [format,setFormat]=useState(isEdit?doc.format:dest?.project?'dita':'md')
  const xml=isDita(format)
  function switchFormat(value){
    if(!content.trim()||content===template.current){
      template.current=isDita(value)?ditaTemplate(value==='ditamap'?'map':'topic',title):''
      setContent(template.current)
    }
    setFormat(value)
  }
  const template=useRef('')
  React.useEffect(()=>{if(dest?.project&&kind==='new')switchFormat('dita')},[])
  function apply(){
    if(isEdit) {
      const source=xml&&old.content.includes('\r\n')?content.replace(/\r?\n/g,'\r\n'):content
      return save('commit',{items:[{id:doc.id,kind,base:old.num,content:source,summary:summary.trim()||'手动修改正文',request:summary.trim()}]})
    }
    if(rename) return save('title',{id:doc.id,title})
    return save('create',{parent:dest?.id,items:[{title,content,kind,format}]})
  }
  return <Form title={isEdit?'编辑正文 · '+doc.title:rename?'重命名文档':'新建文档'} close={close} action={apply}
    disabled={!title.trim()||(isEdit&&old.content===content)} submit={isEdit?'确认修改 · '+nextVersion(old).label:rename?'保存':'创建文档'} large={!rename}>
    {picker}
    {isEdit?<label>修改说明<input maxLength={300} placeholder="概括本次改动（可选）" value={summary} onChange={e=>setSummary(e.target.value)}/></label>:
      <label>文档名称<input maxLength={200} placeholder="输入文档名称" value={title} onChange={e=>setTitle(e.target.value)}/></label>}
    {kind==='new'&&<label>文档格式<select className="format-select" value={format} onChange={e=>switchFormat(e.target.value)}>
      {!dest?.project&&<><option value="md">Markdown</option><option value="txt">纯文本</option></>}<option value="dita">DITA 2.0 主题</option><option value="ditamap">DITA 2.0 地图</option>
    </select></label>}
    {!rename&&<label>{xml?'XML 源码':'文档正文'}<textarea className={'edit-area '+(xml?'xml':'')} maxLength={1000000} spellCheck={false} value={content} onChange={e=>setContent(e.target.value)} placeholder={xml?'粘贴完整的 DITA XML':'输入或粘贴正文，支持使用 # 和 ## 标记标题。也可以留空让 AI 起草。'}/></label>}
    {xml&&<small>保存时检查 XML 是否完整以及部分 DITA 结构。手动改动标签、ID 和路径可能影响其他文件的引用。</small>}
    {rename&&doc.project&&<small>仅修改文档库里的显示名称，项目中的文件路径保持不变。</small>}
    {isEdit&&<small>手动保存会保留原版，本次不调用模型检查异常。</small>}
  </Form>
}

export function Import({close,save,dest,replace,picker}) {
  const browse=useRef(null),folder=useRef(null)
  const [files,set]=useState([])
  const [asProject,setProject]=useState(false)
  const directory=!!files[0]?.webkitRelativePath
  const book=replace?.book
  const zip=!directory&&files.some(f=>/\.zip$/i.test(f.name))
  const project=book||zip||directory&&asProject
  const supported=/\.(txt|md|markdown|docx|dita|dita2|ditamap|xml)$/i
  const chosen=directory&&!project?files.filter(f=>supported.test(f.name)):files
  function pick(list){
    set([...list])
    setProject([...list].some(f=>/\.(dita2?|ditamap)$/i.test(f.name)))
  }
  async function apply(){
    if(book){
      if(!directory&&(!zip||files.length!==1))throw Error('请选择完整的 DITA 文档目录或一个 ZIP。')
      return save('project',{...await packageFiles(files,directory),replace:replace.id,base:replace.versions.length})
    }
    if(replace){
      if(files.length!==1)throw Error('请选择一个同格式的文件。')
      const item=await fileItem(files[0])
      if(item.format!==replace.format)throw Error('请导入与当前文件格式相同的文件。')
      const last=replace.versions.at(-1)
      if(item.content===last.content)throw Error('导入内容与最新版相同。')
      return save('commit',{items:[{id:replace.id,base:last.num,kind:'import',content:item.content,summary:'从文件导入新版本',request:files[0].name}]})
    }
    if(project){
      if(zip&&files.length!==1)throw Error('请单独选择一个 ZIP 文件。')
      return save('project',{...await packageFiles(files,directory),parent:dest?.id})
    }
    const items=[]
    if(chosen.length>5000||chosen.reduce((sum,f)=>sum+f.size,0)>23000000)throw Error('普通文档一次最多 5000 个、合计 23 MB，请分批导入。')
    for(const file of chosen){
      try{
        const dir=directory?file.webkitRelativePath.split('/').slice(1,-1).join('/'):''
        items.push({...await fileItem(file),dir})
      }catch(e){throw Error(file.name+' · '+e.message)}
    }
    await save('create',{items,parent:dest?.id,folderName:directory?files[0].webkitRelativePath.split('/')[0]:undefined})
  }
  return <Form title={replace?'导入为新版本':'导入文件或文件夹'} submit={replace?'保存为新版本':project?'导入 DITA 文档':chosen.length?'导入 '+chosen.length+' 项':'导入'} close={close} action={apply} disabled={!chosen.length}>
    {picker}
    {replace&&<p>{replace.title} · {replace.versions.at(-1).label} → {nextVersion(replace.versions.at(-1)).label}。保留原有版本和文件位置。{replace.format==='docx'?'仅导入正文，排版继续使用最初的 Word 原件。':''}</p>}
    <input ref={browse} type="file" multiple={!replace} hidden accept={book?'.zip':replace?'.'+replace.format:'.txt,.md,.markdown,.docx,.dita,.dita2,.ditamap,.xml,.zip'} onChange={e=>pick(e.target.files)}/>
    <input ref={folder} type="file" multiple hidden webkitdirectory="" onChange={e=>pick(e.target.files)}/>
    {(!replace||book)&&<button className="outline folder-pick" onClick={()=>folder.current.click()}><Files/>选择文件夹</button>}
    <button className="drop" onClick={()=>browse.current.click()} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();pick(e.dataTransfer.files)}}>
      <Upload/>{book?'选择或拖入完整 DITA ZIP':replace?'选择或拖入 .'+replace.format+' 文件':'选择或拖入 DITA ZIP、单篇或多篇文档'}
      {!replace&&<small>DITA、DITAMAP、DITA2、XML、TXT、Markdown、DOCX</small>}
    </button>
    {directory&&!book&&<label className="option"><input type="checkbox" checked={asProject} onChange={e=>setProject(e.target.checked)}/>合并为一篇 DITA 文档，保留引用及全部资源</label>}
    {book&&<p>导入整篇新版时请保留原目录、文件名和图片资源。如结构或资源发生变化，请单独导入为新文档。</p>}
    {!replace&&<p>{project?'整篇按地图顺序排版，导出时保留原目录和图片。解压后最多 128 MB、5000 个文件。':'普通文件夹保留子目录，只导入支持的文档。单篇最多 20 MB，单批最多 23 MB。'}</p>}
    {directory&&(project||book)?<div className="option"><FileText/>{files[0].webkitRelativePath.split('/')[0]} · DITA 文档</div>:<>
      {directory&&<b>{files[0].webkitRelativePath.split('/')[0]} · 已选 {chosen.length}，跳过 {files.length-chosen.length}</b>}
      {chosen.slice(0,6).map((file,i)=><div key={i} className="option"><FileText/>{file.webkitRelativePath||file.name}</div>)}
      {chosen.length>6&&<small>另有 {chosen.length-6} 个文件</small>}
    </>}
  </Form>
}

export function Export({doc,version,close}) {
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const formats=doc.book?{txt:'整篇正文文本',json:'整篇正文与全部修订记录'}:isDita(doc.format)?{[doc.format]:'当前文件 · DITA XML',txt:'正文文本',json:'全部版本与修订记录'}:{docx:'Word 文档 · 基础排版',md:'Markdown 源文',txt:'纯文本 · 保留原文标记',json:'全部版本与修订记录'}
  async function downloadZip(){
    setBusy(true)
    try{await exportProject(doc,version);close()}catch(e){setError(e.message);setBusy(false)}
  }
  return <Modal title={'导出文档 · '+version.label} close={close}>
    <b>{doc.title}</b>
    {doc.hasWordSource===1&&<>
      <a className="option" download={doc.title+'_原件.docx'} href={'/api/word-source?id='+encodeURIComponent(doc.id)}>下载导入时的 Word 原件</a>
      <small>原件包含导入时的排版，不含后续修订。下方 Word 导出使用当前版本的文字和基础排版。</small>
    </>}
    {doc.project&&<>
      <button className="option" disabled={busy} onClick={downloadZip}><Files/>{busy?'正在打包…':'导出完整 DITA 文档'}<span className="spacer"/><small>.zip</small></button>
      <small>整篇使用 {version.label}，保留原有地图、主题、图片及目录结构。</small>
    </>}
    {error&&<p className="error">{error}</p>}
    {Object.entries(formats).map(([key,name])=><button className="option" key={key} onClick={()=>{exportVersion(doc,version,key);close()}}><FileDown/>{name}<span className="spacer"/><small>.{key}</small></button>)}
  </Modal>
}

export function Scope({docs,selected,close,apply,project}) {
  const [ids,set]=useState(selected)
  const flip=id=>set(ids.includes(id)?ids.filter(x=>x!==id):[...ids,id])
  return <Form title="选择要修改的文档" submit={'确定（'+ids.length+'）'} disabled={!ids.length} action={()=>apply(ids)} close={close}
    extra={<button className="plain" onClick={()=>set(ids.length===docs.length?[]:docs.map(d=>d.id))}>{ids.length===docs.length?'取消全选':'全选'}</button>}>
    <p>修改要求和本轮参考资料会逐篇发送给模型。只修改这里选中的文档，每篇独立生成新版本。</p>
    {docs.map(d=><label className="option" key={d.id}><input type="checkbox" checked={ids.includes(d.id)} onChange={()=>flip(d.id)}/>{d.title}<span className="spacer"/><small>{d.versions.at(-1).label}</small></label>)}
  </Form>
}

export function Publish({doc,close,save,granularity}){
  const [note,setNote]=useState('')
  const latest=doc.versions.at(-1)
  const release=nextVersion(latest,true)
  const baseline=doc.versions.findLast(v=>v.kind==='publish')||doc.versions[0]
  const stats=useMemo(()=>compare(baseline.content,latest.content).stats,[baseline,latest])
  return <Form title={'发布 '+release.label} close={close} submit={'确认发布 '+release.label}
    action={()=>save('publish',{id:doc.id,base:latest.num,note:note.trim()})}>
    <h3>{doc.title}</h3>
    <div className="release-path"><strong>{latest.label}</strong> → <strong>{release.label}</strong><small>{baseline.kind==='publish'?'正式版':'首次发布'}</small></div>
    {baseline===latest?<p>将初始文档作为首个正式版保存。</p>:<>
      <label>相比{baseline.kind==='publish'?'上个正式版':'初稿'} {baseline.label} 的累计改动</label>
      <Stats s={stats} granularity={granularity}/>
    </>}
    <label>发布说明（选填）<textarea rows={3} maxLength={300} value={note} onChange={e=>setNote(e.target.value)}
      placeholder="概括本次发布的主要变化…"/></label>
    <p>发布会在枪手内保存{doc.book?'整篇 DITA 文档的':'当前文档的'}正式版本，保留所有小版本，不会对外发送。下一轮 AI 修改或确认人工修改时将生成 {nextVersion(release).label}。</p>
  </Form>
}

export function Details({docs,doc,version:v,close,choose,restore,granularity}) {
  const related=docs.flatMap(d=>d.versions.filter(t=>t.group===v.group&&d.id!==doc.id).map(t=>({d,t})))
  return <Modal title={'版本详情 · '+v.label} close={close}
    footer={<>{v.num!==doc.versions.length&&<button className="outline" onClick={restore}><Undo2/>恢复此版本</button>}<button className="primary" onClick={close}>完成</button></>}>
    <h3>{v.summary}</h3>
    <small>{time(v.created,true)} · {v.model||'本地操作'} · {count(v.content)} 字</small>
    {v.sharedBy&&<p>共享记录由 {v.sharedBy} 提交到在线空间。</p>}
    <label>当时的文档名称</label><p>{v.title}</p>
    {v.kind==='publish'&&<p>正式版 · 发布自 {doc.versions[v.num-2].label}，后续修改保存在新的小版本中。</p>}
    {v.request&&<><label>原始修改要求</label><p>{v.request}</p></>}
    <SkillHistory skills={v.skills} checks={v.checkSkills} rule={v.rule} enabled={v.skillsEnabled}/>
    <label>{v.num===1?'初始内容':'相对于 '+doc.versions[(v.releaseBase??(v.num-1))-1].label+(v.kind==='publish'?' 的累计改动':' 的实际改动')}</label><Stats s={v.stats} expanded granularity={granularity}/>
    {v.kind==='ai'?<Issues version={v}/>:<p>本次未调用模型检查异常。</p>}
    {related.length>0&&<><label>同批文档</label>{related.map(({d,t})=><button className="option" key={d.id} disabled={!!d.archived} onClick={()=>choose(d,t.num)}><Files/>{d.title} · {t.label}{d.archived?'（已归档）':''}</button>)}</>}
  </Modal>
}

function ArchivedDocument({doc,unarchive}) {
  const [pending,setPending]=useState(false)
  const [error,setError]=useState('')
  async function moveBack(){
    setPending(true)
    setError('')
    try {await unarchive(doc.id,doc.type)}
    catch(e){setError(e.message);setPending(false)}
  }
  return <>
    <button className="option" disabled={pending} onClick={moveBack}>
      {doc.type==='folder'?<Folder/>:<FileText/>}<span className="archived-name">{doc.title}<small>{doc.trail}</small></span><span className="spacer"/>
      {pending?<><LoaderCircle className="spin"/>移回中</>:<><ArchiveRestore/>移回</>}
    </button>
    {error&&<p className="error" role="alert">{error}</p>}
  </>
}

export function Archives({docs,folders,close,unarchive}) {
  const byId=new Map(folders.map(f=>[f.id,f]))
  function trail(id){
    const path=[]
    for(let f=byId.get(id);f;f=byId.get(f.parent))path.unshift(f.name)
    return ['我的文档',...path].join(' / ')
  }
  const archived=[...folders.filter(f=>!f.project&&f.archived&&!f.hidden).map(f=>({id:f.id,type:'folder',title:f.name,trail:trail(f.parent)})),
    ...docs.filter(d=>d.archived&&!d.hidden).map(d=>({id:d.id,type:d.book?'project':'file',title:d.title,trail:trail(d.folder)}))]
  return <Modal title="归档箱" close={close}>
    {!archived.length&&<p role="status">归档箱为空。归档不会删除文档和历史记录。</p>}
    {archived.map(d=><ArchivedDocument key={d.id} doc={d} unarchive={unarchive}/>)}
  </Modal>
}

export function Restore({doc,version,close,save,granularity}) {
  return <Form title={'恢复至 '+version.label} submit="确认恢复" close={close}
    action={()=>save('commit',{items:[{id:doc.id,base:doc.versions.length,kind:'restore',source:version.num}]})}>
    <p>将「{doc.title}」的 {version.label} 正文复制为 {nextVersion(doc.versions.at(-1)).label}。所有已有版本都会保留。</p>
    <Stats expanded granularity={granularity} s={compare(doc.versions.at(-1).content,version.content).stats}/>
  </Form>
}

export function Review({results,close,restore,granularity,setGranularity}) {
  const [index,setIndex]=useState(0)
  const {doc,item,error}=results[index]
  const prev=item&&doc.versions[item.num-2]
  const completed=results.filter(r=>r.item).length
  return <Modal title="核对 AI 修改" large close={close} footer={<>
    {item&&item.num===doc.versions.length&&!doc.archived&&<button className="outline" onClick={()=>restore(doc,prev.num)}><Undo2/>恢复至 {prev.label}</button>}
    <div className="spacer"/>
    <button className="primary" onClick={close}>完成</button>
  </>}>
    <div className="review-list">
      {results.map(({doc:d,error:err},i)=><button key={d.id} aria-pressed={i===index} onClick={()=>setIndex(i)}>
        {err?<TriangleAlert/>:<Check/>}{d.path||d.title}</button>)}
    </div>
    {error?<p className="error">{error}</p>:<>
      <h3>{prev.label} → {item.label} · {item.summary}</h3>
      {count(item.content)<count(prev.content)*0.65&&<p className="error">新版篇幅缩短超过 35%，请核对内容是否完整。可恢复至上一版。</p>}
      <Stats s={item.stats} granularity={granularity}/><Issues version={item}/>
      <SkillHistory skills={item.skills} checks={item.checkSkills} rule={item.rule} enabled={item.skillsEnabled}/>
      <Reader key={doc.id} doc={doc} docs={results[index].docs} assets={results[index].assets} previous={prev} version={item} preview granularity={granularity} setGranularity={setGranularity}/>
    </>}
    {completed>0&&<small>已为 {completed} 篇文档分别记录一个小版本。关闭后仍可从修改历史查看或恢复。</small>}
  </Modal>
}
