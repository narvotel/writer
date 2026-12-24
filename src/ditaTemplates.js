import {lstatSync,readFileSync,readdirSync,mkdirSync,writeFileSync} from 'node:fs'
import {resolve,join,extname,dirname} from 'node:path'
import {randomUUID} from 'node:crypto'
import {parse} from 'yaml'

const root=resolve('dita-templates')
const types=new Map(Object.entries({
  '.css':'text/css; charset=utf-8','.woff':'font/woff','.woff2':'font/woff2','.ttf':'font/ttf','.otf':'font/otf',
  '.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.webp':'image/webp',
  '.svg':'image/svg+xml','.avif':'image/avif','.bmp':'image/bmp','.ico':'image/x-icon'
}))

// Check each component, including junctions. No disk paths from documents are used here.
function directory(path){
  if(!lstatSync(path).isDirectory())throw Error('模板目录不能是链接或普通文件。')
}
function safeComponent(component){
  if(!component||/[\\/:*?"<>|\x00-\x1f]|[. ]$/.test(component)||component.startsWith('.')||/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(component))
    throw Error('无效的模板路径。')
}
function file(parts,limit){
  let path=root
  for(const component of parts){
    safeComponent(component)
    directory(path)
    path=join(path,component)
  }
  const stat=lstatSync(path)
  if(!stat.isFile()||stat.size>limit)throw Error('模板文件过大或不是普通文件。')
  return path
}
function check(valid,message){
  if(!valid)throw Error(message)
}
const record=obj=>obj&&typeof obj==='object'&&!Array.isArray(obj)
const string=s=>typeof s==='string'&&s.length<=1000&&!/[\x00-\x1f]/.test(s)
function fields(obj,keys){
  check(record(obj),'配置应为 JSON 对象。')
  for(const k of Object.keys(obj))check(keys.includes(k),'不支持的配置项 '+k)
}
function config(id,name){
  const paths=['json','yaml','yml'].filter(ext=>lstatSync(join(root,id,name+'.'+ext),{throwIfNoEntry:false}))
  check(paths.length<=1,name+' 只能保留一份 JSON 或 YAML 配置。')
  if(!paths.length)return
  name+='.'+paths[0]
  try{
    const path=file([id,name],256*1024)
    const text=new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(path))
    return paths[0]==='json'?JSON.parse(text):parse(text,{maxAliasCount:0,logLevel:'error'})
  }catch(e){
    throw Error(name+' 读取失败，需为 256 KB 以内的 UTF-8 配置。')
  }
}

// Only declarative settings cross the server/client boundary. Platform-specific
// configuration translators can be added here without changing the reader.
function publication(input){
  fields(input,['elements','labels','notes','figurePrefix','tablePrefix','keepContainers','outputclass'])
  const {elements={},labels={},notes={},figurePrefix='图 {n}　',tablePrefix='表 {n}　',keepContainers=false,outputclass=true}=input
  check(typeof keepContainers==='boolean'&&typeof outputclass==='boolean','keepContainers 和 outputclass 必须是布尔值。')
  check(string(figurePrefix)&&string(tablePrefix),'图表编号前缀应为文本。')
  for(const map of [labels,notes])check(record(map)&&Object.values(map).every(string),'labels 和 notes 必须是文本映射。')
  check(record(elements),'elements 应为元素名到排版规则的映射。')
  for(const [name,rule] of Object.entries(elements)){
    fields(rule,['className','tag'])
    check(!Object.hasOwn(rule,'className')||string(rule.className),'无效的元素类名 '+name)
    if(Object.hasOwn(rule,'tag')){
      check(['div','span','p','section','article','aside','strong','em','code','h1','h2','h3','h4','h5','h6'].includes(rule.tag),'不支持的 HTML 标签 '+name)
      check(!['image','linebreak','entry','stentry','row','strow','tgroup'].includes(name),'此元素只支持 className '+name)
    }
  }
  return {elements,labels,notes,figurePrefix,tablePrefix,keepContainers,outputclass}
}
function load(id,publishers){
  directory(join(root,id))
  const meta=config(id,'template')
  const settings=config(id,'publish')
  const shell=lstatSync(join(root,id,'template.html'),{throwIfNoEntry:false})
    ?new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(file([id,'template.html'],256*1024))):''
  if(shell)check(shell.split('{{content}}').length===2,'template.html 需要一个 {{content}} 正文占位符。')
  const hasCSS=lstatSync(join(root,id,'style.css'),{throwIfNoEntry:false})
  check(meta!==undefined||settings!==undefined||shell||hasCSS,'缺少 style.css、template.html 或模板配置。')
  return normalize(id,meta===undefined?{}:meta,settings===undefined?{}:settings,shell,!!hasCSS,publishers)
}
function normalize(id,meta,settings,shell,hasCSS,publishers){
  fields(meta,['name','description','mode','styles','bodyClass','articleClass'])
  const {name=id,description='',mode='extend',bodyClass='',articleClass=''}=meta
  check([name,description,bodyClass,articleClass].every(string)&&name.trim(),'模板名、说明和类名应为文本。')
  check(['extend','replace'].includes(mode),'mode 应为 extend 或 replace。')
  const files=meta.styles??(hasCSS?['style.css']:[])
  check(Array.isArray(files)&&files.length<=32,'styles 应为 CSS 文件路径数组，最多 32 个。')
  const styles=files.map(relative=>{
    check(string(relative)&&/\.css$/i.test(relative),'请填写相对 CSS 路径。')
    const parts=[id,...relative.split('/')]
    try{file(parts,16*1024*1024)}catch{throw Error('无法读取样式表 '+relative+'，请检查路径和大小。')}
    return '/api/dita-styles/'+parts.map(encodeURIComponent).join('/')
  })
  const publisher=Object.hasOwn(publishers,id)
  if(publisher)endpoint(publishers[id])
  return {id,name,description,mode,styles,bodyClass,articleClass,shell,publisher,publish:publication(settings)}
}
export function listTemplates(){
  const items=[],errors=[]
  if(!lstatSync(root,{throwIfNoEntry:false}))return {items,errors}
  directory(root)
  const publishers=readPublishers()
  for(const entry of readdirSync(root,{withFileTypes:true})){
    if(!entry.isDirectory()||entry.name.startsWith('.'))continue
    try{items.push(load(entry.name,publishers))}catch(e){errors.push(entry.name+' · '+e.message)}
  }
  return {items,errors}
}

