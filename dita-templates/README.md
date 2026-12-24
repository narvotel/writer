# 稿迹 DITA 模板接入

打开一篇 DITA 文件或地图，在文件名旁点「模板」。先将当前项目切换为「技术手册」，可用内置示例「核对改动并保存」查看正文与对比。选择保存在当前浏览器。项目内所有主题和地图共用一套，单篇导入的文件可以单独指定。「跟随默认模板」会采用上方的 DITA 默认值。「稿迹内置排版」可独立选回。

## 根据手头材料选择入口

| 公司提供的材料 | 接入方法 |
| --- | --- |
| 一份独立的 CSS | 点「导入 CSS」，选择文件并应用。选择器须能匹配稿迹生成的 HTML。 |
| 多份 CSS、字体、图片等 | 保留各文件之间的相对路径，点「导入模板文件夹」。用 `template.json` 明确入口和加载顺序。ZIP 请先解压。 |
| 已发布的 HTML 样例 | 复制样例中的正文外层容器到 `template.html`，把样例正文替换成独占文本节点的 `{{content}}`。用 `publish.yaml` 映射元素类名，配套 CSS 和资源一起导入。 |
| 排版参数或发布配置 | 把能对应的规则写入下文的 `publish.json` 或 `publish.yaml`。专有参数若依赖公司的转换逻辑，使用本机发布接口。 |
| DITA-OT 插件、XSLT、命令行、公司发布 API | 由已有发布工具或适配服务按下面的本机接口返回 HTML。稿迹不执行模板中的程序，也不直接解释专有配置。 |

导入会在 `dita-templates/import-…/` 创建独立副本，模板设置里可查看实际路径。一次最多 500 个文件，合计 20 MB，单个资源最多 16 MB。只导入根目录中的模板与发布配置、HTML 模板，以及各级目录中的 CSS、字体和图片。请选专用目录，检查提示的跳过文件数量。

也可以复制 [technical-manual](technical-manual/) 到 `dita-templates/company/`，直接编辑。点「重新加载」即可生效，无须重新编译或重启。目录名是模板标识，更新同一个模板请修改原目录。删除目录后应用会提示并临时使用内置排版。迁移时请同时备份模板目录和 data 目录。

## 模板目录

所有文本使用 UTF-8。每份配置可选 JSON、YAML 或 YML 中一种，单份配置及 HTML 模板各限 256 KB。放入 `style.css` 即可使用最简单的模板。下例展示多文件模板。

```text
dita-templates/company/
  template.json
  publish.yaml
  template.html
  css/base.css
  css/manual.css
  fonts/manual.woff2
  images/logo.svg
```

`template.json` 示例

```json
{
  "name": "公司产品手册",
  "description": "在线帮助中心",
  "mode": "replace",
  "styles": ["css/base.css", "css/manual.css"],
  "bodyClass": "help-page",
  "articleClass": "topic-content"
}
```

- `extend` 为默认值，在内置排版上叠加公司样式。`replace` 仅加载公司样式和稿迹的对比标记、分栏规则。保留浏览器默认样式。样式位于独立预览页，支持 `:root`、`body`、`@font-face`、`@import` 和相对路径。例如 `css/manual.css` 中可写 `url('../fonts/manual.woff2')`。仅支持本地资源和内嵌图片、字体，远程资源不会加载。
- `styles` 使用相对模板根目录的路径，以正斜杠分隔，按数组顺序加载，最多 32 份。若省略会查找 `style.css`。从界面导入无配置且无 `style.css` 的文件夹时，自动列入文件夹中所有 CSS。请检查依赖及顺序。支持 WOFF/WOFF2、TTF、OTF、PNG、JPEG、GIF、WebP、BMP、ICO、AVIF、SVG。
- `bodyClass` 添加到预览页 body，`articleClass` 添加到正文根元素。可用空格分隔多个类名。

`template.html` 可以省略。保留正文外层所需的结构，例如

```html
<main class="help-center">
  <div class="document">{{content}}</div>
</main>
```

占位符只出现一次。模板和接口返回的 HTML 会按允许的正文元素重新构建。常见容器、标题、列表、表格、代码块、图片以及类名、ID 和常用数据属性可保留。脚本、内联事件、内联样式、样式标签、表单和嵌入式页面会被忽略。请将 CSS 放在独立文件内。HTML 中的图片以模板目录为基准。请使用可信模板，样式可能隐藏部分内容，可在 XML 源码中核对。

