import React,{useLayoutEffect,useRef,useState} from 'react'
import {changeTypes} from './ui'
import {alignLineHeights} from './layout/lineDiff'

// Both faces of a replacement share one ID. Include both heights when text
// wraps differently, and keep adjacent edits in one overview marker.
function collect(root,kinds,origin,scale,height,unit,blocks){
  const positions=new Map()
  for(const mark of root.querySelectorAll('[data-edit]')){
    const id=Number(mark.dataset.edit)
    if(!kinds[id])continue
    const box=mark.getBoundingClientRect()
    const y=Math.max(0,Math.min(height-7,Math.round((box.top+origin)*scale)-2))
    const other=positions.get(id)
    positions.set(id,{id,y:Math.min(other?.y??height,y),end:Math.max(other?.end??0,Math.round((box.bottom+origin)*scale))})
  }
  // Group by screen position rather than edit number. Very long documents
  // can put several distinct edits on one pixel of the overview.
  const groups=[]
  const starts=new Set(blocks)
  for(const {id,y,end} of [...positions.values()].sort((a,b)=>blocks?a.id-b.id:a.y-b.y||a.id-b.id)){
    let group=groups.at(-1)
    if(!group||((!blocks||starts.has(id))&&y-group.y>=8)){
      group={y,end,ids:[],counts:{modify:0,add:0,remove:0}}
      groups.push(group)
    }
    group.end=Math.max(group.end,end)
    group.ids.push(id)
    group.counts[kinds[id]]++
  }
  return groups.map(({y,end,ids,counts},i)=>{
    const bottom=Math.min(groups[i+1]?.y??height,Math.max(end+1,y+7))
    const types=changeTypes.filter(([kind])=>counts[kind])
    const label=ids.length===1?types[0][1]+' · 第 '+(ids[0]+1)+' '+unit+'改动':
      types.map(([kind,name])=>name+' '+counts[kind]+' '+unit).join('，')+'。重复点击逐处查看'
    return {ids,types,label,top:y,height:bottom-y}
  })
}

export function ChangeOverview({paper,framed,frame,kinds,focus,goTo,split,only,byLine,blocks,fold}){
  const rail=useRef(null),track=useRef(null),viewport=useRef(null)
  const [groups,setGroups]=useState([])
  useLayoutEffect(()=>{
    const shell=paper.current,bar=rail.current
    const root=framed?frame:shell
    const scroller=framed?frame?.scrollingElement:shell
    const host=framed?shell.querySelector('iframe'):shell
    if(!scroller||!host||framed&&host.contentDocument!==frame){
      setGroups([])
      return
    }
    const content=framed?frame.body:shell
    const fonts=content.ownerDocument.fonts
    let pending=0,scale=0
    function scroll(){
      // Scrolling only moves the visible-range indicator. The edit geometry
      // is unchanged, so it needn't be measured again on every scroll event.
      viewport.current.style.transform='translateY('+scroller.scrollTop*scale+'px)'
    }
    function measure(){
      pending=0
      if(split&&byLine)alignLineHeights(root,scroller)
      const height=Math.max(7,scroller.clientHeight-8)
      const full=Math.max(1,scroller.scrollHeight)
      const bounds=host.getBoundingClientRect()
      const top=bounds.top+host.clientTop
      const offset=top-bar.getBoundingClientRect().top+4
      // Element rects inside the template frame already use its own viewport.
      const origin=scroller.scrollTop-(framed?0:top)
      scale=height/full
      const next=collect(root,kinds,origin,scale,height,byLine?'行':'处',blocks)
      track.current.style.top=offset+'px'
      track.current.style.height=height+'px'
      viewport.current.hidden=full<=scroller.clientHeight
      viewport.current.style.height=scroller.clientHeight*scale+'px'
      scroll()
      setGroups(next)
    }
    function schedule(){
      if(!pending)pending=requestAnimationFrame(measure)
    }
    function wheel(event){
      if(event.ctrlKey||!event.deltaY)return
      const step=event.deltaMode===1?18:event.deltaMode===2?scroller.clientHeight:1
      const before=scroller.scrollTop
      scroller.scrollTop+=event.deltaY*step
      if(scroller.scrollTop!==before)event.preventDefault()
    }
    const size=new ResizeObserver(schedule)
    for(const target of new Set([shell,host,content]))size.observe(target)
    for(const child of content.children)size.observe(child)
    root.addEventListener('scroll',scroll,{passive:true})
    root.addEventListener('load',schedule,true)
    fonts?.addEventListener('loadingdone',schedule)
    bar.addEventListener('wheel',wheel,{passive:false})
    schedule()
    return ()=>{
      cancelAnimationFrame(pending)
      size.disconnect()
      root.removeEventListener('scroll',scroll)
      root.removeEventListener('load',schedule,true)
      fonts?.removeEventListener('loadingdone',schedule)
      bar.removeEventListener('wheel',wheel)
    }
  },[paper,framed,frame,kinds,only,split,byLine,blocks,fold])

  function seek(event){
    if(event.target!==event.currentTarget)return
    const scroller=framed?frame?.scrollingElement:paper.current
    if(!scroller)return
    const box=track.current.getBoundingClientRect()
    scroller.scrollTop=(event.clientY-box.top)/box.height*scroller.scrollHeight-scroller.clientHeight/2
  }
  function navigate(event){
    const last=kinds.length-1
    const index={ArrowDown:focus===last?0:focus+1,ArrowUp:focus<=0?last:focus-1,Home:0,End:last}[event.key]
    if(index==null)return
    event.preventDefault()
    goTo(index)
    const group=groups.findIndex(g=>g.ids.includes(index))
    track.current.querySelectorAll('button')[group]?.focus({preventScroll:true})
  }
  return <div className="change-overview" ref={rail} role="group" aria-label="改动概览" onKeyDown={navigate}>
    <div className="overview-track" ref={track} onClick={seek}>
      <div className="overview-viewport" ref={viewport} aria-hidden="true"/>
      {groups.map(({top,height,ids,types,label},i)=>{
        const current=ids.indexOf(focus)
        return <button key={ids[0]} className="overview-mark" type="button" style={{top,height}}
          title={label} aria-label={label} aria-current={current>=0?'true':undefined}
          tabIndex={current>=0||focus<0&&i===0?0:-1}
          onClick={()=>goTo(ids[(current+1)%ids.length])}>
          {types.map(([kind])=><span key={kind} className={'overview-'+kind}/>)}
        </button>
      })}
    </div>
  </div>
}
