import { diffArrays } from 'diff'
import {align} from './diffAlignment.js'

export function changeLog(){
  const kinds=[],blocks=[]
  let boundary=true
  const counts={modify:0,add:0,remove:0}
  function record(kind){
    if(boundary)blocks.push(kinds.length)
    boundary=false
    counts[kind]++
    return kinds.push(kind)-1
  }
  return {kinds,counts,record,blocks,separate:()=>{boundary=true}}
}

const graphemes=Intl.Segmenter&&new Intl.Segmenter('zh',{granularity:'grapheme'})
function characters(value){
  return graphemes?Array.from(graphemes.segment(value),s=>s.segment):Array.from(value)
}

// One uninterrupted edit in the same position gets one ID. A replacement
// has two faces, even if the diff library emits the insertion first.
export function textChanges(old,next,log,highlight='word'){
  if(old===next)return {runs:[{value:old}]}
  const runs=[]
  function edit(before,after){
    const kind=before==null?'add':after==null?'remove':'modify'
    // In line mode fragments are just paint. Only the parent row is navigable.
    const id=log?.record(kind)
    if(before!=null)runs.push({value:before,kind,id,side:'old'})
    if(after!=null)runs.push({value:after,kind,id,side:'new'})
  }
  if(!old||!next){
    // Preserve a whole blank line, but changing the text of an existing
    // blank line only inserts or removes the text itself.
    if(old==null||next==null)edit(old,next)
    else edit(old||null,next||null)
    return {runs}
  }
  // Keep numbers and Latin words intact. For example, 24 → 48 is a single
  // replacement even though the digit 4 occurs in both strings.
  const tokens=value=>highlight==='character'?characters(value):
    value.match(/\p{N}+(?:[.,]\p{N}+)*|\p{Script=Latin}+|./gsu)
  const parts=diffArrays(tokens(old),tokens(next),{maxEditLength:1200})
  if(!parts){
    edit(old,next)
    return {runs,coarse:true}
  }
  for(let i=0;i<parts.length;){
    if(!parts[i].added&&!parts[i].removed){
      runs.push({value:parts[i++].value.join('')})
      continue
    }
    let removed='',added=''
    while(i<parts.length&&(parts[i].added||parts[i].removed)){
      const part=parts[i++]
      if(part.added)added+=part.value.join('')
      else removed+=part.value.join('')
    }
    edit(removed||null,added||null)
  }
  return {runs}
}

// Align complete paragraphs first. Only run the finer diff inside changed rows.
export function compare(before, after, granularity='detail', highlight='word') {
  // XML snapshots retain their original line endings on disk.
  before=before.replace(/\r\n?/g,'\n')
  after=after.replace(/\r\n?/g,'\n')
  const a = before === '' ? [] : before.split('\n')
  const b = after === '' ? [] : after.split('\n')
  const rows = []
  const log=changeLog()
  const stats = { plus:0, minus:0, changed:0, added:0, removed:0, coarse:false,edits:log.counts }
  let left = 0, right = 0
  function row(old, next) {
    const same = old === next
    if(same)log.separate()
    const kind = same ? 'same' : old == null ? 'added' : next == null ? 'removed' : 'changed'
    if (!same) stats[kind]++
    const first=log.kinds.length
    // Pair whole lines before looking at text. In line mode several edits
    // (including a pure insertion within an existing line) are one change.
    const byLine=granularity==='line'
    if(byLine&&!same)log.record(old==null?'add':next==null?'remove':'modify')
    const {runs,coarse}=textChanges(old,next,byLine?undefined:log,byLine?highlight:'word')
    if(coarse)stats.coarse=true
    for (const run of runs) {
      if (run.side==='new') stats.plus += Array.from(run.value).length
      if (run.side==='old') stats.minus += Array.from(run.value).length
    }
    const tone=same?'same':byLine||runs.every(r=>!r.kind||r.kind===log.kinds[first])?log.kinds[first]:'mixed'
    rows.push({old,next,runs,kind,tone,first,last:log.kinds.length,changed:!same,left:old!=null?++left:null,right:next!=null?++right:null})
  }
  for(const [i,j] of align(a,b))row(a[i],b[j])
  return {rows,stats,kinds:log.kinds,blocks:log.blocks}
}
export const total = s => s.edits?s.edits.modify+s.edits.add+s.edits.remove:s.added+s.changed+s.removed
export const count = s => Array.from(s.replace(/[\r\n]/g,'')).length
export const defaultRule = '检查前后矛盾、未定义的术语、缺失的责任人或时限、无法验证的数据，以及未能落实的修改要求。列出所在章节、具体问题与建议，不要自行编造事实。没有异常时返回空数组。'