## 内置 DITA 转换规则

`publish.yaml` 示例

```yaml
keepContainers: true
outputclass: true
elements:
  task: { className: "topic task-topic" }
  taskbody: { className: "body" }
  section: { tag: section, className: "chapter" }
  title: { className: "heading" }
  note: { className: "notice-box" }
  entry: { className: "cell" }
notes:
  warning: 警告
  tip: 使用技巧
labels:
  prereq: 准备事项
  result: 操作结果
figurePrefix: "图 {n}　"
tablePrefix: "表 {n}　"
```

- 模板模式下，常用渲染节点附带 DITA 名称类名、`data-dita`、`data-type`、`data-outputclass`。例如 `[data-dita="note"][data-type="warning"]`。`outputclass` 默认开启，可把原文的 outputclass 追加为 CSS 类名。`keepContainers` 默认关闭，开启后保留主题、正文和节等容器，适合依赖父子关系的样式。
- `elements` 的键为 XML 元素本地名。`className` 追加类名。`tag` 可选 div、span、p、section、article、aside、strong、em、code、h1 至 h6。建议表格、列表、图片等已有语义的结构只追加类名。转换器生成的辅助元素、引用展开、题注等与源 XML 无法逐个对应。
- `notes` 按 note 的 type 指定标题，`labels` 用于 prereq、context、result、postreq、stepresult 等段落。图表前缀中的 `{n}` 是当前文档内的顺序号。若平台 CSS 自带编号，可把前缀设为 `""`。
- 正文、历史版本、AI 待保存内容和对比都使用当前所选模板。分栏时每侧保留完整文章和独立编号，共用滚动区域，左右段落高度可能不同。「仅显示改动」按渲染后的顶层块过滤，启用容器后可能包含整个章节。XML、版本数据和导出项目不变。模板不会跟随版本保存。

## 本机发布接口

适合必须通过公司工具才能生成正确正文结构的情况。需要一个运行中的本地适配服务。请由了解公司发布流程的同事核对数据处理方式后再启用。接口默认关闭。

1. 先准备 `dita-templates/company/`，至少放一份 `template.json`，例如 `{"name":"公司发布","mode":"replace","styles":[]}`。按实际情况补齐样式和外层结构。
2. 在稿迹根目录下单独新建 `data/dita-publishers.json`。键是模板目录名，值为本机适配服务地址，下方端口仅作示例。此文件不随模板导入。
3. 重新加载，选择带「本机发布」标记的模板，确认授权后应用。切回内置排版可停用。移除绑定后请重新加载并选择模板。

```json
{
  "company": "http://127.0.0.1:8787/render"
}
```

服务接收 HTTP POST 和 UTF-8 JSON，例如

```json
{
  "path": "topics/start.dita",
  "format": "dita",
  "xml": "<task id=\"start\"><title>开始使用</title><taskbody/></task>"
}
```

每次传递一份正在预览的 XML 与逻辑路径、格式，单篇文件的路径可为空。对比会分别请求两版，包含尚未保存的 AI 草稿。不会自动发送整个项目、图片、模型密钥或其他历史版本。需要项目上下文的适配器应自行使用对应的已授权项目副本解析引用，严禁直接把传入路径当作本机绝对路径或命令。稿迹只连接 `http://127.0.0.1:端口/路径`，不跟随重定向。

成功时请返回状态 200、`Content-Type: text/html; charset=utf-8` 及正文 HTML 片段，限 8 MB、30 秒。接口生成的正文替代内置 DITA 转换，`publish.yaml` 的标签映射不会再次执行，`template.html` 和 CSS 继续生效。正文图片优先按当前主题文件解析项目内的相对引用，其次查找模板资源。请将平台公共资源放在模板目录，避免依赖远程 URL、动态脚本或页面 head。接口出错时显示源码和错误提示。

要确认显示一致，请用同一篇 DITA、相同字体和相同窗口宽度，对照公司发布的 HTML 与稿迹的正文。优先核对标题层级、表格、提示框、图片位置和自动编号。平台独有的条件发布、键作用域、分页、交互逻辑仍取决于实际转换链及浏览器支持。
