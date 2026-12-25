import React,{useEffect,useState,useRef,useMemo} from 'react'
import {Archive,ArrowDownAZ,ArrowUpAZ,ChevronRight,ChevronsLeft,ChevronsDownUp,ChevronsUpDown,Clock3,Copy,Download,Ellipsis,FileCode2,FileText,FilePlus2,Folder,FolderOpen,FolderInput,FolderPlus,BookOpen,Map as MapIcon,PanelLeft,PenLine,Plus,Search,Settings2,Upload,LocateFixed,Undo2} from 'lucide-react'
import {IconButton} from './ui'
import {ListChecks,HardDrive,Cloud,RefreshCw} from 'lucide-react'
import {LOCAL_ROOT,ONLINE_ROOT,isLibraryRoot} from './libraryRoots'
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
  root.children.sort((a,b)=>Number(b.id===LOCAL_ROOT)-Number(a.id===LOCAL_ROOT))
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
    node.rootId=depth===0?node.id:byId.get(node.parent)?.rootId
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
  if(node.id===LOCAL_ROOT)return <HardDrive/>
  if(node.id===ONLINE_ROOT)return <Cloud/>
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
    {node.id===ONLINE_ROOT&&option('online','连接与同步',RefreshCw)}
    {node.children?<>{option('new','新建文档',FilePlus2)}{option('mkdir','新建子文件夹',FolderPlus)}{option('import','导入到此处',Upload)}</>:node.doc?option('replace','导入为新版本',Undo2):null}
    {option('export',node.children?'导出文件夹 ZIP':node.project?'导出 DITA 文档':'导出文件',Download)}
    {!isLibraryRoot(node.id)&&<><hr/>
    {option('copy',node.children?'另存为文件夹…':'另存为新文档…',Copy)}
    {option('move','移动到…',FolderInput)}
    {option('rename','重命名',PenLine)}
    <hr/>{option('archive','移入归档箱',Archive)}</>}
  </div>
}

