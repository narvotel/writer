// All paths are logical paths inside an imported project, never OS filenames.
export function projectPath(path) {
  const parts=path.replaceAll('\\','/').split('/')
  if(parts.some(s=>!s||s==='.'||s==='..'||/[:\0]/.test(s)||s==='__proto__'))
    throw Error('项目路径不安全或不完整：'+path)
  return parts.join('/')
}
export function resolveRef(source,href){
  if(!href||/^(?:[a-z][a-z0-9+.-]*:|[\\/])/i.test(href)) return null
  const value=href.split(/[?#]/)[0]
  if(!value) return source
  let path
  try {path=decodeURIComponent(value).replaceAll('\\','/')} catch{return null}
  const parts=source.split('/').slice(0,-1)
  for(const part of path.split('/')){
    if(part==='..'){if(!parts.length)return null;parts.pop()}
    else if(part&&part!=='.') parts.push(part)
  }
  return parts.join('/')
}
export const MAX_PROJECT=128*1024*1024
export const MAX_ENTRIES=5000
export function readXml(bytes){
  try{return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)}
  catch{throw Error('无法读取 XML，请将文件另存为 UTF-8。')}
}
