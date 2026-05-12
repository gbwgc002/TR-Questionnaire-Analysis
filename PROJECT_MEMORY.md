# 项目记忆文档（PROJECT_MEMORY）

> 本文档用于在跨会话/跨开发者场景下快速复原项目背景、设计决策、关键代码位置与下一步计划。
> **首次阅读请按"一句话定位 → 业务背景 → 模块地图 → 关键约定 → 代码定位锚点"的顺序看。**

---

## 0. 一句话定位

一个**问卷数据分析小工具**：上传一份包含「问卷设计」+「年龄符合要求数据」两个 sheet 的 Excel（最大约 25MB），在浏览器中完成解析、预览、5 类别交叉分析、可视化数据条渲染，并可一键导出"数据分析结果"sheet 的 xlsx。技术栈：**Hono + Vite + Cloudflare Pages + Web Worker + SheetJS(xlsx) + TailwindCSS CDN**。

---

## 1. 业务背景与功能版本

### 用户原始诉求（按阶段）

| 阶段 | 需求 | 状态 |
| --- | --- | --- |
| Stage 1 | 解析 Excel 两个 sheet，预览数据并把"问卷设计"的题目描述注入到「答题数据」表头；输出格式异常的诊断报告 | ✅ 完成 |
| Stage 2 | 按 5 个类别交叉分析，每题输出小表格，支持搜索过滤，支持导出 xlsx | ✅ 完成 |
| Stage 3 | 给每个百分比单元格增加柱状图底色（按列分色），并同步到 xlsx 导出 | ✅ 完成 |
| Stage 3 微调 | ① 表头 N=xx 改为"该题该类别实际回答人数"；② 去掉红字最大值高亮；③ 题干"Q1.性别.您的性别是？"修正为"Q1.您的性别是？" | ✅ 完成 |

### 5 个分析类别（写在 parser.worker.js / app.js 双方）

```js
const CATEGORIES = [
  { key: 'overall',    label: '总体'       },  // 全量
  { key: 'india_all',  label: '印度本竞品' },  // country(OOBE) == '印度'
  { key: 'indo_all',   label: '印尼本竞品' },  // country(OOBE) == '印度尼西亚'
  { key: 'india_comp', label: '印度竞品'   },  // 印度 且 q4 != 8 且 q4 != 9
  { key: 'indo_comp',  label: '印尼竞品'   },  // 印度尼西亚 且 q4 != 8 且 q4 != 9
];
```

### 分母（denominator）规则

- **单选题**（如 `q5`）：分母 = 该类别下值非空且非 0 的用户数。
- **多选题**（如 `q6` → `q6o1..q6o12`）：分母 = 该类别下任意一个选项列 = 1 的用户数。
- **跳过**：开放题 / 情景展示题 / 跟随开放项（如 `q8o4-d1`、`q10o13-d1`）。

### 百分比展示约定

- 显示 1 位小数：`77.0%`。
- `N=0` 显示 `-`，缺失值/不适用也显示 `-`。
- 颜色：按列分色（见下表），单元格背景为 `linear-gradient` 横向数据条（左侧实色 + 右侧浅底）。

### 列色板（统一约定，前端 + Excel 同色系）

| 类别 key      | 颜色 | RGB（前端 bar） | HEX（Excel 填充） |
| ------------- | ---- | --------------- | ----------------- |
| overall       | 灰 slate    | `148,163,184` | `64748B` |
| india_all     | 黄 amber    | `245,158,11`  | `D97706` |
| indo_all      | 蓝 sky      | `14,165,233`  | `0284C7` |
| india_comp    | 绿 emerald  | `16,185,129`  | `059669` |
| indo_comp     | 紫 violet   | `139,92,246`  | `7C3AED` |

### 题干文案规则（**容易踩坑，务必注意**）

- `q.shortLabel` 已经形如 `Q1.性别`（题号 + 简短描述）。
- `q.title` 形如 `您的性别是？`（完整题目）。
- **正确拼接方式**：从 `shortLabel` 仅提取题号 `Q1`，再拼接 `title` → `Q1.您的性别是？`。
- 错误示例（曾经的 bug）：直接 `${q.shortLabel}.${q.title}` 会得到 `Q1.性别.您的性别是？`，重复显示。
- 多选题 Excel 导出前缀加 `[多选] `。

