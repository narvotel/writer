import React,{useState,useRef,useEffect} from 'react'
import {RefreshCcw,Upload,LoaderCircle,FolderOpen,Plus,Download,Search} from 'lucide-react'
import {Modal,IconButton} from './ui'
import {base64} from './layout/word'

const labels={'document-check':'通用文档检查','dita-check':'DITA 检查','sop-review':'操作规程审校','dita-edit':'DITA 修订'}
export const displayName=name=>Object.hasOwn(labels,name)?labels[name]:name
const flip=(array,item)=>array.includes(item)?array.filter(v=>v!==item):[...array,item]

export function filterSkills(items,query){
  const terms=query.trim().toLowerCase().split(/\s+/)
  if(!terms[0])return items
  return items.filter(s=>{
    const text=[s.name,displayName(s.name),s.description].join(' ').toLowerCase()
    return terms.every(term=>text.includes(term))
  })
}

export function SkillSearch({value,onChange,label='搜索技能名称或用途'}){
  return <div className="skill-search">
    <Search aria-hidden="true"/>
    <input type="search" aria-label={label} placeholder="搜索技能名称或用途" value={value}
      onChange={e=>onChange(e.target.value)}/>
  </div>
}

function HistoryList({items,title}){
  const [search,setSearch]=useState('')
  const filtered=filterSkills(items,search)
  return <div className="skill-history">
    <b>{title}</b>
    <SkillSearch value={search} onChange={setSearch} label={'搜索'+title}/>
    {!filtered.length&&<p role="status">没有匹配的技能。</p>}
    {filtered.map(skill=><details key={skill.name}>
      <summary>{displayName(skill.name)} · {skill.revision.slice(0,8)}</summary>
      {skill.instructions?<><p>{skill.description}</p><pre>{skill.instructions}</pre></>:<p>共享记录仅包含技能名称和版本标识。</p>}
    </details>)}
  </div>
}

export function SkillHistory({skills,checks,rule,enabled}){
  return <>
    {enabled===false&&<small>本轮未启用修改技能</small>}
    {!!skills?.length&&<HistoryList items={skills} title="修改技能"/>}
    {!!checks?.length&&<HistoryList items={checks} title="异常检查技能"/>}
    {rule&&<details><summary>{checks?.length?'补充检查要求':'当时使用的异常检查提示词'}</summary><p>{rule}</p></details>}
  </>
}

async function uploadBody(files,folder){
  const limit=20*1024*1024
  if(files.length>1000||files.reduce((n,f)=>n+f.size,0)>limit)throw Error('技能包最多 1000 个文件、20 MB。')
  const encode=async f=>base64(new Uint8Array(await f.arrayBuffer()))
  if(folder){
    const entries=[]
    for(const file of files)entries.push({path:file.webkitRelativePath,data:await encode(file)})
    return {files:entries}
  }
  const file=files[0]
  if(/\.(zip|skill)$/i.test(file.name))return {archive:await encode(file)}
  return {source:new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())}
}

function CreateSkill({checking,loading,add,cancel}){
  const [name,setName]=useState(''),[description,setDescription]=useState(''),[body,setBody]=useState('')
  const source=['---','name: '+JSON.stringify(name.trim()),'description: '+JSON.stringify(description.trim()),'---','',body.trim()].join('\n')
  return <div className="skill-create">
    <label>技能名<input value={name} maxLength={64} placeholder={checking?'例如 product-check':'例如 product-edit'} onChange={e=>setName(e.target.value)}/></label>
    <label>用途<input value={description} maxLength={1024} placeholder="何时使用，解决什么问题" onChange={e=>setDescription(e.target.value)}/></label>
    <label>技能说明<textarea rows={6} value={body} maxLength={64000}
      placeholder={checking?'写下判断标准、需要核对的证据和异常报告要求…':'写下修改方法、适用范围和需要保留的内容…'} onChange={e=>setBody(e.target.value)}/></label>
    <div className="skill-actions">
      <button className="primary" disabled={loading||!name.trim()||!description.trim()||!body.trim()} onClick={()=>add({source})}>保存到技能库</button>
      <button className="plain" disabled={loading} onClick={cancel}>放弃新建</button>
    </div>
  </div>
}

