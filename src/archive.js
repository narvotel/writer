import {unzipSync,zipSync,strToU8} from 'fflate/browser'
import {randomUUID} from 'node:crypto'
import {isDita,parseDita} from './dita.js'
import {projectPath,resolveRef,MAX_PROJECT,MAX_ENTRIES,readXml} from './project.js'

function unpack(bytes,directories=[]){
  const names=new Set()
  let size=0
  const filenameDecoder=bytes=>{
    try {return new TextDecoder('utf-8',{fatal:true}).decode(bytes)}
    catch {return new TextDecoder('gb18030',{fatal:true}).decode(bytes)}
  }
  const entries=unzipSync(new Uint8Array(bytes),{filenameDecoder,filter:f=>{
    if(f.name.endsWith('/')){
      if(directories.length>=MAX_ENTRIES)throw Error('项目目录超过 5000 个。')
      directories.push(projectPath(f.name.slice(0,-1)))
      return false
    }
    const path=projectPath(f.name)
    if(names.has(path)) throw Error('项目内文件重名：'+path)
    names.add(path)
    size+=f.compression===0?f.size:f.originalSize
    if(names.size>MAX_ENTRIES||size>MAX_PROJECT) throw Error('解压后项目超过 128 MB 或 5000 个文件。')
    return true
  }})
  return Object.entries(entries).map(([name,bytes])=>({path:projectPath(name),bytes}))
}

export function projectStore(db){
  db.exec('CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, name TEXT NOT NULL);'+
    'CREATE TABLE IF NOT EXISTS projectFiles (project TEXT REFERENCES projects(id),path TEXT,doc TEXT UNIQUE REFERENCES docs(id),asset BLOB,PRIMARY KEY(project,path))')
  const docInfo=db.prepare('SELECT project, path, name AS projectName FROM projectFiles JOIN projects ON projects.id=project WHERE doc=?')
  const files=db.prepare('SELECT path FROM projectFiles WHERE project=? AND doc IS NULL')
  function resources(){
    return Object.fromEntries(db.prepare('SELECT id FROM projects').all().map(({id})=>[id,files.all(id).map(f=>f.path)]))
  }

  function importZip(bytes,name,create,appendFiles,directories,memberOrder) {
    const entries=unpack(bytes,directories)
    const documents=[]
    const referencedMaps=new Set()
    for(const entry of entries) {
      const {path,bytes}=entry
      const format=path.split('.').pop().toLowerCase()
      if(!isDita(format)) continue
      try {
        const content=readXml(bytes)
        if(content.length>1000000) throw Error('单篇超过 100 万字符。')
        const {kind,refs}=parseDita(content,format)
        if(kind==='map') for(const ref of refs) {
          if(ref.key==='href') referencedMaps.add(resolveRef(path,ref.target))
        }
        entry.item={title:path.split('/').pop().replace(/\.[^.]+$/,'')||path,content,format,kind:'import'}
        entry.map=kind==='map'
        documents.push(entry)
      } catch(e) {
        // Preserve XML catalogs, localization files and other non-DITA XML as assets.
        if(format==='xml' && e.message.startsWith('未识别的 DITA 根元素')) continue
        throw Error(path+' · '+e.message)
      }
    }
    if(!documents.length&&!appendFiles) throw Error('项目中未找到 DITA 主题或地图。')
    if(!entries.length)throw Error('文件夹或压缩包为空。')
    const order=e=>e.map?(referencedMaps.has(e.path)?1:0):2
    if(memberOrder){
      const rank=new Map(memberOrder.map((path,i)=>[path,i]))
      if(rank.size!==documents.length||documents.some(e=>!rank.has(e.path)))throw Error('项目文件与共享历史不匹配。')
      documents.sort((a,b)=>rank.get(a.path)-rank.get(b.path))
    }else documents.sort((a,b)=>order(a)-order(b))
    const ids=documents.length?create(documents.map(e=>e.item)):[]
    documents.forEach((entry,i)=>{entry.id=ids[i]})
    if(appendFiles){appendFiles(entries);return ids}
    const project=randomUUID()
    db.prepare('INSERT INTO projects VALUES(?,?)').run(project,name)
    const insert=db.prepare('INSERT INTO projectFiles VALUES(?,?,?,?)')
    for(const entry of entries) insert.run(project,entry.path,entry.id??null,entry.id?null:entry.bytes)
    return ids
  }

  function exportZip(id,num,project,edition) {
    const info=project?{project}:docInfo.get(id)
    if(!info) throw Error('找不到对应项目。')
    const entries=Object.create(null)
    const query=db.prepare('SELECT snapshot FROM versions WHERE doc=? AND (? IS NULL OR num=?) ORDER BY num DESC LIMIT 1')
    const chosen=!project&&query.get(id,num,num)
    if(!project&&!chosen) throw Error('找不到选定版本。')
    for(const {path} of db.prepare('SELECT path FROM shelves WHERE project=? AND path<>\'\'').iterate(info.project))entries[path+'/']=new Uint8Array()
    for(const {path,doc,asset} of db.prepare('SELECT path,doc,asset FROM projectFiles WHERE project=?').iterate(info.project)) {
      const version=edition?.get(doc)??null
      entries[path]=doc?strToU8(JSON.parse((!project&&doc===id?chosen:query.get(doc,version,version)).snapshot).content):[new Uint8Array(asset),{level:0}]
    }
    return zipSync(entries,{level:4})
  }
  const types={png:'png',gif:'gif',jpg:'jpeg',jpeg:'jpeg',webp:'webp',bmp:'bmp',avif:'avif',svg:'svg+xml'}
  function replacement(bytes,project,parts){
    const incoming=new Map(unpack(bytes).map(e=>[e.path,e.bytes]))
    const mismatch='目录结构或配套资源有变化，请将它单独导入为一篇新文档，保留原版资源。'
    for(const {path,asset} of db.prepare('SELECT path,asset FROM projectFiles WHERE project=? AND doc IS NULL').iterate(project)){
      if(!incoming.has(path)||!Buffer.from(asset).equals(incoming.get(path)))throw Error(mismatch)
      incoming.delete(path)
    }
    if(incoming.size!==parts.length)throw Error(mismatch)
    return parts.map(p=>{
      if(!incoming.has(p.path))throw Error(mismatch)
      const content=readXml(incoming.get(p.path))
      if(parseDita(content,p.format).kind!==p.ditaKind)throw Error(mismatch)
      return {...p,content}
    })
  }
  function image(project,path){
    const ext=path.split('.').pop().toLowerCase()
    if(!Object.hasOwn(types,ext)) return
    const row=db.prepare('SELECT asset FROM projectFiles WHERE project=? AND path=? AND doc IS NULL').get(project,path)
    if(row) return {data:row.asset,type:'image/'+types[ext]}
  }
  return {importZip,exportZip,replacement,image,resources,info:id=>docInfo.get(id)}
}
