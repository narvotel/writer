import MarkdownIt from 'markdown-it'
import {el,webLink,tableWrap} from './tree.js'

const parser=new MarkdownIt({html:false,linkify:false,breaks:true})
const allowed=new Set(['p','blockquote','ul','ol','li','em','strong','s','a','table','th','td','thead','tbody','tr','h1','h2','h3','h4','h5','h6'])
function build(tokens){
  const root=el('div')
  const stack=[root]
  for(const token of tokens){
    const {type,tag,content,nesting}=token
    const children=stack.at(-1).children
    if(type==='inline'){children.push(...build(token.children||[]));continue}
    if(nesting===-1){stack.pop();continue}
    if(nesting===1){
      const props={}
      if(tag==='ol'&&token.attrGet('start'))props.start=Number(token.attrGet('start'))
      if(tag==='a')Object.assign(props,webLink(token.attrGet('href')))
      if(tag==='th'||tag==='td'){
        const align=token.attrGet('style')?.match(/text-align:(left|center|right)/)?.[1]
        if(align)props.style={textAlign:align}
      }
      const node=el(allowed.has(tag)?tag:'span',props)
      children.push(tag==='table'?tableWrap(node):node)
      stack.push(node)
      continue
    }
    if(type==='fence'||type==='code_block')children.push(el('pre',null,el('code',null,content.replace(/\n$/,''))))
    else if(type==='code_inline')children.push(el('code',null,content))
    else if(type==='hr')children.push(el('hr'))
    else if(type==='hardbreak'||type==='softbreak')children.push(el('br'))
    else if(type==='image'){
      const src=token.attrGet('src')
      children.push(/^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(src)?
        el('img',{src,alt:content}):el('span',{className:'unresolved',title:src},'图片 · '+(content||src)))
    }else if(content)children.push(content)
  }
  return root.children
}
export function markdown(content){return build(parser.parse(content,{}))}
