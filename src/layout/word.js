import {unzipSync,strFromU8} from 'fflate'
import {diffChars} from 'diff'
import {compare} from '../compare'
import {resolveRef} from '../project'
import {el,alignment,cellSpan,tableWrap,webLink} from './tree'

const kids=(element,name)=>Array.from(element?.children||[]).filter(n=>!name||n.localName===name)
const first=(element,name)=>kids(element,name)[0]
const all=(element,name)=>Array.from(element?.getElementsByTagNameNS('*',name)||[])
const attr=(node,name='val')=>node?.getAttribute('w:'+name)??node?.getAttribute(name)
const val=(node,tag)=>attr(first(node,tag))
const color=value=>/^[0-9a-f]{6}$/i.test(value)?'#'+value:undefined
const pt=n=>Math.max(-500,Math.min(Number(n)/20,1500))+'pt'
const compact=style=>Object.fromEntries(Object.entries(style).filter(([,v])=>v!=null))

export function base64(bytes){
  let output=''
  for(let i=0;i<bytes.length;i+=16384)output+=String.fromCharCode(...bytes.subarray(i,i+16384))
  return btoa(output)
}

function runStyle(r){
  const font=first(r,'rFonts')
  const family=attr(font,'eastAsia')||attr(font,'ascii')
  const flag=(name,on,off)=>first(r,name)?(['false','0','none','off'].includes(val(r,name))?off:on):undefined
  const size=Number(val(r,'sz'))
  const vert=val(r,'vertAlign')
  const highlight=val(r,'highlight')
  return compact({
    fontFamily:family&&/^[\w \u3400-\u9fff-]+$/.test(family)?'"'+family+'"':undefined,
    fontSize:size>0&&size<=300?size/2+'pt':undefined,
    fontWeight:flag('b','bold','normal'),fontStyle:flag('i','italic','normal'),
    color:color(val(r,'color')),backgroundColor:color(attr(first(r,'shd'),'fill'))||(/^[a-z]+$/i.test(highlight||'')?highlight:undefined),
    textDecoration:flag('strike','line-through','none')||flag('u','underline','none'),
    verticalAlign:vert==='superscript'?'super':vert==='subscript'?'sub':undefined
  })
}
function paragraphStyle(p){
  const ind=first(p,'ind'),space=first(p,'spacing')
  const align=val(p,'jc'),line=attr(space,'line')
  const left=attr(ind,'start')||attr(ind,'left')
  return compact({
    textAlign:align==='both'?'justify':alignment(align),
    marginTop:attr(space,'before')?pt(attr(space,'before')):undefined,
    marginBottom:attr(space,'after')?pt(attr(space,'after')):undefined,
    marginLeft:left?pt(left):undefined,marginRight:attr(ind,'right')?pt(attr(ind,'right')):undefined,
    textIndent:attr(ind,'firstLine')?pt(attr(ind,'firstLine')):attr(ind,'hanging')?pt(-attr(ind,'hanging')):undefined,
    lineHeight:line?(['exact','atLeast'].includes(attr(space,'lineRule'))?pt(line):Number(line)/240):undefined
  })
}

function numberer(xml){
  const formats=new Map(all(xml,'abstractNum').map(n=>[attr(n,'abstractNumId'),kids(n,'lvl')]))
  const lists=new Map(all(xml,'num').map(n=>[attr(n,'numId'),formats.get(val(n,'abstractNumId'))]))
  const counts=new Map()
  return props=>{
    const id=val(props,'numId'),depth=Number(val(props,'ilvl')||0)
    if(!id||id==='0'||!Number.isInteger(depth)||depth<0||depth>8)return
    const level=lists.get(id)?.[depth]
    const stack=counts.get(id)||[]
    stack.length=depth+1
    stack[depth]=stack[depth]==null?Number(val(level,'start')??1):stack[depth]+1
    counts.set(id,stack)
    const fmt=val(level,'numFmt')
    const pattern=val(level,'lvlText')||'%'+(depth+1)+'.'
    const marker=fmt==='bullet'?'•':pattern.replace(/%(\d)/g,(_,n)=>{
      const number=stack[n-1]??1
      if(fmt==='lowerLetter'||fmt==='upperLetter')return String.fromCharCode((fmt==='lowerLetter'?97:65)+(number-1)%26)
      return number
    })
    return {marker,depth}
  }
}

