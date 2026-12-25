import {randomUUID} from 'node:crypto'
import {joinPath,relocate} from './relocate.js'
import {isDita} from './dita.js'
import {versionLabel} from './versions.js'
import {LOCAL_ROOT,ONLINE_ROOT,libraryRoots,isLibraryRoot} from './libraryRoots.js'

function check(ok,msg){if(!ok)throw Error(msg)}
function valid(value){
  const name=typeof value==='string'?value.trim():''
  check(name&&name.length<=200&&!/[\\/:*?"<>|\x00-\x1f]|[.]$/.test(name)&&name!=='__proto__','名称须为 1–200 个字符，不能含路径分隔符、特殊符号或以点结尾。')
  return name
}
// Only used to terminate ancestor walks. It is never a storage destination.
const root={id:null,path:'',project:null}
const baseName=path=>path.split('/').at(-1)
const dirName=path=>path.split('/').slice(0,-1).join('/')
const lower=s=>s.toLowerCase()

export function libraryStore(db,create,append){
  db.exec('CREATE TABLE IF NOT EXISTS shelves(id TEXT PRIMARY KEY,parent TEXT REFERENCES shelves(id),name TEXT NOT NULL,project TEXT REFERENCES projects(id),path TEXT,archived INTEGER NOT NULL DEFAULT 0, UNIQUE(project,path));'+
    'CREATE TABLE IF NOT EXISTS locations(doc TEXT PRIMARY KEY REFERENCES docs(id),folder TEXT REFERENCES shelves(id));'+
    'CREATE INDEX IF NOT EXISTS shelf_parent ON shelves(parent);CREATE INDEX IF NOT EXISTS file_parent ON locations(folder);')
  const run=(sql,...args)=>db.prepare(sql).run(...args)
  const one=(sql,...args)=>db.prepare(sql).get(...args)
  const all=(sql,...args)=>db.prepare(sql).all(...args)
  const folder=id=>{
    if(!id)return root
    const result=one('SELECT * FROM shelves WHERE id=?',id)
    check(result,'找不到文件夹。')
    return result
  }
  // Old clients omitted the destination when creating content from the toolbar.
  const destination=id=>folder(id||LOCAL_ROOT)
  function folders(){
    const list=all('SELECT * FROM shelves')
    const byId=new Map(list.map(f=>[f.id,f]))
    function hidden(f){
      if(f.hidden===undefined){
        const p=byId.get(f.parent)
        f.hidden=!!p&&(!!p.archived||hidden(p))
      }
      return f.hidden
    }
    list.forEach(hidden)
    return list
  }
  function available(dest,exclude){
    check(dest?.id,'请选择本地文件夹或在线文件夹下的位置。')
    let current=dest
    for(let i=0;current.id;i++){
      check(i<=100,'文件夹层级过深。')
      check(current.id!==exclude,'不能移入自身或自己的子文件夹。')
      check(!current.archived,'该文件夹已归档，请先移回。')
      if(!current.parent)check(isLibraryRoot(current.id),'文件夹不在文档库的根目录下。')
      current=folder(current.parent)
    }
  }
  function free(dest,name,except){
    const exists=all('SELECT id,name FROM shelves WHERE parent IS ?',dest.id).some(f=>f.id!==except&&lower(f.name)===lower(name))
    check(!exists,'该位置已有同名文件夹，请更换名称或检查归档箱。')
    if(dest.project){
      const path=joinPath(dest.path,name)
      check(!one('SELECT 1 FROM projectFiles WHERE project=? AND path=? COLLATE NOCASE',dest.project,path),'与已有项目文件重名。')
    }
  }
  function insert(dest,name,project=dest.project,path=project?joinPath(dest.path,name):null,id=randomUUID()){
    check(dest.id,'不能在两个根文件夹之外新建文件夹。')
    run('INSERT INTO shelves(id,parent,name,project,path) VALUES(?,?,?,?,?)',id,dest.id,name,project,path)
    return {id,parent:dest.id,name,project,path}
  }
  function locate(doc,dest){
    check(dest.id,'请选择文档所在的文件夹。')
    run('INSERT OR REPLACE INTO locations(doc,folder) VALUES(?,?)',doc,dest.id)
  }
  function ensurePath(dest,path,existing=false){
    if(!path)return dest
    let current=dest
    for(const component of path.split('/')){
      const name=current.project?component:valid(component)
      const found=one('SELECT * FROM shelves WHERE parent IS ? AND name=?',current.id,name)
      if(!found&&!existing)free(current,name)
      current=found||insert(current,name)
      check(!current.archived&&dest.project===current.project,'目标目录已归档或属于另一个项目。')
    }
    return current
  }
  function linkProject(project,parent,directories=[]){
    const {name}=one('SELECT name FROM projects WHERE id=?',project)
    const dest=destination(parent)
    available(dest)
    check(!dest.project,'项目不能嵌套，请导入到普通文件夹。')
    let label=name,n=2
    while(one('SELECT 1 FROM shelves WHERE parent IS ? AND name=? COLLATE NOCASE',dest.id,label))label=name+' ('+(n++)+')'
    if(label!==name)run('UPDATE projects SET name=? WHERE id=?',label,project)
    const top=insert(dest,label,project,'',project)
    syncProject(top)
    for(const path of directories)ensurePath(top,path,true)
  }
  function syncProject(top){
    const dirs=new Map([['',top]])
    for(const file of all('SELECT doc,path FROM projectFiles WHERE project=?',top.project)){
      const dir=dirName(file.path)
      if(!dirs.has(dir))dirs.set(dir,ensurePath(top,dir,true))
      if(file.doc)locate(file.doc,dirs.get(dir))
    }
  }
  function migrate(){
    // Reparent only the old top level, including archived items. Keep existing
    // IDs, project-relative paths, document versions and nested folders intact.
    for(const {id,name} of libraryRoots){
      run('INSERT INTO shelves(id,name) VALUES(?,?) ON CONFLICT(id) DO NOTHING',id,name)
    }
    run('UPDATE shelves SET parent=? WHERE parent IS NULL AND id NOT IN (?,?)',LOCAL_ROOT,LOCAL_ROOT,ONLINE_ROOT)
    for(const item of all('SELECT id FROM projects WHERE id NOT IN (SELECT id FROM shelves)'))linkProject(item.id,null)
    run(`INSERT INTO locations(doc,folder)
         SELECT d.id,? FROM docs d LEFT JOIN locations l ON l.doc=d.id
         WHERE l.folder IS NULL
         ON CONFLICT(doc) DO UPDATE SET folder=excluded.folder`,LOCAL_ROOT)
    // Older libraries stored archive state on individual topics. Preserve a
    // previously archived project as one recoverable document on upgrade.
    db.exec('CREATE TABLE IF NOT EXISTS bookMigration(project TEXT PRIMARY KEY REFERENCES projects(id))')
    for(const {id} of all('SELECT id FROM projects WHERE id NOT IN (SELECT project FROM bookMigration)')){
      const active=one('SELECT 1 FROM projectFiles f JOIN docs d ON d.id=f.doc WHERE f.project=? AND d.archived=0',id)
      if(!active)run('UPDATE shelves SET archived=1 WHERE id=?',id)
      run('INSERT INTO bookMigration VALUES(?)',id)
    }
  }
  function checkFile(dest,name,except){
    const path=joinPath(dest.path,name)
    const entry=one('SELECT doc FROM projectFiles WHERE project=? AND path=? COLLATE NOCASE',dest.project,path)
    check(!entry||except&&entry.doc===except,'目标项目中已存在 '+name+'，未覆盖。')
    check(!one('SELECT 1 FROM shelves WHERE project=? AND path=? COLLATE NOCASE',dest.project,path),'与项目目录重名。')
    return path
  }
  function attach(id,dest,name){
    locate(id,dest)
    if(dest.project){
      const path=checkFile(dest,name)
      run('INSERT INTO projectFiles VALUES(?,?,?,NULL)',dest.project,path,id)
    }
  }
  function occupied(dest,title,id){
    return one('SELECT 1 FROM docs d LEFT JOIN locations l ON d.id=l.doc WHERE l.folder IS ? AND d.title=? COLLATE NOCASE AND d.id<>?',dest.id,title,id||'')
  }
  function unique(dest,title,id){
    let candidate=title,index=2
    while(occupied(dest,candidate,id)){
      const suffix=' ('+(index++)+')'
      candidate=title.slice(0,200-suffix.length)+suffix
    }
    return candidate
  }
  function add(items,parent,name){
    const dest=destination(parent)
    available(dest)
    const top=name?ensurePath(dest,valid(name)):dest
    const targets=[]
    const names=new Map()
    const prepared=items.map(item=>{
      const current=ensurePath(top,item.dir||'')
      targets.push(current)
      if(current.project)check(isDita(item.format),'项目内只可创建 DITA 文件。')
      if(current.project)return item
      if(!names.has(current.id))names.set(current.id,new Set(all('SELECT d.title FROM docs d LEFT JOIN locations l ON l.doc=d.id WHERE l.folder IS ?',current.id).map(d=>lower(d.title))))
      const used=names.get(current.id)
      const stem=item.title.trim()
      let title=stem,i=2
      while(used.has(lower(title))){
        const suffix=' ('+(i++)+')'
        title=stem.slice(0,200-suffix.length)+suffix
      }
      used.add(lower(title))
      return {...item,title}
    })
    const ids=create(prepared)
    prepared.forEach((item,i)=>{
      const current=targets[i]
      attach(ids[i],current,current.project?valid(item.filename||item.title+'.'+item.format):'')
    })
    return ids
  }
  const files=project=>all('SELECT doc,path FROM projectFiles WHERE project=?',project)
  const snapshot=(id,num=null)=>JSON.parse(one('SELECT snapshot FROM versions WHERE doc=? AND (? IS NULL OR num=?) ORDER BY num DESC LIMIT 1',id,num,num)?.snapshot||'null')
  function docsAt(parent){
    return all('SELECT d.*,f.path,f.project FROM docs d JOIN locations l ON l.doc=d.id LEFT JOIN projectFiles f ON f.doc=d.id WHERE l.folder=?',parent)
  }
  function duplicate(doc,dest,name,num,translate=x=>x){
    const version=snapshot(doc.id,num)
    check(version,'找不到另存的版本。')
    if(!dest.project)name=unique(dest,name)
    const filename=dest.project?(doc.path&&doc.title===name?baseName(doc.path):valid(name+'.'+doc.format)):''
    const content=doc.path&&dest.project&&doc.project===dest.project?relocate(version.content,doc.path,joinPath(dest.path,filename),translate):version.content
    const id=randomUUID()
    run('INSERT INTO docs(id,title,format) VALUES(?,?,?)',id,name,doc.format)
    append(id,{kind:'new',content,summary:'另存副本 · 原文档 '+versionLabel(version),request:doc.title},null,randomUUID())
    run('INSERT INTO wordSources SELECT ?,original FROM wordSources WHERE doc=?',id,doc.id)
    attach(id,dest,filename)
    return id
  }
  function copyFolder(src,dest,name,edition){
    free(dest,name)
    const ids=[]
    const translate=path=>src.path&&path.startsWith(src.path+'/')?joinPath(dest.path,name)+path.slice(src.path.length):path
    function visit(current,parent,label){
      let target
      if(current.project===current.id){
        const project=randomUUID()
        run('INSERT INTO projects VALUES(?,?)',project,label)
        target=insert(parent,label,project,'',project)
      }else target=insert(parent,label)
      for(const d of docsAt(current.id)){
        if(d.archived&&!current.project)continue
        const id=duplicate(d,target,d.title,edition?.get(d.id)??null,translate)
        if(d.archived)run('UPDATE docs SET archived=1 WHERE id=?',id)
        else ids.push(id)
      }
      for(const child of all('SELECT * FROM shelves WHERE parent=?',current.id)){
        if(child.archived&&!current.project)continue
        const sub=visit(child,target,child.name)
        if(child.archived)run('UPDATE shelves SET archived=1 WHERE id=?',sub.id)
      }
      return target
    }
    const target=visit(src,dest,name)
    function copyAssets(current,copy){
      for(const file of files(current.project)){
        if(file.doc||current.path&&!file.path.startsWith(current.path+'/'))continue
        run('INSERT INTO projectFiles SELECT ?,?,NULL,asset FROM projectFiles WHERE project=? AND path=?',
          copy.project,translate(file.path),current.project,file.path)
      }
    }
    if(src.project)copyAssets(src,target)
    else{
      function scan(a,b){
        for(const child of all('SELECT * FROM shelves WHERE parent=? AND archived=0',a.id)){
          const cloned=one('SELECT * FROM shelves WHERE parent=? AND name=?',b.id,child.name)
          if(child.project)copyAssets(child,cloned)
          else scan(child,cloned)
        }
      }
      scan(src,target)
    }
    return {ids,folder:target.id}
  }
  // Update the paths and all affected local references in the same transaction.
  // Old versions remain byte-for-byte intact.
  function shift(project,from,to,tree){
    const translate=p=>p===from||tree&&p.startsWith(from+'/')?to+p.slice(from.length):p
    const group=randomUUID()
    let revised=0
    for(const file of files(project)){
      const next=translate(file.path)
      if(file.doc){
        const prev=snapshot(file.doc)
        const content=relocate(prev.content,file.path,next,translate)
        if(content!==prev.content){
          append(file.doc,{kind:'manual',summary:'调整项目路径并同步相对引用',content,request:from+' → '+to},prev,group)
          revised++
        }
      }
      if(next!==file.path)run('UPDATE projectFiles SET path=? WHERE project=? AND path=?',next,project,file.path)
    }
    if(tree)for(const f of all('SELECT id,path FROM shelves WHERE project=?',project)){
      const path=translate(f.path)
      if(path!==f.path)run('UPDATE shelves SET path=? WHERE id=?',path,f.id)
    }
    return revised
  }
  function manage({action,type,id,parent,name,version},edition){
    if(type==='asset'){
      const project=id.split('/')[0],path=id.slice(project.length+1)
      check(['rename','copy','move'].includes(action)&&one('SELECT 1 FROM projectFiles WHERE project=? AND path=? AND doc IS NULL',project,path),'项目资源不存在或操作无效。')
      const source=one('SELECT * FROM shelves WHERE project=? AND path=?',project,dirName(path))
      const target=action==='rename'?source:destination(parent)
      available(source)
      available(target)
      check(target.project===project,'请在原项目内操作。')
      const filename=action==='move'?baseName(path):valid(name)
      check(filename.split('.').at(-1).toLowerCase()===baseName(path).split('.').at(-1).toLowerCase()||!baseName(path).includes('.'),'请保留资源的原扩展名。')
      if(action==='rename'&&filename===baseName(path))return {}
      const next=checkFile(target,filename)
      if(action==='copy'){
        run('INSERT INTO projectFiles SELECT ?,?,NULL,asset FROM projectFiles WHERE project=? AND path=?',project,next,project,path)
        return {}
      }
      return {revised:shift(project,path,next,false)}
    }
    if(action==='mkdir'){
      const dest=destination(parent)
      available(dest)
      name=valid(name)
      free(dest,name)
      return {folder:insert(dest,name).id}
    }
    check(!isLibraryRoot(id),'根文件夹为固定位置，无法重命名、移动、另存或归档。')
    const dir=type==='folder'||type==='project'
    const item=dir?folder(id):one('SELECT d.*,l.folder AS parent,p.project,p.path FROM docs d LEFT JOIN locations l ON d.id=l.doc LEFT JOIN projectFiles p ON p.doc=d.id WHERE d.id=?',id||null)
    check(item?.id,'文件或文件夹不存在。')
    if(action==='archive'||action==='restore'){
      if(action==='restore')available(folder(item.parent))
      run('UPDATE '+(dir?'shelves':'docs')+' SET archived=? WHERE id=?',Number(action==='archive'),id)
      return {}
    }
    check(!item.archived,'请先从归档箱移回。')
    check(['move','copy','rename'].includes(action),'不支持的操作。')
    const dest=destination(action==='rename'?item.parent:parent)
    available(folder(item.parent))
    available(dest,dir?id:null)
    const origin=dir&&item.id===item.project?null:item.project
    check(origin===dest.project||!dir&&action==='copy'&&!dest.project,'请在原项目内操作，或将整个项目移动到普通文件夹。')
    name=action==='move'?(dir?item.name:item.title):valid(name)
    if(dir){
      if(action==='copy')return copyFolder(item,dest,name,edition)
      free(dest,name,id)
      const path=origin?joinPath(dest.path,name):item.path
      const revised=origin&&path!==item.path?shift(origin,item.path,path,true):0
      run('UPDATE shelves SET parent=?,name=? WHERE id=?',dest.id,name,id)
      if(item.project===id)run('UPDATE projects SET name=? WHERE id=?',name,id)
      return {folder:id,revised}
    }
    if(action==='copy')return {ids:[duplicate(item,dest,name,version)]}
    let revised=0
    if(!origin){
      if(action==='move')name=unique(dest,name,id)
      else check(name===item.title||!occupied(dest,name,id),'目标目录存在同名文档，请换一个名称。')
    }
    if(origin){
      const filename=action==='move'?baseName(item.path):valid(name+'.'+item.format)
      const path=checkFile(dest,filename,id)
      if(path!==item.path)revised=shift(origin,item.path,path,false)
    }
    locate(id,dest)
    run('UPDATE docs SET title=? WHERE id=?',name,id)
    return {revised}
  }
  function appendFiles(dest,entries){
    available(dest)
    for(const entry of entries){
      const current=ensurePath(dest,dirName(entry.path))
      const filename=baseName(entry.path)
      if(entry.id)attach(entry.id,current,filename)
      else run('INSERT INTO projectFiles VALUES(?,?,NULL,?)',dest.project,checkFile(current,filename),entry.bytes)
    }
  }
  return {folders,manage,migrate,linkProject,add,folder,destination,appendFiles,available}
}
