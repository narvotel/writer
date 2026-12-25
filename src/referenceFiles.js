import {unzipSync,strFromU8} from 'fflate'
import {isDita,parseDita,plainDita} from './dita'
import {bookPlan,bookText} from './book'
import {unpack} from './unpack'
import {readXml,resolveRef,MAX_PROJECT} from './project'
import {base64,readWord} from './layout/word'
import {MAX_REFERENCE_TEXT,MAX_IMAGE_BYTES} from './references.js'

export const acceptReferences='.txt,.md,.markdown,.csv,.tsv,.docx,.pdf,.xlsx,.dita,.dita2,.ditamap,.xml,.zip,.png,.jpg,.jpeg,.webp'
const pictures={png:'png',jpg:'jpeg',jpeg:'jpeg',webp:'webp'}
const tooLong=()=>Error('文字超过 12 万字符，请粘贴所需段落。')

function documentText(content,format){
  if(!isDita(format))return content
  const {root,kind,refs}=parseDita(content,format)
  if(kind==='map'&&refs.some(r=>r.key==='href'))throw Error('地图不含章节正文，请添加整个 DITA 项目 ZIP 或从文档库选择。')
  return plainDita(root)
}

export function libraryReference(doc,version){
  const text=doc.book?version.content:documentText(version.content,doc.format)
  return {name:doc.title+' · '+version.label,text,docId:doc.id,num:version.num}
}

function projectText(bytes){
  const parts=[]
  for(const {path,bytes:data} of unpack(bytes)){
    const format=path.split('.').pop().toLowerCase()
    if(!isDita(format))continue
    try{
      const content=readXml(data)
      const {kind}=parseDita(content,format)
      parts.push({path,format,content,ditaKind:kind})
    }catch(e){
      if(format==='xml'&&e.message.startsWith('未识别的 DITA 根元素'))continue
      throw Error(path+' · '+e.message)
    }
  }
  if(!parts.length)throw Error('ZIP 内未找到 DITA 项目。')
  const plan=bookPlan(parts)
  if(plan.some(p=>p.warning))throw Error('DITA 地图中存在未解析的章节，请检查项目完整性。')
  if(plan.reduce((n,p)=>n+(p.part?.content.length||0),0)>MAX_PROJECT)throw tooLong()
  return bookText(parts)
}

async function pdfText(bytes){
  const modulePath='/pdf.mjs'
  const pdf=await import(modulePath)
  pdf.GlobalWorkerOptions.workerSrc='/pdf.worker.mjs'
  const task=pdf.getDocument({data:bytes,isEvalSupported:false,cMapUrl:'/cmaps/',cMapPacked:true})
  try{
    const doc=await task.promise
    let result='',empty=0
    for(let n=1;n<=doc.numPages;n++){
      const page=await doc.getPage(n)
      const {items}=await page.getTextContent()
      const text=items.map(item=>(item.str||'')+(item.hasEOL?'\n':'')).join('').trim()
      page.cleanup()
      if(!text){empty++;continue}
      result+='【第 '+n+' 页】\n'+text+'\n\n'
      if(result.length>MAX_REFERENCE_TEXT)throw tooLong()
    }
    if(!result)throw Error('没有提取到文字。扫描件请改用截图。')
    return {text:result.trim(),note:empty?empty+' 页未提取到文字，请核对预览。':''}
  }catch(e){
    if(e.name==='PasswordException')throw Error('请先解除 PDF 密码保护。')
    throw e
  }finally{await task.destroy()}
}

