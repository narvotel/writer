import {SaxesParser} from 'saxes'
import {resolveRef} from './project.js'

export const joinPath=(folder,name)=>folder?folder+'/'+name:name

// Resolve against the old source, then express the same target relative to
// the destination. Keep original tags, attribute quotes and fragment spelling.
export function relocate(xml,source,destination,translate){
  const parser=new SaxesParser({xmlns:true})
  let start=0,last=0,output=''
  const levels=[]
  parser.on('opentagstart',()=>{start=parser.position-1})
  parser.on('opentag',tag=>{
    const attrs=tag.attributes
    if(attrs['xml:base'])throw Error('含 xml:base 的项目请用发布工具调整文件路径。')
    const scope=attrs.scope?.value||levels.at(-1)
    levels.push(scope)
    const end=parser.position
    const text=xml.slice(start,end)
    // Match complete attribute values so quoted text cannot masquerade as a link.
    const updated=text.replace(/([^\s=<>/]+)(\s*=\s*)(["'])([\s\S]*?)\3/g,(whole,key,sep,quote,raw)=>{
      if(!['href','conref','conrefend','copy-to','longdescref','data'].includes(key)||scope==='external'||scope==='peer')return whole
      const href=attrs[key]?.value
      if(!href||/^[?#]/.test(href))return whole
      const target=resolveRef(source,href)
      if(!target)return whole
      const moved=translate(target)
      if(resolveRef(destination,href)===moved)return whole
      const base=destination.split('/').slice(0,-1)
      const parts=moved.split('/')
      while(base.length&&base[0]===parts[0]){base.shift();parts.shift()}
      const escaped=parts.map(p=>encodeURIComponent(p).replaceAll("'","%27")).join('/')
      const suffix=href.slice(href.split(/[?#]/)[0].length).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;').replaceAll("'","&apos;")
      return key+sep+quote+'../'.repeat(base.length)+escaped+suffix+quote
    })
    if(text!==updated){output+=xml.slice(last,start)+updated;last=end}
  })
  parser.on('closetag',()=>levels.pop())
  parser.write(xml).close()
  return output+xml.slice(last)
}
