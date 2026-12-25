import {isDeepStrictEqual} from 'node:util'
import {compare} from './compare.js'
import {isDita,parseDita} from './dita.js'
import {nextVersion} from './versions.js'
import {projectPath} from './project.js'

const ensure=(ok,message='共享版本记录无效。')=>{if(!ok)throw Error(message)}
const text=(value,max)=>typeof value==='string'&&value.length<=max
const kinds=['new','import','manual','ai','restore','publish']
const skills=items=>(items||[]).map(({name,revision})=>{
  ensure(text(name,64)&&text(revision,100))
  return {name,revision}
})

// Only the revision itself travels. Statistics and display numbers are
// derived on each machine. Do not include credentials or skill resources.
function revision(v){
  ensure(v&&kinds.includes(v.kind)&&text(v.group,128)&&v.group&&Number.isSafeInteger(v.created)&&
    text(v.title,200)&&text(v.content,1000000)&&text(v.summary,300)&&text(v.request??'',20000))
  const record={group:v.group,kind:v.kind,created:v.created,title:v.title,content:v.content,
    request:v.request||'',summary:v.summary,issues:[],model:'',rule:'',skills:[],checkSkills:[]}
  if(v.kind==='ai'){
    ensure(v.checkState!=='pending','文档仍在执行修改后检查，完成后再同步。')
    ensure(['done','stopped','skipped','failed',undefined].includes(v.checkState)&&
      text(v.model,200)&&text(v.rule??'',10000)&&text(v.checkError??'',600)&&
      Array.isArray(v.issues)&&v.issues.every(i=>text(i,4000)))
    Object.assign(record,{issues:v.issues,model:v.model,rule:v.rule||'',skills:skills(v.skills),checkSkills:skills(v.checkSkills)})
    if(v.checkState)record.checkState=v.checkState
    if(v.checkError)record.checkError=v.checkError
    if(typeof v.skillsEnabled==='boolean')record.skillsEnabled=v.skillsEnabled
  }
  return record
}

function tracks(data){
  const project=data.format==='project'
  ensure(Array.isArray(data.history)&&data.history.length&&data.history.length<=(project?5000:1),'文档缺少完整的共享历史。')
  const map=new Map()
  for(const {path,versions} of data.history){
    ensure(project?projectPath(path)===path:path==='')
    ensure(!map.has(path)&&Array.isArray(versions)&&versions.length)
    const groups=new Set()
    for(const v of versions){
      ensure(!groups.has(v.group))
      groups.add(v.group)
    }
    ensure(['new','import'].includes(versions[0].kind))
    map.set(path,versions)
  }
  if(!project)ensure(map.get('').at(-1).content===data.content,'当前正文与共享历史不一致。')
  return map
}

function extendsHistory(older,newer){
  ensure(older.length<=newer.length&&older.every((v,i)=>isDeepStrictEqual(revision(v),revision(newer[i]))),
    '共享历史存在分支，不能覆盖已有记录。请保留本机分支并重新下载。')
}

// The reference server accepts additions only and assigns the submitting
// member itself. An uploader need not be the author of the original revision.
export function validateCommit(data,before,member){
  const {id,parent,name,format}=data
  const item={id,parent,name,format}
  if(format==='folder')return item
  const previous=before?tracks(before):new Map()
  const incoming=tracks(data)
  ensure(!before||previous.size===incoming.size)
  item.history=[]
  for(const [path,versions] of incoming){
    const old=previous.get(path)||[]
    ensure(!before||old.length)
    extendsHistory(old,versions)
    const added=versions.slice(old.length).map(v=>({...revision(v),sharedBy:member}))
    item.history.push({path,versions:[...old,...added]})
  }
  if(format==='project'){
    ensure(typeof data.zip==='string')
    item.zip=data.zip
  }else{
    item.content=data.content
    if(format==='docx'&&data.wordOriginal){
      ensure(text(data.wordOriginal,27000000))
      item.wordOriginal=data.wordOriginal
    }
    ensure(!before||item.wordOriginal===before.wordOriginal)
  }
  const reports=new Map((before?.reports||[]).map(r=>[r.id,r]))
  for(const report of data.reports||[]){
    if(!reports.has(report.id))reports.set(report.id,{...reportRecord(report),sharedBy:member})
  }
  item.reports=[...reports.values()]
  return item
}

function reportRecord(r){
  ensure(text(r.id,128)&&r.id&&Number.isSafeInteger(r.created)&&Number.isInteger(r.base)&&r.base>0&&
    text(r.model,200)&&text(r.title,200)&&text(r.label,64)&&text(r.rule,10000)&&
    Array.isArray(r.issues)&&Array.isArray(r.review)&&text(r.error||'',1000)&&text(r.crossError||'',1000))
  const issues=r.issues.map(i=>{
    ensure(Number.isInteger(i.line)&&i.line>0&&['严重','警告','建议'].includes(i.severity)&&
      [i.title,i.basis,i.suggestion].every(s=>text(s,2000))&&[i.quote,i.chapter,i.path].every(s=>s==null||text(s,10000)))
    return {doc:1,line:i.line,severity:i.severity,title:i.title,basis:i.basis,suggestion:i.suggestion,
      quote:i.quote,chapter:i.chapter,path:i.path,cross:!!i.cross}
  })
  const review=r.review.map(i=>{
    ensure(text(i.title,300)&&text(i.reason,2000)&&['已解决','仍存在','待确认'].includes(i.status))
    return {doc:1,title:i.title,reason:i.reason,status:i.status,cross:!!i.cross}
  })
  return {id:r.id,created:r.created,base:r.base,title:r.title,label:r.label,model:r.model,
    skills:skills(r.skills),rule:r.rule,cross:!!r.cross,crossError:r.crossError,error:r.error,issues,review}
}

