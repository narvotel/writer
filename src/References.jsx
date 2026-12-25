import React,{useEffect,useRef,useState} from 'react'
import {BookOpen,Check,Clipboard,FileText,FolderOpen,Image,LoaderCircle,Paperclip,Plus,Search,Upload,X} from 'lucide-react'
import {packageFiles} from './files'
import {IconButton,Modal,VersionSelect} from './ui'
import {fileReference,libraryReference,acceptReferences} from './referenceFiles'
import {MAX_REFERENCES,MAX_REFERENCE_TEXT,prepareReferences} from './references.js'

export function fileEvents(accept){
  return {
    onDragOver:e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault()},
    onDrop:e=>{
      if(!e.dataTransfer.types.includes('Files'))return
      e.preventDefault()
      accept(Array.from(e.dataTransfer.files))
    },
    onPaste:e=>{
      if(!e.clipboardData.files.length)return
      e.preventDefault()
      accept(Array.from(e.clipboardData.files))
    }
  }
}

export function ReferenceButton({items,edit,disabled}){
  return <button className="ref-add" disabled={disabled} onClick={edit} title="添加参考资料，也可拖入文件或粘贴截图">
    <Paperclip/>参考资料{items.length>0&&<b>{items.length}</b>}
  </button>
}

export function ReferenceChips({items,edit,remove,disabled}){
  if(!items.length)return null
  return <div className="ref-chips">{items.map((item,i)=><span key={item.id}>
    <button disabled={disabled} title={item.name} onClick={()=>edit(item.id)}>
      {item.image?<Image/>:<FileText/>}<span className="ellipsis">{item.name}</span>
    </button>
    <IconButton disabled={disabled} label={'移除 '+item.name} onClick={()=>remove(i)}><X/></IconButton>
  </span>)}</div>
}

function LibrarySource({tree,items,add,disabled,selected}){
  const [search,setSearch]=useState(''),[versions,setVersions]=useState({})
  const nodes=Array.from(tree.byId.values()).filter(n=>n.doc&&n.full.toLowerCase().includes(search.trim().toLowerCase()))
  return <>
    <div className="skill-search"><Search/><input type="search" aria-label="搜索参考文档" placeholder="搜索文档或文件夹" value={search} onChange={e=>setSearch(e.target.value)}/></div>
    <div className="ref-docs">
      {nodes.map(({doc,full,id})=>{
        const target=selected.some(d=>d.id===id)
        const version=doc.versions[(versions[id]||doc.versions.length)-1]
        const added=items.some(r=>r.docId===id&&r.num===version.num)
        const same=target&&version.num===doc.versions.length&&selected.length===1
        return <div className="ref-row" key={id}>
          <div className="ref-name" title={full}><div className="ellipsis">{doc.title}</div>
            <small className="ellipsis">{target?'待修改 · ':''}{full.split(' / ').slice(1,-1).join(' / ')}</small>
          </div>
          <VersionSelect label={doc.title+' 的参考版本'} value={version.num} versions={[...doc.versions].reverse()} change={num=>setVersions({...versions,[id]:num})}/>
          <IconButton label={added?'已添加':same?'已作为原文发送，可选择历史版本':'添加 '+doc.title+' '+version.label}
            disabled={disabled||added||same} onClick={()=>add(()=>libraryReference(doc,version))}>{added?<Check/>:<Plus/>}</IconButton>
        </div>
      })}
      {!nodes.length&&<p>没有匹配的文档</p>}
    </div>
    <small>添加后固定到所选版本。修改范围请在「当前文档」中设置。</small>
  </>
}