function SkillEntry({skill:s,active,toggle,prior,loading,onResource}){
  const info=s.info
  return <div className={'skill-entry '+(active?'selected':'')}>
    <div className="skill-heading">
      <label><input type="checkbox" checked={active} disabled={loading} onChange={toggle}/><strong>{displayName(s.name)}</strong></label>
      {displayName(s.name)!==s.name&&<small>{s.name}</small>}
      <div className="spacer"/>
      <a href={'/api/skills/export?name='+encodeURIComponent(s.name)} download={s.name+'.zip'} title="导出完整技能包" aria-label={'导出 '+s.name}><Download/></a>
    </div>
    <p>{s.description}</p>
    {s.warnings.map(msg=><p className="error" key={msg}>{msg}</p>)}
    {prior?.revision&&prior.revision!==s.revision&&<p className="error">发送内容已变化，应用后使用新版。</p>}
    <details>
      <summary>技能包 · {s.files.length} 个文件</summary>
      {Object.entries({作者:info.author,版本:info.version,许可:info.license,兼容性:info.compatibility,声明工具:info.tools}).map(([key,v])=>
        v!=null&&<small key={key}>{key}　{v}</small>)}
      {s.files.map(({path,selectable})=>{
        const fixed=path.toLowerCase()==='skill.md'
        return <label className="skill-file" key={path}>
          <input type="checkbox" disabled={loading||fixed||!selectable} checked={fixed||s.resources.includes(path)}
            onChange={()=>onResource(flip(s.resources,path))}/>
          <span>{path}</span><small>{fixed?'技能正文':!selectable?'仅保存':s.linked.includes(path)?'正文引用':'可附加'}</small>
        </label>
      })}
    </details>
    <details><summary>预览发送内容 · {s.instructions.length} 字符</summary><pre>{s.instructions}</pre></details>
  </div>
}