export function sharedHistory(db){
  db.exec('CREATE TABLE IF NOT EXISTS sharedReports(doc TEXT,report TEXT,payload TEXT NOT NULL,PRIMARY KEY(doc,report))')
  const read=db.prepare('SELECT snapshot FROM versions WHERE doc=? ORDER BY num')
  const insert=db.prepare('INSERT INTO versions(doc,num,snapshot) VALUES(?,?,?)')
  const replaceInitial=db.prepare('UPDATE versions SET snapshot=? WHERE doc=? AND num=1')
  const credit=db.prepare("UPDATE versions SET snapshot=json_set(snapshot,'$.sharedBy',?) WHERE doc=? AND num=? AND json_extract(snapshot,'$.group')=? AND json_extract(snapshot,'$.sharedBy') IS NULL")
  const members=db.prepare('SELECT p.path,p.doc,d.format FROM projectFiles p JOIN docs d ON d.id=p.doc WHERE p.project=? ORDER BY d.rowid')
  const parts=(id,format)=>format==='project'?members.all(id):[{doc:id,path:'',format}]
  const versions=doc=>read.all(doc).map(r=>JSON.parse(r.snapshot))
  const saveReport=db.prepare('INSERT OR IGNORE INTO sharedReports VALUES(?,?,?)')
  const imported=db.prepare('SELECT payload FROM sharedReports WHERE doc=? ORDER BY report')
  function reports(id){
    return imported.all(id).map(row=>JSON.parse(row.payload))
  }
  const countVersions=db.prepare('SELECT COUNT(*) AS count FROM versions WHERE doc=?')
  const countBook=db.prepare(`SELECT 1+COUNT(DISTINCT json_extract(snapshot,'$.group')) AS count
    FROM versions v JOIN projectFiles p ON p.doc=v.doc WHERE p.project=? AND v.num>1`)
  function counts(id,format,localReports){
    const versions=(format==='project'?countBook:countVersions).get(id).count
    const checks=new Set([...reports(id),...localReports].map(r=>r.id)).size
    return {versions,checks}
  }
  function exportData(id,format,localReports){
    const history=parts(id,format).map(({doc,path})=>({path,versions:versions(doc).map(revision)}))
    const all=new Map(reports(id).map(r=>[r.id,r]))
    for(const r of localReports)if(!all.has(r.id))all.set(r.id,reportRecord(r))
    return {history,reports:[...all.values()]}
  }
  function recordReports(id,items,member){
    for(const r of items||[]){
      const sharedBy=member||r.sharedBy
      ensure(text(sharedBy,100))
      saveReport.run(id,r.id,JSON.stringify({...reportRecord(r),sharedBy}))
    }
  }
  function mark(id,item,member){
    ensure(text(member,100)&&member,'上传回执缺少共享成员。')
    const ids=new Map(parts(id,item.format).map(p=>[p.path,p.doc]))
    for(const track of item.history){
      track.versions.forEach((v,i)=>credit.run(member,ids.get(track.path),i+1,v.group))
    }
    recordReports(id,item.reports,member)
  }
  function load(id,format,data,initial,heads){
    const byPath=tracks({...data,format})
    const files=parts(id,format)
    ensure(files.length===byPath.size,'DITA 历史与项目结构不一致。')
    for(const file of files){
      const {doc,path}=file
      const incoming=byPath.get(path)
      const current=versions(doc)
      const head=initial?current[0].content:heads?.get(path)??data.content
      ensure(incoming&&incoming.at(-1).content===head,'下载内容与历史末版不一致。')
      const existing=initial?[]:current
      extendsHistory(existing,incoming)
      let prev=existing.at(-1)
      for(let i=0;i<incoming.length;i++){
        const raw=incoming[i]
        ensure(text(raw.sharedBy,100)&&raw.sharedBy)
        if(i<existing.length){
          credit.run(raw.sharedBy,doc,i+1,raw.group)
          continue
        }
        const v=revision(raw)
        const ditaKind=isDita(file.format)?parseDita(v.content,file.format).kind:undefined
        const snapshot={...v,num:i+1,...nextVersion(prev,v.kind==='publish'),sharedBy:raw.sharedBy,ditaKind,
          stats:compare(prev?.content||'',v.content).stats}
        if(i===0)replaceInitial.run(JSON.stringify(snapshot),doc)
        else insert.run(doc,i+1,JSON.stringify(snapshot))
        prev=snapshot
      }
    }
    recordReports(id,data.reports)
  }
  return {exportData,load,mark,counts}
}
