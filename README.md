# Markdown 阅读器（Markdown Reader）

> 想快速了解这个项目？看 [docs/INTRO.md](docs/INTRO.md)：一句话定位、能力清单、技术取舍与验证方式。

一个独立运行的 Markdown 阅读器：双击或右键即可打开 `.md` / `.markdown`，不需要编辑器、浏览器插件或 DSH。窗口是 Windows 11 风格的无边框标题栏，跟随系统 Mica 材质与深浅色。

阅读能力来自 DSH 的 `dsh-markdown` 插件（目录栏、Mermaid、公式），这里重写成不依赖宿主的实现，并补上独立应用该有的东西：打开文件、拖拽、最近文件、文中查找、缩放、文件改动提醒、右键菜单，以及 **Microsoft Store 可用的 MSIX 安装包**。

## 功能

- **目录栏**：H1–H3，点击平滑跳转，滚动时高亮当前章节；滚到底部自动高亮最后一节；目录自身会跟随滚动。正文窄于 560px 时自动收成右上角「目录」胶囊 + 浮层，宽窗可「固定在左侧」。
- **Mermaid**：```mermaid 围栏渲染成 SVG，点击打开 50%–400% 缩放浮层（按钮、`Ctrl` + 滚轮、`+`/`-`、`0` 适应窗口）。解析失败保留代码块。
- **公式**：`$...$`、`$$...$$` 与 ```math 围栏用 KaTeX 渲染。
- **代码块**：语言标签、悬停出现复制按钮、常见语言高亮。
- **frontmatter**：YAML 渲染成键/值表；非法 YAML 原样显示。
- **图片**：相对路径按文档目录解析（内部 `mdview://` 协议），点击放大。
- **多标签页**：同时打开多个文档，每个标签保留自己的滚动位置与目录；重复打开同一文件会切到已有标签。标签可点 × 或鼠标中键关闭，`Ctrl+Tab` 循环切换，`Ctrl+1`…`Ctrl+9` 直达。
- **应用能力**：打开对话框、拖拽、最近文件、`Ctrl+F` 查找（带匹配计数）、页面缩放、浅/深/跟随系统主题、文件外部修改提示、单实例、阅读进度条。

## 安装

### 方式一：便携版 + 右键菜单（推荐给自己用）

`dist\MarkdownReader\` 整目录可拷贝到任意位置直接运行。双击 **`安装到本用户.cmd`**：

```
Markdown 阅读器 安装程序
安装位置：C:\Users\<你>\AppData\Local\Programs\MarkdownReader

[步骤] 复制程序文件
[步骤] 注册右键菜单与「打开方式」
[步骤] 写入卸载项
```

安装时会问一次是否**同时把 `.md` / `.markdown` 设为默认打开程序**（回车 = 只用右键菜单）。全部写 HKCU，不需要管理员。卸载：设置 → 应用 → Markdown 阅读器，或安装目录里的 `卸载.cmd`。

### 方式二：MSIX（Microsoft Store / 侧载）

```powershell
npm run package
node scripts/msix.mjs                 # 未签名包 + 自签名测试包
.\build\msix\安装测试包.cmd            # 本机测试：信任测试证书并安装（会请求管理员）
```

提交 Store 需要 Partner Center 的应用身份，完整流程见 [docs/STORE.md](docs/STORE.md)。

## 快捷键

| 快捷键 | 作用 |
| --- | --- |
| `Ctrl+O` | 打开文件（新标签） |
| `Ctrl+W` | 关闭当前标签 |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | 下一个 / 上一个标签 |
| `Ctrl+1` … `Ctrl+9` | 跳到第 N 个标签 |
| `Ctrl+F` | 查找；`Enter` 下一个，`Shift+Enter` 上一个，`Esc` 关闭 |
| `Ctrl+Shift+O` | 显示/隐藏目录 |
| `Ctrl` + `+` / `-` / `0` | 放大 / 缩小 / 恢复 100% |
| `Ctrl+R` | 重新读取当前文件 |
| `Esc` | 关闭浮层 / 查找栏 / 菜单 |

## 开发

需要 Node.js 18+（开发机用 24）。Electron 二进制默认从 npm 镜像下载：

```powershell
npm install
node node_modules\electron\install.js   # 若 dist 没下载下来，手动补一次

npm run build      # 构建渲染层 → build/renderer
npm run dev        # 构建并启动
npm test           # 目录规则单测
npm run smoke      # 构建并跑冒烟测试（真实 Electron 里断言 DOM）
npm run package    # 构建 + 组装 dist/MarkdownReader
npm run tools      # 下载 makeappx/signtool（NuGet BuildTools，免 SDK）
npm run msix       # 打包 MSIX（u盘/本地测试）
```

目录结构：

```
electron/
  main.cjs        主进程：窗口（无边框 + Mica）、文件读写、mdview:// 协议
  preload.cjs     渲染层唯一的桥（contextIsolation + sandbox）
installer/
  install.ps1     便携版安装：复制、右键菜单、打开方式、卸载项
  uninstall.ps1   便携版卸载
src/
  index.html
  renderer/
    app.js        工具栏、加载、目录联动、查找、缩放、主题、拖拽
    markdown.js   marked + GFM + KaTeX + 高亮 + frontmatter + 相对图片
    outline.js    目录规则（从 DSH 插件移植，单测覆盖）
    diagram.js    Mermaid 渲染、主题重绘、缩放浮层
    styles.css    浅/深色令牌、卡片式正文、标题栏
scripts/
  build.mjs            esbuild 打包渲染层
  package.mjs          组装便携目录
  msix.mjs             MSIX 清单 + makeappx + 签名
  fetch-sdk-tools.mjs  从 NuGet 取 makeappx/signtool
  sign-appx.ps1        SignerSignEx2 签名（SDK 免安装方案）
  install-test-msix.ps1 提权信任测试证书并安装
  make_icon.py         应用图标
  make_store_assets.py 磁贴/商店图
  test/                目录规则单测
docs/STORE.md    Store 提交流程与清单
sample/          演示文档与示例图片
```

冒烟测试会真的启动 Electron，加载 `sample/demo.md`，断言：标题与目录条数、唯一高亮项、Mermaid SVG、代码块与复制按钮、KaTeX、frontmatter、图片解码宽度、查找计数、滚到底部末节高亮。

## 已知限制

- 目录只认 ATX 标题；只列到三级；少于两个标题不显示目录。
- 默认程序受 Windows `UserChoice` 保护，脚本只能删旧记录再写 ProgID，系统可能仍要求确认一次。
- 自签名 MSIX 需要管理员信任证书，仅用于本机测试；正式分发走 Store 或企业代码签名证书。
- 超过 32MB 的文件会被拒绝读取。
- 在受限的 CI/沙箱里 Electron 可能需要 `--no-sandbox` 与可写的 `--user-data-dir`；安装与 MSIX 打包不受影响。
