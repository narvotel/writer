import {existsSync,readFileSync} from 'node:fs'

// The only boundary between the local document store and a remote service.
// Credentials never enter the browser, the document database or sync payloads.
export function onlineProvider(){
  const file='data/online.json'
  let endpoint,space,token
  try{
    const config=existsSync(file)?JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,'')):{}
    const url=process.env.DRAFTLINE_ONLINE_URL??config.url
    if(!url)return {configured:false}
    space=process.env.DRAFTLINE_ONLINE_SPACE??config.space
    token=process.env.DRAFTLINE_ONLINE_TOKEN??config.token
    endpoint=new URL(url)
    if(endpoint.username||endpoint.password||endpoint.hash||endpoint.search||
      endpoint.protocol!=='https:'&&!(endpoint.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(endpoint.hostname))||
      typeof space!=='string'||!space.trim()||space.length>200||
      token!=null&&(typeof token!=='string'||/[\r\n]/.test(token)))throw Error()
  }catch{
    return {configured:false,problem:'请检查 data/online.json 或环境变量。需要 HTTPS 服务地址和空间标识，本机允许 HTTP。'}
  }
  async function exchange(request){
    const headers={'Content-Type':'application/json'}
    if(token)headers.Authorization='Bearer '+token
    const signal=AbortSignal.timeout(120000)
    try{
      const response=await fetch(endpoint,{method:'POST',headers,signal,redirect:'error',
        body:JSON.stringify({protocol:2,space,...request})})
      if(!response.ok){
        const reason={400:'服务器拒绝了数据，请检查共享历史是否完整且使用第 2 版协议',401:'登录凭据无效',403:'没有此空间的操作权限',409:'服务器内容已变化，请重新检查',412:'版本已变化，请重新检查',413:'本批文件超过服务器限制'}
        throw new SyncError(reason[response.status]||'在线服务返回 HTTP '+response.status)
      }
      const chunks=[]
      let size=0
      for await(const chunk of response.body){
        size+=chunk.length
        if(size>192*1024*1024)throw new SyncError('服务器响应过大，请缩小同步范围。')
        chunks.push(chunk)
      }
      const reply=JSON.parse(Buffer.concat(chunks).toString())
      if(reply?.space!==space||reply.protocol!==2)throw new SyncError('需要支持共享版本历史的第 2 版在线服务，请核对空间与协议版本。')
      return reply
    }catch(e){
      if(e instanceof SyncError)throw e
      throw Error(signal.aborted?'同步请求超时，请重新检查。':'在线服务不可达或响应格式无效，请检查服务器配置。')
    }
  }
  return {configured:true,space,host:endpoint.host,identity:JSON.stringify([endpoint.href,space]),exchange}
}
class SyncError extends Error{}
