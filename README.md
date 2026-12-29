<div align="center">

<img src="src-tauri/icons/icon.png" alt="MyWord Logo" width="96" height="96" />

# MyWord

**极致轻量、清透雅致的 Windows 桌面 `.txt` / `.md` 记事本，内置离线桌面日历与待办挂件**

[![Tauri 2](https://img.shields.io/badge/Tauri-2.x-24C8DB?style=flat-square&logo=tauri&logoColor=white)](https://tauri.app/)
[![React 18](https://img.shields.io/badge/React-18-61DAFB?style=flat-square&logo=react&logoColor=111827)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![CodeMirror 6](https://img.shields.io/badge/CodeMirror-6-D30707?style=flat-square&logo=codemirror&logoColor=white)](https://codemirror.net/)
[![Platform Windows](https://img.shields.io/badge/Platform-Windows-0078D6?style=flat-square&logo=windows&logoColor=white)](#本地开发与打包)
[![License MIT](https://img.shields.io/badge/License-MIT-3B5BDB?style=flat-square)](./LICENSE)

</div>

---

MyWord 基于 **Tauri 2 (Rust + WebView2) + React 18 + TypeScript + CodeMirror 6** 构建，面向追求低干扰、高响应与本地数据可控的 Windows 写作与日常记录场景：打开即写、`Ctrl+S` 零弹窗快存，同时兼顾精致的 Markdown 双管线排版、编码保真的纯文本编辑以及与每日笔记联动的离线桌面日历待办挂件。

## 核心亮点

### 1. 清透瓷白 × 炭墨黑双主题与统一图标美学

- **双套明暗视觉体系**：内置 **清透瓷白（Porcelain White）** 与 **炭墨黑（Velvet Obsidian）** 两套语义配色，支持浅色 / 深色 / 跟随系统自动切换；主窗口画布、代码高亮色板与桌面日历 Windows Acrylic 毛玻璃色温保持统一。
- **全新品牌与系统图标**：采用「瓷白玉佩」主应用图标与高锐度专用系统托盘图标，配套定制 Windows NSIS 安装程序横幅/侧栏视觉资产，并自动完成 `.md` / `.txt` 文件关联图标迁移与系统外壳刷新。
- **统一轻双色 UI 图标**：全站图标统一 `strokeWidth=1.7` 线条规格与轻双色（Subtle Duotone）语义填充（文件夹、日记本、Markdown 徽标、置顶图钉），搭配 1px 像素对齐的原生 Windows 11 窗口控制按钮。

### 2. 双管线精致 Markdown 渲染与多格式导出

编辑态 **Live Preview（CodeMirror 6）** 与 **分屏预览 / 纯预览 / 导出管线（`markdown-it` + `highlight.js`）** 视觉高度统一：

- **舒适阅读排版**：`760px` 居中阅读版心，H1–H6 清晰层级与章节锚点装饰，支持纯编辑 / 左右分屏滚动同步 / 纯预览三态切换（`Ctrl+E`）。
- **轻卡片化表格**：去冗余竖线、柔和斑马纹、表头防断行与 `tabular-nums` 等宽数字对齐；Live Preview 编辑态表格支持直接拖选复制文本，单击即可切回源码编辑。
- **语义代码卡片**：自带语言顶栏徽章与一键复制按钮，配备 12 色明暗语义高亮；支持常见编程语言及 `bash` / `powershell` / `diff` / `toml` 等配置与脚本语法，特别支持 `echarts` / `followups` / `geojson` JSON 领域别名及无语言标签的纯 JSON 自动识别。
- **连贯引用与 5 色 Callout**：连贯多行引用块视觉样式，完整支持 Obsidian / GitHub 风格 5 色提示框（`[!NOTE]`、`[!TIP]`、`[!IMPORTANT]`、`[!WARNING]`、`[!CAUTION]`）。
- **图表与富元素支持**：
  - 内置 **Mermaid** 图表渲染，随明暗主题自动重绘，悬浮即可一键复制源码；
  - 矢量 SVG 任务清单，预览态与编辑态均可直接勾选并双向写回源码；
  - 渐隐分割线、居中图片与自动图注（粘贴截图自动保存至同级 `./assets/`）；
  - 在保持 XSS 安全（禁用原始 HTML）的前提下，原生支持 `<kbd>` 按键、`<details>/<summary>` 折叠块与脚注 `[^id]`。
- **多格式一键导出**：支持**复制带内联样式的富文本**（适配飞书文档、Word、邮件客户端粘贴）、**导出独立 HTML**、**打印导出 PDF**，以及**剥离语法标记导出纯文本 `.txt`**。

### 3. 轻快可靠的本地笔记工作流

- **零弹窗首行快存 & 混合智能保存**：新建标签页直接记录，按 `Ctrl+S` 自动按首行标题（或时间戳）命名并保存至默认笔记目录（默认 `文档/MyWord`）；默认工作区内笔记自动防抖保存，外部磁盘文件默认手动保存以防误改；所有未落盘草稿持久化至 `%APPDATA%/MyWord`，意外关闭自动恢复。
- **编码与换行符原样保真**：自动识别并保留 **UTF-8 / UTF-8 BOM / GBK / GB18030 / UTF-16LE / UTF-16BE** 编码以及 **LF / CRLF** 换行符，状态栏支持 `.md ↔ .txt` 无损原地切换。
- **本地历史快照与安全操作**：内置 `.history/` 本地版本快照与一键回溯恢复，支持外部文件变更检测提醒，删除笔记默认移入系统回收站，支持一键清理未引用图片附件。
- **目录树分类与无损迁移**：侧边栏支持文件夹视图 / 日期归档视图、置顶笔记及多级文件夹拖拽分类（内置防循环嵌套校验）；移动或重命名笔记与文件夹时，自动同步迁移关联的 `./assets/` 图片附件与 `.history/` 历史快照，确保不裂图、不丢历史。
- **高效检索与双链知识网络**：
  - 侧边栏跨文件多词全文检索（`Ctrl+Shift+F`）；
  - `Ctrl+P` 快速切换笔记，输入 `>` 或按 `Ctrl+Shift+P` 唤起命令面板；
  - 支持 `[[WikiLinks]]` 双链自动补全与点击跳转，右侧面板聚合文档目录大纲（TOC）与反向链接；
  - 全中文当前文档查找与替换面板（含实时匹配计数）。
- **系统级轻集成**：可选系统托盘常驻、全局快捷键快速呼出/隐藏（默认 `Ctrl+Alt+N`，可在设置中自定义）以及单实例文件关联打开。

### 4. 离线桌面日历与待办挂件

- **Windows Acrylic 毛玻璃独立窗口**：默认锚定桌面右上角并贴合桌面底层（不占任务栏、不入 `Alt+Tab`、`Win+D` 显示桌面不消失）；支持锁定位置防误拖、28%–98% 透明度滑块、独立毛玻璃主题（跟随系统 / 浅色 / 深色）、自定义每周起始日（周一 / 周日）与 Windows 开机静默自启。
- **完整离线中国日历**：内置离线农历、二十四节气、法定节假日（`休` / `班` 角标）以及每日待办与笔记状态圆点。
- **右侧锚定左展每日抽屉**：点击任意日期向左侧平滑展开当日面板（支持一键固定常驻双栏），顶部展示公历日期、星期、农历/节庆与待办完成进度；支持回车快加待办、高 / 中 / 普通三档优先级色标循环切换、重复任务（每天 / 工作日 / 每周）完成后自动生成下一次待办，以及过期未完成待办一键顺延至今日。
- **双轨存储与主编辑器实时联动**：待办结构化存于默认目录下的 `.calendar/todos.json`，每日随手记存于纯净的 `daily/YYYY-MM-DD.md`，支持一键在 MyWord 主编辑器完整打开，也可在主编辑器中使用 `Ctrl+Shift+T` 将当前行或选中文本推送为今日待办。

---

## 常用快捷键

### 全局与窗口管理

| 快捷键 | 功能 |
| --- | --- |
| `Ctrl+Alt+N` | 全局呼出 / 隐藏 MyWord 主窗口并聚焦编辑区（可在设置修改） |
| `Ctrl+P` | 快速切换笔记（输入 `>` 切至命令模式，`Ctrl+Enter` 新标签打开） |
| `Ctrl+Shift+P` | 直接打开命令面板 |
| `Ctrl+S` | 快速保存（新建笔记零弹窗按首行命名落盘默认目录） |
| `Ctrl+Shift+S` | 另存为 |
| `Ctrl+N` / `Ctrl+W` | 新建标签页 / 关闭当前标签页 |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | 切换至下一个 / 上一个标签页 |
| `Ctrl+O` | 打开本地 `.txt` / `.md` 文件 |
| `Ctrl+E` | 循环切换 Markdown 视图（纯编辑 / 左右分屏 / 纯预览） |
| `Ctrl+\` | 展开 / 收起左侧边栏 |
| `Ctrl+Shift+F` | 展开侧边栏并聚焦跨文件全文检索 |
| `Ctrl+,` | 打开应用设置 |

### 编辑器与 Markdown 快捷排版

| 快捷键 | 功能 |
| --- | --- |
| `Ctrl+F` | 打开全中文查找与替换面板（含实时匹配计数） |
| `Ctrl+B` / `Ctrl+I` | 粗体 / 斜体 |
| ``Ctrl+` `` / `Ctrl+Shift+X` | 行内代码 / 删除线 |
| `Ctrl+K` | 插入链接（选中文字粘贴 URL 亦可自动包裹为 `[文字](URL)`） |
| `Ctrl+1` ~ `Ctrl+4` | 切换 H1–H4 标题层级（再次按下恢复正文） |
| `Ctrl+Shift+L` | 切换当前行任务清单复选框（`- [ ]` ↔ `- [x]`） |
| `Alt+↑` / `Alt+↓` | 上移 / 下移当前行 |
| `Ctrl+Shift+T` | 将当前行或选中文本推送至桌面日历今日待办 |

---

## 技术栈与项目结构

| 层级 | 核心技术 |
| --- | --- |
| 桌面框架与后端 | Tauri 2、Rust、WebView2、`window-vibrancy`、`chardetng` / `encoding_rs`、`notify`、`trash` |
| 前端界面与状态 | React 18、TypeScript 5.7、Vite 6、`lucide-react` |
| 编辑器与排版渲染 | CodeMirror 6、`markdown-it`、`highlight.js`、`mermaid` |
| 离线日历与测试 | `lunar-typescript`、Vitest、Cargo Test |

```text
myword/
├── index.html                   # 主窗口入口
├── calendar.html                # 独立桌面日历挂件窗口入口
├── src/
│   ├── App.tsx                  # 主窗口多标签工作台、快捷键与命令面板
│   ├── calendar/                # 桌面日历挂件主视图与左展每日抽屉
│   ├── components/              # 标题栏、侧边栏、编辑器、预览、大纲/反链、历史快照、设置等组件
│   ├── editor/                  # CodeMirror 6 Live Preview、代码语言注册、中文搜索、双链补全与编辑键位
│   ├── services/                # Markdown 渲染、Mermaid 渲染、富文本/HTML 导出、农历计算、Tauri API
│   ├── styles/                  # Porcelain White / Velvet Obsidian 语义令牌与组件/排版/日历样式
│   ├── types/                   # 前后端共享 TypeScript 类型定义
│   └── utils/                   # 剪贴板、目录树、标签管理、双链解析与字数统计工具
└── src-tauri/
    ├── tauri.conf.json          # Tauri 2 应用配置、文件关联与 NSIS 打包配置
    ├── icons/                   # 瓷白玉佩应用图标、专用托盘图标与 NSIS 视觉资源
    ├── nsis/                    # Windows NSIS 安装脚本与图标缓存刷新钩子
    └── src/                     # Rust 核心模块（文件/附件迁移、编码保真、历史快照、日历待办、桌面贴底、文件监听）
```

---

## 本地开发与打包

### 环境准备（Windows 10 / 11）

1. **Node.js 20+**（含 `npm`）
2. **Rust 工具链**（通过 [rustup](https://rustup.rs/) 安装，支持 MSVC 或 GNU 工具链）
3. **WebView2 Runtime**（Windows 11 默认内置，Windows 10 如缺失可安装 Evergreen Runtime）
4. 若使用 MSVC 工具链构建，需安装 **Visual Studio Build Tools**（「使用 C++ 的桌面开发」工作负载）

### 常用命令

```powershell
# 安装前端依赖
npm install

# 启动 Tauri 桌面端热重载开发
npm run tauri dev

# 前端类型检查
npx tsc --noEmit

# 运行前端单元测试（Vitest）
npm test

# 构建前端静态资源
npm run build

# 运行 Rust 后端检查与单元测试
cd src-tauri
cargo check --bin myword
cargo test

# 打包 Windows NSIS 安装程序（含 .txt / .md 文件关联）
cd ..
npm run tauri build
```

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源，版权所有 © 2026 songpeicheng。
