import {createHash,randomUUID} from 'node:crypto'
import {ONLINE_ROOT,LOCAL_ROOT} from './libraryRoots.js'
import {sharedHistory} from './sharedHistory.js'
import {isDita} from './dita.js'
import {MAX_PROJECT} from './project.js'
import {onlineProvider} from './onlineProvider.js'

const hash=data=>createHash('sha256').update(JSON.stringify(data)).digest('hex')
const uuid=id=>typeof id==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id)
const tag=s=>typeof s==='string'&&s.trim()&&s.length<=512
function check(ok,message){if(!ok)throw Error(message)}
const validFormat=f=>['folder','project','md','txt','docx'].includes(f)||isDita(f)
function checkItem(item){
  check(item&&uuid(item.id)&&(item.parent===null||uuid(item.parent))&&validFormat(item.format)&&
    typeof item.name==='string'&&item.name.trim()===item.name&&item.name.length>0&&item.name.length<=200&&
    !/[\x00-\x1f]/.test(item.name),'在线目录中的标识、名称或格式无效。')
  if(item.format==='folder')check(!/[\\/:*?"<>|]/.test(item.name)&&item.name!=='__proto__'&&!/[.]$/.test(item.name),'在线文件夹名称无效。')
}
export function ordered(items){
  const depths=new Map(),names=new Set()
  function depth(item,level=0){
    check(level<100,'目录循环或文件夹层级过深。')
    if(depths.has(item.id))return depths.get(item.id)
    const parent=items.get(item.parent)
    check(item.parent===null||parent?.format==='folder','同步后将缺少父文件夹，请先恢复归档项或把对应目录移回在线文件夹。')
    const n=parent?1+depth(parent,level+1):0
    check(n<100,'同步目录层级过深。')
    depths.set(item.id,n)
    return n
  }
  for(const item of items.values()){
    checkItem(item)
    depth(item)
    const key=JSON.stringify([item.parent,['project','folder'].includes(item.format),item.name.toLowerCase()])
    check(!names.has(key),'同一目录有重名项「'+item.name+'」，请先重命名后再同步。')
    names.add(key)
  }
  return [...items.values()].sort((a,b)=>depths.get(a.id)-depths.get(b.id))
}

export function onlineSync(db,{library,projects,create,append,projectBook,saveBook,transaction,audits},provider=onlineProvider()){
  const history=sharedHistory(db)
  db.exec('CREATE TABLE IF NOT EXISTS onlineSpace(singleton INTEGER PRIMARY KEY CHECK(singleton=1),identity TEXT NOT NULL,synced INTEGER);'+
    'CREATE TABLE IF NOT EXISTS onlineLinks(remote TEXT PRIMARY KEY,local TEXT UNIQUE NOT NULL,stamp TEXT NOT NULL,etag TEXT NOT NULL)')
  const all=sql=>db.prepare(sql).all()
  const link=db.prepare('INSERT INTO onlineLinks(remote,local,stamp,etag) VALUES(?,?,?,?) ON CONFLICT(remote) DO UPDATE SET stamp=excluded.stamp,etag=excluded.etag')
  const bind=db.prepare('INSERT OR IGNORE INTO onlineSpace(singleton,identity) VALUES(1,?)')
  let busy=false
  function status(){
    const bound=db.prepare('SELECT * FROM onlineSpace').get()
    const {configured,host,space,problem}=provider
    const mismatch=configured&&bound&&bound.identity!==provider.identity
    return {configured,host,space,synced:bound?.synced,ready:configured&&!mismatch,
      problem:mismatch?'此文档库已绑定其他服务器或空间。请恢复原配置，避免混合同步。':problem}
  }

  // Local UUIDs are never taken from a server response. A project has one
  // identity even though its edition consists of multiple underlying files.
  function snapshot(){
    const links=all('SELECT * FROM onlineLinks ORDER BY remote')
    const byLocal=new Map(links.map(l=>[l.local,l.remote]))
    const known=new Set(links.map(l=>l.remote))
    const ids=new Map(),items=new Map()
    const children=new Map()
    for(const f of library.folders()){
      if(f.archived||f.hidden||f.project&&f.id!==f.project)continue
      if(!children.has(f.parent))children.set(f.parent,[])
      children.get(f.parent).push(f)
    }
    const documents=db.prepare('SELECT d.id,d.title,d.format,(SELECT MAX(num) FROM versions WHERE doc=d.id) AS version FROM locations l JOIN docs d ON d.id=l.doc WHERE l.folder=? AND d.archived=0')
    const members=db.prepare('SELECT path,doc,(SELECT MAX(num) FROM versions WHERE doc=f.doc) AS version FROM projectFiles f WHERE project=? ORDER BY path')
    function add(local,parent,name,format,version){
      const id=byLocal.get(local)||local
      check(!items.has(id)&&(byLocal.has(local)||!known.has(id)),'在线文件标识冲突，请核对空间绑定。')
      ids.set(id,local)
      const item={id,parent,name,format}
      items.set(id,{...item,stamp:hash([item,version])})
      return id
    }
    function walk(folder,parent){
      for(const f of children.get(folder)||[]){
        if(f.project)add(f.id,parent,f.name,'project',members.all(f.id))
        else walk(f.id,add(f.id,parent,f.name,'folder',null))
      }
      for(const d of documents.all(folder))add(d.id,parent,d.title,d.format,d.version)
    }
    walk(ONLINE_ROOT,null)
    const reports=audits.summaries(new Set(ids.values()))
    for(const [id,item] of items){
      const auditIds=(reports.get(ids.get(id))||[]).map(r=>r.id)
      item.stamp=hash(['shared-2',item.stamp,auditIds])
    }
    return {links,items,ids,reports,key:hash([links,[...items.values()]])}
  }
  async function plan(){
    const remote=await provider.exchange({action:'list'})
    check(tag(remote.revision)&&Array.isArray(remote.items),'在线服务未返回完整的目录和版本。')
    const local=snapshot()
    const links=new Map(local.links.map(l=>[l.remote,l]))
    const remoteItems=new Map()
    for(const item of remote.items){
      checkItem(item)
      check(tag(item.etag)&&!remoteItems.has(item.id),'在线文件缺少版本标识或标识重复。')
      const {id,name,parent,format,etag}=item
      remoteItems.set(id,{id,name,parent,format,etag,counts:item.counts})
    }
    const detached=new Set()
    for(const item of ordered(remoteItems)){
      if(!local.items.has(item.id)&&(links.has(item.id)||detached.has(item.parent)))detached.add(item.id)
    }
    function path(item,items){
      const names=[]
      for(let node=item;node;node=items.get(node.parent))names.unshift(node.name)
      return names.join(' / ')
    }
    const changes=[]
    for(const id of new Set([...local.items.keys(),...remoteItems.keys()])){
      const here=local.items.get(id),there=remoteItems.get(id),base=links.get(id)
      // An archived or moved-out local item remains detached. Never read its
      // contents for upload, delete its remote copy or silently recreate it.
      if(detached.has(id))continue
      const changedHere=here&&here.stamp!==base?.stamp
      const changedThere=there&&there.etag!==base?.etag
      let action
      if(!here)action='pull'
      else if(!there)action=base?'missing':'push'
      else if(here.format!==there.format)action='incompatible'
      else if(changedHere&&changedThere)action='conflict'
      else if(changedHere)action='push'
      else if(changedThere)action='pull'
      else continue
      const remotePath=path(there,remoteItems)
      const doc=local.ids.get(id)
      const counts=here&&here.format!=='folder'?history.counts(doc,here.format,local.reports.get(doc)||[]):null
      changes.push({id,action,name:here?.name??there.name,path:here?path(here,local.items):remotePath,remotePath,format:(here||there).format,
        counts,remoteCounts:there?.counts})
    }
    const token=hash([provider.identity,local.key,remote.revision,remote.readOnly===true,[...remoteItems.values()].sort((a,b)=>a.id.localeCompare(b.id))])
    return {local,remoteItems,revision:remote.revision,summary:{token,changes,paused:detached.size,readOnly:remote.readOnly===true}}
  }
  const current=db.prepare('SELECT snapshot FROM versions WHERE doc=? ORDER BY num DESC LIMIT 1')
  function upload(item,local,reports){
    const {id,parent,name,format}=item
    const data={id,parent,name,format}
    if(format==='project')data.zip=Buffer.from(projects.exportZip(null,null,local)).toString('base64')
    else if(format!=='folder'){
      data.content=JSON.parse(current.get(local).snapshot).content
      if(format==='docx'){
        const original=db.prepare('SELECT original FROM wordSources WHERE doc=?').get(local)?.original
        if(original)data.wordOriginal=Buffer.from(original).toString('base64')
      }
    }
    if(format!=='folder')Object.assign(data,history.exportData(local,format,reports.get(local)||[]))
    return data
  }
  function receive(item,payload,ids){
    const {id,name,format,parent}=item
    const dest=parent===null?ONLINE_ROOT:ids.get(parent)
    check(dest,'找不到下载目标文件夹。')
    let local=ids.get(id)
    const initial=!local
    let heads
    if(format==='folder'){
      if(!local)local=library.manage({action:'mkdir',name,parent:dest}).folder
      else db.prepare('UPDATE shelves SET name=?,parent=? WHERE id=?').run(name,dest,local)
    }else if(format==='project'){
      check(typeof payload.zip==='string'&&payload.zip.length<=MAX_PROJECT*1.5,'DITA 包无效或过大。')
      const bytes=Buffer.from(payload.zip,'base64')
      check(bytes.length<=MAX_PROJECT,'DITA 压缩包超过 128 MB。')
      if(!local){
        const directories=[]
        const docs=projects.importZip(bytes,name,create,null,directories,payload.history?.map(t=>t.path))
        local=projects.info(docs[0]).project
        library.linkProject(local,dest,directories)
      }else{
        const book=projectBook(local),prev=book.versions.at(-1)
        const parts=projects.replacement(bytes,local,prev.parts)
        heads=new Map(parts.map(p=>[p.path,p.content]))
        db.prepare('UPDATE shelves SET name=?,parent=? WHERE id=?').run(name,dest,local)
        db.prepare('UPDATE projects SET name=? WHERE id=?').run(name,local)
      }
    }else{
      const {wordOriginal}=payload
      check(typeof payload.content==='string'&&payload.content.length<=1000000,'下载的文档内容无效或过长。')
      const content=isDita(format)?payload.content:payload.content.replace(/\r\n?/g,'\n')
      if(!local){
        local=library.add([{title:name,format,content,wordOriginal}],dest)[0]
      }else{
        if(format==='docx'&&wordOriginal!=null){
          const original=db.prepare('SELECT original FROM wordSources WHERE doc=?').get(local)?.original
          check(original&&typeof wordOriginal==='string'&&Buffer.from(original).equals(Buffer.from(wordOriginal,'base64')),
            'Word 原件已更换，无法在保留历史排版的同时替换原件。请将新版作为独立文档保存。')
        }
        db.prepare('UPDATE docs SET title=? WHERE id=?').run(name,local)
        db.prepare('UPDATE locations SET folder=? WHERE doc=?').run(dest,local)
      }
    }
    if(format!=='folder')history.load(local,format,payload,initial,heads)
    ids.set(id,local)
  }
  // Never rewrite a divergent timeline. Keep its original document, reports
  // and version IDs together under the local root and relink a fresh download.
  function preserveBranch(item,ids){
    const local=ids.get(item.id)
    const project=item.format==='project'
    if(project){
      let name=item.name,n=1
      while(db.prepare('SELECT 1 FROM shelves WHERE parent=? AND name=? COLLATE NOCASE').get(LOCAL_ROOT,name))
        name=item.name.slice(0,175)+' (本机分支 '+(n++)+')'
      db.prepare('UPDATE projects SET name=? WHERE id=?').run(name,local)
      db.prepare('UPDATE shelves SET name=?,parent=? WHERE id=?').run(name,LOCAL_ROOT,local)
    }else library.manage({type:'file',id:local,action:'move',parent:LOCAL_ROOT})
    db.prepare('DELETE FROM onlineLinks WHERE remote=? AND local=?').run(item.id,local)
    ids.delete(item.id)
    return local
  }
  function reapply(item,from,to){
    const summary='同步冲突后追加本机正文'
    if(item.format==='project'){
      const book=projectBook(to),prev=book.versions.at(-1)
      const parts=projects.replacement(projects.exportZip(null,null,from),to,prev.parts)
      if(parts.some((p,i)=>p.content!==prev.parts[i].content))
        saveBook(book,{kind:'import',base:prev.num,summary},randomUUID(),Date.now(),parts)
    }else{
      const prev=JSON.parse(current.get(to).snapshot)
      const content=JSON.parse(current.get(from).snapshot).content
      if(content!==prev.content)append(to,{kind:'import',content,summary},prev,randomUUID())
    }
  }
  async function apply(input,job){
    const {local,remoteItems,revision,summary}=job
    check(input.token===summary.token,'预览后内容已变化，请重新检查同步。')
    const merged=new Map(local.items),pull=new Set(),push=new Set(),branches=new Set()
    for(const c of summary.changes){
      const action=c.action==='conflict'?input.choices?.[c.id]:c.action
      check(action==='push'||action==='pull','存在未处理的冲突或远端缺失项，请核对同步预览。')
      if(c.action==='conflict'&&c.format!=='folder'){
        branches.add(c.id)
        pull.add(c.id)
      }
      if(action==='pull'){
        pull.add(c.id)
        merged.set(c.id,remoteItems.get(c.id))
      }else push.add(c.id)
    }
    check(!summary.readOnly||!push.size,'当前空间只读，不能上传。')
    const sorted=ordered(merged)
    const remoteResult=new Map(remoteItems)
    for(const id of push)remoteResult.set(id,local.items.get(id))
    ordered(remoteResult)
    const payloads=new Map()
    let size=0
    for(const id of pull){
      if(remoteItems.get(id).format==='folder')continue
      const data=await provider.exchange({action:'download',id,revision})
      check(data.id===id&&data.revision===revision&&data.etag===remoteItems.get(id).etag,'下载期间版本变化，请重新检查。')
      size+=JSON.stringify(data).length
      check(size<=192*1024*1024,'本批下载内容过大，请减小在线空间大小。')
      payloads.set(id,data)
    }
    check(snapshot().key===local.key,'本机文档已变化，请重新检查。')
    const updates=[]
    let pending
    // Commit the downloads before contacting the server for writes. Never
    // keep a SQLite transaction open across a network wait.
    transaction(()=>{
      bind.run(provider.identity)
      check(status().ready,'在线空间绑定已变化，请重新检查。')
      check(snapshot().key===local.key,'本机文档已变化，请重新检查。')
      for(const item of sorted)if(pull.has(item.id)){
        const from=branches.has(item.id)?preserveBranch(local.items.get(item.id),local.ids):null
        receive(item,payloads.get(item.id),local.ids)
        if(from&&push.has(item.id))reapply(item,from,local.ids.get(item.id))
        link.run(item.id,local.ids.get(item.id),'',remoteItems.get(item.id).etag)
      }
      pending=snapshot()
      for(const id of pull){
        const item=pending.items.get(id),expected=merged.get(id)
        check(item&&item.parent===expected.parent&&item.name===expected.name,'下载目标被占用，请检查同名文件或归档箱。')
        if(!push.has(id))link.run(id,local.ids.get(id),item.stamp,expected.etag)
      }
      size=0
      for(const item of sorted)if(push.has(item.id)){
        const data=upload(item,local.ids.get(item.id),pending.reports)
        size+=JSON.stringify(data).length
        check(size<=192*1024*1024,'本批上传内容过大，请分批移入在线文件夹。')
        updates.push(data)
      }
    })
    if(updates.length){
      try{
        const reply=await provider.exchange({action:'commit',revision,items:updates})
        check(tag(reply.revision)&&reply.revision!==revision&&Array.isArray(reply.items),'未收到有效的上传回执。')
        const tags=new Map(reply.items.map(i=>[i.id,i.etag]))
        transaction(()=>{
          for(const update of updates){
            const {id}=update
            check(tag(tags.get(id))&&tags.get(id)!==remoteItems.get(id)?.etag,'上传回执缺少新的文件版本。')
            if(update.format!=='folder')history.mark(local.ids.get(id),update,reply.member)
            link.run(id,local.ids.get(id),pending.items.get(id).stamp,tags.get(id))
          }
        })
      }catch(e){throw Error((pull.size?'已保留下载结果。':'')+'上传未确认，请重新检查同步。'+e.message)}
    }
    db.prepare('UPDATE onlineSpace SET synced=? WHERE singleton=1').run(Date.now())
    return {uploaded:push.size,downloaded:pull.size,branches:branches.size}
  }
  async function run(input){
    const state=status()
    check(state.ready,state.problem||'尚未配置在线服务器。')
    check(!busy,'同步正在进行中。')
    busy=true
    try{
      const job=await plan()
      if(input.action==='preview')return job.summary
      check(input.action==='sync','未知的同步操作。')
      return await apply(input,job)
    }finally{busy=false}
  }
  return {status,run}
}