### 表头分母（Stage 3 微调）

- 每道题表头的 `N=xx` **必须是「该题该类别的有效回答人数」（= `q.categories[catKey].denominator`）**，而不是全局类别样本数 `categoryCounts[catKey]`。
- 已移除原表格底部的"回答该题人数（分母）"行（避免与表头重复）。

### 不再使用的视觉规则

- 取消了"行内最大值红字加粗"高亮（用户明确要求统一黑字）。

---

## 2. 技术栈与运行环境

- **Hono 4.12.12** + **Vite 6** + `@hono/vite-build/cloudflare-pages`
- **Wrangler 4** + **Cloudflare Pages**（部署目标）
- **PM2** 守护本地 `wrangler pages dev`（端口 3000）
- 浏览器端：**SheetJS (xlsx) 通过 CDN**，**TailwindCSS CDN**，**FontAwesome CDN**
- 解析重活全部在 **Web Worker** (`public/static/parser.worker.js`) 中执行，主线程只负责 UI

### 启动方式（沙箱内）

```bash
cd /home/user/webapp
npm run build                                 # 构建到 dist/
fuser -k 3000/tcp 2>/dev/null || true         # 释放端口
pm2 start ecosystem.config.cjs                # 起服务
curl http://localhost:3000/                   # 验证
pm2 logs webapp --nostream                    # 查日志（非阻塞）
```

`ecosystem.config.cjs` 内容（CommonJS）：

```js
module.exports = {
  apps: [{
    name: 'webapp',
    script: 'npx',
    args: 'wrangler pages dev dist --ip 0.0.0.0 --port 3000',
    env: { NODE_ENV: 'development', PORT: 3000 },
    watch: false, instances: 1, exec_mode: 'fork',
  }],
};
```

---

## 3. 项目结构与模块地图

```
/home/user/webapp/
├── src/
│   ├── index.tsx          # Hono 页面：上传区 / 进度条 / 概览卡片 / Tab 切换 / 诊断面板
│   └── renderer.tsx       # JSX renderer：注入 Tailwind/FontAwesome/xlsx CDN，加载 parser.worker.js + app.js
├── public/static/
│   ├── parser.worker.js   # 【核心】Web Worker：Excel 解析 + 5 类别分析引擎（600+ 行）
│   ├── app.js             # 【核心】主线程 UI：渲染表格、tab、导出 xlsx（~750 行）
│   └── style.css          # 滚动条 / 按钮 disabled 等自定义样式
├── ecosystem.config.cjs   # PM2 配置
├── wrangler.jsonc         # Cloudflare Pages 配置
├── vite.config.ts         # Vite + Cloudflare Pages 插件
├── package.json
├── README.md
└── PROJECT_MEMORY.md      # ← 你正在看的文件
```

### 数据流（高层）

```
[用户拖入 xlsx]
  ↓ FileReader -> ArrayBuffer
[主线程] postMessage 给 worker
  ↓
[parser.worker.js]
  parseDesignSheet()         解析「问卷设计」（容错 regex 解析 position 列）
  parseSheet2ColumnMap()     解析「年龄符合要求数据」表头列名（q5 / q6o1 / q8o4-d1 ...）
  matchDesignAndData()       把设计题目与数据列对齐，生成诊断报告
  runAnalysis()              5 类别交叉分析
  ↓ postMessage 回主线程
[app.js]
  renderResult()             渲染概览卡片
  renderDiagnostic()         异常项面板（error/warn 分级 + 折叠 info）
  renderTabs() / selectTab() 4 个 tab：答题数据 / 问卷设计 / 题目结构 / 数据分析
  renderAnalysisTab()        分析 tab 入口（搜索框 + 导出按钮）
  renderQuestionAnalysisCard() 单道题小表格（含柱状图底色）
  exportAnalysisExcel()      导出 xlsx「数据分析结果」sheet
```

---

## 4. 关键代码定位锚点（出问题时直接跳到这里）