const tabs=[['本地文件',Upload],['文档库',BookOpen],['粘贴文字',Clipboard]]
export function References({tree,selected,initial,files,focus,close,apply}){
  const [items,setItems]=useState(initial),[tab,setTab]=useState(0)
  const [title,setTitle]=useState(''),[body,setBody]=useState('')
  const [reading,setReading]=useState(''),[error,setError]=useState('')
  const [preview,setPreview]=useState(focus)
  const input=useRef(null),folder=useRef(null),active=useRef(true)
  const chars=items.reduce((n,r)=>n+(r.text?.length||0),0)
  const hasImages=items.some(r=>r.image)
  const busy=!!reading
  function append(list,item){
    if(list.some(r=>r.name===item.name&&r.text===item.text&&r.image===item.image))throw Error('这份资料已经添加。')
    const next=[...list,{...item,id:crypto.randomUUID()}]
    prepareReferences(next)
    return next
  }
  function add(make){
    try{
      setItems(append(items,make()))
      setError('')
      return true
    }catch(e){setError(e.message);return false}
  }
  async function read(files,directory=false){
    if(busy||!files.length)return
    if(items.length+(directory?1:files.length)>MAX_REFERENCES){setError('本轮还可添加 '+(MAX_REFERENCES-items.length)+' 份资料。');return}
    setError('')
    if(directory){
      setReading('DITA 项目')
      try{
        const topics=files.filter(f=>/\.(dita2?|ditamap|xml)$/i.test(f.name))
        if(!topics.length)throw Error('文件夹内未找到 DITA 主题或地图。')
        const project=await packageFiles(topics,true)
        files=[new File([project.bytes],project.name+'.zip')]
      }catch(e){setError(e.message);setReading('');return}
    }
    let next=items
    const errors=[]
    for(const file of files){
      if(!active.current)return
      setReading(file.name)
      try{next=append(next,await fileReference(file))}
      catch(e){errors.push(file.name+' · '+e.message)}
    }
    if(!active.current)return
    setItems(next);setError(errors.join('\n'));setReading('')
  }
  useEffect(()=>{
    if(files?.length)read(files)
    return ()=>{active.current=false}
  },[])
  function addText(){
    const name=title.trim()||'粘贴文字 '+(items.length+1)
    if(add(()=>({name,text:body.trim()}))){setTitle('');setBody('')}
  }
  function finish(){
    if(body.trim()){
      try{apply(append(items,{name:title.trim()||'粘贴文字 '+(items.length+1),text:body.trim()}))}
      catch(e){setError(e.message);setTab(2)}
    }else apply(items)
  }
  const {onPaste,...dropEvents}=fileEvents(read)
  return <Modal large title="参考资料" close={close} onPaste={onPaste} footer={<>
    <button className="plain" onClick={close}>取消</button>
    <button className="primary" disabled={busy} onClick={finish}>{body.trim()?'添加文字并完成':'完成'}</button>
  </>}>
    <p>只供本轮 AI 修改和修改后检查使用。每篇待修改文档都会附上同一批资料，点击「AI 修改」才会发送给模型。</p>
    <div className="ref-grid" {...dropEvents}>
      <div className="ref-source">
        <div className="switch">{tabs.map(([label,Icon],i)=><button key={i} aria-pressed={tab===i} onClick={()=>setTab(i)}><Icon/>{label}</button>)}</div>
        {tab===0&&<>
          <input type="file" hidden multiple ref={input} accept={acceptReferences} onChange={e=>{read(Array.from(e.target.files));e.target.value=''}}/>
          <input type="file" hidden multiple ref={folder} webkitdirectory="" onChange={e=>{read(Array.from(e.target.files),true);e.target.value=''}}/>
          <button disabled={busy} className="drop" onClick={()=>input.current.click()}>
            <Upload/><strong>选择文件或拖到这里</strong><small>支持多选，也可直接粘贴截图</small>
          </button>
          <button className="outline" disabled={busy} onClick={()=>folder.current.click()}><FolderOpen/>选择 DITA 项目文件夹</button>
          <p>DOCX、PDF、XLSX、CSV、TSV、TXT、Markdown、DITA 单篇或项目 ZIP，以及 PNG、JPEG、WebP 图片。</p>
          <small>文档只提取文字，不含内嵌图片。请预览提取内容，扫描件或图表请单独添加截图。</small>
        </>}
        {tab===1&&<LibrarySource {...{tree,items,add,selected}} disabled={busy}/>}
        {tab===2&&<>
          <input aria-label="资料名称" placeholder="资料名称（可选）" maxLength={200} value={title} onChange={e=>setTitle(e.target.value)}/>
          <textarea rows={7} aria-label="参考文字" placeholder="粘贴会议记录、需求说明或聊天内容…" value={body} onChange={e=>setBody(e.target.value)}/>
          <button className="outline" disabled={busy||!body.trim()} onClick={addText}><Plus/>添加文字</button>
        </>}
      </div>
      <div className="ref-basket">
        <div className="ref-row"><b>已添加 {items.length} / {MAX_REFERENCES}</b><div className="spacer"/>
          <button className="plain" disabled={busy||!items.length} onClick={()=>setItems([])}>清空</button>
        </div>
        <small>文字 {chars.toLocaleString()} / {MAX_REFERENCE_TEXT.toLocaleString()} 字符 · 图片合计限 10 MB</small>
        {hasImages&&<p className="accent">包含图片，请使用支持图片输入的模型。</p>}
        {busy&&<p role="status"><LoaderCircle className="spin"/> 正在读取 {reading}</p>}
        <div className="ref-list">
          {!items.length&&!busy&&<p>添加后可在这里预览发送内容</p>}
          {items.map(r=><div key={r.id}>
            <div className="ref-row">
              <button className="ref-name" title={r.name} aria-expanded={preview===r.id} onClick={()=>setPreview(preview===r.id?'':r.id)}>
                {r.image?<Image/>:<FileText/>}<span className="ellipsis">{r.name}</span>
                <small>{preview===r.id?'收起':'预览'}</small>
              </button>
              <IconButton disabled={busy} label={'移除 '+r.name} onClick={()=>setItems(items.filter(v=>v!==r))}><X/></IconButton>
            </div>
            {r.note&&<small>{r.note}</small>}
            {preview===r.id&&(r.image?<img src={r.image} alt={r.name}/>:<pre>{r.text}</pre>)}
          </div>)}
        </div>
      </div>
    </div>
    {error&&<p className="error" role="alert">{error}</p>}
  </Modal>
}
