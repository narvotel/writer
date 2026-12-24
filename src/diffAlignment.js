import {diffArrays} from 'diff'

// Anchor complete lines first. Within a replacement, prefer aligning similar
// lines over pairing solely by position when an extra line was inserted.
function fingerprint(value){
  const text=Array.from(value.trim().slice(0,1024).replace(/\s+/g,' ')).slice(0,512)
  const pairs=new Set()
  for(let i=1;i<text.length;i++)pairs.add(text[i-1]+text[i])
  return {pairs,first:text[0]}
}
function likeness(a,b){
  let common=0
  for(const pair of a.pairs)if(b.pairs.has(pair))common++
  const size=a.pairs.size+b.pairs.size
  if(!size)return a.first===b.first?1:0
  return 2*common/size
}

function refine(i,j,m,n,left,right,out){
  // Bound both work and memory for large, entirely rewritten documents.
  if(!m||!n||m*n>16000||m+n>800||m===1&&n===1){
    for(let k=0;k<Math.max(m,n);k++)out.push([k<m?i+k:-1,k<n?j+k:-1])
    return
  }
  const a=Array.from({length:m},(_,k)=>fingerprint(left(i+k)))
  const b=Array.from({length:n},(_,k)=>fingerprint(right(j+k)))
  const stride=n+1
  const scores=new Float32Array((m+1)*stride),steps=new Uint8Array(scores.length)
  for(let x=m-1;x>=0;x--)for(let y=n-1;y>=0;y--){
    const p=x*stride+y
    const match=scores[p+stride+1]+0.2+likeness(a[x],b[y])
    const del=scores[p+stride],add=scores[p+1]
    steps[p]=match>=Math.max(del,add)-1e-6?0:del>add?1:2
    scores[p]=Math.max(match,del,add)
  }
  let x=0,y=0
  while(x<m||y<n){
    const step=x===m?2:y===n?1:steps[x*stride+y]
    out.push([step===2?-1:i+x++,step===1?-1:j+y++])
  }
}

export function align(before,after,left=i=>before[i],right=i=>after[i],limit=2000){
  const chunks=diffArrays(before,after,{maxEditLength:limit})||
    [{removed:true,count:before.length},{added:true,count:after.length}]
  const pairs=[]
  let i=0,j=0
  for(let k=0;k<chunks.length;){
    const part=chunks[k]
    if(!part.added&&!part.removed){
      for(let n=0;n<part.count;n++)pairs.push([i++,j++])
      k++
      continue
    }
    let minus=0,plus=0
    while(k<chunks.length){
      const chunk=chunks[k]
      if(chunk.added)plus+=chunk.count
      else if(chunk.removed)minus+=chunk.count
      // A blank line between two replacements is a weak anchor. In Markdown
      // it may align with the separator of a newly inserted paragraph.
      else if(k+1<chunks.length&&chunk.count<=3&&minus+plus<100&&
        chunk.value.every(line=>typeof line==='string'&&!line.trim())){
        plus+=chunk.count
        minus+=chunk.count
      }else break
      k++
    }
    refine(i,j,minus,plus,left,right,pairs)
    i+=minus
    j+=plus
  }
  return pairs
}

// Keep three context rows next to each change, and reveal each gap separately.
export function foldUnchanged(rows,fold,prefix,placeholder){
  if(!fold||!rows.some(row=>row.changed))return rows
  const result=[]
  for(let i=0;i<rows.length;){
    if(rows[i].changed){result.push(rows[i++]);continue}
    const first=i
    while(i<rows.length&&!rows[i].changed)i++
    const start=first+(first===0?0:3),end=i-(i===rows.length?0:3)
    const id=prefix+'-'+start
    const hidden=end-start>=3&&!fold.open.has(id)
    for(let k=first;k<i;k++){
      if(hidden&&k===start){
        result.push(placeholder(end-start,()=>fold.reveal(id),id))
        k=end-1
      }else result.push(rows[k])
    }
  }
  return result
}
