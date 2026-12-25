# 枪手在线文件夹接入说明

## 连接配置

在线文件夹采用第 2 版共享历史协议，包含可独立部署的共享服务。未配置时只在本机工作。成员确认同步后上传或下载，同一空间的其他成员同步后即可查看共享时间线。仅支持最新正文的第 1 版服务不能接收新数据，以免漏存历史。

### 部署共享服务

在团队服务器上准备 Node.js 22.13 或更高版本。将发行包中的 `dist/space-server.mjs` 放入服务目录的 dist 子目录。在该目录下另建 `data/space-server.json`，为每位成员配置不同的长随机令牌。以下短占位符必须替换为至少 24 个字符的实际令牌。

```json
{
  "space": "manuals",
  "port": 3221,
  "members": [
    {"name":"成员甲","token":"替换为甲的随机令牌"},
    {"name":"成员乙","token":"替换为乙的随机令牌"},
    {"name":"审阅员","token":"替换为审阅员的随机令牌","readOnly":true}
  ]
}
```

在服务目录执行 `node dist/space-server.mjs`。源码项目构建后也可以执行 `npm run start:space`。共享服务监听 `127.0.0.1:3221/sync`，用 HTTPS 反向代理将团队的单一地址转发到该入口，保留 Authorization 头。不要对外开放桌面应用的 3219 端口。管理员保管成员清单和 `data/shared-space.sqlite`，按需停服备份。每个空间使用独立服务目录。配置变更后重启服务。

### 成员电脑

在枪手根目录的 `data/online.json` 中放置 UTF-8 配置，重启本机服务。下例为占位地址。

```json
{
  "url": "https://docs.example.com/sync",
  "space": "manuals",
  "token": "替换为该成员的随机令牌"
}
```

也可设置 `DRAFTLINE_ONLINE_URL`、`DRAFTLINE_ONLINE_SPACE`、`DRAFTLINE_ONLINE_TOKEN`，同名环境变量优先。地址要求 HTTPS，本机回环地址可用 HTTP。凭据可省略，有值时以 Authorization Bearer 发送。配置文件使用明文，请限制访问并避免提交到仓库。浏览器仅接收主机名、空间、配置状态和同步时间。首次确认同步后绑定服务器地址和空间。更换令牌请保持在同一空间。使用其他空间时请启用独立的枪手数据目录。

若对接已有平台，仅需在服务端实现以下一个 POST 入口，或者在源码的 `src/onlineProvider.js` 中替换 `exchange(request)` 的平台转换逻辑并重新构建。目录、历史、同步事务和冲突决策均由枪手处理。

## 单一 POST 入口

所有请求与成功响应均为 JSON，必须带 `protocol: 2` 和相同的 `space`。服务端需按凭据校验该空间的读写权限。以下三个 action 共用配置的同一个 URL。

### 1. list 读取完整目录

```json
{"protocol":2,"space":"manuals","action":"list"}
```

```json
{
  "protocol":2,"space":"manuals","revision":"r15","member":"成员甲","readOnly":false,
  "items":[
    {"id":"ac31515b-39b4-4027-9b97-3d5fbebcdac1","parent":null,"name":"手册","format":"folder","etag":"t4"},
    {"id":"bdea97d7-7dfe-42b5-9f1c-749e2e190349","parent":"ac31515b-39b4-4027-9b97-3d5fbebcdac1","name":"安装指南","format":"md","etag":"t8"}
  ]
}
```

- 空间首次使用也要给出非空 revision，空目录返回空数组。每次变更都必须更新空间 revision。单项的内容、名称或父级变化时必须换用新的 etag。两个标识均为不超过 512 字符的非空字符串。
- id 使用稳定的小写 UUID，重命名和移动后保持不变。parent 是父文件夹的 id，顶层为 null。服务器应保留枪手为新建项目指定的 id。
- 文档 name 为显示名，最长 200 字符，格式由 format 指定。可用 folder、md、txt、docx、dita、dita2、ditamap、xml、project。整篇 DITA 只对应一个 project。目录内同类名称不能重复，父级必须是 folder。
- list 是完整清单，不分页，不传正文。readOnly 为 true 时仅允许下载。本机归档或移出在线目录的已关联项暂停同步。恢复后按上次关联版本重新比较。远端缺失或格式变化时保留本机副本，阻止直接覆盖。

