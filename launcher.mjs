import { spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const port = Number(process.env.PORT || 3219)
const origin = 'http://127.0.0.1:'+port
const state = 'data/service-'+port+'.json'

async function running() {
  let response
  try {
    response=await fetch(origin+'/api/health',{signal:AbortSignal.timeout(1500),redirect:'error'})
  } catch(e) {
    if(e.cause?.code==='ECONNREFUSED') return null
    throw Error('无法连接本机端口 '+port+'，请检查端口占用。')
  }
  const info=await response.json().catch(()=>null)
  if(info?.app!=='draftline') throw Error('端口 '+port+' 已被其他程序占用，未打开该页面。请参考 README.md 更换端口。')
  return info
}

async function launch() {
  const [major,minor]=process.versions.node.split('.').map(Number)
  if(major<22 || (major===22 && minor<13)) throw Error('需要 Node.js 22.13 或更高版本，当前版本为 '+process.version)
  let info=await running()
  if(process.argv.includes('--stop')){
    if(!info) return console.log('枪手已停止。')
    const local=existsSync(state) && JSON.parse(readFileSync(state,'utf8'))
    if(!local || local.pid!==info.pid) throw Error('该服务不是从本目录后台启动的，请在原启动位置停止。')
    const res=await fetch(origin+'/api/stop',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
      body:JSON.stringify({key:local.key}),redirect:'error',signal:AbortSignal.timeout(3000)})
    if(!res.ok) throw Error('无法停止此实例，请检查启动目录。')
    return console.log('已请求停止枪手。')
  }
  if(!info){
    for(const file of ['dist/server.mjs','dist/main.js','dist/main.css','index.html','logo.svg']){
      if(!existsSync(file)) throw Error('缺少 '+file+'，请完整解压枪手压缩包。')
    }
    mkdirSync('data',{recursive:true})
    const log=openSync('data/startup.log','a')
    const child=spawn(process.execPath,['dist/server.mjs','--background'],{
      detached:true,windowsHide:true,stdio:['ignore',log,log]
    })
    closeSync(log)
    let failure
    child.once('error',e=>{failure=e})
    child.unref()
    for(let i=0;i<60 && !info;i++){
      await delay(150)
      if(failure) throw failure
      info=await running()
      if(child.exitCode!==null) break
    }
    if(!info) throw Error('启动失败，请查看本目录 data/startup.log 中的错误。')
  }
  console.log('枪手已运行',origin,'PID',info.pid)
  if(process.platform==='win32' && !process.argv.includes('--no-open')){
    const browser=spawn('explorer.exe',[origin],{stdio:'ignore',windowsHide:true})
    browser.on('error',()=>{console.error('请在浏览器中打开 '+origin);process.exitCode=1})
    browser.unref()
  }
}
launch().catch(e=>{console.error(e.message);process.exitCode=1})
