// Adapters only create approved HTML elements. Never copy source attributes or HTML.
export function el(tag,props,...children){
  return {tag,props:props||{},children:children.flat(Infinity).filter(c=>c!=null&&c!==false&&c!=='')}
}
export function webLink(href){
  return /^https?:\/\//i.test(href||'')?{href,target:'_blank',rel:'noopener noreferrer',referrerPolicy:'no-referrer'}:{title:href}
}
export function length(value){
  if(!/^\d+(?:\.\d+)?(?:px|pt|cm|mm|in|pc|em|%)?$/i.test(value||''))return
  return /^\d+(?:\.\d+)?$/.test(value)?value+'px':value
}
export function alignment(value){
  return ['left','center','right','justify','start','end'].includes(value)?value:undefined
}
export const cellSpan=value=>Math.max(1,Math.min(1000,parseInt(value,10)||1))
export const tableWrap=table=>el('div',{className:'table-wrap'},table)
export function plainText(content){
  return content.split(/\r\n?|\n/).map(line=>el('div',{className:'text-line'},line||'\u00a0'))
}