export function Skills({api,selection,scope,onApply,close,checking=false,rule='',standalone=false}){
  const input=useRef(null),folder=useRef(null)
  const [catalog,setCatalog]=useState([]),[errors,setErrors]=useState([])
  const [chosen,setChosen]=useState(()=>selection.map(s=>s.name))
  const [loading,setLoading]=useState(true),[creating,setCreating]=useState(false)
  const [message,setMessage]=useState(''),[problem,setProblem]=useState('')
  const [supplement,setSupplement]=useState(rule)
  const [search,setSearch]=useState('')
  const selected=chosen.map(name=>catalog.find(s=>s.name===name)).filter(Boolean)
  const missing=chosen.filter(name=>!catalog.some(s=>s.name===name))
  const length=selected.reduce((size,s)=>size+s.instructions.length,0)
  async function run(action){
    setLoading(true)
    setMessage('')
    setProblem('')
    try{await action()}catch(e){setProblem(e.message)}
    finally{setLoading(false)}
  }
  const refresh=body=>run(async()=>{
    let added=[]
    if(body){
      const result=await api('skills',await body)
      added=result.names||[result.name]
      setCreating(false)
      setSearch('')
      setMessage('已保存 '+added.join('、')+'。请预览后勾选。')
    }
    const result=await api('skills')
    for(const [i,s] of result.skills.entries()){
      const prior=catalog.find(c=>c.name===s.name)||selection.find(v=>v.name===s.name)
      if(!prior?.resources||JSON.stringify(prior.resources)===JSON.stringify(s.resources))continue
      try{result.skills[i]=await api('skills/preview',{name:s.name,resources:prior.resources})}
      catch(e){result.errors.push(s.name+' · '+e.message+' 请重新勾选附加资料。')}
    }
    setCatalog(result.skills.sort((a,b)=>Number(added.includes(b.name))-Number(added.includes(a.name))||
      Number(chosen.includes(b.name))-Number(chosen.includes(a.name))))
    setErrors(result.errors)
  })
  useEffect(()=>{refresh()},[])
  function pick(event,isFolder){
    const files=Array.from(event.target.files)
    event.target.value=''
    if(files.length)refresh(uploadBody(files,isFolder))
  }
  function resource(name,resources){
    run(async()=>{
      const updated=await api('skills/preview',{name,resources})
      setCatalog(all=>all.map(s=>s.name===name?updated:s))
      if(!chosen.includes(name))setChosen([...chosen,name])
    })
  }
  const tooMuch=length>64000||chosen.length>20
  const filtered=filterSkills(catalog,search)
  const ready=!loading&&!creating&&!tooMuch&&!missing.length&&(!checking||selected.length)
  return <Modal title={checking?'异常检查技能':'文档修改技能'} close={close} footer={<>
    <button className="plain" disabled={loading||creating} onClick={()=>setChosen(checking?['document-check']:[])}>{checking?'选用通用检查':'清空选择'}</button>
    <div className="spacer"/>
    <button className="outline" onClick={close}>取消</button>
    <button className="primary" disabled={!ready}
      onClick={()=>onApply(selected.map(({name,revision,resources})=>({name,revision,resources})),supplement.trim())}>应用（{selected.length}）</button>
  </>}>
    {standalone?<p>为本次全局检查选择技能和参考资料。不会更改各篇文档的修改后检查设置。</p>:<p>{checking?'勾选「异常检查」后，每篇修改完成会另行调用模型，按所选技能核对原文和新版。只报告问题，不改写正文。':'勾选「修改技能」后，下列技能只在修改正文时使用。未选技能时，模型仍会按你的要求修改。'}配置保存在「{scope}」，批量修改时用于本批全部文档。</p>}
    <input type="file" hidden accept=".zip,.skill,.md" ref={input} onChange={e=>pick(e,false)}/>
    <input type="file" hidden webkitdirectory="" multiple ref={folder} onChange={e=>pick(e,true)}/>
    <div className="skill-actions">
      <button className="outline" disabled={loading||creating} onClick={()=>folder.current.click()}><FolderOpen/>导入文件夹</button>
      <button className="outline" disabled={loading||creating} onClick={()=>input.current.click()}><Upload/>导入文件</button>
      <button className="plain" disabled={loading||creating} onClick={()=>setCreating(true)}><Plus/>新建</button>
      <div className="spacer"/>
      <IconButton label="刷新技能库" disabled={loading||creating} onClick={()=>refresh()}>{loading?<LoaderCircle className="spin"/>:<RefreshCcw/>}</IconButton>
    </div>
    {creating?<CreateSkill checking={checking} loading={loading} add={refresh} cancel={()=>{setCreating(false);setProblem('')}}/>:
      <small>支持 ZIP、.skill 和 SKILL.md。导入后保存在本机共享技能库。勾选的技能说明和资料会发送给模型并存入{standalone?'检查报告':'版本记录'}。脚本仅保存，不执行。</small>}
    {message&&<p role="status">{message}</p>}
    {problem&&<p role="alert" className="error">{problem}</p>}
    {errors.map((error,i)=><p className="error" key={i}>{error}</p>)}
    {!creating&&<>
      {checking&&!standalone&&<details open={!!rule}><summary>补充检查要求（可选）</summary>
        <textarea rows={3} aria-label="补充检查要求" maxLength={10000} value={supplement} onChange={e=>setSupplement(e.target.value)} placeholder="例如，特别核对表格中的参数单位。"/>
      </details>}
      {!loading&&missing.map(name=><button key={name} className="outline" onClick={()=>setChosen(flip(chosen,name))}>{name} 不可用 · 移除选择</button>)}
      <SkillSearch value={search} onChange={setSearch}/>
      <small className={tooMuch?'error':''}>已选 {chosen.length} / 20 个，合计 {length} / 64000 字符</small>
      {!loading&&!filtered.length&&<p>{catalog.length?'没有匹配的技能。':'请导入或新建技能。'}</p>}
      {filtered.map(s=><SkillEntry key={s.name} skill={s} active={chosen.includes(s.name)} prior={selection.find(v=>v.name===s.name)}
        loading={loading} toggle={()=>setChosen(flip(chosen,s.name))} onResource={resources=>resource(s.name,resources)}/>)}
    </>}
  </Modal>
}
