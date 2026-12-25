import {unzipSync} from 'fflate/browser'
import {projectPath,MAX_PROJECT,MAX_ENTRIES} from './project.js'

export function unpack(bytes,directories=[]){
  const names=new Set()
  let size=0
  const filenameDecoder=bytes=>{
    try {return new TextDecoder('utf-8',{fatal:true}).decode(bytes)}
    catch {return new TextDecoder('gb18030',{fatal:true}).decode(bytes)}
  }
  const entries=unzipSync(new Uint8Array(bytes),{filenameDecoder,filter:f=>{
    if(f.name.endsWith('/')){
      if(directories.length>=MAX_ENTRIES)throw Error('项目目录超过 5000 个。')
      directories.push(projectPath(f.name.slice(0,-1)))
      return false
    }
    const path=projectPath(f.name)
    if(names.has(path)) throw Error('项目内文件重名：'+path)
    names.add(path)
    size+=f.compression===0?f.size:f.originalSize
    if(names.size>MAX_ENTRIES||size>MAX_PROJECT) throw Error('解压后项目超过 128 MB 或 5000 个文件。')
    return true
  }})
  return Object.entries(entries).map(([name,bytes])=>({path:projectPath(name),bytes}))
}
