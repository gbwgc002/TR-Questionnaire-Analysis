# 问卷数据分析工具 webapp

一个浏览器端的问卷 Excel 解析与交叉分析工具，基于 Hono + Cloudflare Pages + Web Worker + SheetJS。

> **快速上手 / 接手开发者请先读 [`PROJECT_MEMORY.md`](./PROJECT_MEMORY.md)**，里面有完整的需求背景、模块地图、关键代码定位锚点、已知陷阱与回归基线。

---

## 项目概述

- **名称**：webapp（问卷数据分析工具）
- **目标**：上传一份包含「问卷设计」+「年龄符合要求数据」两个 sheet 的 Excel，在浏览器中完成解析、预览、5 类别交叉分析、可视化数据条渲染，并支持一键导出 xlsx。
- **核心特性**
  - 浏览器端 Web Worker 解析（支持 25MB 量级大文件，不阻塞主线程）
  - 「问卷设计」+「年龄符合要求数据」自动对齐，输出诊断报告（error / warn / info 三级）
  - 5 类别交叉分析：①总体 ②印度本竞品 ③印尼本竞品 ④印度竞品 ⑤印尼竞品
  - 单选题 / 多选题不同分母规则；开放题与情景展示自动跳过
  - 每个百分比单元格按类别配色绘制横向数据条（柱状图底色）
  - 一键导出"数据分析结果"sheet 的 xlsx，数值带百分比格式 + 颜色填充

## 技术栈

| 层 | 技术 |
| --- | --- |
| 前端框架 | Hono 4 + JSX renderer |
| 构建 | Vite 6 + `@hono/vite-build/cloudflare-pages` |
| 运行时 | Cloudflare Workers / Pages (Wrangler 4) |
| 浏览器侧解析 | Web Worker + SheetJS (xlsx) via CDN |
| UI | TailwindCSS CDN + FontAwesome CDN |
| 进程守护（本地） | PM2（`wrangler pages dev`） |

## 目录结构

```
webapp/
├── src/
│   ├── index.tsx          # Hono 页面（上传 / 进度 / 概览 / Tab）
│   └── renderer.tsx       # JSX renderer（CDN 注入 + 脚本加载）
├── public/static/
│   ├── parser.worker.js   # Web Worker：Excel 解析 + 5 类别分析引擎
│   ├── app.js             # 主线程 UI：渲染表格 / 导出 xlsx
│   └── style.css
├── ecosystem.config.cjs   # PM2 配置
├── wrangler.jsonc         # Cloudflare Pages 配置
├── vite.config.ts
├── PROJECT_MEMORY.md      # ★ 项目记忆文档（接手必读）
└── README.md
```

## 开发与运行（沙箱内）

```bash
# 1. 安装依赖（已预装的话可跳过）
cd /home/user/webapp && npm install

# 2. 构建到 dist/
npm run build

# 3. 释放端口并用 PM2 启动 wrangler pages dev
fuser -k 3000/tcp 2>/dev/null || true
pm2 start ecosystem.config.cjs

# 4. 验证
curl http://localhost:3000/
pm2 logs webapp --nostream
```

## 主要功能入口（前端 URI）

| 路径 | 说明 |
| --- | --- |
| `/` | 主页面：上传 + 4 个 Tab（答题数据 / 问卷设计 / 题目结构 / 数据分析） |
| `/static/app.js` | 主线程 UI 脚本 |
| `/static/parser.worker.js` | Web Worker 解析与分析脚本 |
| `/static/style.css` | 自定义样式 |

## 5 个分析类别与分母规则

| Key | 标签 | 过滤条件 |
| --- | --- | --- |
| `overall` | 总体 | 全部数据 |
| `india_all` | 印度本竞品 | `country(OOBE) == '印度'` |
| `indo_all` | 印尼本竞品 | `country(OOBE) == '印度尼西亚'` |
| `india_comp` | 印度竞品 | 印度 且 `q4 != 8` 且 `q4 != 9` |
| `indo_comp` | 印尼竞品 | 印度尼西亚 且 `q4 != 8` 且 `q4 != 9` |

- **单选题**：分母 = 该类别下值非空且非 0 的用户数
- **多选题**（如 `q6` → `q6o1..q6o12`）：分母 = 该类别下任意一个选项列 = 1 的用户数
- **跳过**：开放题、情景展示题、跟随开放项（如 `q8o4-d1`）
- **百分比**：固定 1 位小数；N=0 显示 `-`

## 可视化约定（列色板）

| 类别 | 颜色 | RGB（前端） | HEX（Excel） |
| --- | --- | --- | --- |
| overall | 灰 slate | `148,163,184` | `64748B` |
| india_all | 黄 amber | `245,158,11` | `D97706` |
| indo_all | 蓝 sky | `14,165,233` | `0284C7` |
| india_comp | 绿 emerald | `16,185,129` | `059669` |
| indo_comp | 紫 violet | `139,92,246` | `7C3AED` |

## 数据模型概要

每道题在分析结果中的结构：

```ts
{
  qid: number,            // 题号
  qtype: '单选' | '多选' | '开放' | '情景展示',
  isMulti: boolean,
  shortLabel: string,     // 形如 'Q1.性别'
  title: string,          // 完整题目 '您的性别是？'
  options: Array<{ index: number, text: string }>,
  categories: {
    [catKey]: {
      denominator: number,
      rows: Array<{ optionIndex, optionText, count, percent, missing }>,
      note?: string,
    }
  }
}
```

> 题干渲染契约：`Q1.您的性别是？` = `Q\d+` (从 `shortLabel`) + `.` + `title`。**不要**直接拼 `shortLabel + title`，会重复显示。

## 部署状态

- **平台**：Cloudflare Pages（计划中）
- **本地**：PM2 守护 `wrangler pages dev`，端口 3000
- **状态**：本地开发可运行；生产 Cloudflare 部署尚未推送
- **最后更新**：2026-05-12

## 接下来可能的方向

- 让数据条颜色在原版 Microsoft Excel 中稳定显示（切到 `xlsx-js-style` 或写入原生条件格式 XML）
- 矩阵题 / 排序题识别
- 把硬编码的过滤条件（如 `q4 != 8/9`）做成 UI 可配置
- 增加柱状图 / 雷达图等更丰富的可视化
- 为 `parsePosition` 与 `runAnalysis` 加单元测试
- 部署到 Cloudflare Pages 生产环境

## 参考

- `PROJECT_MEMORY.md` — 完整项目记忆（**接手必读**）
- `ecosystem.config.cjs` — PM2 启动配置
- `wrangler.jsonc` — Cloudflare Pages 配置
