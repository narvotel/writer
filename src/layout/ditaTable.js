import {el,tableWrap,alignment,cellSpan,length} from './tree'

const parts=(node,...types)=>node.children.filter(child=>types.includes(child.name))
function columns(widths){
  if(!widths.length)return null
  const star=width=>/^(?:\d*\.?\d+)?\*$/.test(width)?parseFloat(width)||1:0
  const total=widths.reduce((n,w)=>n+star(w),0)
  return el('colgroup',null,widths.map(w=>el('col',{style:{width:star(w)?100*star(w)/total+'%':length(w)}})))
}
function grid(group,parent,render,decorate){
  const specs=parts(group,'colspec')
  const names=new Map(),specsByIndex=[]
  let pos=0
  for(const spec of specs){
    const a=spec.attrs
    pos=a.colnum?cellSpan(a.colnum)-1:pos
    if(a.colname) names.set(a.colname,pos)
    specsByIndex[pos++]=a
  }
  const widths=specs.length?Array.from(specsByIndex,s=>s?.colwidth||'*'):
    group.attrs.relcolwidth?.trim().split(/\s+/)||[]
  const spans=new Map(parts(group,'spanspec').map(n=>[n.attrs.spanname,n.attrs]))
  const header=parts(group,'thead').flatMap(n=>parts(n,'row')).concat(parts(group,'sthead','prophead','chhead'))
  const body=parts(group,'tbody').flatMap(n=>parts(n,'row')).concat(parts(group,'row','strow','property','chrow'))
  const keyCol=Number(group.attrs.keycol)||(parent.attrs.rowheader==='firstcol'||group.name==='choicetable'?1:0)
  function rows(list,head){
    const busy=[]
    return list.map((row,y)=>{
      let x=0
      const cells=[]
      for(const cell of parts(row,'entry','stentry','proptypehd','propvaluehd','propdeschd','proptype','propvalue','propdesc','choptionhd','chdeschd','choption','chdesc')){
        const a={...spans.get(cell.attrs.spanname),...cell.attrs}
        const start=names.get(a.namest||a.colname)
        while(busy[x]>y||x<start){
          if(!(busy[x]>y))cells.push(el(head?'th':'td'))
          x++
        }
        const width=names.has(a.nameend)?cellSpan(names.get(a.nameend)-x+1):cellSpan(a.colspan)
        const height=Math.min(list.length-y,cellSpan(a.rowspan??(Number(a.morerows)+1)))
        const scope=a.scope||(head?'col':x+1===keyCol?'row':undefined)
        const align=alignment(a.align||specsByIndex[x]?.align||group.attrs.align)
        const valign=a.valign||row.attrs.valign
        const style={textAlign:align,verticalAlign:['top','middle','bottom'].includes(valign)?valign:undefined}
        if((a.colsep??specsByIndex[x]?.colsep??group.attrs.colsep??parent.attrs.colsep)==='0')style.borderRightStyle='hidden'
        if((a.rowsep??row.attrs.rowsep??group.attrs.rowsep??parent.attrs.rowsep)==='0')style.borderBottomStyle='hidden'
        cells.push(decorate(cell,el(scope?'th':'td',{scope,colSpan:width,rowSpan:height,style},render(cell))))
        for(let i=0;i<width;i++)busy[x++]=y+height
      }
      return decorate(row,el('tr',null,cells))
    })
  }
  return tableWrap(el('table',{className:parent.attrs.frame==='none'?'no-frame':undefined},
    columns(widths),header.length?el('thead',null,rows(header,true)):null,el('tbody',null,rows(body,false))))
}
export function ditaTable(node,render,prefix,decorate){
  const groups=parts(node,'tgroup')
  const title=parts(node,'title')[0]
  return el('div',{className:'publication-table'},
    title&&el('div',{className:'caption'},prefix,render(title)),
    ...parts(node,'desc').map(d=>el('div',{className:'description'},render(d))),
    ...(groups.length?groups:[node]).map(group=>grid(group,node,render,decorate)))
}