// Import only presentation files. A fresh directory prevents overwriting any
// existing template or inheriting an existing publisher binding.
export function importTemplate({name,files}){
  check(string(name)&&Array.isArray(files)&&files.length&&files.length<=500,'请选择一个模板文件夹或 CSS 文件。')
  const entries=new Map()
  let size=0
  for(const {path,data} of files){
    check(string(path)&&typeof data==='string','文件信息不完整。')
    path.split('/').forEach(safeComponent)
    check(types.has(extname(path).toLowerCase())||/^(template\.html|(template|publish)\.(json|ya?ml))$/.test(path),'不支持导入 '+path)
    const bytes=Buffer.from(data,'base64')
    size+=bytes.length
    check(bytes.length<=16*1024*1024&&size<=20*1024*1024,'单个资源不得超过 16 MB，合计不得超过 20 MB。')
    check(!entries.has(path),'文件名重复。')
    entries.set(path,bytes)
  }
  if(![...entries.keys()].some(path=>/^template\.(json|ya?ml)$/.test(path))){
    const sheets=[...entries.keys()].filter(path=>/\.css$/i.test(path))
    const styles=sheets.includes('style.css')?['style.css']:sheets
    check(styles.length||[...entries.keys()].some(path=>/^(template\.html|publish\.(json|ya?ml))$/.test(path)),'缺少样式表或模板配置。')
    entries.set('template.json',Buffer.from(JSON.stringify({name,styles},null,2)))
  }
  mkdirSync(root,{recursive:true})
  directory(root)
  const id='import-'+randomUUID()
  const folder=join(root,id)
  mkdirSync(folder)
  for(const [path,data] of entries){
    const target=join(folder,path)
    mkdirSync(dirname(target),{recursive:true})
    writeFileSync(target,data,{flag:'wx'})
  }
  try{load(id,{})}catch(e){throw Error('已存入 '+id+'，请修正后重新加载。'+e.message)}
  return {id}
}

// Bind adapters manually outside the template directory. A copied theme alone
// cannot activate document transmission or choose a destination.
function readPublishers(){
  const path=resolve('data/dita-publishers.json')
  const stat=lstatSync(path,{throwIfNoEntry:false})
  if(!stat)return {}
  check(stat.isFile()&&stat.size<65536,'本地发布接口配置文件无效。')
  const entries=JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''))
  check(record(entries),'本地发布接口配置应为 JSON 对象。')
  return entries
}
function endpoint(value){
  check(typeof value==='string'&&/^http:\/\/127\.0\.0\.1:\d+\//.test(value),'发布接口仅允许本机 127.0.0.1 的 HTTP 端口。')
  const url=new URL(value)
  check(url.hostname==='127.0.0.1'&&url.port&&!url.username&&!url.password,'发布地址无效。')
  return url
}
export async function publishDita({id,path,format,xml},port){
  const publishers=readPublishers()
  check(typeof id==='string'&&Object.hasOwn(publishers,id),'本机未配置此发布接口。')
  const url=endpoint(publishers[id])
  check(Number(url.port)!==port&&string(path)&&string(format)&&typeof xml==='string'&&xml.length<=1000000,'发布参数无效。')
  const response=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),
    headers:{'Content-Type':'application/json','Accept':'text/html'},body:JSON.stringify({path,format,xml})})
  check(response.ok&&/^text\/html\b/i.test(response.headers.get('content-type')||''),'发布接口需返回成功状态和 text/html。')
  const chunks=[]
  let size=0
  for await(const chunk of response.body){
    size+=chunk.length
    check(size<=8*1024*1024,'发布结果超过 8 MB。')
    chunks.push(chunk)
  }
  return {html:new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))}
}
export function templateAsset(url){
  try{
    const parts=url.split('?')[0].slice('/api/dita-styles/'.length).split('/').map(decodeURIComponent)
    const type=types.get(extname(parts.at(-1)).toLowerCase())
    if(!type||parts.length<2)return
    return {type,data:readFileSync(file(parts,16*1024*1024))}
  }catch{return}
}
