import {changeLog,textChanges} from '../compare.js'
import {el} from './tree.js'
import {logicalLines,lineChange} from './lineDiff.js'

import {align,foldUnchanged} from '../diffAlignment.js'

function mark(node,kind,index,side){
  const props={'data-edit':index,'data-kind':kind,'data-side':side}
  if(typeof node==='string')return el(side==='old'?'del':'ins',props,node||'↵')
  return {...node,props:{...node.props,...props}}
}

export function compareLayout(before,after,{byLine=true,only=false,highlight='word',fold}={}){
  if(byLine){
    before=logicalLines(before)
    after=logicalLines(after)
  }
  const log=changeLog()
  let container=0
  function siblings(leftNodes,rightNodes,nested=false,canFold=true){
    const group=container++
    const rows=match(leftNodes,rightNodes).map(([i,j])=>{
      const first=log.kinds.length
      const [left,right,inline]=pair(leftNodes[i],rightNodes[j],nested)
      const last=log.kinds.length
      return {left,right,inline,first,last,changed:first!==last}
    })
    if(!canFold||only)return rows
    return foldUnchanged(rows,fold,group,(count,onClick)=>{
      const button=el('button',{type:'button',className:'diff-fold',onClick},'展开 '+count+' 个未改动的段落或区块')
      return {left:[button],right:[button],inline:[button],first:-1,last:-1,changed:false}
    })
  }
  const cache=new WeakMap()
  // Intern shallow signatures. Descendants are represented by their integer identities.
  const identities=new Map()
  const propsOf=n=>JSON.stringify(n.props,(key,v)=>typeof v==='function'?undefined:v)
  const visible=n=>typeof n==='string'?n:n.children.map(visible).join('')
  const match=(a,b)=>align(a.map(key),b.map(key),i=>visible(a[i]),i=>visible(b[i]),1000)
  function key(n){
    if(typeof n==='string')return n
    if(cache.has(n))return cache.get(n)
    const hash=JSON.stringify([n.tag,propsOf(n),n.children.map(key)])
    if(!identities.has(hash))identities.set(hash,identities.size+1)
    cache.set(n,identities.get(hash))
    return cache.get(n)
  }
  function pair(a,b,nested=false){
    if(byLine&&['colgroup','col'].includes((a||b)?.tag)){
      return [a?[a]:[],b?[b]:[],b?[b]:[]]
    }
    if(a!=null&&b!=null&&key(a)===key(b)){
      log.separate()
      if(byLine&&only&&nested&&!['thead','tr'].includes(a.tag))return [[],[],[]]
      return [[a],[b],[b]]
    }
    if(byLine&&(!a||!b||a.lineUnit||b.lineUnit||a.tag!==b.tag||propsOf(a)!==propsOf(b))){
      return lineChange(a,b,log,highlight)
    }
    if(typeof a==='string'&&typeof b==='string'){
      const {runs}=textChanges(a,b,log)
      const marked=runs.map(r=>r.kind?mark(r.value,r.kind,r.id,r.side):r.value)
      return [marked.filter((_,i)=>runs[i].side!=='new'),marked.filter((_,i)=>runs[i].side!=='old'),marked]
    }
    if(a?.tag&&a.tag===b?.tag&&propsOf(a)===propsOf(b)){
      const canFold=['article','main','section','div','aside','blockquote'].includes(a.tag)
      const rows=siblings(a.children,b.children,true,canFold)
      return ['left','right','inline'].map(side=>[{...(side==='left'?a:b),children:rows.flatMap(row=>row[side])}])
    }
    const kind=a==null?'add':b==null?'remove':'modify'
    const id=log.record(kind)
    const left=a==null?[]:[mark(a,kind,id,'old')]
    const right=b==null?[]:[mark(b,kind,id,'new')]
    // Keep the new table grid valid if a cell or column definition changed.
    const grid=a?.tag&&['td','th','col','colgroup','thead','tbody'].includes(a.tag)&&b?.tag
    return [left,right,grid?right:[...left,...right]]
  }
  const rows=siblings(before,after)
  return {rows,count:log.kinds.length,kinds:log.kinds,edits:log.counts,blocks:log.blocks}
}
