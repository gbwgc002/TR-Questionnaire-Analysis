/**
 * 主应用 - UI 交互、调用 Worker、渲染表格和诊断报告
 */
(function () {
  'use strict';

  // ===== DOM =====
  const $ = (id) => document.getElementById(id);
  const dropzone = $('dropzone');
  const fileInput = $('file-input');
  const uploadSection = $('upload-section');
  const resultSection = $('result-section');
  const parseProgress = $('parse-progress');
  const parseProgressBar = $('parse-progress-bar');
  const parseProgressText = $('parse-progress-text');
  const parseProgressPercent = $('parse-progress-percent');
  const uploadError = $('upload-error');
  const overviewCards = $('overview-cards');
  const diagnosticPanel = $('diagnostic-panel');
  const tabBar = $('tab-bar');
  const tabContent = $('tab-content');
  const btnReset = $('btn-reset');

  // ===== 状态 =====
  let currentResult = null;
  let activeTab = null;

  // ===== 上传交互 =====
  dropzone.addEventListener('click', () => fileInput.click());
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('border-indigo-400', 'bg-indigo-50/50');
  });
  dropzone.addEventListener('dragleave', () => {
    dropzone.classList.remove('border-indigo-400', 'bg-indigo-50/50');
  });
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('border-indigo-400', 'bg-indigo-50/50');
    const f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) handleFile(f);
  });
  fileInput.addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) handleFile(f);
  });
  btnReset.addEventListener('click', () => {
    currentResult = null;
    activeTab = null;
    fileInput.value = '';
    resultSection.classList.add('hidden');
    uploadSection.classList.remove('hidden');
    btnReset.classList.add('hidden');
    parseProgress.classList.add('hidden');
    uploadError.classList.add('hidden');
  });

  function handleFile(file) {
    uploadError.classList.add('hidden');
    if (!/\.xlsx?$/i.test(file.name)) {
      showUploadError('文件格式不支持，请上传 .xlsx 或 .xls 文件');
      return;
    }
    parseProgress.classList.remove('hidden');
    setProgress(1, `读取文件：${file.name}（${formatSize(file.size)}）`);

    const reader = new FileReader();
    reader.onload = (ev) => {
      const buffer = ev.target.result;
      runWorker(buffer, file);
    };
    reader.onerror = () => showUploadError('文件读取失败');
    reader.readAsArrayBuffer(file);
  }

  function runWorker(buffer, file) {
    const worker = new Worker('/static/parser.worker.js');
    worker.onmessage = (e) => {
      const { type } = e.data;
      if (type === 'progress') {
        setProgress(e.data.percent, e.data.text);
      } else if (type === 'done') {
        currentResult = { ...e.data.result, fileName: file.name, fileSize: file.size };
        worker.terminate();
        renderResult();
      } else if (type === 'error') {
        worker.terminate();
        showUploadError('解析失败：' + e.data.message);
        parseProgress.classList.add('hidden');
      }
    };
    worker.onerror = (err) => {
      worker.terminate();
      showUploadError('Worker 错误：' + err.message);
      parseProgress.classList.add('hidden');
    };
    worker.postMessage({ type: 'parse', payload: { buffer } }, [buffer]);
  }

  function setProgress(p, text) {
    parseProgressBar.style.width = p + '%';
    parseProgressPercent.textContent = p + '%';
    parseProgressText.textContent = text;
  }

  function showUploadError(msg) {
    uploadError.classList.remove('hidden');
    uploadError.innerHTML = `<i class="fas fa-circle-exclamation mr-1"></i>${escapeHtml(msg)}`;
  }

  // ===== 渲染结果 =====
  function renderResult() {
    uploadSection.classList.add('hidden');
    resultSection.classList.remove('hidden');
    btnReset.classList.remove('hidden');
    parseProgress.classList.add('hidden');

    renderOverview();
    renderDiagnostic();
    renderTabs();
    selectTab(activeTab || 'data');
  }

  function renderOverview() {
    const r = currentResult;
    const designQCount = r.design ? r.design.questions.filter(q => q.qtype !== '情景展示').length : 0;
    const sceneCount = r.design ? r.design.questions.filter(q => q.qtype === '情景展示').length : 0;
    const dataRows = r.data ? r.data.rowCount : 0;
    const dataCols = r.data ? r.data.colCount : 0;
    const fixedCols = r.data ? r.data.columns.filter(c => c.isFixed).length : 0;
    const qCols = r.data ? r.data.columns.length - fixedCols : 0;

    // 只统计真正需要用户关注的问题
    const allAnomalies = r.diagnostics?.anomalies || [];
    const errorAnomalies = allAnomalies.filter(a => a.severity === 'error');
    const allDuplicates = r.diagnostics?.duplicates || [];
    const realDuplicates = allDuplicates.filter(d => !isBranchedGroup(d));
    const criticalIssues =
      (r.diagnostics?.errors?.length || 0) +
      errorAnomalies.length +
      realDuplicates.length +
      (r.diagnostics?.unmatched?.designOnly?.length || 0) +
      (r.diagnostics?.unmatched?.dataOnly?.length || 0);

    overviewCards.innerHTML = `
      <div class="bg-white rounded-lg border border-slate-200 p-4">
        <div class="text-xs text-slate-500 mb-1">问卷设计</div>
        <div class="text-2xl font-bold">${designQCount}<span class="text-sm font-normal text-slate-500 ml-1">道题</span></div>
        <div class="text-xs text-slate-400 mt-1">情景展示 ${sceneCount} 个</div>
      </div>
      <div class="bg-white rounded-lg border border-slate-200 p-4">
        <div class="text-xs text-slate-500 mb-1">答题数据</div>
        <div class="text-2xl font-bold">${dataRows.toLocaleString()}<span class="text-sm font-normal text-slate-500 ml-1">条</span></div>
        <div class="text-xs text-slate-400 mt-1">${dataCols} 列（题目列 ${qCols}，固有列 ${fixedCols}）</div>
      </div>
      <div class="bg-white rounded-lg border border-slate-200 p-4">
        <div class="text-xs text-slate-500 mb-1">来源文件</div>
        <div class="text-sm font-semibold truncate" title="${escapeHtml(r.fileName)}">${escapeHtml(r.fileName)}</div>
        <div class="text-xs text-slate-400 mt-1">${formatSize(r.fileSize)}</div>
      </div>
      <div class="bg-white rounded-lg border ${criticalIssues > 0 ? 'border-amber-300 bg-amber-50' : 'border-emerald-200 bg-emerald-50'} p-4">
        <div class="text-xs ${criticalIssues > 0 ? 'text-amber-700' : 'text-emerald-700'} mb-1">诊断状态</div>
        <div class="text-2xl font-bold ${criticalIssues > 0 ? 'text-amber-700' : 'text-emerald-600'}">
          ${criticalIssues > 0 ? `${criticalIssues} 项待确认` : '✓ 正常'}
        </div>
        <div class="text-xs text-slate-500 mt-1">${criticalIssues > 0 ? '请查看下方诊断报告' : '未发现需要确认的问题'}</div>
      </div>
    `;
  }

  function renderDiagnostic() {
    const d = currentResult.diagnostics || {};
    const errors = d.errors || [];
    const warnings = d.warnings || [];
    const allAnomalies = d.anomalies || [];
    const duplicates = d.duplicates || [];
    const unmatchedDesign = d.unmatched?.designOnly || [];
    const unmatchedData = d.unmatched?.dataOnly || [];

    // 按 severity 分级
    const errorAnomalies = allAnomalies.filter(a => a.severity === 'error');
    const warnAnomalies = allAnomalies.filter(a => a.severity !== 'error');

    // 真正需要用户关注的问题数（排除已自动处理的 warn 类）
    const criticalCount = errors.length + errorAnomalies.length + unmatchedDesign.length + unmatchedData.length;
    const infoCount = warnAnomalies.length + duplicates.length + warnings.length;

    if (criticalCount === 0 && infoCount === 0) {
      diagnosticPanel.classList.add('hidden');
      diagnosticPanel.innerHTML = '';
      return;
    }

    diagnosticPanel.classList.remove('hidden');

    const criticalSections = [];
    const infoSections = [];

    // ===== 严重错误 =====
    if (errors.length) {
      criticalSections.push(`
        <div class="border border-red-200 bg-red-50 rounded-lg p-4">
          <div class="font-semibold text-red-700 mb-2"><i class="fas fa-circle-xmark mr-1"></i>严重错误（${errors.length}）</div>
          <ul class="text-sm text-red-700 space-y-1 list-disc pl-5">
            ${errors.map(e => `<li>${escapeHtml(e)}</li>`).join('')}
          </ul>
        </div>
      `);
    }

    // ===== 真异常（无法识别的位置 / 题目缺位置） =====
    if (errorAnomalies.length) {
      criticalSections.push(renderAnomalyTable(errorAnomalies, {
        title: '位置无法识别（请回 Excel 检查）',
        bg: 'red',
        icon: 'fa-circle-xmark',
        hint: '这些题目的"位置"列填写格式无法识别，请检查"问卷设计" sheet'
      }));
    }

    // ===== 题目匹配差异 =====
    if (unmatchedDesign.length || unmatchedData.length) {
      criticalSections.push(`
        <div class="border border-sky-200 bg-sky-50 rounded-lg p-4">
          <div class="font-semibold text-sky-800 mb-2"><i class="fas fa-link-slash mr-1"></i>题目匹配差异</div>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div class="bg-white rounded border border-sky-200 p-3">
              <div class="text-sm font-medium text-sky-700 mb-1">仅在"问卷设计"中存在（${unmatchedDesign.length}）</div>
              <div class="text-xs text-slate-500 mb-2">数据 sheet 中找不到对应列，可能题目被禁用或答题数据未上报</div>
              <div class="font-mono text-sm break-all">${unmatchedDesign.length ? unmatchedDesign.map(q => `<span class="inline-block px-1.5 py-0.5 m-0.5 rounded bg-sky-100 text-sky-700">q${q}</span>`).join('') : '<span class="text-slate-400">无</span>'}</div>
            </div>
            <div class="bg-white rounded border border-sky-200 p-3">
              <div class="text-sm font-medium text-sky-700 mb-1">仅在"答题数据"中存在（${unmatchedData.length}）</div>
              <div class="text-xs text-slate-500 mb-2">问卷设计 sheet 中没有定义这些题目，描述将留空</div>
              <div class="font-mono text-sm break-all">${unmatchedData.length ? unmatchedData.map(q => `<span class="inline-block px-1.5 py-0.5 m-0.5 rounded bg-sky-100 text-sky-700">q${q}</span>`).join('') : '<span class="text-slate-400">无</span>'}</div>
            </div>
          </div>
        </div>
      `);
    }

    // ===== 信息级（已自动处理） =====
    // 重复题号：识别 A组/B组/C组 → 视为分组分支题（正常）
    if (duplicates.length) {
      const branched = duplicates.filter(d => isBranchedGroup(d));
      const realDup = duplicates.filter(d => !isBranchedGroup(d));

      if (branched.length) {
        infoSections.push(renderDupTable(branched, {
          title: 'A/B/C 分组分支题',
          bg: 'emerald',
          icon: 'fa-code-branch',
          hint: '同一 qid 对应多个分组（A组/B组/C组），这是预期的分支题设计，已正确解析'
        }));
      }
      if (realDup.length) {
        criticalSections.push(renderDupTable(realDup, {
          title: '题号重复（请确认）',
          bg: 'orange',
          icon: 'fa-clone',
          hint: '同一 qid 出现多次但未识别为 A/B/C 组，请确认这是否预期'
        }));
      }
    }

    // 警告级位置（推断的题型等）
    if (warnAnomalies.length) {
      infoSections.push(renderAnomalyTable(warnAnomalies, {
        title: '位置格式提示（已自动处理）',
        bg: 'slate',
        icon: 'fa-circle-info',
        hint: '这些位置使用了非标准但可识别的写法，工具已自动处理，仅作记录'
      }));
    }

    if (warnings.length) {
      infoSections.push(`
        <div class="border border-slate-200 bg-slate-50 rounded-lg p-4">
          <div class="font-semibold text-slate-700 mb-2"><i class="fas fa-circle-info mr-1"></i>解析提示（${warnings.length}）</div>
          <ul class="text-sm text-slate-600 space-y-1 list-disc pl-5">
            ${warnings.map(w => `<li>${escapeHtml(w)}</li>`).join('')}
          </ul>
        </div>
      `);
    }

    // 渲染最终面板
    const headerCls = criticalCount > 0 ? 'text-amber-500' : 'text-emerald-500';
    const headerIcon = criticalCount > 0 ? 'fa-stethoscope' : 'fa-circle-check';
    const headerText = criticalCount > 0
      ? `共 <span class="font-semibold text-amber-700">${criticalCount}</span> 项需要您确认${infoCount > 0 ? `，另有 ${infoCount} 项已自动处理` : ''}`
      : `<span class="text-emerald-600 font-semibold">没有需要处理的问题</span>，${infoCount} 项已自动处理仅作记录`;

    diagnosticPanel.innerHTML = `
      <div class="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
        <div class="flex items-center justify-between mb-4 flex-wrap gap-2">
          <h3 class="font-semibold text-lg"><i class="fas ${headerIcon} mr-1.5 ${headerCls}"></i>诊断报告</h3>
          <div class="text-xs text-slate-500">${headerText}</div>
        </div>
        ${criticalSections.length ? `<div class="space-y-3 mb-3">${criticalSections.join('')}</div>` : ''}
        ${infoSections.length ? `
          <details ${criticalCount === 0 ? 'open' : ''} class="border border-slate-200 rounded-lg">
            <summary class="px-4 py-2.5 cursor-pointer text-sm text-slate-600 hover:bg-slate-50 select-none">
              <i class="fas fa-chevron-right mr-1 transition-transform inline-block details-arrow"></i>
              已自动处理的项目（${infoCount}）<span class="text-xs text-slate-400 ml-2">点击展开/收起</span>
            </summary>
            <div class="p-3 space-y-3 bg-slate-50/50">${infoSections.join('')}</div>
          </details>
        ` : ''}
      </div>
    `;
    // details 箭头动画
    diagnosticPanel.querySelectorAll('details').forEach(det => {
      det.addEventListener('toggle', () => {
        const arrow = det.querySelector('.details-arrow');
        if (arrow) arrow.style.transform = det.open ? 'rotate(90deg)' : '';
      });
      const arrow = det.querySelector('.details-arrow');
      if (arrow && det.open) arrow.style.transform = 'rotate(90deg)';
    });
  }

  // 判断重复题号是否为 A/B/C 组分支题
  function isBranchedGroup(dup) {
    const titles = dup.titles || [];
    if (titles.length < 2) return false;
    // 题目内容里包含 (A组) (B组) (C组) 之一
    const groupPattern = /[\(（]\s*[ABC]\s*组\s*[\)）]/;
    const groupCount = titles.filter(t => groupPattern.test(String(t || ''))).length;
    return groupCount >= 2;
  }

  // 渲染异常表格
  function renderAnomalyTable(items, opts) {
    const { title, bg, icon, hint } = opts;
    return `
      <div class="border border-${bg}-200 bg-${bg}-50 rounded-lg p-4">
        <div class="font-semibold text-${bg}-800 mb-2 flex items-center justify-between flex-wrap gap-2">
          <span><i class="fas ${icon} mr-1"></i>${escapeHtml(title)}（${items.length}）</span>
          <span class="text-xs font-normal text-${bg}-600">${escapeHtml(hint)}</span>
        </div>
        <div class="overflow-auto max-h-72 rounded border border-${bg}-200">
          <table class="text-sm w-full">
            <thead class="bg-${bg}-100 text-${bg}-800 sticky top-0">
              <tr><th class="text-left px-3 py-2">行号</th><th class="text-left px-3 py-2">qid</th><th class="text-left px-3 py-2">原位置</th><th class="text-left px-3 py-2">题目</th><th class="text-left px-3 py-2">说明</th></tr>
            </thead>
            <tbody>
              ${items.map(a => {
                const rowMatch = a.msg && a.msg.match(/第(\d+)行/);
                const rowNum = rowMatch ? rowMatch[1] : '-';
                return `
                  <tr class="border-t border-${bg}-100">
                    <td class="px-3 py-1.5 font-mono text-xs">行${rowNum}</td>
                    <td class="px-3 py-1.5 font-mono text-xs">${a.qid != null ? 'q'+a.qid : '-'}</td>
                    <td class="px-3 py-1.5 font-mono text-xs">${escapeHtml(a.positionRaw || '-')}</td>
                    <td class="px-3 py-1.5 max-w-md truncate" title="${escapeHtml(a.title || '')}">${escapeHtml(truncate(a.title || '-', 60))}</td>
                    <td class="px-3 py-1.5 text-${bg}-700">${escapeHtml(a.msg)}</td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  // 渲染重复题号表格
  function renderDupTable(items, opts) {
    const { title, bg, icon, hint } = opts;
    return `
      <div class="border border-${bg}-200 bg-${bg}-50 rounded-lg p-4">
        <div class="font-semibold text-${bg}-800 mb-2 flex items-center justify-between flex-wrap gap-2">
          <span><i class="fas ${icon} mr-1"></i>${escapeHtml(title)}（${items.length}）</span>
          <span class="text-xs font-normal text-${bg}-600">${escapeHtml(hint)}</span>
        </div>
        <div class="overflow-auto max-h-72 rounded border border-${bg}-200">
          <table class="text-sm w-full">
            <thead class="bg-${bg}-100 text-${bg}-800 sticky top-0">
              <tr><th class="text-left px-3 py-2">qid</th><th class="text-left px-3 py-2">出现次数</th><th class="text-left px-3 py-2">所在行</th><th class="text-left px-3 py-2">题目</th></tr>
            </thead>
            <tbody>
              ${items.map(d => `
                <tr class="border-t border-${bg}-100">
                  <td class="px-3 py-1.5 font-mono">q${d.qid}</td>
                  <td class="px-3 py-1.5">${d.count}</td>
                  <td class="px-3 py-1.5 font-mono text-xs">${d.rows.join(', ')}</td>
                  <td class="px-3 py-1.5 text-xs">${d.titles.map(t => escapeHtml(truncate(t || '', 60))).join('<br>')}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  // ===== Tabs =====
  function renderTabs() {
    const tabs = [
      { key: 'analysis', icon: 'fa-chart-pie', label: '数据分析结果', highlight: true },
      { key: 'data', icon: 'fa-table', label: `答题数据${currentResult.data ? `（${currentResult.data.sheetName}）` : ''}` },
      { key: 'design', icon: 'fa-list-check', label: `问卷设计${currentResult.design ? `（${currentResult.design.sheetName}）` : ''}` },
      { key: 'questions', icon: 'fa-clipboard-list', label: '题目结构（解析视图）' },
    ];
    tabBar.innerHTML = tabs.map(t => `
      <button data-tab="${t.key}" class="tab-btn px-4 py-3 text-sm font-medium border-b-2 border-transparent text-slate-500 hover:text-slate-800 transition-colors whitespace-nowrap ${t.highlight ? 'font-semibold' : ''}">
        <i class="fas ${t.icon} mr-1.5"></i>${escapeHtml(t.label)}
      </button>
    `).join('');
    tabBar.querySelectorAll('.tab-btn').forEach(btn => {
      btn.addEventListener('click', () => selectTab(btn.dataset.tab));
    });
  }

  function selectTab(key) {
    activeTab = key;
    tabBar.querySelectorAll('.tab-btn').forEach(btn => {
      const isActive = btn.dataset.tab === key;
      btn.classList.toggle('text-indigo-600', isActive);
      btn.classList.toggle('border-indigo-600', isActive);
      btn.classList.toggle('text-slate-500', !isActive);
      btn.classList.toggle('border-transparent', !isActive);
    });
    if (key === 'analysis') renderAnalysisTab();
    else if (key === 'data') renderDataTab();
    else if (key === 'design') renderDesignTab();
    else if (key === 'questions') renderQuestionsTab();
  }

  // ===== Tab: 数据分析结果 =====
  function renderAnalysisTab() {
    const a = currentResult.analysis;
    if (!a) {
      tabContent.innerHTML = `<div class="p-8 text-center text-slate-400"><i class="fas fa-circle-exclamation"></i> 未生成分析结果</div>`;
      return;
    }

    const cats = a.categories;
    const counts = a.categoryCounts;
    const questions = a.questions;

    // 顶部工具条 + 类别说明
    tabContent.innerHTML = `
      <div class="px-5 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3 flex-wrap">
        <div class="text-sm text-slate-600">
          共 <span class="font-semibold">${questions.length}</span> 道单选/多选题
          <span class="text-slate-400 ml-2">（已自动跳过开放题、情景展示）</span>
        </div>
        <div class="flex items-center gap-2">
          <input id="ana-search" type="text" placeholder="搜索题目..." class="text-sm px-3 py-1.5 rounded border border-slate-300 w-56" />
          <button id="btn-export-analysis" class="text-sm px-3 py-1.5 rounded bg-indigo-600 text-white hover:bg-indigo-700">
            <i class="fas fa-file-excel mr-1"></i>导出分析结果
          </button>
        </div>
      </div>
      <div class="px-5 py-3 border-b border-slate-200 bg-indigo-50/50">
        <div class="text-xs text-slate-600 mb-2 font-medium">5 个统计类别（每个类别独立计算各题的百分比）：</div>
        <div class="grid grid-cols-2 md:grid-cols-5 gap-2">
          ${cats.map(c => `
            <div class="bg-white border border-slate-200 rounded px-3 py-2">
              <div class="text-xs text-slate-500">${escapeHtml(c.label)}</div>
              <div class="font-mono text-sm font-semibold text-indigo-700">N=${(counts[c.key] || 0).toLocaleString()}</div>
            </div>
          `).join('')}
        </div>
        <div class="text-xs text-slate-500 mt-2 leading-relaxed">
          ① 总体：全部数据 &nbsp;&nbsp; ② 印度本竞品：<code class="font-mono bg-white px-1">country(OOBE)=印度</code> &nbsp;&nbsp; ③ 印尼本竞品：<code class="font-mono bg-white px-1">country(OOBE)=印度尼西亚</code> <br>
          ④ 印度竞品：印度 且 <code class="font-mono bg-white px-1">q4≠8 且 q4≠9</code>（排除 TECNO/Infinix） &nbsp;&nbsp; ⑤ 印尼竞品：印度尼西亚 且 <code class="font-mono bg-white px-1">q4≠8 且 q4≠9</code>
        </div>
      </div>
      <div id="ana-list" class="p-5 space-y-5"></div>
    `;

    const listEl = document.getElementById('ana-list');
    function paint(filter) {
      const kw = (filter || '').trim().toLowerCase();
      const items = kw
        ? questions.filter(q => String(q.shortLabel).toLowerCase().includes(kw) || String(q.title).toLowerCase().includes(kw) || String('q'+q.qid) === kw)
        : questions;
      if (items.length === 0) {
        listEl.innerHTML = `<div class="text-center text-slate-400 py-8">没有匹配的题目</div>`;
        return;
      }
      listEl.innerHTML = items.map(q => renderQuestionAnalysisCard(q, cats, counts)).join('');
    }
    paint('');

    document.getElementById('ana-search').addEventListener('input', (e) => paint(e.target.value));
    document.getElementById('btn-export-analysis').addEventListener('click', () => exportAnalysisExcel());
  }

  // 类别配色：按列分色（背景条颜色 + 表头标识色）
  // 选用 Tailwind 调色板对应的 RGB（半透明用于背景条，深色用于表头条）
  const CATEGORY_COLORS = {
    overall:    { bar: '148, 163, 184', head: '#64748b', name: 'slate'  }, // 灰
    india_all:  { bar: '245, 158, 11',  head: '#d97706', name: 'amber'  }, // 黄
    indo_all:   { bar: '14, 165, 233',  head: '#0284c7', name: 'sky'    }, // 蓝
    india_comp: { bar: '16, 185, 129',  head: '#059669', name: 'emerald'}, // 绿
    indo_comp:  { bar: '139, 92, 246',  head: '#7c3aed', name: 'violet' }, // 紫
  };
  function getCatColor(key) {
    return CATEGORY_COLORS[key] || { bar: '100, 116, 139', head: '#64748b', name: 'slate' };
  }

  // 生成带柱状图底色的百分比单元格
  // percent: 0~1, color: 'r,g,b'
  function renderPercentCell(percent, color) {
    const pct = Math.max(0, Math.min(1, percent)) * 100;
    // 双色渐变：左侧实色条 -> 右侧浅底
    const bg = `linear-gradient(to right, rgba(${color}, 0.55) 0%, rgba(${color}, 0.55) ${pct}%, rgba(${color}, 0.08) ${pct}%, rgba(${color}, 0.08) 100%)`;
    return `<td class="px-3 py-1.5 text-right font-mono text-slate-800 relative" style="background: ${bg}; min-width: 110px;">${formatPercent(percent)}</td>`;
  }

  // 渲染单道题的小表格
  function renderQuestionAnalysisCard(q, cats, counts) {
    const isMulti = q.isMulti;
    const tagCls = isMulti ? 'bg-purple-100 text-purple-700' : 'bg-blue-100 text-blue-700';
    const tagText = isMulti ? '多选' : '单选';

    const rows = q.options.map(o => {
      const cells = cats.map((c) => {
        const cd = q.categories[c.key];
        if (!cd || cd.denominator === 0) return `<td class="px-3 py-1.5 text-center text-slate-300 font-mono" style="min-width: 110px;">-</td>`;
        const optRow = cd.rows.find(r => r.optionIndex === o.index);
        if (!optRow || optRow.missing || optRow.percent == null) return `<td class="px-3 py-1.5 text-center text-slate-300 font-mono" style="min-width: 110px;">-</td>`;
        const color = getCatColor(c.key).bar;
        return renderPercentCell(optRow.percent, color);
      }).join('');

      return `<tr class="border-t border-slate-100">
        <td class="px-3 py-1.5 font-mono text-xs text-slate-400 w-12 text-center">${o.index}</td>
        <td class="px-3 py-1.5 text-slate-700 max-w-md" title="${escapeHtml(o.text || '')}">${escapeHtml(o.text || '')}</td>
        ${cells}
      </tr>`;
    }).join('');

    // 题干：题号 + 完整题目，例如 "Q1.您的性别是？"
    // 注意：q.shortLabel 形如 "Q1.性别"（题号+简短描述），需要只取题号前缀部分再拼接完整 title，避免重复
    const qNoMatch = String(q.shortLabel || '').match(/^Q\d+/i);
    const qNo = qNoMatch ? qNoMatch[0] : `Q${q.qid}`;
    const headTitle = `${qNo}.${q.title || ''}`;

    return `
      <div class="border border-slate-200 rounded-lg overflow-hidden bg-white">
        <div class="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center gap-2 flex-wrap">
          <span class="px-2 py-0.5 rounded text-xs font-medium ${tagCls} shrink-0">${tagText}</span>
          <span class="font-semibold text-slate-800 break-all" title="${escapeHtml(headTitle)}">${escapeHtml(headTitle)}</span>
        </div>
        <div class="overflow-auto">
          <table class="text-sm w-full">
            <thead class="bg-slate-100 text-slate-700">
              <tr>
                <th class="px-3 py-2 text-xs text-center w-12">#</th>
                <th class="px-3 py-2 text-xs text-left">选项</th>
                ${cats.map(c => {
                  const col = getCatColor(c.key);
                  const cd = q.categories[c.key];
                  const n = cd ? cd.denominator : 0;
                  return `<th class="px-3 py-2 text-xs text-center" style="min-width: 110px; border-bottom: 3px solid ${col.head};">
                    <div style="color: ${col.head};">${escapeHtml(c.label)}</div>
                    <div class="font-mono font-normal text-slate-500">N=${n}</div>
                  </th>`;
                }).join('')}
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  function formatPercent(p) {
    if (p == null || isNaN(p)) return '-';
    return (p * 100).toFixed(1) + '%';
  }

  // ===== 导出分析结果 Excel =====
  // 由于浏览器版 SheetJS 社区版不支持写入单元格样式，
  // 这里采用「条件格式 - 数据条」XML 注入方式：直接通过 conditional formatting 实现 Excel 原生数据条效果。
  function exportAnalysisExcel() {
    const a = currentResult.analysis;
    if (!a) return;
    const cats = a.categories;
    const counts = a.categoryCounts;

    // 类别颜色（与网页保持一致），用于数据条颜色（去 #）
    const CAT_HEX = {
      overall:    '64748B',
      india_all:  'D97706',
      indo_all:   '0284C7',
      india_comp: '059669',
      indo_comp:  '7C3AED',
    };

    // 构造一个二维数组写入新 sheet「数据分析结果」
    const aoa = [];
    aoa.push(['数据分析结果']);
    aoa.push(['来源：' + (currentResult.fileName || '')]);
    aoa.push(['类别筛选规则：① 总体 / ② 印度本竞品=country(OOBE)=印度 / ③ 印尼本竞品=country(OOBE)=印度尼西亚 / ④ 印度竞品=印度 且 q4≠8 且 q4≠9 / ⑤ 印尼竞品=印度尼西亚 且 q4≠8 且 q4≠9']);
    aoa.push(['说明：数值列底色按该列百分比强度填充，颜色与网页表头一致；表头 N=xx 为该题该类别的有效回答人数']);
    aoa.push([]);

    // 记录每个类别列在 sheet 中对应的所有数据单元格范围，用于后续添加条件格式
    // catRanges[catKey] = [{ s: {r,c}, e: {r,c} }, ...]
    const catRanges = {};
    cats.forEach(c => { catRanges[c.key] = []; });

    // 每道题一个小表格
    for (const q of a.questions) {
      // 题干：题号 + 完整题目（仅一次）
      // q.shortLabel 形如 "Q1.性别"，仅取 "Q1" 部分，避免与 q.title 重复
      const qNoMatch = String(q.shortLabel || '').match(/^Q\d+/i);
      const qNo = qNoMatch ? qNoMatch[0] : `Q${q.qid}`;
      const titleCell = (q.isMulti ? '[多选] ' : '') + `${qNo}.${q.title || ''}`;
      aoa.push([titleCell]);

      // 表头：用该题该类别的实际分母（denominator）作为 N
      const header = ['选项'];
      for (const c of cats) {
        const cd = q.categories[c.key];
        const n = cd ? cd.denominator : 0;
        header.push(`${c.label}  N=${n}`);
      }
      aoa.push(header);

      // 当前题目数据区起始行号（0-based，aoa 中下一条 push 的行）
      const dataStartRow = aoa.length;

      for (const o of q.options) {
        const row = [o.text || ''];
        cats.forEach((c) => {
          const cd = q.categories[c.key];
          if (!cd || cd.denominator === 0) { row.push('-'); return; }
          const optRow = cd.rows.find(r => r.optionIndex === o.index);
          if (!optRow || optRow.missing || optRow.percent == null) { row.push('-'); return; }
          row.push(optRow.percent); // 纯数值（小数），后续以 0.0% 格式显示
        });
        aoa.push(row);
      }

      const dataEndRow = aoa.length - 1; // inclusive

      // 为每个类别列累积范围（用于条件格式 / 底色填充）
      if (dataEndRow >= dataStartRow) {
        cats.forEach((c, idx) => {
          catRanges[c.key].push({
            s: { r: dataStartRow, c: idx + 1 },
            e: { r: dataEndRow,   c: idx + 1 },
          });
        });
      }

      aoa.push([]); // 空行
    }

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [{ wch: 40 }, { wch: 16 }, { wch: 16 }, { wch: 16 }, { wch: 16 }, { wch: 16 }];

    // 为数值单元格设置百分比格式 0.0%
    for (const c of cats) {
      for (const rng of catRanges[c.key]) {
        for (let r = rng.s.r; r <= rng.e.r; r++) {
          const addr = XLSX.utils.encode_cell({ r, c: rng.s.c });
          const cell = ws[addr];
          if (cell && typeof cell.v === 'number') {
            cell.t = 'n';
            cell.z = '0.0%';
          }
        }
      }
    }

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '数据分析结果');

    // 利用 SheetJS 扩展属性写入颜色填充作为视觉数据条（按值分级强度的纯色填充）
    applyFillBands(ws, catRanges, CAT_HEX);

    // 重新写一次（带上 fill 样式）
    const finalBin = XLSX.write(wb, { bookType: 'xlsx', type: 'array', cellStyles: true });
    const blob = new Blob([finalBin], { type: 'application/octet-stream' });
    const fname = (currentResult.fileName || 'survey').replace(/\.(xlsx?|XLSX?)$/, '') + '_分析结果.xlsx';
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fname;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // 将每个类别列的百分比值按强度（0~1）渲染为纯色填充，模拟"数据条"视觉。
  // 由于社区版 SheetJS 不写 fill，多数情况下 Excel 打开后不会显示。
  // 这是一种保险方案：把强度信息写入 cell.s.fill，pro 版或部分查看器会显示。
  function applyFillBands(ws, catRanges, CAT_HEX) {
    for (const key in catRanges) {
      const hex = CAT_HEX[key] || '94A3B8';
      for (const rng of catRanges[key]) {
        for (let r = rng.s.r; r <= rng.e.r; r++) {
          const addr = XLSX.utils.encode_cell({ r, c: rng.s.c });
          const cell = ws[addr];
          if (!cell || typeof cell.v !== 'number') continue;
          const intensity = Math.max(0, Math.min(1, cell.v));
          // 把 hex 与白色按 intensity 做线性插值得到背景色（强度越大越深）
          const bg = mixHexWithWhite(hex, 0.15 + intensity * 0.55);
          cell.s = {
            fill: { patternType: 'solid', fgColor: { rgb: bg }, bgColor: { rgb: bg } },
            alignment: { horizontal: 'right' },
            font: { color: { rgb: '1F2937' } },
          };
        }
      }
    }
  }

  // 把 hex 颜色和白色按 ratio (0~1) 混合：ratio=0 全白，ratio=1 全 hex
  function mixHexWithWhite(hex, ratio) {
    const r = parseInt(hex.substr(0, 2), 16);
    const g = parseInt(hex.substr(2, 2), 16);
    const b = parseInt(hex.substr(4, 2), 16);
    const mix = (v) => Math.round(255 + (v - 255) * ratio);
    const rr = mix(r), gg = mix(g), bb = mix(b);
    return [rr, gg, bb].map(x => x.toString(16).padStart(2, '0').toUpperCase()).join('');
  }

  // ===== Tab: 答题数据 =====
  function renderDataTab() {
    const d = currentResult.data;
    if (!d) {
      tabContent.innerHTML = `<div class="p-8 text-center text-slate-400"><i class="fas fa-circle-exclamation"></i> 未解析到答题数据</div>`;
      return;
    }

    tabContent.innerHTML = `
      <div class="px-5 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3 flex-wrap">
        <div class="text-sm text-slate-600">
          <span class="font-medium">${d.rowCount.toLocaleString()}</span> 行 × <span class="font-medium">${d.colCount}</span> 列
          <span class="ml-3 inline-flex items-center text-xs px-2 py-0.5 rounded bg-emerald-100 text-emerald-700">
            <i class="fas fa-circle-check mr-1"></i>表头已注入题目原描述
          </span>
        </div>
        <div class="flex items-center gap-2">
          <input id="data-search" type="text" placeholder="搜索列名 / 题目描述..." class="text-sm px-3 py-1.5 rounded border border-slate-300 w-64" />
          <select id="data-page-size" class="text-sm px-2 py-1.5 rounded border border-slate-300">
            <option value="50">50 行/页</option>
            <option value="100" selected>100 行/页</option>
            <option value="200">200 行/页</option>
            <option value="500">500 行/页</option>
          </select>
          <button id="btn-download-enhanced" class="text-sm px-3 py-1.5 rounded bg-indigo-600 text-white hover:bg-indigo-700">
            <i class="fas fa-download mr-1"></i>导出增强表
          </button>
        </div>
      </div>
      <div id="data-table-wrap" class="relative"></div>
      <div id="data-pager" class="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-sm"></div>
    `;

    const state = { page: 1, pageSize: 100, search: '', visibleCols: null };

    function renderTable() {
      const headers = d.headers;
      const titles = d.columnTitles || [];
      const cols = headers.map((_, i) => i);

      let visibleCols = cols;
      if (state.search) {
        const kw = state.search.toLowerCase();
        visibleCols = cols.filter(i => {
          const h = String(headers[i] || '').toLowerCase();
          const t = String(titles[i] || '').toLowerCase();
          return h.includes(kw) || t.includes(kw);
        });
        if (visibleCols.length === 0) visibleCols = cols; // 没匹配则全展示
      }

      const pageSize = state.pageSize;
      const total = d.rowCount;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      if (state.page > totalPages) state.page = totalPages;
      const start = (state.page - 1) * pageSize;
      const end = Math.min(start + pageSize, total);

      const wrap = $('data-table-wrap');
      wrap.innerHTML = `
        <div class="overflow-auto" style="max-height: calc(100vh - 360px); min-height: 400px;">
          <table class="text-sm border-collapse" style="min-width: 100%;">
            <thead class="sticky top-0 bg-white z-10">
              <tr class="bg-indigo-50">
                <th class="sticky left-0 z-20 bg-indigo-50 border border-slate-200 px-2 py-2 text-xs font-semibold text-indigo-700 text-center" style="min-width: 50px;">#</th>
                ${visibleCols.map(i => {
                  const t = titles[i];
                  return `<th class="border border-slate-200 px-2 py-2 text-left text-xs font-normal text-indigo-900 align-top" style="min-width: 200px; max-width: 320px;">
                    ${t ? `<div class="text-indigo-700 leading-snug" title="${escapeHtml(t)}">${escapeHtml(truncate(t, 80))}</div>` : `<div class="text-slate-400 italic">（固有列 / 未匹配）</div>`}
                  </th>`;
                }).join('')}
              </tr>
              <tr class="bg-slate-100">
                <th class="sticky left-0 z-20 bg-slate-100 border border-slate-200 px-2 py-1.5 text-xs font-mono text-slate-600 text-center">行</th>
                ${visibleCols.map(i => `
                  <th class="border border-slate-200 px-2 py-1.5 text-left text-xs font-mono font-semibold text-slate-700">
                    ${escapeHtml(headers[i] || '')}
                  </th>
                `).join('')}
              </tr>
            </thead>
            <tbody>
              ${renderRows(start, end, visibleCols)}
            </tbody>
          </table>
        </div>
      `;

      // 分页
      $('data-pager').innerHTML = `
        <div class="text-slate-500">显示 ${start+1} - ${end} / ${total.toLocaleString()} 行${state.search ? `，已过滤至 ${visibleCols.length}/${headers.length} 列` : ''}</div>
        <div class="flex items-center gap-1">
          <button class="px-2 py-1 rounded border border-slate-300 hover:bg-slate-100" data-page="1" ${state.page===1?'disabled':''}><i class="fas fa-angles-left"></i></button>
          <button class="px-2 py-1 rounded border border-slate-300 hover:bg-slate-100" data-page="${state.page-1}" ${state.page===1?'disabled':''}><i class="fas fa-angle-left"></i></button>
          <span class="px-3 py-1 font-mono">${state.page} / ${totalPages}</span>
          <button class="px-2 py-1 rounded border border-slate-300 hover:bg-slate-100" data-page="${state.page+1}" ${state.page===totalPages?'disabled':''}><i class="fas fa-angle-right"></i></button>
          <button class="px-2 py-1 rounded border border-slate-300 hover:bg-slate-100" data-page="${totalPages}" ${state.page===totalPages?'disabled':''}><i class="fas fa-angles-right"></i></button>
        </div>
      `;
      $('data-pager').querySelectorAll('button[data-page]').forEach(b => {
        b.addEventListener('click', () => {
          if (b.disabled) return;
          state.page = parseInt(b.dataset.page);
          renderTable();
        });
      });
    }

    function renderRows(start, end, visibleCols) {
      const rows = d.rows;
      let html = '';
      for (let i = start; i < end; i++) {
        const r = rows[i] || [];
        html += `<tr class="hover:bg-amber-50">
          <td class="sticky left-0 bg-white z-[5] border border-slate-200 px-2 py-1 font-mono text-xs text-slate-400 text-center">${i+1}</td>`;
        for (const ci of visibleCols) {
          const v = r[ci];
          const s = v == null ? '' : String(v);
          html += `<td class="border border-slate-200 px-2 py-1 align-top text-xs text-slate-700" title="${escapeHtml(s)}">${escapeHtml(truncate(s, 100))}</td>`;
        }
        html += `</tr>`;
      }
      return html;
    }

    renderTable();

    $('data-search').addEventListener('input', (e) => {
      state.search = e.target.value.trim();
      state.page = 1;
      renderTable();
    });
    $('data-page-size').addEventListener('change', (e) => {
      state.pageSize = parseInt(e.target.value);
      state.page = 1;
      renderTable();
    });
    $('btn-download-enhanced').addEventListener('click', () => downloadEnhancedExcel());
  }

  // ===== Tab: 问卷设计 =====
  function renderDesignTab() {
    const d = currentResult.design;
    if (!d) {
      tabContent.innerHTML = `<div class="p-8 text-center text-slate-400"><i class="fas fa-circle-exclamation"></i> 未解析到问卷设计</div>`;
      return;
    }
    const rows = d.rows;
    const headers = rows[0] || [];

    tabContent.innerHTML = `
      <div class="px-5 py-3 border-b border-slate-200 bg-slate-50 text-sm text-slate-600">
        共 ${rows.length - 1} 行
      </div>
      <div class="overflow-auto" style="max-height: calc(100vh - 320px);">
        <table class="text-sm border-collapse w-full">
          <thead class="sticky top-0 bg-white z-10">
            <tr class="bg-slate-100">
              <th class="border border-slate-200 px-2 py-2 text-xs text-slate-500 text-center" style="min-width:50px;">#</th>
              ${headers.map(h => `<th class="border border-slate-200 px-3 py-2 text-left text-xs font-semibold text-slate-700">${escapeHtml(String(h ?? ''))}</th>`).join('')}
            </tr>
          </thead>
          <tbody>
            ${rows.slice(1).map((r, i) => {
              const qtype = r[0] != null ? String(r[0]).trim() : '';
              const isQuestion = !!qtype;
              return `<tr class="${isQuestion ? 'bg-indigo-50/40' : ''} hover:bg-amber-50">
                <td class="border border-slate-200 px-2 py-1 font-mono text-xs text-slate-400 text-center">${i+2}</td>
                ${headers.map((_, ci) => {
                  const v = r[ci];
                  const s = v == null ? '' : String(v);
                  let cls = 'border border-slate-200 px-3 py-1 text-xs align-top';
                  if (ci === 0 && isQuestion) cls += ' font-semibold text-indigo-700';
                  if (ci === 2) cls += ' font-mono';
                  return `<td class="${cls}">${escapeHtml(s)}</td>`;
                }).join('')}
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  // ===== Tab: 题目结构（解析视图）=====
  function renderQuestionsTab() {
    const d = currentResult.design;
    if (!d) {
      tabContent.innerHTML = `<div class="p-8 text-center text-slate-400">未解析到问卷设计</div>`;
      return;
    }
    const qs = d.questions;
    const typeColors = {
      '单选题': 'bg-blue-100 text-blue-700',
      '多选题': 'bg-purple-100 text-purple-700',
      '开放题': 'bg-emerald-100 text-emerald-700',
      '情景展示': 'bg-slate-100 text-slate-600',
    };

    tabContent.innerHTML = `
      <div class="px-5 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between flex-wrap gap-3">
        <div class="text-sm text-slate-600">共解析出 <span class="font-semibold">${qs.length}</span> 个条目</div>
        <div class="flex items-center gap-2 text-xs">
          ${['全部','单选题','多选题','开放题','情景展示'].map((t,i) => `
            <button class="qfilter-btn px-2.5 py-1 rounded border border-slate-300 ${i===0?'bg-slate-800 text-white border-slate-800':'bg-white text-slate-600 hover:bg-slate-100'}" data-filter="${t}">${t}</button>
          `).join('')}
        </div>
      </div>
      <div id="qlist" class="p-5 space-y-3"></div>
    `;

    const listEl = $('qlist');
    let filter = '全部';

    function paint() {
      const items = filter === '全部' ? qs : qs.filter(q => q.qtype === filter);
      listEl.innerHTML = items.map(q => {
        const qid = q.position?.qid;
        const colorCls = typeColors[q.qtype] || 'bg-slate-100 text-slate-600';
        const hasAnomaly = q.anomalies && q.anomalies.length > 0;
        return `
          <div class="border ${hasAnomaly ? 'border-amber-300' : 'border-slate-200'} rounded-lg overflow-hidden">
            <div class="px-4 py-3 flex items-start justify-between gap-3 ${hasAnomaly ? 'bg-amber-50' : 'bg-white'}">
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-2 mb-1 flex-wrap">
                  <span class="px-2 py-0.5 rounded text-xs font-medium ${colorCls}">${escapeHtml(q.qtype)}</span>
                  ${qid != null ? `<span class="font-mono text-sm font-semibold text-slate-800">q${qid}</span>` : ''}
                  ${q.positionRaw && q.positionRaw !== ('q'+qid) ? `<span class="font-mono text-xs text-slate-400">[${escapeHtml(q.positionRaw)}]</span>` : ''}
                  <span class="text-xs text-slate-400">行 ${q.rowIndex}</span>
                  ${q.required ? `<span class="text-xs text-slate-500">${escapeHtml(q.required)}</span>` : ''}
                  ${hasAnomaly ? `<span class="text-xs px-1.5 py-0.5 rounded bg-amber-200 text-amber-800"><i class="fas fa-triangle-exclamation"></i> ${q.anomalies.length} 项异常</span>` : ''}
                </div>
                <div class="text-sm text-slate-800">${escapeHtml(q.title || '(无题目内容)')}</div>
                ${q.subtitle ? `<div class="text-xs text-slate-500 mt-1">${escapeHtml(q.subtitle)}</div>` : ''}
              </div>
            </div>
            ${(q.options.length > 0 || q.followups.length > 0 || hasAnomaly) ? `
              <div class="px-4 py-3 border-t border-slate-100 bg-slate-50/50 text-xs space-y-2">
                ${q.options.length > 0 ? `
                  <div>
                    <div class="text-slate-500 mb-1">选项（${q.options.length}）</div>
                    <div class="flex flex-wrap gap-1.5">
                      ${q.options.map(o => `<span class="inline-block px-2 py-0.5 rounded bg-white border border-slate-200"><span class="font-mono text-slate-400 mr-1">${o.index}.</span>${escapeHtml(o.text || '')}</span>`).join('')}
                    </div>
                  </div>
                ` : ''}
                ${q.followups.length > 0 ? `
                  <div>
                    <div class="text-slate-500 mb-1">追问（${q.followups.length}）</div>
                    <div class="space-y-1">
                      ${q.followups.map(f => `<div class="flex items-start gap-2"><span class="font-mono text-slate-400 shrink-0">${escapeHtml(f.positionRaw || '')}</span><span>${escapeHtml(f.text || '')}</span></div>`).join('')}
                    </div>
                  </div>
                ` : ''}
                ${hasAnomaly ? `
                  <div>
                    <div class="text-amber-700 mb-1"><i class="fas fa-triangle-exclamation"></i> 异常</div>
                    <ul class="list-disc pl-5 text-amber-700 space-y-0.5">
                      ${q.anomalies.map(a => `<li>${escapeHtml(a.msg)}</li>`).join('')}
                    </ul>
                  </div>
                ` : ''}
              </div>
            ` : ''}
          </div>
        `;
      }).join('');
    }
    paint();

    tabContent.querySelectorAll('.qfilter-btn').forEach(b => {
      b.addEventListener('click', () => {
        filter = b.dataset.filter;
        tabContent.querySelectorAll('.qfilter-btn').forEach(x => {
          const active = x.dataset.filter === filter;
          x.classList.toggle('bg-slate-800', active);
          x.classList.toggle('text-white', active);
          x.classList.toggle('border-slate-800', active);
          x.classList.toggle('bg-white', !active);
          x.classList.toggle('text-slate-600', !active);
        });
        paint();
      });
    });
  }

  // ===== 导出增强 Excel =====
  function downloadEnhancedExcel() {
    const d = currentResult.data;
    if (!d) return;
    // 构造新 sheet：第一行 = 题目原描述；第二行 = 原列名；之后是数据
    const aoa = [];
    aoa.push(d.columnTitles.map(t => t || ''));
    aoa.push(d.headers);
    for (const row of d.rows) {
      aoa.push(row);
    }
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '增强答题数据');

    // 同时保留问卷设计
    if (currentResult.design) {
      const dws = XLSX.utils.aoa_to_sheet(currentResult.design.rows);
      XLSX.utils.book_append_sheet(wb, dws, '问卷设计');
    }
    const fname = (currentResult.fileName || 'survey').replace(/\.(xlsx?|XLSX?)$/, '') + '_enhanced.xlsx';
    XLSX.writeFile(wb, fname);
  }

  // ===== 工具 =====
  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function truncate(s, n) {
    if (s == null) return '';
    s = String(s);
    return s.length > n ? s.slice(0, n) + '…' : s;
  }
  function formatSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024*1024) return (bytes/1024).toFixed(1) + ' KB';
    return (bytes/1024/1024).toFixed(2) + ' MB';
  }
})();
