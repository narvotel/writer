import React,{useEffect,useState,useRef,useMemo} from 'react'
import {Archive,ArrowDownAZ,ArrowUpAZ,ChevronRight,ChevronsLeft,ChevronsDownUp,ChevronsUpDown,Clock3,Copy,Download,Ellipsis,FileCode2,FileText,FilePlus2,Folder,FolderOpen,FolderInput,FolderPlus,BookOpen,Map as MapIcon,PanelLeft,PenLine,Plus,Search,Settings2,Upload,LocateFixed,Undo2} from 'lucide-react'
import {IconButton} from './ui'
import {ListChecks} from 'lucide-react'
import {Form,Write,Import,Export} from './Dialogs'
import {exportFolder} from './files'
import './library.css'

const collator=new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'})
export function fileTree(folders,docs){
  const root={name:'我的文档',full:'我的文档',id:null,project:null,children:[],type:'folder'}
  const byId=new Map([[null,root]])
  const projects=new Map()
  for(const f of folders){
    if(f.archived||f.hidden)continue
    if(f.project){
      if(f.project===f.id)projects.set(f.id,f)
      continue
    }
    byId.set(f.id,{...f,type:'folder',children:[]})
  }
  for(const node of byId.values())if(node.id)byId.get(node.parent)?.children.push(node)
  for(const doc of docs){
    const top=projects.get(doc.project)
    if(doc.project&&!top||top&&byId.has(top.id))continue
    const node=top?{id:top.id,name:top.name,parent:top.parent,project:top.id,type:'project',doc}:
      {id:doc.id,name:doc.title,parent:doc.folder,project:null,type:'file',doc}
    byId.set(node.id,node)
    byId.get(node.parent||null)?.children.push(node)
  }
  function visit(node,depth){
    node.depth=depth
    node.full=node.id?byId.get(node.parent??null).full+' / '+node.name:node.name
    node.modified=node.doc?.versions.at(-1).created||0
    node.count=node.doc?1:0
    for(const child of node.children||[]){
      visit(child,depth+1)
      node.modified=Math.max(node.modified,child.modified)
      node.count+=child.count
    }
  }
  visit(root,-1)
  return {root,byId}
}

const sorts=['名称升序','名称降序','最近修改']
const sortIcons=[ArrowDownAZ,ArrowUpAZ,Clock3]
function FileIcon({node,expanded}){
  if(node.children)return expanded?<FolderOpen/>:<Folder/>
  if(node.type==='project')return <BookOpen/>
  const kind=node.doc.versions.at(-1).ditaKind
  return kind==='map'?<MapIcon/>:kind?<FileCode2/>:<FileText/>
}

function ItemMenu({menu,close,run}){
  const ref=useRef()
  const {node,x,y}=menu
  useEffect(()=>{
    const box=ref.current
    const rect=box.getBoundingClientRect()
    box.style.left=Math.max(6,Math.min(x,innerWidth-rect.width-8))+'px'
    box.style.top=Math.max(6,Math.min(y,innerHeight-rect.height-8))+'px'
    box.querySelector('button')?.focus({preventScroll:true})
    const outside=e=>{if(!box.contains(e.target))close()}
    document.addEventListener('pointerdown',outside)
    window.addEventListener('resize',close)
    return ()=>{document.removeEventListener('pointerdown',outside);window.removeEventListener('resize',close)}
  },[menu])
  function option(kind,label,Icon){
    return <button role="menuitem" onClick={()=>{close();run(kind,node)}}><Icon/>{label}</button>
  }
  return <div className="item-menu" ref={ref} role="menu" aria-label={node.name} onKeyDown={e=>{
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();menu.trigger?.focus()}
    if(['ArrowUp','ArrowDown'].includes(e.key)){
      e.preventDefault()
      const buttons=Array.from(ref.current.querySelectorAll('[role=menuitem]'))
      buttons[(buttons.indexOf(document.activeElement)+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length].focus()
    }
  }} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))close()}}>
    <small className="ellipsis">{node.name}</small>
    {node.children?<>{option('new','新建文档',FilePlus2)}{option('mkdir','新建子文件夹',FolderPlus)}{option('import','导入到此处',Upload)}</>:node.doc?option('replace','导入为新版本',Undo2):null}
    {option('export',node.children?'导出文件夹 ZIP':node.project?'导出 DITA 文档':'导出文件',Download)}
    <hr/>
    {option('copy',node.children?'另存为文件夹…':'另存为新文档…',Copy)}
    {option('move','移动到…',FolderInput)}
    {option('rename','重命名',PenLine)}
    <hr/>{option('archive','移入归档箱',Archive)}
  </div>
}

