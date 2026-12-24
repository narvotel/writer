import {el} from './tree.js'
import {textChanges} from '../compare.js'

const blocks=new Set(('article main section aside header footer div h1 h2 h3 h4 h5 h6 p pre blockquote ol ul li dl dt dd figure figcaption table thead tbody tfoot tr th td caption colgroup col hr details summary nav').split(' '))
const isBlock=n=>blocks.has(n.tag)
const unit=node=>({...node,lineUnit:true})
const lineSpan=children=>unit(el('span',{className:'diff-text-line'},children))

// Preserve the inline markup on either side of explicit breaks. Browser
// wrapping is a layout detail and never changes the number of logical lines.
function splitInline(nodes,preserve){
  const lines=[[]]
  for(const n of nodes){
    if(n.tag==='br'){lines.push([]);continue}
    if(typeof n==='string'){
      const chunks=preserve?n.split(/\r\n?|\n/):[n]
      chunks.forEach((value,i)=>{
        if(i)lines.push([])
        if(value)lines.at(-1).push(value)
      })
    }else if(n.children.length){
      const parts=splitInline(n.children,preserve)
      parts.forEach((children,i)=>{
        if(i)lines.push([])
        lines.at(-1).push(parts.length===1?n:{...n,children})
      })
    }else lines.at(-1).push(n)
  }
  return lines
}

function prepare(node){
  // A table row is atomic, so an edit spanning cells keeps a valid grid.
  if(node.tag==='tr'||node.tag==='hr')return unit(node)
  if(node.tag==='colgroup'||node.tag==='col')return node
  const preserve=node.tag==='pre'||node.props.style?.whiteSpace?.startsWith('pre')||
    /(?:^| )(word-paragraph|text-line)(?: |$)/.test(node.props.className||'')
  if(!node.children.some(isBlock)){
    const lines=splitInline(node.children,preserve)
    // Keep the list marker and the paragraph/paragraph-break container
    // outside the changed lines, including when a second line is inserted.
    const paragraph=/(?:^| )(?:word-paragraph|d-p|d-cmd)(?: |$)/.test(node.props.className||'')
    if(lines.length===1&&!paragraph&&!['p','li','pre'].includes(node.tag))return unit(node)
    return {...node,children:lines.map(lineSpan)}
  }
  return {...node,children:logicalLines(node.children,preserve)}
}

export function logicalLines(nodes,preserve=false){
  const result=[]
  let inline=[]
  function flush(){
    if(inline.length&&(preserve||inline.some(n=>typeof n!=='string'||n.trim()))){
      result.push(...splitInline(inline,preserve).map(lineSpan))
    }
    inline=[]
  }
  for(const node of nodes){
    if(isBlock(node)){flush();result.push(prepare(node))}
    else inline.push(node)
  }
  flush()
  return result
}

const withProps=(node,props)=>({...node,props:{...node.props,...props}})
function gap(node){
  const props={'aria-hidden':true,'data-line-gap':''}
  if(node.tag==='tr'){
    const colSpan=node.children.reduce((sum,cell)=>sum+(Number(cell.props?.colSpan)||1),0)
    return el('tr',props,el('td',{colSpan:Math.max(1,colSpan)}))
  }
  if(['thead','tbody','tfoot'].includes(node.tag))return el(node.tag,props,el('tr',null,el('td')))
  if(['li','dt','dd','span','p','h1','h2','h3','h4','h5','h6','pre','blockquote','div'].includes(node.tag)){
    return el(node.tag,{...props,className:node.props.className})
  }
  return el('div',props)
}

// Compare visible text across inline elements (Word runs, DITA phrases,
// links, etc.). Remember each leaf's UTF-16 offset so slicing puts highlights
// back inside the original styles without flattening or reparenting them.
function indexText(node){
  let text=''
  const starts=[]
  function read(n){
    if(typeof n==='string'){
      starts.push(text.length)
      text+=n
      return
    }
    n.children.forEach(read)
    if(isBlock(n)||n.tag==='br'||n.tag==='img')text+='\n'
  }
  read(node)
  return {text,starts}
}