// Read displayed sheets as cell coordinates and stored values. Do not execute
// formulas, resolve external links or expand sparse worksheets into grids.
function spreadsheetText(bytes){
  let expanded=0
  const files=unzipSync(bytes,{filter:f=>{
    if(!/^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(f.name))return false
    expanded+=f.compression===0?f.size:f.originalSize
    if(expanded>24000000)throw Error('工作簿解压后过大，请另存所需工作表为 CSV。')
    return true
  }})
  const all=(node,name)=>Array.from(node.getElementsByTagNameNS('*',name))
  function xml(path){
    if(!files[path])throw Error('缺少工作表数据，请另存为 CSV。')
    const source=strFromU8(files[path])
    if(/<!DOCTYPE/i.test(source))throw Error('工作表不能包含 DTD。')
    const doc=new DOMParser().parseFromString(source,'application/xml')
    if(all(doc,'parsererror').length)throw Error('工作表格式无效。')
    return doc
  }
  const strings=node=>all(node,'t').map(t=>t.textContent).join('')
  const shared=files['xl/sharedStrings.xml']?all(xml('xl/sharedStrings.xml'),'si').map(strings):[]
  const links=new Map(all(xml('xl/_rels/workbook.xml.rels'),'Relationship').map(r=>[r.getAttribute('Id'),r.getAttribute('Target')]))
  let text='',missing=0
  for(const sheet of all(xml('xl/workbook.xml'),'sheet')){
    if((sheet.getAttribute('state')||'visible')!=='visible')continue
    const target=links.get(sheet.getAttribute('r:id'))
    const path=target?.startsWith('/xl/')?target.slice(1):resolveRef('xl/workbook.xml',target)
    if(!path?.startsWith('xl/worksheets/'))continue
    const doc=xml(path)
    const hidden=node=>['true','1'].includes(node.getAttribute('hidden'))
    const hiddenCols=all(doc,'col').filter(hidden).map(c=>[Number(c.getAttribute('min')),Number(c.getAttribute('max'))])
    let heading='【'+sheet.getAttribute('name')+'】\n'
    for(const row of all(doc,'row')){
      if(hidden(row))continue
      const cells=[]
      for(const cell of all(row,'c')){
        const address=cell.getAttribute('r')||''
        const col=Array.from(address.replace(/\d/g,'')).reduce((n,c)=>n*26+c.charCodeAt(0)-64,0)
        if(hiddenCols.some(([lo,hi])=>col>=lo&&col<=hi))continue
        const type=cell.getAttribute('t'),value=all(cell,'v')[0]?.textContent
        if(value==null&&all(cell,'f').length)missing++
        const content=type==='s'?shared[value]:type==='inlineStr'?strings(cell):type==='b'?(value==='1'?'TRUE':'FALSE'):value
        if(content)cells.push(address+'='+content)
      }
      if(cells.length){
        text+=heading+cells.join('\t')+'\n'
        heading=''
        if(text.length>MAX_REFERENCE_TEXT)throw tooLong()
      }
    }
  }
  return {text,note:'读取可见单元格的原始值，日期和百分比可能显示为数字。'+(missing?'已略过 '+missing+' 个无缓存值的公式。':'')}
}

export async function fileReference(file){
  const name=file.name,format=name.split('.').pop().toLowerCase()
  if(!acceptReferences.split(',').includes('.'+format))throw Error('暂不支持该格式，请粘贴文字或截图。')
  if(file.size>(format==='zip'?MAX_PROJECT:20000000))throw Error('文件过大，单个文件限 20 MB，DITA 项目 ZIP 限 128 MB。')
  if(pictures[format]&&file.size>MAX_IMAGE_BYTES)throw Error('图片合计不能超过 10 MB。')
  const bytes=new Uint8Array(await file.arrayBuffer())
  if(pictures[format])return {name,image:'data:image/'+pictures[format]+';base64,'+base64(bytes)}
  if(format==='pdf')return {name,...await pdfText(bytes)}
  if(format==='xlsx')return {name,...spreadsheetText(bytes)}
  if(format==='docx')return {name,text:readWord(bytes).content}
  if(format==='zip')return {name,text:projectText(bytes)}
  if(isDita(format))return {name,text:documentText(readXml(bytes),format)}
  let text
  try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes)}
  catch{text=new TextDecoder('gb18030',{fatal:true}).decode(bytes)}
  return {name,text}
}