// Keep the source XML and media separate from editable text. Only embedded images
// with a supported raster format become browser image sources.
export function readWord(bytes){
  let size=0
  const files=unzipSync(bytes,{filter:f=>{
    if(!/^word\/(?:(?:document|styles|numbering)\.xml|_rels\/document\.xml\.rels|media\/[^/]+\.(?:png|jpe?g|gif|webp|bmp))$/i.test(f.name))return false
    size+=Math.max(f.size,f.originalSize)
    if(size>96000000)throw Error('Word 展开后内容超过 96 MB。')
    return true
  }})
  function xml(path){
    const file=files['word/'+path]
    if(!file)return
    const value=new DOMParser().parseFromString(strFromU8(file),'application/xml')
    if(value.querySelector('parsererror'))throw Error('无法解析 Word 文件中的 '+path)
    return value
  }
  const body=all(xml('document.xml'),'body')[0]
  if(!body)throw Error('无法读取 Word 正文，请确认文件未加密。')
  const styles=xml('styles.xml')
  const defs=new Map(all(styles,'style').map(s=>[attr(s,'styleId'),s]))
  const basic=runStyle(all(styles,'rPrDefault')[0]?.firstElementChild)
  const marker=numberer(xml('numbering.xml'))
  const links=new Map(all(xml('_rels/document.xml.rels'),'Relationship').map(r=>[attr(r,'Id'),attr(r,'Target')]))
  const images=new Map()
  const paragraphs=[]
  function picture(drawing){
    const rel=all(drawing,'blip')[0]?.getAttribute('r:embed')
    const path=resolveRef('word/document.xml',links.get(rel))
    const alt=attr(all(drawing,'docPr')[0],'descr')||'Word 插图'
    if(!files[path]||!path.startsWith('word/media/'))return el('span',{className:'unresolved'},alt)
    if(!images.has(path))images.set(path,'data:image/'+path.split('.').pop().toLowerCase().replace(/^jpg$/,'jpeg')+';base64,'+base64(files[path]))
    const width=Number(attr(all(drawing,'extent')[0],'cx'))/9525
    return el('img',{src:images.get(path),alt,style:{width:width>0?width+'px':undefined}})
  }
  function paragraph(p){
    const props=first(p,'pPr'),id=val(props,'pStyle')
    const chain=[]
    let style=defs.get(id||'Normal')
    while(style&&!chain.includes(style)&&chain.length<20){chain.unshift(style);style=defs.get(val(style,'basedOn'))}
    const inherited=chain.map(s=>first(s,'pPr')).concat(props)
    const name=val(defs.get(id),'name')||id
    const heading=/^(?:heading|标题)\s*([1-6])$/i.exec(name)?.[1]||(/^(?:title|标题)$/i.test(name)?1:0)
    const number=marker(inherited.map(s=>first(s,'numPr')).filter(Boolean).at(-1))
    const pStyle=Object.assign({},basic,...chain.map(s=>runStyle(first(s,'rPr'))),...inherited.map(paragraphStyle))
    const runs=[]
    function walk(parent,href){
      for(const node of kids(parent)){
        if(node.localName==='r'){
          const r=first(node,'rPr')
          const style={...runStyle(first(defs.get(val(r,'rStyle')),'rPr')),...runStyle(r)}
          for(const part of kids(node)){
            const type=part.localName
            if(type==='drawing')runs.push({image:picture(part)})
            if(['t','tab','br','cr','noBreakHyphen'].includes(type)){
              const text=type==='t'?part.textContent:type==='tab'?'\t':type==='noBreakHyphen'?'‑':'\u2028'
              runs.push({text,style,href})
            }
          }
        }else if(node.localName==='hyperlink')walk(node,links.get(node.getAttribute('r:id')))
        else if(['ins','sdt','sdtContent','smartTag','moveTo'].includes(node.localName))walk(node,href)
      }
    }
    walk(p)
    const line=runs.map(r=>r.text||'').join('')
    const item={index:paragraphs.length,number,pStyle,runs,line,source:(heading?'#'.repeat(+heading)+' ':'')+line}
    paragraphs.push(item)
    return {paragraph:item}
  }
  function table(tbl){
    const grid=kids(first(tbl,'tblGrid'),'gridCol').map(n=>Number(attr(n,'w'))||0)
    const total=grid.reduce((s,v)=>s+v,0)
    const open=new Map()
    const rows=kids(tbl,'tr').map(tr=>{
      const cells=[]
      const header=!!first(first(tr,'trPr'),'tblHeader')
      let x=0
      for(const tc of kids(tr,'tc')){
        const props=first(tc,'tcPr')
        const merge=first(props,'vMerge')
        const colSpan=cellSpan(val(props,'gridSpan'))
        const contents=blocks(tc)
        if(merge&&attr(merge)!=='restart'&&open.has(x)){
          const above=open.get(x)
          above.rowSpan++
          above.contents.push(...contents.filter(c=>!c.paragraph||c.paragraph.line||c.paragraph.runs.some(r=>r.image)))
        }else{
          const cell={contents,colSpan,rowSpan:1,style:compact({backgroundColor:color(attr(first(props,'shd'),'fill')),verticalAlign:val(props,'vAlign')==='center'?'middle':undefined})}
          if(merge)open.set(x,cell)
          else open.delete(x)
          cells.push(cell)
        }
        x+=colSpan
      }
      return {cells,header}
    })
    return {rows,widths:total?grid.map(n=>100*n/total+'%'):[]}
  }
  function blocks(container){
    return kids(container).flatMap(n=>{
      if(n.localName==='p')return [paragraph(n)]
      if(n.localName==='tbl')return [table(n)]
      if(['sdt','sdtContent','ins','customXml'].includes(n.localName))return blocks(n)
      return []
    })
  }
  const layout=blocks(body)
  if(!paragraphs.length)throw Error('Word 文档中没有可显示的段落。')
  return {layout,paragraphs,content:paragraphs.map(p=>p.source).join('\n')}
}

