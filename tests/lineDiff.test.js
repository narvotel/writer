import test from 'node:test'
import assert from 'node:assert/strict'
import {compare} from '../src/compare.js'
import {compareLayout} from '../src/layout/compare.js'
import {el} from '../src/layout/tree.js'
import {markdown} from '../src/layout/markdown.js'
import {foldUnchanged} from '../src/diffAlignment.js'

const text=n=>typeof n==='string'?n:n.children.map(text).join('')
function elements(nodes,attr){
  return nodes.flatMap(n=>typeof n==='string'?[]:[...(Object.hasOwn(n.props,attr)?[n]:[]),...elements(n.children,attr)])
}
const painted=nodes=>elements(nodes,'data-line-fragment').map(text)

test('line mode keeps one stop but retains the same changed text as detail mode',()=>{
  const a='不变\n等待 24 小时，重试 3 次。',b='不变\n等待 48 小时，重试 5 次。'
  const result=compare(a,b,'line'),row=result.rows[1]
  assert.deepEqual(result.kinds,['modify'])
  assert.deepEqual([row.first,row.last],[0,1])
  assert.deepEqual(row.runs.filter(r=>r.side==='old').map(r=>r.value),['24','3'])
  assert.deepEqual(row.runs.filter(r=>r.side==='new').map(r=>r.value),['48','5'])
  assert.deepEqual([result.stats.minus,result.stats.plus],[3,3])
  assert.deepEqual(compare(a,b,'detail').kinds,['modify','modify'])
})

test('rendered paragraphs keep their markup, including across a style boundary',()=>{
  const before=markdown('请在 **2**4 小时内[提交](https://example.org)，重试 3 次。')
  const after=markdown('请在 **48** 小时内[提交](https://example.org)，重试 5 次。')
  const result=compareLayout(before,after)
  const {left,right,inline}=result.rows[0]
  assert.deepEqual(result.kinds,['modify'])
  assert.deepEqual(painted(left),['2','4','3'])
  assert.deepEqual(painted(right),['48','5'])
  assert.deepEqual(elements(inline,'data-edit').map(n=>n.props['data-edit']),[0,0])
  assert.equal(elements(right,'href')[0].props.href,'https://example.org')
  assert.equal(right[0].children[0].children[1].tag,'strong')
  assert.equal(text(left[0]),text(before[0]))
  assert.equal(text(right[0]),text(after[0]))
  assert.deepEqual(painted(before),[])
})

test('inserting or removing text highlights only that side, including after an emoji',()=>{
  const a=markdown('🔎 请核对结果。'),b=markdown('🔎 请仔细核对结果。')
  for(const [from,to,side] of [[a,b,'right'],[b,a,'left']]){
    const {rows,kinds}=compareLayout(from,to,{byLine:true,only:true})
    assert.deepEqual(kinds,['modify'])
    assert.deepEqual(painted(rows[0][side]),['仔细'])
    assert.deepEqual(painted(rows[0][side==='right'?'left':'right']),[])
  }
})

test('repeated values stay in their own table cells and form one row change',()=>{
  const table=(...cells)=>[el('table',null,el('tbody',null,el('tr',null,cells.map(s=>el('td',null,s)))))]
  const {rows,kinds}=compareLayout(table('24','24','48'),table('48','24','24'))
  assert.deepEqual(kinds,['modify'])
  assert.deepEqual(painted(rows[0].left),['24','48'])
  assert.deepEqual(painted(rows[0].right),['48','24'])
})

test('whole additions, deletions and formatting-only edits have no spurious fragments',()=>{
  const a=markdown('**确认**'),b=markdown('确认')
  for(const [from,to,kind] of [[[],a,'add'],[a,[],'remove'],[a,b,'modify']]){
    const {rows,kinds}=compareLayout(from,to)
    assert.deepEqual(kinds,[kind])
    assert.deepEqual(painted(rows[0].inline),[])
  }
})

test('new paragraphs do not displace adjacent modified lines, even with blank separators',()=>{
  for(const sep of ['\n','\n\n']){
    const a=['开始','连接超时 120 秒','点击确定查看结果','结束']
    const b=['开始','连接超时 150 秒','先检查网络','点击保存查看结果','结束']
    for(const reverse of [false,true]){
      const [left,right]=reverse?[b,a]:[a,b]
      const {rows}=compare(left.join(sep),right.join(sep),'line')
      const edits=rows.filter(row=>row.kind==='changed')
      assert.deepEqual(edits.map(r=>r.old),left.filter(s=>/^(连接|点击)/.test(s)))
      assert.deepEqual(edits.map(r=>r.next),right.filter(s=>/^(连接|点击)/.test(s)))
      assert.deepEqual(rows.filter(r=>r.left).map(r=>r.old),left.join(sep).split('\n'))
      assert.deepEqual(rows.filter(r=>r.right).map(r=>r.next),right.join(sep).split('\n'))
    }
  }
})

test('group navigation counts adjacent changed lines once and keeps the original line statistics',()=>{
  const before='延时 120 秒\n重试 3 次\n不变\n提交'
  const after='延时 150 秒\n重试 5 次\n不变\n保存'
  const raw=compare(before,after,'line')
  assert.deepEqual(raw.blocks,[0,2])
  assert.equal(raw.stats.changed,3)
  const rich=compareLayout(markdown(before),markdown(after))
  assert.deepEqual(rich.blocks,[0,2])
  assert.equal(rich.edits.modify,3)
})

test('whole-line, word and character highlighting preserve the same matching rows',()=>{
  const a=markdown('延时 **120** 秒'),b=markdown('延时 **150** 秒')
  for(const [highlight,expected] of [['none',[]],['word',['120','150']],['character',['2','5']]]){
    const result=compareLayout(a,b,{highlight})
    assert.deepEqual(result.kinds,['modify'])
    assert.deepEqual(painted(result.rows[0].inline),expected)
  }
  const insert=compareLayout(markdown('请核对'),markdown('请仔细核对'))
  assert.equal(elements(insert.rows[0].left,'data-line-anchor').length,1)
  assert.equal(text(insert.rows[0].left[0]),'请核对')
})

test('context folds leave both neighbors intact and can be opened individually',()=>{
  const rows=Array.from({length:31},(_,i)=>({i,changed:i===10||i===20}))
  const fold={open:new Set(),reveal:id=>fold.open.add(id)}
  const render=()=>foldUnchanged(rows,fold,'x',(hidden,reveal)=>({hidden,reveal}))
  const visible=render()
  assert.deepEqual(visible.filter(r=>r.hidden).map(r=>r.hidden),[7,3,7])
  visible[0].reveal()
  assert.deepEqual(render().filter(r=>r.hidden).map(r=>r.hidden),[3,7])
})