function readCollapsed(){
  try{return new Set(JSON.parse(localStorage.getItem('draftline-collapsed')||'[]'))}catch{return new Set()}
}
export function Library({tree,active,revealItem,online,open,select,toggle,config,run,hasSamples}){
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
      const ordered=node===root?root.children:[...node.children].sort((a,b)=>Number(!!b.children)-Number(!!a.children)||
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
  function reveal(id=active){
    const node=byId.get(id)
    if(!node)return
    setQuery('')
    expand(byId.get(node.parent))
    requestAnimationFrame(()=>nav.current?.querySelector('[data-node="'+CSS.escape(id)+'"]')?.scrollIntoView({block:'nearest'}))
  }
  const lastReveal=useRef(revealItem)
  useEffect(()=>{
    if(revealItem&&lastReveal.current!==revealItem){
      lastReveal.current=revealItem
      lastActive.current=active
      reveal(revealItem.id)
      return
    }
    if(active!==lastActive.current){lastActive.current=active;if(!needle)reveal()}
    else nav.current?.querySelector('[aria-current]')?.scrollIntoView({block:'nearest'})
  },[active,revealItem])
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
        setHover(node.id)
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
      case 'F2':if(!isLibraryRoot(n.id))run('rename',n);break
      case 'Delete':if(!isLibraryRoot(n.id))run('archive',n);break
      default:return
    }
    e.preventDefault()
    if(pos>=0)nav.current.querySelectorAll('.tree-item')[pos]?.focus()
  }
  return <aside className="library">
    <div className="brand"><img src="/logo.svg" alt=""/>枪手<span className="spacer"/><IconButton label="收起文档库" onClick={toggle}><PanelLeft/></IconButton></div>
    <div className="lib-actions">
      <button className="primary" onClick={()=>run('new')}><Plus/>新建文档</button>
      <button className="outline" onClick={()=>run('import')}><Upload/>导入</button>
    </div>
    <label className="search"><Search/><input type="search" aria-label="搜索文档和文件夹" placeholder="搜索名称、路径或格式" value={query} onChange={e=>setQuery(e.target.value)}/></label>
    <div className="tree-tools">
      <b>我的文档</b><small>{root.count}</small><span className="spacer"/>
      <IconButton label="新建文件夹" onClick={()=>run('mkdir')}><FolderPlus/></IconButton>
      <IconButton label="定位当前文档" disabled={!active} onClick={()=>reveal()}><LocateFixed/></IconButton>
      <IconButton label={sorts[sort]+'，切换为'+sorts[(sort+1)%3]} onClick={()=>{const n=(sort+1)%3;setSort(n);localStorage.setItem('draftline-order',n)}}><Sort/></IconButton>
      <IconButton label={allClosed?'全部展开':'全部折叠'} disabled={!dirs.length} onClick={()=>{setQuery('');update(new Set(allClosed?[]:dirs.map(d=>d.id)))}}>{allClosed?<ChevronsUpDown/>:<ChevronsDownUp/>}</IconButton>
    </div>
    <nav aria-label="文档库" ref={nav} onScroll={()=>setMenu(null)}>
      {rows.map((n,i)=>{
        const expanded=!!n.children&&(!!needle||!closed.has(n.id))
        const fixed=isLibraryRoot(n.id)
        return <div key={n.id} data-node={n.id} data-root={fixed?n.id:undefined} style={{'--depth':Math.min(n.depth,9)}} className={'tree-row'+(n.id===active?' selected':'')+(hover===n.id?' drop-here':'')+(menu?.node===n?' context':'')}
          onContextMenu={e=>show(e,n,true)} {...(n.children?dropTarget(n):{})}>
          <button className="tree-item" title={n.id===ONLINE_ROOT?(online.ready?'在线文件夹 · '+online.space+' · 手动同步':'在线文件夹 · 暂存本机，尚未连接云端'):n.full} aria-current={n.id===active?'page':undefined}
            aria-expanded={n.children?expanded:undefined} draggable={!fixed}
            onDragStart={e=>{drag.current=n;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',n.full)}}
            onDragEnd={()=>{drag.current=null;setHover(null)}} onKeyDown={e=>keys(e,n,i,expanded)}
            onClick={()=>n.children?flip(n):select(n.doc)}>
            {n.children?<ChevronRight className="branch"/>:<i/>}<FileIcon node={n} expanded={expanded}/>
            <span className="ellipsis">{n.name}</span>
            {n.project&&<small className="tree-format">DITA</small>}
            {n.doc?<small className="tree-version" title={n.doc.versions.at(-1).kind==='publish'?'已发布':'最新版本'}>{n.doc.versions.at(-1).label}</small>:<small>{n.children.length}</small>}
          </button>
          {n.id===ONLINE_ROOT&&<button className="online-status" title="在线文件夹 · 连接与同步" onClick={()=>open('online')}>
            {online.ready?<><RefreshCw/>同步</>:online.problem?'配置异常':'未连接'}
          </button>}
          <IconButton className="tree-more" label={n.name+' 的更多操作'} onClick={e=>show(e,n)}><Ellipsis/></IconButton>
        </div>
      })}
      {!rows.length&&<p>{needle?'没有匹配的文件或文件夹':'新建或导入第一篇文档'}</p>}
    </nav>
    {menu&&<ItemMenu menu={menu} close={()=>setMenu(null)} run={(action,n)=>{
      if(action==='online')return open('online')
      if(n.children)expand(n)
      run(action,n)
    }}/>}
    <div className="lib-bottom">
      {hasSamples&&<button className="hide-demo" onClick={()=>open('samples')}>收起示例文档<ChevronsLeft/></button>}
      <button onClick={()=>open('audit')}><ListChecks/>全局异常检查</button>
      <button onClick={()=>open('archives')}><Archive/>归档箱</button>
      <button onClick={()=>open('settings')}><Settings2/>模型设置<span className="spacer"/><small className="ellipsis">{config.ready?config.model:'未配置'}</small></button>
    </div>
  </aside>
}

export function LibraryAction({job,tree,version,save,close,online}){
  const {action,node,target}=job
  const dir=!!node.children
  const creating=['new','import','mkdir'].includes(action)
  const initial=target||(creating?node:tree.byId.get(node.parent))
  const [parent,setParent]=useState(initial?.id||LOCAL_ROOT)
  const dest=tree.byId.get(parent)
  const [name,setName]=useState(action==='mkdir'?'':node.name+(action==='copy'?' 副本':''))
  const props={save,close}
  const destination=creating||action==='move'||action==='copy'
  function allowed(f){
    if(!f?.id||!f.children)return false
    if(!creating)for(let p=f;p?.id;p=tree.byId.get(p.parent))if(p.id===node.id)return false
    return true
  }
  const invalid=destination&&!allowed(dest)
  const picker=destination&&<>
    <label>目标文件夹<select className="folder-select" value={parent} onChange={e=>setParent(e.target.value)}>
      {invalid&&<option value={parent} disabled>无法移动到此处，请选择其他目录</option>}
      {Array.from(tree.byId.values()).filter(allowed).sort((a,b)=>a.rootId===b.rootId?collator.compare(a.full,b.full):a.rootId===LOCAL_ROOT?-1:1)
        .map(f=><option key={f.id} value={f.id}>{f.full.replace(/^我的文档 \/ /,'')}</option>)}
    </select></label>
    {dest?.rootId===ONLINE_ROOT&&<small>{online.ready?'先保存到本机。点击在线文件夹旁的「同步」并确认后，才会上传到 '+online.space+'。':'在线文件夹尚未连接云端，内容仅保存在本机。'}</small>}
    {action==='move'&&node.rootId===LOCAL_ROOT&&dest?.rootId===ONLINE_ROOT&&<p>移动会保留原文档身份。同步后，空间成员可查看移入前的版本、修改要求和检查记录。只想分享当前版本时，请改用「另存」。</p>}
    {action==='move'&&node.rootId===ONLINE_ROOT&&dest?.rootId===LOCAL_ROOT&&<small>移回本地将暂停同步，服务器上的原件会保留。</small>}
    {action==='archive'&&node.rootId===ONLINE_ROOT&&<small>归档只影响本机，服务器上的原件会保留。</small>}
  </>
  if(action==='new')return <Write {...props} dest={dest} picker={picker} kind="new"/>
  if(action==='import')return <Import {...props} dest={dest} picker={picker}/>
  if(action==='replace')return <Import {...props} replace={node.doc}/>
  if(action==='export'&&!dir)return <Export doc={node.doc} version={version} close={close}/>
  const labels={mkdir:['新建文件夹','创建'],move:['移动到','移动'],copy:[dir?'另存为文件夹':'另存为新文档','另存'],rename:['重命名','保存'],archive:['移入归档箱','确认归档'],export:['导出文件夹','下载 ZIP']}
  const [title,submit]=labels[action]
  const field=!['archive','move'].includes(action)
  async function apply(){
    if(action==='export'){await exportFolder(node,name);close();return}
    return save('library',{id:node.id,type:node.type,action,name:name.trim(),parent,version:version?.num})
  }
  return <Form title={title} action={apply} submit={submit} close={close} submitOnEnter={action==='mkdir'}
    disabled={invalid||field&&!name.trim()||action==='move'&&parent===(node.parent||'')}>
    {!creating&&<p>{node.full}{dir?' · '+node.count+' 篇文档':''}</p>}
    {field&&<label>{action==='export'?'压缩包名称（不含 .zip）':dir?'文件夹名称':'文档名称（不含扩展名）'}
      <input autoFocus maxLength={200} value={name} onFocus={e=>e.target.select()} onChange={e=>setName(e.target.value)}/></label>}
    {picker}
    {action==='archive'&&<p>将{dir?'整个文件夹及其内容':'此文档'}移入归档箱，保留原位置和全部历史记录，可随时移回。</p>}
    {action==='copy'&&<p>{dir?'复制文件夹结构及各文档最新版':'使用 '+version.label+' 创建独立文档'}，副本从 V0.1 开始，原有版本和检查报告留在原处。{node.project?'保留完整 DITA 结构和资源。':''}</p>}
    {action==='export'&&<p>按目录结构打包各文档最新版。DITA 保留原始文件结构和资源，修订后的 Word 使用基础排版。</p>}
  </Form>
}
