import {bookSegments} from './book.js'
import {isDita,parseDita} from './dita.js'

// The evidence viewer and the model share exactly the same numbering.
export function auditText(doc,version){
  if(doc.book||isDita(doc.format)){
    const nodes=doc.book?bookSegments(version.parts):parseDita(version.content,doc.format).segments
    return nodes.map(({id,text,chapter,path})=>({id,text,chapter,path}))
  }
  return version.content.split(/\r\n?|\n/).map((text,i)=>({id:i+1,text}))
}
