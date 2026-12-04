# 提交到 Microsoft Store

这份文档说明如何把 `Markdown 阅读器` 打成符合 Microsoft Store 规范的 MSIX 包、提交前需要准备什么，以及本地怎么验证安装包。

## 产物

运行 `node scripts/msix.mjs`（或 `npm run msix`）会在 `build/msix/` 下产出：

| 文件 | 用途 |
| --- | --- |
| `MarkdownReader_1.0.0.0_x64.msix` | **未签名包**，提交到 Partner Center 用 |
| `MarkdownReader_1.0.0.0_x64_test-signed.msix` | 自签名包，仅用于本机/内部测试 |
| `test-cert.pfx` / `test-cert.cer` | 测试证书（自动生成，密码见 `msix.config.json`） |
| `install-test-msix.ps1` / `安装测试包.cmd` | 一键「信任证书 + 安装测试包」，会请求管理员权限 |

只出未签名包：`node scripts/msix.mjs --unsigned-only`。

## 1. 先预留应用名称

Store 里的应用名和包身份都来自 Partner Center：

1. 打开 [Partner Center](https://partner.microsoft.com/dashboard) → **应用和游戏** → **新建产品** → 预留名称。
2. 进入产品 → **产品标识**（Product identity），里面有三项：
   - **包/应用名称（Name）**：形如 `12345Publisher.MarkdownReader`
   - **发布者（Publisher）**：形如 `CN=1A2B3C4D-...`
   - **发布者显示名称（PublisherDisplayName）**

## 2. 把身份写进清单

复制配置模板并填入上面三项：

```powershell
Copy-Item msix.config.example.json msix.config.json
```

```json
{
  "identityName": "12345Publisher.MarkdownReader",
  "publisher": "CN=1A2B3C4D-5678-90AB-CDEF-1234567890AB",
  "publisherDisplayName": "你的发布者名称",
  "displayName": "Markdown 阅读器",
  "description": "轻量的 Markdown 阅读器：目录导航、Mermaid 图表、数学公式与代码高亮。",
  "architecture": "x64",
  "certificatePassword": "markdown-reader"
}
```

也可以临时用命令行覆盖：

```powershell
node scripts/msix.mjs --identity-name=12345Publisher.MarkdownReader --publisher="CN=..." --publisher-display-name="你的发布者名称"
```

> 占位身份（默认 `MarkdownReader.Local`）只适合本地测试；提交前必须换成 Partner Center 的值，否则审核会拒。

## 3. 构建并提交

```powershell
npm run package      # 生成 dist/MarkdownReader（便携版，MSIX 的输入）
node scripts/msix.mjs --unsigned-only
```

把 `build/msix/MarkdownReader_<版本>_x64.msix` 上传到 Partner Center 的 **包** 页面。Store 会在认证通过后用微软证书重新签名，所以提交未签名包即可。

版本号来自 `package.json` 的 `version`，MSIX 要求四段（`1.0.0` 会自动补成 `1.0.0.0`），且每次提交必须比上一次大。

## 4. 本地验证测试包

自签名包要在**本机**装成功，需要先把测试证书放进「受信任的人」（机器级，需要管理员）：

```powershell
# 会弹 UAC，自动完成「信任证书 + 安装」
.\build\msix\安装测试包.cmd
```

或者手动：

```powershell
certutil -addstore TrustedPeople build\msix\test-cert.cer
Add-AppxPackage -Path build\msix\MarkdownReader_1.0.0.0_x64_test-signed.msix
```

卸载：

```powershell
Get-AppxPackage -Name 'MarkdownReader.Local' | Remove-AppxPackage
```

> 说明：测试证书是**自签名**的，只适合本机/内测，不能对外分发。正式分发走 Store 或企业代码签名证书。

## 5. MSIX 与便携版的区别

| 项目 | 便携版（`安装到本用户.cmd`） | MSIX |
| --- | --- | --- |
| 安装位置 | `%LOCALAPPDATA%\Programs\MarkdownReader` | WindowsApps（由系统管理） |
| 右键菜单 | 安装脚本写 HKCU 注册表 | 清单里的 `windows.fileTypeAssociation` |
| 卸载 | 设置 → 应用，或 `卸载.cmd` | 设置 → 应用（系统卸载） |
| 管理员权限 | 不需要 | 不需要（Store 安装） |
| 自动更新 | 手动 | 由 Store 负责 |

MSIX 版本不会写注册表、不会自带卸载器，符合 Store 的安装/卸载规范。

## 6. 提交前清单

- [ ] `msix.config.json` 里是 Partner Center 的真实身份
- [ ] `package.json` 版本号已递增
- [ ] `npm test`、`npm run smoke` 通过
- [ ] 本地装过测试包，能启动、能打开 `.md`
- [ ] 商店资料：应用名称、简短描述、详细描述、分类（建议「 productivity / 效率」）
- [ ] 截图：至少 1 张，1366×768 或更大（PNG）
- [ ] 隐私政策：本应用不收集个人数据；若 Partner Center 要求 URL，可托管一页说明
- [ ] 支持联系方式（邮箱或网站）
- [ ] 年龄分级问卷
- [ ] 定价与可用市场

## 7. 常见问题

**「0x80073CF0 / 0x800B0109」安装失败**
证书没被信任，或签名证书的 Subject 与清单里的 Publisher 不一致。用 `安装测试包.cmd` 完成证书信任；清单 Publisher 与证书 Subject 必须逐字符相同（`node scripts/msix.mjs` 生成的自签名证书会严格匹配）。

**「0x80073CF3」依赖缺失**
本包只依赖 `Microsoft.Windows.Desktop`（`10.0.19041.0` 起），不需要额外框架包。

**想换图标**
改 `scripts/make_icon.py`（应用图标）与 `scripts/make_store_assets.py`（磁贴/商店图），重新运行两个脚本后再打包。

**Store 显示的名字不对**
`Identity/Properties/DisplayName` 与 `uap:VisualElements` 的 `DisplayName` 都来自 `msix.config.json` 的 `displayName`。
