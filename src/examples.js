import {defaultRule} from './compare.js'

const original = `# 新员工入职流程 SOP

## 1. 目的
规范新员工入职流程，帮助新员工熟悉公司环境。

## 2. 适用范围
本流程适用于公司所有新入职的全职员工。

## 3. 入职前准备
人力资源部通知相关部门做好入职准备。
IT 部门负责创建办公账号并准备电脑。

## 4. 入职当日
新员工前往人力资源部报到，签署劳动合同。
直属主管介绍团队成员及岗位职责。

## 5. 入职跟进
直属主管定期了解新员工的工作情况。`

const v2 = original.replace('帮助新员工熟悉公司环境。','明确各部门职责，帮助新员工快速熟悉工作环境，顺利融入团队。')
  .replace('创建办公账号并准备电脑','创建企业邮箱及办公系统账号，并完成设备调试')
  .replace('人力资源部通知','人力资源部应在入职前 1 个工作日通知')

const v3 = v2.replace('人力资源部应','1. 人力资源部应').replace('。\nIT 部门','。\n2. IT 部门')
  .replace('新员工前往','1. 新员工携带身份证及学历证明，前往').replace('。\n直属主管介绍','。\n2. 直属主管介绍')
  .replace('直属主管定期了解新员工的工作情况。','直属主管应在入职后一个月内与新员工进行面谈，了解工作适应情况。\n人力资源部不定期跟进入职情况。')

const current = v3.replace('全职员工','全职员工及实习生')
  .replace('前 1 个工作日','前 3 个工作日')
  .replace('设备调试。','设备调试。\n3. 行政部负责安排工位，准备门禁卡及办公用品。')
  .replace('一个月内','一周内')
  .replace('\n人力资源部不定期跟进入职情况。','')

const ago = hours => Date.now()-hours*3600000
const initial = (content, hours) => ({content, created:ago(hours), kind:'import', summary:'导入初始文档'})
const edit = (content, hours, summary, request, issues=[]) =>
  ({content, created:ago(hours), kind:'ai', request, summary, issues, model:'示例修改', rule:defaultRule})

export function ditaExamples(items) {
  const titles=new Map([
    ['guide','枪手使用指南'],['edit','修改文档'],['overview','认识工作区'],
    ['versions','版本与快照'],['import','导入 DITA 项目'],['review','核对改动并发布'],['export','导出格式速查']
  ])
  return items.map(({title,format,content})=>{
    const doc={title:titles.get(title)||title,format,versions:[initial(content,48)]}
    if(title==='review'){
      const second=content
        .replace('对照原文核实异常列表中的问题。需要撤回修改时，可恢复上一版。','检查异常列表，确认相关信息准确。')
        .replace('确认文档可以交付后，点击发布，核对版本号并填写发布说明。','核对文档后发布正式版。')
      const first=second
        .replace('每轮 AI 修改完成后，枪手会自动生成一个小版本。关闭核对窗口后，仍可查看本轮修改。','提交修改要求后，枪手会逐篇显示修改结果。')
        .replace('切换到分栏对比，使用上下箭头逐处查看改动。','使用分栏对比查看修改前后的差异。')
      doc.versions=[
        initial(first,48),
        edit(second,24,'说明版本与改动定位方式','说明每轮修改如何记录，并补充如何逐处查看修改。',['第 2 步未说明遇到无法核实的异常时，应如何处理对应文档。']),
        edit(content,3,'补充异常处理与发布步骤','说明如何恢复上一版，以及发布前应该核对什么。')
      ]
    }
    return doc
  })
}

export function examples() {
  return [
    {title:'新员工入职流程 SOP',format:'md',versions:[
      initial(original,81),
      edit(v2,50,'明确部门职责','补充流程目的、入职通知时间和 IT 部门的工作职责。'),
      edit(v3,23,'细化报到步骤与材料清单','对准备和报到步骤编号，补充报到材料与入职后面谈安排。'),
      edit(current,0.17,'调整入职时限，补充准备事项','将适用范围扩大到实习生，提前 3 个工作日通知，补充行政部准备事项。面谈改到入职后一周内，删除不定期跟进的要求。',['第 4 节要求签署劳动合同，实习生是否应改签实习协议？'])
    ]},
    {title:'试用期考核管理办法',format:'docx',versions:[initial(`# 试用期考核管理办法

## 1. 考核目的
帮助新员工明确岗位预期，并为转正评估提供依据。

## 2. 考核内容
考核包括工作成果、团队协作和学习成长三个方面。

## 3. 考核流程
试用期结束前，直属主管与员工共同回顾工作成果，形成书面评价，提交人力资源部。`,3)]},
    {title:'员工离职交接清单',format:'docx',versions:[initial(`# 员工离职交接清单

## 工作交接
1. 整理在办事项、项目进度及对接人。
2. 移交共享资料，确认接收人能够访问。

## 资产归还
1. 归还电脑、电源及配件。
2. 归还门禁卡和办公区钥匙。

## 账号处理
由 IT 部门在离职当日关闭办公账号并记录操作时间。`,27)]},
    {title:'办公设备领用规范',format:'md',versions:[initial(`# 办公设备领用规范

## 申请
员工通过办公系统提交申请，填写设备用途、规格及预计领用日期。

## 审批
部门负责人审核申请。行政部根据库存安排发放。

## 登记
领用人核对设备编号和配件，签字确认。设备变更或归还时应更新登记表。`,59)]},
    {title:'部门周会纪要模板',format:'txt',versions:[initial(`部门周会纪要

会议时间：
参会人员：
记录人：

一、上周工作回顾

二、本周工作计划

三、待协调事项

四、行动项、负责人及截止日期`,110)]},
  ]
}