// Project edits onto the original run boundaries. Unchanged characters keep their style.
function styledRuns(p,text){
  const chunks=diffChars(p.line,text,{maxEditLength:1200})||[{removed:true,value:p.line},{added:true,value:text}]
  const nodes=[]
  let index=0,offset=0,previous
  function images(){
    while(index<p.runs.length&&!p.runs[index].text){
      if(p.runs[index].image)nodes.push(p.runs[index].image)
      index++
    }
  }
  function push(run,value){
    if(!value)return
    nodes.push(run?.href?el('a',{...webLink(run.href),style:run.style},value):el('span',{style:run?.style},value))
  }
  for(const chunk of chunks){
    images()
    if(chunk.added){push(previous||p.runs[index],chunk.value);continue}
    let rest=chunk.value.length
    while(rest>0&&index<p.runs.length){
      images()
      const run=p.runs[index]
      if(!run)break
      const size=Math.min(rest,run.text.length-offset)
      if(!chunk.removed)push(run,run.text.slice(offset,offset+size))
      previous=run
      rest-=size
      offset+=size
      if(offset===run.text.length){index++;offset=0}
    }
  }
  images()
  return nodes
}

export function wordLayout(content,template){
  const lines=Array.from(template.paragraphs,()=>[])
  let current=0
  if(template.content===content){
    template.paragraphs.forEach(p=>lines[p.index].push({line:p.source}))
  }else for(const row of compare(template.content,content).rows){
    if(row.left!=null)current=row.left
    if(row.next!=null)lines[Math.max(current-1,0)].push({line:row.next,extra:!row.left})
  }
  function render(blocks){
    return blocks.flatMap(b=>{
      if(b.paragraph){
        const p=b.paragraph
        return lines[p.index].map(({line,extra})=>{
          const title=line.match(/^(#{1,6}) (.*)$/s)
          const value=title?title[2]:line
          const num=!extra&&p.number
          const style=extra?{}:{...p.pStyle}
          if(num&&!style.marginLeft)style.marginLeft=(num.depth+1)*1.5+'em'
          return el(title?'h'+title[1].length:'div',{className:'word-paragraph',style},
            num?el('span',{className:'word-marker'},num.marker+' '):null,extra?value:styledRuns(p,value))
        })
      }
      const cols=b.widths.map(width=>el('col',{style:{width}}))
      const rows=b.rows.map(row=>el('tr',null,row.cells.map(({contents,...props})=>
        el(row.header?'th':'td',props,render(contents)))))
      return [tableWrap(el('table',null,cols.length?el('colgroup',null,cols):null,el('tbody',null,rows)))]
    })
  }
  return render(template.layout)
}
