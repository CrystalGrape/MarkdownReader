---
title: Markdown 阅读器演示
author: 本地示例
tags:
  - markdown
  - 演示
created: 2026-12-04
---

# Markdown 阅读器演示

这是一份用来验收阅读器各项能力的文档：目录、代码高亮、表格、**Mermaid**、数学公式、脚注和图片。

把这份文件拖进窗口，或者用右键菜单打开它。左侧的目录会跟随滚动高亮当前章节。

## 文本与内联标记

普通段落、*斜体*、**粗体**、~~删除线~~、`行内代码`，以及一条[外部链接](https://commonmark.org/)。

> 引用块里的内容不进入目录，但正文照常渲染。
>
> ## 引用里的标题不会出现在目录中

### 任务列表

- [x] 移植目录栏与滚动高亮
- [x] 移植 Mermaid 图表与缩放浮层
- [ ] 顺手把你自己的长文档也测一遍

## 代码

代码块带语言标签和复制按钮，未知语言退化为纯文本。

```js
// 计算目录里的当前章节
function activeRow(nodes, line) {
  let index = 0
  for (let position = 0; position < nodes.length; position += 1) {
    const node = nodes[position]
    if (node !== null && node.getBoundingClientRect().top <= line) index = position
  }
  return index
}
```

```bash
# 安装到当前用户，不需要管理员权限
./MarkdownViewer.exe --install

# 静默卸载
./MarkdownViewer.exe --uninstall --yes
```

```
没有语言标记的代码块保持原样。
```

## 表格

| 能力 | 来源 | 状态 |
| --- | --- | :---: |
| 目录栏 / 滚动高亮 | DSH 插件规则 | 已移植 |
| Mermaid + 50%–400% 缩放 | DSH 插件 | 已移植 |
| KaTeX 数学公式 | 内置预览 | 已移植 |
| 右键菜单注册 | 新增 | 已实现 |

## Mermaid 图表

```mermaid
flowchart LR
  A[打开 .md] --> B{有标题吗}
  B -- 两个以上 --> C[渲染目录栏]
  B -- 不足 --> D[只渲染正文]
  C --> E[滚动跟随高亮]
  E --> F[点击跳转章节]
```

```mermaid
sequenceDiagram
  participant U as 用户
  participant V as 阅读器
  participant W as Windows
  U->>W: 右键 .md 文件
  W->>V: MarkdownViewer.exe "文档.md"
  V-->>U: 渲染正文 + 目录
```

点击图表可以打开缩放浮层：按钮、`Ctrl` + 滚轮、`+` / `-`、`0` 适应窗口、`Esc` 关闭。

## 数学公式

行内公式：当 $a \ne 0$ 时，方程 $ax^2 + bx + c = 0$ 有两个根。

块级公式：

$$
x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}
$$

```math
\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}
```

## 图片

相对路径的图片按文档所在目录解析：

![示例配图](image.png)

## 脚注与细节

这里有一个脚注[^1]，还有 `C#` 这种以井号结尾的标题名。

[^1]: 脚注内容会渲染在文末。

### 更深的层级

#### 四级标题（不进目录）

四级及更深的标题仍在正文中显示，只是不占目录位置。

## 长文档滚动

下面重复若干段，用来验证长文档里目录的吸顶与自动滚动。

### 第一节

滚动到这里时，目录里的「第一节」会高亮，并且目录自身会把这一项滚进可见范围。

正文继续，重复几行文字让页面足够长。Markdown 的价值在于结构清晰、版本可控、渲染一致。

### 第二节

继续滚动。注意顶部工具栏始终吸顶，目录栏也保持独立滚动，不影响正文。

文本、列表、表格、代码都可以在同一份文档里混排，这正是阅读器要处理的日常。

### 第三节

这是倒数第二节。滚到底部时，最后一节会被强制高亮——因为末尾内容往往不足一屏，永远越不过判定线。

### 第四节

到这里就是文末了。此时目录应高亮「第四节」，即使它的标题位置没有到达视口顶部。
