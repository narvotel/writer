import React,{useState} from 'react'
import {Cloud,ArrowUpFromLine,ArrowDownToLine,TriangleAlert,RefreshCw,CheckCircle2,LoaderCircle} from 'lucide-react'
import {Modal,time} from './ui'

const labels={push:'上传',pull:'下载',conflict:'双方已改动',missing:'远端缺失',incompatible:'格式不同'}
const records=counts=>Number.isInteger(counts?.versions)&&Number.isInteger(counts.checks)?
  counts.versions+' 个版本 · '+counts.checks+' 份检查结果':''
export function OnlineFolder({api,online,refresh,close}){
  const [preview,setPreview]=useState(null),[choices,setChoices]=useState({})
  const [busy,setBusy]=useState(''),[problem,setProblem]=useState(''),[result,setResult]=useState('')
  const changes=preview?.changes||[]
  const decisions=changes.map(c=>c.action==='conflict'?choices[c.id]:c.action)
  const uploads=decisions.filter(d=>d==='push').length
  const downloads=decisions.filter(d=>d==='pull').length
  const blocked=uploads+downloads!==changes.length||preview?.readOnly&&uploads>0
  async function request(action){
    if(busy)return
    setBusy(action)
    setProblem('')
    setResult('')
    try{
      const data=await api('online',{action,token:preview?.token,choices})
      if(action==='preview'){
        setChoices({})
        setPreview(data)
      }else{
        refresh(data)
        setPreview(null)
        setResult('同步完成，上传 '+data.uploaded+' 项，下载 '+data.downloaded+' 项。'+(data.branches?'已将 '+data.branches+' 个原分支及其历史保留在本地文件夹。':''))
      }
    }catch(e){
      setPreview(null)
      setProblem(e.message)
      // A failed upload can follow a committed download.
      if(action==='sync')try{refresh(await api('docs'))}catch{}
    }finally{setBusy('')}
  }
  return <Modal title="在线文件夹 · 连接与同步" large={!!changes.length} busy={!!busy} close={()=>{if(!busy)close()}} footer={<>
    {busy?<><LoaderCircle className="spin"/>{busy==='preview'?'正在读取服务器目录…':'正在同步，请勿关闭页面…'}</>:<>
      <button className="outline" onClick={close}>关闭</button>
      {online.ready&&<button className={changes.length?'outline':'primary'} onClick={()=>request('preview')}><RefreshCw/>{preview?'重新检查':'检查同步'}</button>}
      {!!changes.length&&<button className="primary" disabled={blocked} onClick={()=>request('sync')}>确认同步</button>}
    </>}
  </>}>
    <div className="online-space"><Cloud/><div>
      <b>{online.ready?online.space:'在线服务未连接'}</b>
      <small>{online.ready?online.host+' · '+(online.synced?'上次同步 '+time(online.synced,true):'尚未同步'):'当前内容仅保存在本机'}</small>
    </div></div>
    {online.problem&&<p className="error">{online.problem}</p>}
    {!online.configured&&<p>管理员可在枪手的 data/online.json 中配置服务器地址、空间标识和可选令牌，重启服务后生效。具体协议见 README 的「在线文件夹」章节。</p>}
    {online.ready&&<p>检查同步只读取服务器目录。确认后会同步在线文件夹中的文档、Word 原件或 DITA 项目资源，以及完整版本历史和检查记录。</p>}
    <p>同步后，空间成员可查看历次正文、修改要求、检查结果和技能名称。移动会带上已有记录，另存的副本从 V0.1 开始。归档和移回本地不会删除已共享的记录。</p>
    {problem&&<p role="alert" className="error">{problem}</p>}
    {!!preview?.paused&&<p>已跳过 {preview.paused} 个暂停同步的项目。将对应文档或目录移回在线文件夹后即可继续同步。</p>}
    {(result||preview&&!changes.length)&&<div role="status" className="ok"><CheckCircle2/>{result||'本次检查没有需要同步的更改。'}</div>}
    {!!changes.length&&<>
      <div className="online-counts"><ArrowUpFromLine/>上传 {uploads} 项<ArrowDownToLine/>下载 {downloads} 项
        {changes.length>uploads+downloads&&<><TriangleAlert/>待处理 {changes.length-uploads-downloads} 项</>}
      </div>
      {preview.readOnly&&<p>当前空间只读。有待上传的内容时，请先将这些项目移回本地。</p>}
      {changes.some(c=>c.action==='conflict'&&c.format!=='folder')&&<p>冲突文档的原分支及历史将移回本地，在线文档保留服务器时间线。还可以把本机正文作为一次新修订追加到共享历史。</p>}
      {changes.some(c=>['missing','incompatible'].includes(c.action))&&<p className="error">远端缺失或格式已变化。同步已暂停，请先把对应的本机项目移回本地文件夹，或在服务器恢复原项目。</p>}
      <div className="online-changes">
        {changes.map(c=><div key={c.id}>
          <b data-action={c.action}>{labels[c.action]}</b>
          <div><strong>{c.name}</strong><small>{c.format==='folder'?'文件夹':c.format==='project'?'DITA 项目':c.format.toUpperCase()} · {c.path}</small>
            {records(c.counts)&&<small>本机　{records(c.counts)}</small>}
            {records(c.remoteCounts)&&<small>服务器　{records(c.remoteCounts)}</small>}
            {c.remotePath&&c.remotePath!==c.path&&<small>服务器位置　{c.remotePath}</small>}
          </div>
          {c.action==='conflict'&&<select disabled={!!busy} aria-label={c.name+' 的冲突处理'} value={choices[c.id]||''} onChange={e=>setChoices({...choices,[c.id]:e.target.value})}>
            <option value="">请选择保留的版本</option>
            <option value="pull">{c.format==='folder'?'使用服务器位置':'保留服务器版本'}</option>
            {!preview.readOnly&&<option value="push">{c.format==='folder'?'使用本机位置':'追加本机正文'}</option>}
          </select>}
        </div>)}
      </div>
    </>}
  </Modal>
}
