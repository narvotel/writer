import {zipSync,unzipSync,strToU8} from 'fflate'
import {base64,readWord} from './layout/word'
import {isDita,parseDita,plainDita} from './dita'
import {projectPath,readXml,MAX_ENTRIES,MAX_PROJECT} from './project'

const wordNS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const packageNS = 'http://schemas.openxmlformats.org/package/2006'
const relNS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument'
const xml = s => strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+s)

export async function fileItem(file) {
  const format=file.name.split('.').pop().toLowerCase()
  if (!isDita(format)&&!['md','txt','docx','markdown'].includes(format)) throw Error('请选用 TXT、Markdown、DOCX 或 DITA XML。包含图片的项目请按文件夹或 ZIP 导入。')
  if (file.size>20000000) throw Error('文件超过 20 MB。')
  const bytes = new Uint8Array(await file.arrayBuffer())
  let content
  if(isDita(format)){
    content=readXml(bytes)
    if(content.length<=1000000) parseDita(content,format)
  }else if (format==='docx') content=readWord(bytes).content
  else {
    try { content=new TextDecoder('utf-8',{fatal:true}).decode(bytes) }
    catch { content=new TextDecoder('gb18030',{fatal:true}).decode(bytes) }
  }
  if (content.length>1000000) throw Error('正文超过 100 万字符。')
  return {title:file.name.replace(/\.[^.]+$/,'')||file.name,format:format==='markdown'?'md':format,content,
    wordOriginal:format==='docx'?base64(bytes):undefined}
}

const escapeXml = s => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')

function wordFile(content) {
  const paragraphs=content.split('\n').map(line=>{
    const match=line.match(/^(#{1,6})\s+(.*)$/)
    const size=match ? (match[1].length===1?36:28) : 22
    const runProps='<w:rPr>'+(match?'<w:b/>':'')+'<w:sz w:val="'+size+'"/></w:rPr>'
    const str=escapeXml(match?match[2]:line).replaceAll('\t','</w:t><w:tab/><w:t xml:space="preserve">')
    return '<w:p><w:r>'+runProps+'<w:t xml:space="preserve">'+str+'</w:t></w:r></w:p>'
  }).join('')
  return zipSync({
    '[Content_Types].xml':xml(`<Types xmlns="${packageNS}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`),
    '_rels/.rels':xml(`<Relationships xmlns="${packageNS}/relationships"><Relationship Id="rId1" Type="${relNS}" Target="word/document.xml"/></Relationships>`),
    'word/document.xml':xml(`<w:document xmlns:w="${wordNS}"><w:body>${paragraphs}</w:body></w:document>`)
  })
}

export function download(name, data) {
  const link=document.createElement('a')
  link.download=name.replace(/[\\/:*?"<>|]/g,'_')
  link.href=URL.createObjectURL(new Blob([data]))
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),30000)
}
export function exportVersion(doc,version,format) {
  const data = format==='docx' ? wordFile(version.content) : format==='json' ? JSON.stringify(doc,(k,v)=>doc.book&&k==='parts'?undefined:v,2) :
    format==='txt'&&isDita(doc.format)&&!doc.book?plainDita(parseDita(version.content).root):version.content
  const filename=isDita(format)?doc.path?.split('/').pop()||doc.title+'.'+format:doc.title+(format==='json'?'_全部历史':'_'+version.label)+'.'+format
  download(filename,data)
}

export async function packageFiles(files,folder,append=false) {
  if(files.length>MAX_ENTRIES||files.reduce((n,f)=>n+f.size,0)>MAX_PROJECT)
    throw Error('项目最多 5000 个文件，合计不超过 128 MB。')
  if(!folder&&(!append||files.length===1&&/\.zip$/i.test(files[0].name))) return {name:files[0].name.slice(0,-4)||'DITA',bytes:files[0]}
  const entries=Object.create(null)
  for(const file of files){
    const path=projectPath(folder?file.webkitRelativePath.split('/').slice(append?0:1).join('/'):file.name)
    if(Object.hasOwn(entries,path))throw Error('有同名文件 '+path)
    entries[path]=new Uint8Array(await file.arrayBuffer())
  }
  return {name:files[0].webkitRelativePath?.split('/')[0]||'DITA',bytes:zipSync(entries,{level:1})}
}

export async function exportProject(doc,version){
  const params=new URLSearchParams({project:doc.id,version:version.num})
  const response=await fetch('/api/project?'+params)
  if(!response.ok) throw Error((await response.json()).error)
  download(doc.title+'_'+version.label+'.zip',await response.blob())
}

export async function exportFolder(node,name){
  const entries=Object.create(null)
  const clean=value=>value.replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').replace(/[. ]+$/,'')||'_'
  async function read(url){
    const result=await fetch(url)
    if(!result.ok)throw Error('无法获取导出文件，请刷新后重试。')
    return new Uint8Array(await result.arrayBuffer())
  }
  async function pack(folder,base){
    entries[base+'/']=new Uint8Array()
    // Project paths and opaque resources are supplied together by the server.
    if(folder.project){
      const zip=await read('/api/project?project='+encodeURIComponent(folder.project))
      const prefix=folder.path?folder.path+'/':''
      for(const [key,bytes] of Object.entries(unzipSync(zip))){
        if(key.startsWith(prefix)&&key!==prefix)entries[base+'/'+key.slice(prefix.length)]=bytes
      }
      return
    }
    const used=new Set()
    for(const child of folder.children){
      const file=child.project?null:child.doc
      const stem=clean(child.name),ext=file?'.'+file.format:''
      let i=1,key=stem+ext
      while(used.has(key.toLowerCase()))key=stem+' ('+(++i)+')'+ext
      used.add(key.toLowerCase())
      const path=base+'/'+key
      if(!file){await pack(child,path);continue}
      const version=file.versions.at(-1)
      if(file.format!=='docx')entries[path]=strToU8(version.content)
      else if(file.hasWordSource&&version.num===1){
        const original=await read('/api/word-source?id='+encodeURIComponent(file.id))
        entries[path]=readWord(original).content.replace(/\r\n?/g,'\n')===version.content?original:wordFile(version.content)
      }else entries[path]=wordFile(version.content)
    }
  }
  await pack(node,clean(name))
  download(clean(name)+'.zip',zipSync(entries,{level:4}))
}