### 2. download 按指定版本读取一项

```json
{"protocol":2,"space":"manuals","action":"download","revision":"r15","id":"bdea97d7-7dfe-42b5-9f1c-749e2e190349"}
```

```json
{
  "protocol":2,"space":"manuals","revision":"r15",
  "id":"bdea97d7-7dfe-42b5-9f1c-749e2e190349","etag":"t8","content":"# 安装指南",
  "history":[{"path":"","versions":[
    {"group":"g1","created":1798000000000,"kind":"new","title":"安装指南","content":"# 安装指南","summary":"新建文档","sharedBy":"成员甲"}
  ]}],
  "reports":[]
}
```

- 普通文档传 content，正文最长 100 万 UTF-16 代码单元。单独的 DITA 文件为 XML 源码。Word 传提取后的正文，原件用可选的 wordOriginal 字段传 Base64，原件最多 20 MB。
- DITA 项目用 zip 字段传完整压缩包的 Base64，保留地图、主题和资源。目录结构、资源变化或 Word 原件更换时，请分配新 id 另存，避免破坏旧版本排版。文件夹无需 download。
- 单个请求超时为 120 秒，每批上传、下载分别限制约 192 MiB 序列化内容，DITA 包适用枪手的 128 MB 项目限制。

### 3. commit 原子新增或更新

```json
{
  "protocol":2,"space":"manuals","action":"commit","revision":"r15",
  "items":[
    {"id":"bdea97d7-7dfe-42b5-9f1c-749e2e190349","parent":"ac31515b-39b4-4027-9b97-3d5fbebcdac1","name":"安装指南","format":"md","content":"# 新版安装指南",
      "history":[{"path":"","versions":[
        {"group":"g1","created":1798000000000,"kind":"new","title":"安装指南","content":"# 安装指南","summary":"新建文档"},
        {"group":"g2","created":1798000010000,"kind":"manual","title":"安装指南","content":"# 新版安装指南","summary":"更新标题"}
      ]}],"reports":[]}
  ]
}
```

```json
{"protocol":2,"space":"manuals","member":"成员乙","revision":"r16","items":[{"id":"bdea97d7-7dfe-42b5-9f1c-749e2e190349","etag":"t9"}]}
```

仅更新 items 中列出的项目，其他项目保持不变。文件夹只传元数据。先核对空间 revision，再以单个事务写入整个批次，成功后返回提交人 member、新 revision 和每个提交项的新 etag。禁止部分成功。成员名由服务器根据令牌确定。

每篇文档上传完整 history。普通文档只有一个空路径，DITA 项目按源文件相对路径分组，保留成员顺序，同一 group 的节点组成一次整篇修订。每组 versions 按版本顺序排列，首项须为 new 或 import。服务端校验旧时间线是新时间线的前缀，只接受追加，并为新增项写入 sharedBy。成员名表示将记录提交到空间的人。AI 记录还包含模型名称、修改要求、摘要、检查规则、问题和技能版本。显示编号、对比与统计可由快照重建。

reports 以报告 id 去重，保存该篇检查时的版本、要求、问题、复查结论、技能版本和同步成员。涉及未共享文件的跨文档结论不上传。共享记录不传输密钥、技能正文或附加资料。成员若需复查，请选择本机技能发起新检查。字段定义和校验详见源码 `src/sharedHistory.js`。

download 或 commit 的 revision 过期时返回 HTTP 409 或 412。未认证返回 401，无权限返回 403，超限返回 413。枪手在确认时重新读取清单并校验预览，本机先用事务保存下载内容，再提交上传。上传失败时保留已下载版本，重新检查即可核对实际结果。

## 本机记录

`onlineSpace` 记录绑定空间和同步时间，`onlineLinks` 保存标识映射与上次同步状态。versions 和 sharedReports 保存供离线阅读的共享快照及报告。本机完整检查记录仍保留在 audits 与 auditSteps 中。移动保留历史，另存独立建档。两边同时修改时，原本机分支会完整移回本地文件夹，服务端历史保留，可将本机正文追加到共享时间线。