function paintFragments(node,starts,runs,side){
  const ranges=[]
  let offset=0
  for(const run of runs){
    if(run.side&&run.side!==side){
      if(run.kind!=='modify')ranges.push([offset,offset])
      continue
    }
    const end=offset+run.value.length
    if(run.side)ranges.push([offset,end])
    offset=end
  }
  if(!ranges.length)return node
  let leaf=0,cursor=0
  function paint(n){
    if(typeof n!=='string')return {...n,children:n.children.flatMap(paint)}
    const start=starts[leaf++],end=start+n.length
    const parts=[]
    let at=0
    while(cursor<ranges.length&&ranges[cursor][0]<=end){
      const [from,to]=ranges[cursor]
      if(from===to){
        cursor++
        if(from<start)continue
        if(at<from-start)parts.push(n.slice(at,from-start))
        parts.push(el('span',{'data-line-anchor':'','aria-hidden':true}))
        at=from-start
        continue
      }
      if(from===end)break
      if(to<=start){cursor++;continue}
      const left=Math.max(from-start,0),right=Math.min(to-start,n.length)
      if(at<left)parts.push(n.slice(at,left))
      parts.push(el('span',{'data-line-fragment':''},n.slice(left,right)))
      at=right
      if(to>end)break
      cursor++
    }
    if(at<n.length)parts.push(n.slice(at))
    return parts
  }
  return paint(node)
}

function highlightPair(a,b,highlight){
  // Keep repeated numbers and words in different columns independent.
  const cellsOnly=row=>row.children.every(c=>c.tag==='td'||c.tag==='th')
  if(a.tag==='tr'&&b.tag==='tr'&&a.children.length===b.children.length&&cellsOnly(a)&&cellsOnly(b)){
    const cells=a.children.map((cell,i)=>highlightPair(cell,b.children[i],highlight))
    return [{...a,children:cells.map(c=>c[0])},{...b,children:cells.map(c=>c[1])}]
  }
  const old=indexText(a),next=indexText(b)
  if(old.text===next.text)return [a,b]
  const {runs}=textChanges(old.text,next.text,undefined,highlight)
  return [paintFragments(a,old.starts,runs,'old'),paintFragments(b,next.starts,runs,'new')]
}

export function lineChange(a,b,log,highlight){
  const kind=!a?'add':!b?'remove':'modify'
  const first=log.kinds.length
  function mark(node,side,id){
    return withProps(node,{'data-edit':id,'data-kind':kind,'data-side':side,'data-line-edit':highlight==='none'?'plain':'layered'})
  }
  // A wholly new/removed list, table or chapter still contributes one stop
  // per logical line. Keep a single counterpart gap for the entire subtree.
  function markBranch(node,side){
    if(node.lineUnit)return mark(node,side,log.record(kind))
    if(!node.children||node.tag==='colgroup')return node
    return {...node,children:node.children.map(n=>markBranch(n,side))}
  }
  let left,right
  if(a&&b){
    const id=log.record(kind)
    const [before,after]=highlight==='none'?[a,b]:highlightPair(a,b,highlight)
    left=mark(before,'old',id)
    right=mark(after,'new',id)
  }else{
    const node=a||b,side=a?'old':'new'
    let branch=markBranch(node,side)
    if(first===log.kinds.length)branch=mark(node,side,log.record(kind))
    if(a)left=branch
    else right=branch
  }
  const grid=['thead','tbody','tfoot'].includes(a?.tag)&&b
  const inline=grid?[right]:[left,right].filter(Boolean)
  const sync={'data-line-pair':first}
  return [[withProps(left||gap(b),sync)],[withProps(right||gap(a),sync)],inline]
}

// Matched rich-text rows may live inside different lists, tables, or even
// independent template trees. Batch DOM reads before applying height changes.
export function alignLineHeights(root,scroller){
  const pairs=new Map()
  const top=scroller.scrollTop
  for(const node of root.querySelectorAll('[data-line-pair]')){
    const key=node.dataset.linePair
    if(!pairs.has(key))pairs.set(key,[])
    pairs.get(key).push(node)
    node.style.removeProperty('--pair-height')
  }
  const sizes=[]
  for(const [a,b] of pairs.values()){
    if(!b)continue
    const left=a.getBoundingClientRect().height,right=b.getBoundingClientRect().height
    if(Math.abs(left-right)>.5)sizes.push([left<right?a:b,Math.max(left,right)])
  }
  for(const [node,height] of sizes)node.style.setProperty('--pair-height',height+'px')
  if(scroller.scrollTop!==top)scroller.scrollTop=top
}