function readCollapsed(){
  try{return new Set(JSON.parse(localStorage.getItem('draftline-collapsed')||'[]'))}catch{return new Set()}
}
export function Library({tree,active,open,select,toggle,config,run,hasSamples}){
  const {byId,root}=tree
  const [query,setQuery]=useState('')
  const [closed,setClosed]=useState(readCollapsed)
  const [sort,setSort]=useState(()=>Number(localStorage.getItem('draftline-order'))||0)
  const [menu,setMenu]=useState(null)
  const [hover,setHover]=useState(null)
  const drag=useRef(null),nav=useRef(null),lastActive=useRef(active)
  const needle=query.trim().toLowerCase()
  const Sort=sortIcons[sort]
  const dirs=useMemo(()=>Array.from(byId.values()).filter(n=>n.id&&n.children),[tree])
  const allClosed=dirs.length>0&&dirs.every(d=>closed.has(d.id))
  const rows=useMemo(()=>{
    const out=[]
    function visit(node){
      const ordered=[...node.children].sort((a,b)=>Number(!!b.children)-Number(!!a.children)||
        (sort===2?b.modified-a.modified:0)||(sort===1?-1:1)*collator.compare(a.name,b.name))
      for(const child of ordered){
        const start=out.length
        out.push(child)
        if(child.children&&(needle||!closed.has(child.id)))visit(child)
        if(needle&&out.length===start+1&&![child.full,child.project?'dita':child.doc?.format].some(s=>s?.toLowerCase().includes(needle)))out.pop()
      }
    }
    visit(root)
    return out
  },[tree,closed,needle,sort])
  function update(next){
    setClosed(next)
    localStorage.setItem('draftline-collapsed',JSON.stringify([...next]))
  }
  function expand(node){
    const next=new Set(closed)
    for(let f=node;f?.id;f=byId.get(f.parent))next.delete(f.id)
    update(next)
  }
  function reveal(){
    setQuery('')
    expand(byId.get(active))
    requestAnimationFrame(()=>nav.current?.querySelector('[aria-current]')?.scrollIntoView({block:'nearest'}))
  }
  useEffect(()=>{
    if(active!==lastActive.current){lastActive.current=active;if(!needle)reveal()}
    else nav.current?.querySelector('[aria-current]')?.scrollIntoView({block:'nearest'})
  },[active])
  function flip(node){
    const next=new Set(closed)
    if(needle){setQuery('');for(let p=byId.get(node.parent);p?.id;p=byId.get(p.parent))next.delete(p.id);next.add(node.id)}
    else if(next.has(node.id))next.delete(node.id)
    else next.add(node.id)
    update(next)
  }
  function show(e,node,mouse=false){
    e.preventDefault()
    const rect=e.currentTarget.getBoundingClientRect()
    setMenu({node,x:mouse?e.clientX:rect.right-12,y:mouse?e.clientY:rect.bottom,trigger:e.currentTarget})
  }
  function dropTarget(node){
    return {
      onDragOver:e=>{
        const current=drag.current
        if(!current||node.id===current.id)return
        e.preventDefault()
        e.dataTransfer.dropEffect='move'
        setHover(node.id||'root')
      },
      onDragLeave:e=>{if(!e.currentTarget.contains(e.relatedTarget))setHover(null)},
      onDrop:e=>{
        e.preventDefault()
        const current=drag.current
        if(current&&current.parent!==node.id&&node.id!==current.id)run('move',current,node)
        setHover(null);drag.current=null
      }
    }
  }
  function keys(e,n,i,expanded){
    let pos
    switch(e.key){
      case 'ArrowDown':pos=i+1;break
      case 'ArrowUp':pos=i-1;break
      case 'ArrowLeft':if(n.children&&expanded)flip(n);else pos=rows.findIndex(r=>r.id===n.parent);break
      case 'ArrowRight':if(n.children&&!expanded)flip(n);else if(n.children?.length)pos=i+1;break
      case 'Home':pos=0;break
      case 'End':pos=rows.length-1;break
      case 'F2':run('rename',n);break
      case 'Delete':run('archive',n);break
      default:return
    }
    e.preventDefault()
    if(pos>=0)nav.current.querySelectorAll('.tree-item')[pos]?.focus()
  }
  return <aside className="library">
    <div className="brand"><img src="/logo.svg" alt=""/>枪手<span className="spacer"/><IconButton label="收起文档库" onClick={toggle}><PanelLeft/></IconButton></div>
    <div className="lib-actions">
      <button className="primary" onClick={()=>open('new')}><Plus/>新建文档</button>
      <button className="outline" onClick={()=>open('import')}><Upload/>导入</button>
    </div>
    <label className="search"><Search/><input type="search" aria-label="搜索文档和文件夹" placeholder="搜索名称、路径或格式" value={query} onChange={e=>setQuery(e.target.value)}/></label>
    <div className={'tree-tools'+(hover==='root'?' drop-here':'')} {...dropTarget(root)}>
      <b>我的文档</b><small>{root.count}</small><span className="spacer"/>
      <IconButton label="新建文件夹" onClick={()=>run('mkdir',root)}><FolderPlus/></IconButton>
      <IconButton label="定位当前文档" disabled={!active} onClick={reveal}><LocateFixed/></IconButton>
      <IconButton label={sorts[sort]+'，切换为'+sorts[(sort+1)%3]} onClick={()=>{const n=(sort+1)%3;setSort(n);localStorage.setItem('draftline-order',n)}}><Sort/></IconButton>
      <IconButton label={allClosed?'全部展开':'全部折叠'} disabled={!dirs.length} onClick={()=>{setQuery('');update(new Set(allClosed?[]:dirs.map(d=>d.id)))}}>{allClosed?<ChevronsUpDown/>:<ChevronsDownUp/>}</IconButton>
    </div>
    <nav aria-label="文档库" ref={nav} onScroll={()=>setMenu(null)}>
      {rows.map((n,i)=>{
        const expanded=!!n.children&&(!!needle||!closed.has(n.id))
        return <div key={n.id} style={{'--depth':Math.min(n.depth,9)}} className={'tree-row'+(n.id===active?' selected':'')+(hover===n.id?' drop-here':'')+(menu?.node===n?' context':'')}
          onContextMenu={e=>show(e,n,true)} {...(n.children?dropTarget(n):{})}>
          <button className="tree-item" title={n.full} aria-current={n.id===active?'page':undefined}
            aria-expanded={n.children?expanded:undefined} draggable
            onDragStart={e=>{drag.current=n;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',n.full)}}
            onDragEnd={()=>{drag.current=null;setHover(null)}} onKeyDown={e=>keys(e,n,i,expanded)}
            onClick={()=>n.children?flip(n):select(n.doc)}>
            {n.children?<ChevronRight className="branch"/>:<i/>}<FileIcon node={n} expanded={expanded}/>
            <span className="ellipsis">{n.name}</span>
            {n.project&&<small className="tree-format">DITA</small>}
            {n.doc?<small className="tree-version" title={n.doc.versions.at(-1).kind==='publish'?'已发布':'最新版本'}>{n.doc.versions.at(-1).label}</small>:<small>{n.children.length}</small>}
          </button>
          <IconButton className="tree-more" label={n.name+' 的更多操作'} onClick={e=>show(e,n)}><Ellipsis/></IconButton>
        </div>
      })}
      {!rows.length&&<p>{needle?'没有匹配的文件或文件夹':'新建或导入第一篇文档'}</p>}
    </nav>
    {menu&&<ItemMenu menu={menu} close={()=>setMenu(null)} run={(action,n)=>{if(n.children)expand(n);run(action,n)}}/>}
    <div className="lib-bottom">
      {hasSamples&&<button className="hide-demo" onClick={()=>open('samples')}>收起示例文档<ChevronsLeft/></button>}
      <button onClick={()=>open('audit')}><ListChecks/>全局异常检查</button>
      <button onClick={()=>open('archives')}><Archive/>归档箱</button>
      <button onClick={()=>open('settings')}><Settings2/>模型设置<span className="spacer"/><small className="ellipsis">{config.ready?config.model:'未配置'}</small></button>
    </div>
  </aside>
}

export function LibraryAction({job,tree,version,save,close}){
  const {action,node,target}=job
  const dir=!!node.children
  const dest=target||tree.byId.get(node.parent||null)
  const [parent,setParent]=useState(dest.id||'')
  const [name,setName]=useState(action==='mkdir'?'':node.name+(action==='copy'?' 副本':''))
  const props={save,close}
  if(action==='new')return <Write {...props} dest={node} kind="new"/>
  if(action==='import')return <Import {...props} dest={node}/>
  if(action==='replace')return <Import {...props} replace={node.doc}/>
  if(action==='export'&&!dir)return <Export doc={node.doc} version={version} close={close}/>
  const labels={mkdir:['新建文件夹','创建'],move:['移动到','移动'],copy:[dir?'另存为文件夹':'另存为新文档','另存'],rename:['重命名','保存'],archive:['移入归档箱','确认归档'],export:['导出文件夹','下载 ZIP']}
  const [title,submit]=labels[action]
  const destination=action==='move'||action==='copy'
  const field=!['archive','move'].includes(action)
  function allowed(f){
    if(!f?.children)return false
    for(let p=f;p?.id;p=tree.byId.get(p.parent))if(p.id===node.id)return false
    return true
  }
  async function apply(){
    if(action==='export'){await exportFolder(node,name);close();return}
    return save('library',{id:node.id,type:node.type,action,name:name.trim(),parent:action==='mkdir'?node.id:parent||null,version:version?.num})
  }
  const invalid=destination&&!allowed(tree.byId.get(parent||null))
  return <Form title={title} action={apply} submit={submit} close={close} submitOnEnter={action==='mkdir'}
    disabled={invalid||field&&!name.trim()||action==='move'&&parent===(node.parent||'')}>
    <p>{node.full}{dir?' · '+node.count+' 篇文档':''}</p>
    {field&&<label>{action==='export'?'压缩包名称（不含 .zip）':dir?'文件夹名称':'文档名称（不含扩展名）'}
      <input autoFocus maxLength={200} value={name} onFocus={e=>e.target.select()} onChange={e=>setName(e.target.value)}/></label>}
    {destination&&<label>目标文件夹<select className="folder-select" value={parent} onChange={e=>setParent(e.target.value)}>
      {invalid&&<option value={parent} disabled>无法移动到此处，请选择其他目录</option>}
      {Array.from(tree.byId.values()).filter(allowed).sort((a,b)=>collator.compare(a.full,b.full)).map(f=><option key={f.id||'root'} value={f.id||''}>{f.full}</option>)}
    </select></label>}
    {action==='archive'&&<p>将{dir?'整个文件夹及其内容':'此文档'}移入归档箱，保留原位置和全部历史记录，可随时移回。</p>}
    {action==='copy'&&<p>{dir?'复制文件夹结构及各文档最新版':'使用 '+version.label+' 创建独立文档'}，副本从 V0.1 开始，原有版本保留在原处。{node.project?'保留完整 DITA 结构和资源。':''}</p>}
    {action==='export'&&<p>按目录结构打包各文档最新版。DITA 保留原始文件结构和资源，修订后的 Word 使用基础排版。</p>}
  </Form>
}
