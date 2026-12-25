import React,{useCallback,useContext,useEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {Palette,RefreshCw,FolderOpen,FileCode2} from 'lucide-react'
import {Modal} from '../ui'

const Catalog=React.createContext(null)
const key='draftline-dita-templates'
export function Templates({api,children}){
  const [catalog,setCatalog]=useState({items:[],errors:[],loading:true})
  const [choices,setChoices]=useState(()=>JSON.parse(localStorage.getItem(key)||'{}'))
  const serial=useRef(0)
  const refresh=useCallback(async()=>{
    const number=++serial.current
    setCatalog(c=>({...c,loading:true}))
    try{
      const data=await api('dita-templates')
      if(number===serial.current)setCatalog({...data,revision:number})
    }catch(e){
      if(number===serial.current)setCatalog({items:[],errors:[e.message]})
    }
  },[api])
  useEffect(()=>{refresh()},[refresh])
  function save(values){
    const next={...choices,...values}
    localStorage.setItem(key,JSON.stringify(next))
    setChoices(next)
  }
  return <Catalog.Provider value={{...catalog,choices,save,refresh,api}}>{children}</Catalog.Provider>
}

export function useDitaTemplate(doc){
  const catalog=useContext(Catalog)
  const scope=doc.project||doc.id
  const choice=catalog.choices[scope]??catalog.choices.default
  const theme=catalog.items.find(t=>t.id===choice?.id&&t.publisher===choice.publisher)
  return {...catalog,scope,theme,missing:!!choice?.id&&!theme&&!catalog.loading}
}

function encodeFile(file){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader()
    reader.onerror=()=>reject(Error('读取失败 '+file.name))
    reader.onload=()=>resolve(reader.result.split(',')[1])
    reader.readAsDataURL(file)
  })
}
function Settings({settings,project,close}){
  const {items,errors,loading,refresh,choices,scope,save}=settings
  const [local,setLocal]=useState(choices[scope]?.id??null)
  const [common,setCommon]=useState(choices.default?.id??'')
  const [allow,setAllow]=useState(false)
  const [busy,setBusy]=useState(false)
  const [message,notify]=useState('')
  const sheet=useRef(null),folder=useRef(null)
  async function upload(event){
    const files=Array.from(event.target.files)
    event.target.value=''
    if(!files.length)return
    setBusy(true)
    notify('')
    try{
      const name=files[0].webkitRelativePath?.split('/')[0]||files[0].name.replace(/\.css$/i,'')
      const entries=[]
      let size=0
      for(const file of files){
        const path=file.webkitRelativePath?file.webkitRelativePath.split('/').slice(1).join('/'):'style.css'
        if(path.split('/').some(part=>part.startsWith('.')))continue
        if(!/\.(css|woff2?|ttf|otf|png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i.test(path)&&!/^(template\.html|(template|publish)\.(json|ya?ml))$/.test(path))continue
        size+=file.size
        if(entries.length>=500||file.size>16*1024*1024||size>20*1024*1024)throw Error('界面导入限 500 个文件、合计 20 MB，单个资源最多 16 MB。')
        entries.push({path,data:await encodeFile(file)})
      }
      if(!entries.length)throw Error('目录中没有可用的模板、配置或 CSS 文件。')
      const result=await settings.api('dita-templates',{name,files:entries})
      await refresh()
      setLocal(result.id)
      setAllow(false)
      notify('已复制 '+entries.length+' 个文件'+(files.length>entries.length?'，跳过 '+(files.length-entries.length)+' 个无关文件':'')+'。点「应用」切换当前模板。')
    }catch(e){notify(e.message)}
    finally{setBusy(false)}
  }
  const find=id=>items.find(t=>t.id===id)
  const pick=id=>id==null?null:{id,publisher:!!find(id)?.publisher}
  const selected=find(local??common)
  const external=find(common)?.publisher||find(local)?.publisher
  const missing=[local,common].some(id=>id&&!find(id))
  function selector(title,id,set,inherit){
    return <label>{title}
      <select value={id??'/'} onChange={e=>{set(e.target.value==='/'?null:e.target.value);setAllow(false)}}>
        {inherit&&<option value="/">跟随默认模板</option>}
        <option value="">枪手内置排版</option>
        {id&&!find(id)&&<option value={id} disabled>{id}（不可用）</option>}
        {items.map(t=><option value={t.id} key={t.id}>{t.name}{t.publisher?' · 本机发布':''}</option>)}
      </select>
    </label>
  }
  return <Modal title="DITA 排版模板" close={close} footer={<>
    <button className="plain" onClick={()=>{setAllow(false);refresh()}} disabled={loading||busy}><RefreshCw/>{loading?'读取中…':'重新加载'}</button>
    <span className="spacer"/><button onClick={close}>取消</button>
    <button className="primary" disabled={loading||busy||missing||external&&!allow} onClick={()=>{save({default:pick(common),[scope]:pick(local)});close()}}>应用</button>
  </>}>
    <div className="theme-options">
      {selector('DITA 默认模板',common,setCommon)}
      {selector(project?'当前文档 · '+project:'当前文档',local,setLocal,true)}
    </div>
    {selected&&<div className="theme-details">
      <b>{selected.name}</b> · {selected.mode==='replace'?'替换内置样式':'扩展内置样式'}
      <p>{selected.description}</p>
      <small>dita-templates/{selected.id}/</small>
    </div>}
    {external&&<label className="option"><input type="checkbox" checked={allow} onChange={e=>setAllow(e.target.checked)}/>允许将使用本机发布模板的文档路径及 XML 传给已配置的本地服务，包括对比版本和 AI 草稿。</label>}
    <div className="theme-import">
      <input hidden type="file" accept=".css" ref={sheet} onChange={upload}/>
      <input hidden type="file" webkitdirectory="" ref={folder} onChange={upload}/>
      <button className="outline" disabled={busy||loading} onClick={()=>sheet.current.click()}><FileCode2/>导入 CSS</button>
      <button className="outline" disabled={busy||loading} onClick={()=>folder.current.click()}><FolderOpen/>导入模板文件夹</button>
    </div>
    {(busy||message)&&<p role="status">{busy?'正在导入…':message}</p>}
    <p>含字体、图片或多份样式表时，请导入整个模板文件夹。导入会在本机 <code>dita-templates</code> 下创建副本。直接修改副本后点「重新加载」。</p>
    <p>选择保存在当前浏览器。正文、历史版本和修改预览同步使用，原文和导出文件保持不变。</p>
    {errors.map((error,i)=><p className="error" key={i}>{error}</p>)}
  </Modal>
}

export function TemplateButton({settings,doc,preview}){
  const [open,setOpen]=useState(false)
  const {theme,missing,errors,loading}=settings
  const label=missing?'模板不可用':theme?.name||(loading?'读取中…':errors.length?'检查模板':'内置')
  return <>
    <button className="theme-button" title={'DITA 排版模板 · '+label} onClick={()=>setOpen(true)} disabled={preview}>
      <Palette/><span className="ellipsis">模板 · {label}</span>
    </button>
    {open&&<Settings settings={settings} project={doc.project&&(doc.projectName||doc.project)} close={()=>setOpen(false)}/>}
  </>
}

// Load real stylesheets in the frame so relative font/image URLs, @import,
// :root, body and CSS counters work without rewriting company selectors.
export function TemplateFrame({theme,children,onFrame}){
  const [body,setBody]=useState(null)
  const [error,setError]=useState('')
  function mount(event){
    const doc=event.currentTarget.contentDocument
    if(!doc?.body||doc.location.pathname!=='/api/dita-view')return
    doc.body.className=theme.bodyClass
    const links=[...(theme.mode==='extend'?['/dita-frame.css']:[]),...theme.styles,'/overlays.css']
    for(const href of links){
      const link=doc.createElement('link')
      link.rel='stylesheet'
      link.href=href
      link.onerror=()=>setError('未能加载样式表 '+decodeURIComponent(href))
      doc.head.append(link)
    }
    setBody(doc.body)
    onFrame(doc)
  }
  useEffect(()=>()=>onFrame(null),[onFrame])
  return <>
    {error&&<p role="alert" className="layout-note">{error}</p>}
    <iframe title={'DITA 排版 · '+theme.name} sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" src="/api/dita-view" onLoad={mount}/>
    {body&&createPortal(children,body)}
  </>
}
