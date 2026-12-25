import {createServer} from 'node:http'
import {DatabaseSync} from 'node:sqlite'
import {mkdirSync,readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {ordered} from './src/onlineSync.js'
import {validateCommit} from './src/sharedHistory.js'

// Deploy separately on the team's host, behind an HTTPS reverse proxy.
// Never expose the desktop application or its private SQLite database here.
const config=JSON.parse(readFileSync('data/space-server.json','utf8').replace(/^\uFEFF/,''))
const {space,members,port=3221}=config
if(typeof space!=='string'||!space.trim()||!Array.isArray(members)||!members.length||
  members.some(m=>typeof m.name!=='string'||!m.name.trim()||m.name.length>100||
    typeof m.token!=='string'||m.token.length<24||/\s/.test(m.token))||
  new Set(members.map(m=>m.token)).size!==members.length)throw Error('请配置空间名和每位成员的姓名、独立令牌（至少 24 字符）。')
mkdirSync('data',{recursive:true})
const db=new DatabaseSync('data/shared-space.sqlite')
db.exec('PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS spaceInfo(id INTEGER PRIMARY KEY,space TEXT,revision TEXT);'+
  'CREATE TABLE IF NOT EXISTS items(id TEXT PRIMARY KEY,etag TEXT NOT NULL,metadata TEXT NOT NULL,payload TEXT NOT NULL)')
db.prepare('INSERT OR IGNORE INTO spaceInfo VALUES(1,?,?)').run(space,randomUUID())
const info=db.prepare('SELECT * FROM spaceInfo WHERE id=1')
if(info.get().space!==space)throw Error('该数据库已绑定其他在线空间。')
const get=db.prepare('SELECT etag,payload FROM items WHERE id=?')
const list=()=>db.prepare('SELECT metadata FROM items ORDER BY id').all().map(r=>JSON.parse(r.metadata))
const put=db.prepare('INSERT INTO items VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET etag=excluded.etag,metadata=excluded.metadata,payload=excluded.payload')
function reject(status){throw Object.assign(Error(),{status})}
function handle(input,member){
  if(input?.protocol!==2||input.space!==space)reject(400)
  const write=input.action==='commit'
  if(write&&member.readOnly)reject(403)
  db.exec(write?'BEGIN IMMEDIATE':'BEGIN')
  try{
    const {revision}=info.get()
    if(input.action!=='list'&&input.revision!==revision)reject(409)
    let result
    if(input.action==='list'){
      result={revision,member:member.name,readOnly:!!member.readOnly,items:list()}
    }else if(input.action==='download'){
      const item=get.get(input.id)
      if(!item)reject(404)
      result={...JSON.parse(item.payload),revision,etag:item.etag}
    }else if(write){
      if(!Array.isArray(input.items)||!input.items.length)reject(400)
      const catalog=new Map(list().map(i=>[i.id,i]))
      const seen=new Set(),items=[]
      for(const data of input.items){
        const {id,parent,name,format}=data
        if(seen.has(id))reject(400)
        seen.add(id)
        const original=get.get(id)
        const before=original&&JSON.parse(original.payload)
        if(before&&before.format!==format)reject(409)
        const item=validateCommit(data,before,member.name)
        const etag=randomUUID()
        const metadata={id,parent,name,format,etag}
        if(item.history){
          const groups=new Set(item.history.flatMap(t=>t.versions.slice(1).map(v=>v.group)))
          metadata.counts={versions:groups.size+1,checks:item.reports.length}
        }
        catalog.set(id,metadata)
        put.run(id,etag,JSON.stringify(metadata),JSON.stringify(item))
        items.push({id,etag})
      }
      ordered(catalog)
      const next=randomUUID()
      db.prepare('UPDATE spaceInfo SET revision=? WHERE id=1').run(next)
      result={revision:next,items,member:member.name}
    }else reject(400)
    db.exec('COMMIT')
    return {...result,protocol:2,space}
  }catch(e){db.exec('ROLLBACK');throw e}
}
createServer(async(req,res)=>{
  res.setHeader('Content-Type','application/json; charset=utf-8')
  res.setHeader('Cache-Control','no-store')
  try{
    if(req.method!=='POST'||req.url!=='/sync')reject(404)
    const member=members.find(m=>req.headers.authorization==='Bearer '+m.token)
    if(!member)reject(401)
    const chunks=[]
    let size=0
    for await(const chunk of req){
      size+=chunk.length
      if(size>192*1024*1024)reject(413)
      chunks.push(chunk)
    }
    const result=handle(JSON.parse(Buffer.concat(chunks).toString('utf8')),member)
    res.end(JSON.stringify(result))
  }catch(e){
    res.statusCode=e.status||400
    res.end(JSON.stringify({error:'请求失败，请检查凭据、版本或提交格式。'}))
  }
}).listen(port,'127.0.0.1',()=>console.log('枪手共享空间已启动，监听 127.0.0.1:'+port+'/sync'))