### parser.worker.js（`/home/user/webapp/public/static/parser.worker.js`）

| 行号附近 | 功能 |
| --- | --- |
| `parsePosition()` | 用 7 种正则容错解析「问卷设计」中"位置"列各种花式格式（`q1`、`Q1`、`q1 主标题`、`q1-d1`、`(A组)q1` 等） |
| `parseSheet2ColumnName()` | 解析数据 sheet 列名：`q5`（单选）、`q6o1`（多选选项 1）、`q8o4-d1`（开放跟随项） |
| `parseDesignSheet()` | 把"问卷设计"行流式构造为题目对象，处理 A/B/C 分支组 |
| `buildSheet2ColumnMap()` | 列名 → 列索引映射 |
| `matchDesignAndData()` | 设计 ↔ 数据列对齐 + 诊断输出（severity: error/warn/info） |
| `runAnalysis()` | 返回 `{ countryColIndex, q4ColIndex, categories, categoryCounts, questions[] }` |
| `makeShortLabel(qid, title)` 约 579 行 | 生成 `Q1.性别` 这类短标签（**注意：不要在外部再拼一次 title**） |

每个 question 的结构：
```js
{
  qid,            // 数字题号
  qtype,          // '单选' | '多选' | '开放' | '情景展示'
  isMulti,        // boolean
  shortLabel,     // 'Q1.性别' （题号 + 简短关键词）
  title,          // 完整题目文本，如 '您的性别是？'
  options: [ { index, text } ],
  categories: {
    [catKey]: {
      denominator,                            // 该题该类别的有效回答人数
      rows: [ { optionIndex, optionText, count, percent, missing } ],
      note,
    }
  }
}
```

### app.js（`/home/user/webapp/public/static/app.js`）

| 行号 | 函数 | 作用 |
| --- | --- | --- |
| ~463-493 | `renderAnalysisTab()` | 分析 tab 父容器（搜索框 + 导出按钮 + 列表） |
| ~493-504 | `CATEGORY_COLORS / getCatColor()` | 列色板（前端 RGB） |
| ~506-513 | `renderPercentCell(percent, color)` | **柱状图底色单元格**：`linear-gradient` 双色渐变 |
| ~516-575 | `renderQuestionAnalysisCard(q, cats, counts)` | 单题小表格主渲染。题干用 `Q\d+` 正则只取题号 + `q.title` |
| ~593 | `formatPercent(p)` | 1 位小数百分比，null → `-` |
| ~595-720 | `exportAnalysisExcel()` | 导出 xlsx：数值写入纯小数 + 单元格 `z='0.0%'` + 颜色填充 |
| ~722-758 | `applyFillBands()` / `mixHexWithWhite()` | xlsx 单元格按值强度填充颜色（强度越大颜色越深） |

### 重要的渲染契约（再次强调，避免改坏）

1. **题干**：`headTitle = qNo + '.' + q.title`，其中 `qNo = q.shortLabel.match(/^Q\d+/)[0]`。
2. **表头 N**：`N = q.categories[c.key].denominator`，**不是** `counts[c.key]`（counts 是全局类别样本数，仅在概览卡片用）。
3. **单元格背景**：`linear-gradient(to right, rgba(${rgb},0.55) 0%, rgba(${rgb},0.55) ${pct}%, rgba(${rgb},0.08) ${pct}%, rgba(${rgb},0.08) 100%)`。
4. **文字颜色**：所有数据单元格统一 `text-slate-800`（黑色，**不要**红字高亮）。
5. **xlsx 导出**：数值列写入纯 `Number(0~1)`，再 `cell.t='n'; cell.z='0.0%'`，方便用户在 Excel 中继续做分析。

---

## 5. 数据验证基线（回归检验用）

用户提供了 `Q1.您的性别是？` 的预期值（基于 V2 文件），任何重构后必须仍能复现：

| 类别 | 男（option 1）百分比 |
| --- | --- |
| 总体 | 77.0%（精确值 0.7703） |
| 印度本竞品 | 79.1% |
| 印尼本竞品 | 75.8% |
| 印度竞品 | 60.0% |

