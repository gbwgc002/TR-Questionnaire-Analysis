import { Hono } from 'hono'
import { renderer } from './renderer'

const app = new Hono()

app.use(renderer)

app.get('/', (c) => {
  return c.render(
    <div id="app" class="min-h-screen">
      {/* 顶部导航 */}
      <header class="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div class="max-w-[1600px] mx-auto px-6 py-3 flex items-center justify-between">
          <div class="flex items-center gap-3">
            <div class="w-9 h-9 rounded-lg bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-white">
              <i class="fas fa-poll"></i>
            </div>
            <div>
              <h1 class="text-lg font-semibold leading-tight">问卷分析工具</h1>
              <p class="text-xs text-slate-500 leading-tight">Survey Analysis Tool · 阶段一：解析与预览</p>
            </div>
          </div>
          <div class="flex items-center gap-2">
            <button id="btn-reset" class="hidden text-sm px-3 py-1.5 rounded-md border border-slate-300 hover:bg-slate-100">
              <i class="fas fa-rotate-left mr-1"></i>重新上传
            </button>
            <a class="text-sm px-3 py-1.5 rounded-md text-slate-600 hover:bg-slate-100" href="https://github.com" target="_blank">
              <i class="fab fa-github mr-1"></i>说明
            </a>
          </div>
        </div>
      </header>

      <main class="max-w-[1600px] mx-auto px-6 py-6">
        {/* 上传区 */}
        <section id="upload-section">
          <div class="bg-white rounded-xl border border-slate-200 shadow-sm p-8">
            <div class="text-center mb-6">
              <h2 class="text-2xl font-bold mb-2">上传问卷 Excel 文件</h2>
              <p class="text-slate-500 text-sm">
                需要包含两个 sheet：<span class="font-mono px-1.5 py-0.5 rounded bg-slate-100">问卷设计</span>
                <span class="mx-1">+</span>
                <span class="font-mono px-1.5 py-0.5 rounded bg-slate-100">年龄符合要求数据</span>
                （或其他答题数据 sheet）
              </p>
            </div>

            <div
              id="dropzone"
              class="border-2 border-dashed border-slate-300 rounded-xl px-6 py-12 text-center cursor-pointer hover:border-indigo-400 hover:bg-indigo-50/50 transition-colors"
            >
              <input id="file-input" type="file" accept=".xlsx,.xls" class="hidden" />
              <div class="text-5xl text-slate-400 mb-4">
                <i class="fas fa-cloud-arrow-up"></i>
              </div>
              <div class="text-slate-700 font-medium mb-1">拖拽 Excel 文件到这里，或点击选择</div>
              <div class="text-sm text-slate-500">支持 .xlsx / .xls 格式 · 文件不会上传服务器，纯本地解析</div>
            </div>

            {/* 解析进度 */}
            <div id="parse-progress" class="hidden mt-6">
              <div class="flex items-center justify-between text-sm mb-2">
                <span id="parse-progress-text" class="text-slate-700">正在读取文件...</span>
                <span id="parse-progress-percent" class="text-slate-500 font-mono">0%</span>
              </div>
              <div class="h-2 bg-slate-200 rounded-full overflow-hidden">
                <div id="parse-progress-bar" class="h-full bg-gradient-to-r from-indigo-500 to-purple-500 transition-all" style="width: 0%"></div>
              </div>
            </div>

            <div id="upload-error" class="hidden mt-6 p-4 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm"></div>
          </div>

          {/* 工具说明 */}
          <div class="grid grid-cols-1 md:grid-cols-3 gap-4 mt-6">
            <div class="bg-white rounded-lg border border-slate-200 p-4">
              <div class="text-indigo-600 text-2xl mb-2"><i class="fas fa-shield-halved"></i></div>
              <div class="font-medium mb-1">本地解析</div>
              <div class="text-sm text-slate-500">所有数据仅在浏览器中处理，不会上传到服务器</div>
            </div>
            <div class="bg-white rounded-lg border border-slate-200 p-4">
              <div class="text-indigo-600 text-2xl mb-2"><i class="fas fa-wand-magic-sparkles"></i></div>
              <div class="font-medium mb-1">智能匹配</div>
              <div class="text-sm text-slate-500">自动将"问卷设计"中的题目与"答题数据"中的列匹配</div>
            </div>
            <div class="bg-white rounded-lg border border-slate-200 p-4">
              <div class="text-indigo-600 text-2xl mb-2"><i class="fas fa-triangle-exclamation"></i></div>
              <div class="font-medium mb-1">兜底诊断</div>
              <div class="text-sm text-slate-500">遇到不规范题号格式时会提示您检查原表格</div>
            </div>
          </div>
        </section>

        {/* 解析结果区 */}
        <section id="result-section" class="hidden">
          {/* 概览卡片 */}
          <div id="overview-cards" class="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6"></div>

          {/* 诊断报告 */}
          <div id="diagnostic-panel" class="hidden mb-6"></div>

          {/* Tab 切换 */}
          <div class="bg-white rounded-xl border border-slate-200 shadow-sm">
            <div class="border-b border-slate-200 px-2 flex items-center gap-1 overflow-x-auto" id="tab-bar"></div>
            <div id="tab-content" class="p-0"></div>
          </div>
        </section>
      </main>

      <footer class="max-w-[1600px] mx-auto px-6 py-6 text-center text-sm text-slate-400">
        问卷分析工具 · 阶段一
      </footer>

      <script src="/static/parser.worker.js"></script>
      <script src="/static/app.js"></script>
    </div>
  )
})

export default app