测试文件：`/home/user/uploaded_files/Buddy定量数据V2.xlsx`（3.5MB，2 sheets：问卷设计 607 行 + 年龄符合要求数据 2347 行 × 413 列）。

---

## 6. 已知陷阱 / 决策记录

1. **不要把 `q.shortLabel` 直接当短描述拼接到 title 前**——它已经包含 `Qn.关键词`，会重复。
2. **Cloudflare Workers 运行时不支持 Node API**：静态资源用 `serveStatic` from `hono/cloudflare-workers`，**不是** `@hono/node-server/serve-static`。
3. **SheetJS 社区版的 `cell.s`（样式）在浏览器端写出的 xlsx 中通常不被 Excel 识别**——本项目用 `XLSX.write(..., { cellStyles: true })`，颜色填充在 WPS / 部分查看器中可见，在原版 Excel 中可能需要用户接受/启用样式。**这是一个可接受的折中**，没有用 xlsx-style 是为了避免额外打包体积。
4. **数据列名容错**：position 列有 7 种以上格式变体（`q1`、`q1 主标题`、`(A组)q1` 等），全部在 `parsePosition()` 中统一归一化为 `qN`。
5. **A/B/C 分支组识别**：同一 qid 出现多次但分别带 `(A组)/(B组)/(C组)` 标记的，识别为正常的分支题，不报错。
6. **大文件**：最初的 25MB 样例文件解析超时过——已通过 Web Worker + 流式 sheet 读取解决。
7. **诊断报告分级**：`error`（严重，红色）/`warn`（黄色）/`info`（已自动处理，默认折叠）。

---

## 7. 待办 / 下一阶段可能的方向

- [ ] 让数据条颜色填充在原版 Microsoft Excel 中也稳定显示（可考虑切换到 `xlsx-js-style` 或写入原生条件格式 `<conditionalFormatting>` XML）。
- [ ] 增加对题型「矩阵题」「排序题」的识别（当前会归并到单选处理）。
- [ ] 将分析参数（如 `q4` 字段值的过滤阈值）做成可配置 UI，而不是硬编码 `≠8 且 ≠9`。
- [ ] 增加多分组横向对比图（柱状图 / 雷达图），目前只有数据条底色。
- [ ] 加单元测试（vitest）至少覆盖 `parsePosition` 与 `runAnalysis` 的核心分支。
- [ ] 部署到 Cloudflare Pages 生产环境（当前仅本地 PM2 运行）。

---

## 8. 关键对话历史摘要（按时间线）

1. **需求澄清**：用户最初上传 25MB 6-sheet 文件，澄清"只关心两个 sheet"。
2. **格式异常 bug**：把 "qN 主标题" 当作异常上报 → 修复为正常归一化。
3. **分支题误报**：A/B/C 组同 qid 被误报为重复 → 改为识别分支组。
4. **诊断信息嘈杂**：用户要求按 severity 分级 + 折叠 info → 已实现。
5. **Stage 2 分析**：用户明确 5 类别 + 各自分母规则 + 跳过开放题 + 1 位小数 + N=0 显示 `-`。
6. **Stage 2 验证**：用户给出 Q1 性别各类别预期值，本工具结果与之完全吻合。
7. **Stage 3 可视化**：用户上传参考图（红字最大值 + 横向数据条）→ 第一版实现含红字高亮 + 渐变背景。
8. **Stage 3 微调**：用户要求 ①N=xx 写各题分母 ②去红字 ③ 题干不重复 → 已逐项修复。
9. **本次**：用户要求把第一版代码推 GitHub 并写记忆文档（即本文档）。

---

## 9. 如果你是接手这个项目的下一位开发者

请按这个顺序快速上手：

1. 读 `README.md` 了解部署与启动。
2. 读本文档第 1、3、4 节，建立全局认知。
3. 跑一次 `npm run build && pm2 start ecosystem.config.cjs`，上传 `Buddy定量数据V2.xlsx`，验证 Stage 1/2/3 显示无误。
4. 对照第 5 节数据基线确认结果未漂移。
5. 修改前请重点关注第 4 节的"渲染契约"和第 6 节的"已知陷阱"。

最后更新：2026-05-12
