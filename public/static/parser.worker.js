/**
 * Excel 解析 Web Worker
 * 接收 ArrayBuffer，解析问卷设计 + 答题数据 sheet
 */
importScripts('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js');

// ===== 题号正则 =====
// 标准列名: q1, q12, q8o4, q10o13-d1, q12选项7-追问, q13-A2素材追问, "q23 主标题"
// 提取核心 qid + 选项号 + 子追问号
const Q_PATTERNS = [
  // q12o7-d1 / q10o13-d1 / q8o4-d1
  /^q(\d+)o(\d+)-d(\d+)$/i,
  // q12选项7-追问  → 等价于 q12o7-d1
  /^q(\d+)\s*选项\s*(\d+)\s*[-－]?\s*追问$/,
  // q13-A2素材追问 / q13-A1素材追问 (素材类型追问)
  /^q(\d+)[-－]?([A-Za-z]\d+)?素材追问$/,
  // q6o2 / q11o3
  /^q(\d+)o(\d+)$/i,
  // q23 主标题 / q24 主标题 (空格分隔的主标题后缀)
  /^q(\d+)\s+主标题$/,
  // 纯 q 开头但带后缀(例如 "q58 A组不符合原因")
  /^q(\d+)\s+(.+)$/,
  // 标准 q1
  /^q(\d+)$/i,
];

/**
 * 解析"位置"字段，返回 { qid, type, optionIndex, subFollowupIndex, materialKey, suffix, raw }
 * type: 'main' | 'option-followup' | 'material-followup' | 'subtitle' | 'unknown'
 */
function parsePosition(raw) {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s) return null;

  // q12o7-d1
  let m = s.match(/^q(\d+)o(\d+)-d(\d+)$/i);
  if (m) return { qid: parseInt(m[1]), type: 'option-followup', optionIndex: parseInt(m[2]), subFollowupIndex: parseInt(m[3]), raw: s };

  // q12选项7-追问
  m = s.match(/^q(\d+)\s*选项\s*(\d+)\s*[-－]?\s*追问$/);
  if (m) return { qid: parseInt(m[1]), type: 'option-followup', optionIndex: parseInt(m[2]), subFollowupIndex: 1, raw: s, hint: '中文格式选项追问' };

  // q13-A2素材追问
  m = s.match(/^q(\d+)[-－]([A-Za-z]\d+)素材追问$/);
  if (m) return { qid: parseInt(m[1]), type: 'material-followup', materialKey: m[2], raw: s };

  // q13素材追问(没有素材key)
  m = s.match(/^q(\d+)素材追问$/);
  if (m) return { qid: parseInt(m[1]), type: 'material-followup', materialKey: null, raw: s };

  // q6o2
  m = s.match(/^q(\d+)o(\d+)$/i);
  if (m) return { qid: parseInt(m[1]), type: 'option', optionIndex: parseInt(m[2]), raw: s };

  // q23 主标题 / q24 主标题 —— 仅是配合下面"副标题"行的写法约定，等同 qN，不视为异常
  m = s.match(/^q(\d+)\s+主标题$/);
  if (m) return { qid: parseInt(m[1]), type: 'main', raw: s, normalizedFromMainTitle: true };

  // 标准 q1
  m = s.match(/^q(\d+)$/i);
  if (m) return { qid: parseInt(m[1]), type: 'main', raw: s };

  // q1 + 任意后缀（真正不识别的后缀才标记 suffix → 进异常报告）
  m = s.match(/^q(\d+)\s+(.+)$/);
  if (m) return { qid: parseInt(m[1]), type: 'main', suffix: m[2], raw: s };

  // 数字（选项序号）
  if (/^\d+$/.test(s)) return { type: 'option-row', optionIndex: parseInt(s), raw: s };

  // 中文标识
  if (s === '副标题' || s === '插图' || s === '插一张图' || s === '选项数量提示语') {
    return { type: 'meta', metaKind: s, raw: s };
  }

  return { type: 'unknown', raw: s };
}

/**
 * 解析 sheet2 列名，返回 { qid, optionIndex, subFollowupIndex, suffix, raw }
 */
function parseSheet2ColumnName(name) {
  if (name == null) return null;
  const s = String(name).trim();
  if (!s) return null;

  // q10o13-d1
  let m = s.match(/^q(\d+)o(\d+)-d(\d+)$/i);
  if (m) return { qid: parseInt(m[1]), optionIndex: parseInt(m[2]), subFollowupIndex: parseInt(m[3]), kind: 'option-followup', raw: s };

  // q6o2
  m = s.match(/^q(\d+)o(\d+)$/i);
  if (m) return { qid: parseInt(m[1]), optionIndex: parseInt(m[2]), kind: 'option', raw: s };

  // q1
  m = s.match(/^q(\d+)$/i);
  if (m) return { qid: parseInt(m[1]), kind: 'main', raw: s };

  // q58 A组不符合原因 (带后缀的开放题)
  m = s.match(/^q(\d+)\s+(.+)$/);
  if (m) return { qid: parseInt(m[1]), suffix: m[2], kind: 'main-suffixed', raw: s };

  return null;
}

// ===== 解析 sheet1 (问卷设计) =====
function parseDesignSheet(rows) {
  // rows: 二维数组, 第一行通常是表头
  if (!rows || rows.length === 0) {
    return { questions: [], warnings: ['问卷设计 sheet 为空'] };
  }

  // 找表头
  const header = rows[0].map(c => (c == null ? '' : String(c).trim()));
  const colType = header.findIndex(h => h.includes('题型'));
  const colRequired = header.findIndex(h => h.includes('必答') || h.includes('选答'));
  const colPos = header.findIndex(h => h.includes('位置'));
  const colContent = header.findIndex(h => h.includes('题目') || h.includes('选项'));

  const warnings = [];
  if (colType < 0 || colPos < 0 || colContent < 0) {
    warnings.push(`表头识别异常 (题型列=${colType}, 位置列=${colPos}, 题目列=${colContent})，将使用默认列序`);
  }
  const cType = colType >= 0 ? colType : 0;
  const cReq = colRequired >= 0 ? colRequired : 1;
  const cPos = colPos >= 0 ? colPos : 2;
  const cCon = colContent >= 0 ? colContent : 3;

  const questions = [];
  let current = null;

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row) continue;
    const qtype = row[cType] != null ? String(row[cType]).trim() : '';
    const required = row[cReq] != null ? String(row[cReq]).trim() : '';
    const pos = row[cPos] != null ? String(row[cPos]).trim() : '';
    const content = row[cCon] != null ? String(row[cCon]).trim() : '';

    if (!qtype && !pos && !content) continue; // 空行

    const parsed = parsePosition(pos);

    // 题目行: 题型有值
    if (qtype) {
      // 收尾上一题
      if (current) questions.push(current);
      current = {
        rowIndex: i + 1, // 1-based 用于报错提示
        qtype, // 单选题/多选题/开放题/情景展示
        required,
        positionRaw: pos,
        position: parsed,
        title: content,
        subtitle: '',
        options: [], // [{ index, text, raw }]
        followups: [], // [{ optionIndex, subFollowupIndex, text, materialKey? }]
        anomalies: [], // 该题相关的异常
      };

      if (!parsed) {
        current.anomalies.push({ kind: 'no-position', severity: 'error', msg: `第${i+1}行：题型为"${qtype}"但位置列为空` });
      } else if (parsed.type === 'unknown') {
        current.anomalies.push({ kind: 'unknown-position', severity: 'error', msg: `第${i+1}行：位置"${pos}"无法识别，请检查原表` });
      } else if (parsed.suffix) {
        // 真正未知的后缀才报异常（"主标题"已在 parsePosition 中归一化，不会到这里）
        current.anomalies.push({ kind: 'position-suffix', severity: 'warn', msg: `第${i+1}行：位置"${pos}"含有未识别的后缀"${parsed.suffix}"，已按 q${parsed.qid} 处理，请确认无误` });
      }
      continue;
    }

    // 选项/子项行: 题型为空，依附于 current
    if (!current) {
      // 孤立行（没有归属题目），归到 warnings
      if (pos || content) warnings.push(`第${i+1}行：发现没有归属题目的内容（位置=${pos}，内容=${content}）`);
      continue;
    }

    if (!parsed) continue;

    if (parsed.type === 'option-row') {
      current.options.push({ index: parsed.optionIndex, text: content, raw: pos });
    } else if (parsed.type === 'meta') {
      if (parsed.metaKind === '副标题') current.subtitle = content;
      // 其他 meta（插图等）忽略
    } else if (parsed.type === 'option-followup') {
      // q8o4-d1 出现在子行
      current.followups.push({
        optionIndex: parsed.optionIndex,
        subFollowupIndex: parsed.subFollowupIndex || 1,
        text: content,
        positionRaw: pos,
      });
    } else if (parsed.type === 'material-followup') {
      current.followups.push({
        materialKey: parsed.materialKey,
        text: content,
        positionRaw: pos,
        kind: 'material',
      });
    } else if (parsed.type === 'main') {
      // 子行里居然出现了 q开头 → 视为新的独立题
      if (current) questions.push(current);
      current = {
        rowIndex: i + 1,
        qtype: '开放题', // 多数情况这种是隐含的子题
        required,
        positionRaw: pos,
        position: parsed,
        title: content,
        subtitle: '',
        options: [],
        followups: [],
        anomalies: [{ kind: 'inferred-question', severity: 'warn', msg: `第${i+1}行：题型为空但位置"${pos}"看起来是题目，已推断为开放题` }],
      };
    }
  }
  if (current) questions.push(current);

  // 同一 qid 多题分组
  const qidGroups = {};
  for (const q of questions) {
    const qid = q.position?.qid;
    if (qid != null) {
      if (!qidGroups[qid]) qidGroups[qid] = [];
      qidGroups[qid].push(q);
    }
  }
  const duplicateQids = Object.keys(qidGroups).filter(k => qidGroups[k].length > 1).map(Number);

  return { questions, warnings, qidGroups, duplicateQids };
}

// ===== 解析 sheet2 列名 =====
function buildSheet2ColumnMap(headers) {
  // headers: 字符串数组
  const cols = headers.map((h, idx) => {
    const parsed = parseSheet2ColumnName(h);
    return {
      colIndex: idx,
      raw: h,
      parsed,
      isFixed: !parsed, // 不能解析为题目的视为"固有列"
    };
  });
  return cols;
}

// ===== 主入口 =====
self.onmessage = function (e) {
  const { type, payload } = e.data;
  if (type !== 'parse') return;

  try {
    postProgress(2, '读取文件...');
    const buf = payload.buffer;
    postProgress(8, '解析 Excel 工作簿...');
    const wb = XLSX.read(buf, { type: 'array', cellDates: false, cellNF: false, cellStyles: false });

    const sheetNames = wb.SheetNames;
    postProgress(20, `已发现 ${sheetNames.length} 个 sheet，定位"问卷设计"和答题数据...`);

    // 找问卷设计 sheet
    const designName = sheetNames.find(n => n.includes('问卷设计')) || sheetNames.find(n => /design|template/i.test(n));
    // 找答题数据 sheet：优先级：年龄符合要求数据 > 清洗后数据 > 第一个 q开头列多的 sheet
    let dataName = sheetNames.find(n => n === '年龄符合要求数据')
      || sheetNames.find(n => n.includes('年龄符合要求'))
      || sheetNames.find(n => n.includes('清洗后'))
      || null;

    if (!dataName) {
      // 兜底：找列数最多且包含 q 列的 sheet（排除 design）
      let best = null, bestScore = 0;
      for (const n of sheetNames) {
        if (n === designName) continue;
        const ws = wb.Sheets[n];
        const ref = ws['!ref'];
        if (!ref) continue;
        const range = XLSX.utils.decode_range(ref);
        const ncols = range.e.c - range.s.c + 1;
        if (ncols > bestScore) {
          bestScore = ncols;
          best = n;
        }
      }
      dataName = best;
    }

    const result = {
      sheetNames,
      designSheetName: designName || null,
      dataSheetName: dataName || null,
      design: null,
      data: null,
      diagnostics: { warnings: [], errors: [], unmatched: { designOnly: [], dataOnly: [] }, anomalies: [], duplicates: [] },
    };

    if (!designName) result.diagnostics.errors.push('未找到"问卷设计" sheet');
    if (!dataName) result.diagnostics.errors.push('未找到答题数据 sheet（如"年龄符合要求数据"）');

    // 解析 sheet1
    if (designName) {
      postProgress(35, '解析"问卷设计" sheet...');
      const ws = wb.Sheets[designName];
      const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, blankrows: false });
      const design = parseDesignSheet(rows);
      result.design = {
        sheetName: designName,
        rows, // 原始数据用于预览
        questions: design.questions,
        qidGroups: design.qidGroups,
      };
      result.diagnostics.warnings.push(...design.warnings);
      // 收集所有题目级 anomalies
      for (const q of design.questions) {
        if (q.anomalies && q.anomalies.length) {
          for (const a of q.anomalies) {
            result.diagnostics.anomalies.push({ ...a, qid: q.position?.qid, positionRaw: q.positionRaw, title: q.title });
          }
        }
      }
      // 重复 qid
      for (const dqid of design.duplicateQids) {
        const items = design.qidGroups[dqid];
        result.diagnostics.duplicates.push({
          qid: dqid,
          count: items.length,
          rows: items.map(it => it.rowIndex),
          titles: items.map(it => it.title),
        });
      }
    }

    // 解析 sheet2
    if (dataName) {
      postProgress(60, '解析答题数据 sheet...');
      const ws = wb.Sheets[dataName];
      const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, blankrows: false });
      if (rows.length === 0) {
        result.diagnostics.errors.push(`"${dataName}" sheet 为空`);
      } else {
        const headers = (rows[0] || []).map(h => h == null ? '' : String(h));
        const dataRows = rows.slice(1);
        postProgress(75, `已读取 ${dataRows.length} 行答题数据，构建列映射...`);
        const cols = buildSheet2ColumnMap(headers);

        result.data = {
          sheetName: dataName,
          headers,
          columns: cols,
          rows: dataRows,
          rowCount: dataRows.length,
          colCount: headers.length,
        };
      }
    }

    // 双向匹配
    if (result.design && result.data) {
      postProgress(85, '匹配题目 & 答题列...');
      const { unmatchedDesign, unmatchedData, matchMap } = matchDesignAndData(result.design, result.data);
      result.diagnostics.unmatched.designOnly = unmatchedDesign;
      result.diagnostics.unmatched.dataOnly = unmatchedData;
      result.matchMap = matchMap;

      // 给 sheet2 每列附加"题目原描述"
      result.data.columnTitles = result.data.columns.map(c => {
        const m = matchMap.byCol[c.colIndex];
        if (m) return m.title;
        return ''; // 固有列没有描述
      });

      // ===== 数据分析 =====
      postProgress(92, '执行 5 类分组统计分析...');
      result.analysis = runAnalysis(result.design, result.data);
    }

    postProgress(100, '完成');
    self.postMessage({ type: 'done', result });
  } catch (err) {
    self.postMessage({ type: 'error', message: err && err.message ? err.message : String(err), stack: err && err.stack });
  }
};

function postProgress(percent, text) {
  self.postMessage({ type: 'progress', percent, text });
}

// ===== 数据分析引擎 =====
// 5 个类别筛选规则：
// ① 总体          : 全部
// ② 印度本竞品    : country(OOBE) = 印度
// ③ 印尼本竞品    : country(OOBE) = 印度尼西亚
// ④ 印度竞品      : country(OOBE) = 印度       且 q4 ≠ 8 且 q4 ≠ 9
// ⑤ 印尼竞品      : country(OOBE) = 印度尼西亚 且 q4 ≠ 8 且 q4 ≠ 9
const CATEGORIES = [
  { key: 'overall',    label: '总体' },
  { key: 'india_all',  label: '印度本竞品' },
  { key: 'indo_all',   label: '印尼本竞品' },
  { key: 'india_comp', label: '印度竞品' },
  { key: 'indo_comp',  label: '印尼竞品' },
];

function runAnalysis(design, data) {
  // 找 country(OOBE) 列下标
  let countryColIdx = -1;
  for (let i = 0; i < data.headers.length; i++) {
    const h = String(data.headers[i] || '').toLowerCase().replace(/\s/g, '');
    if (h.includes('country') && h.includes('oobe')) { countryColIdx = i; break; }
  }
  if (countryColIdx < 0) {
    // 兜底
    for (let i = 0; i < data.headers.length; i++) {
      if (String(data.headers[i] || '').toLowerCase().includes('country')) { countryColIdx = i; break; }
    }
  }

  // 找 q4 列下标（用于"竞品"筛选）
  let q4ColIdx = -1;
  for (let i = 0; i < data.headers.length; i++) {
    if (String(data.headers[i] || '').trim().toLowerCase() === 'q4') { q4ColIdx = i; break; }
  }

  // 计算每行属于哪些类别（一行可能属于多个，比如印度本竞品 + 印度竞品）
  const rowCat = []; // rowCat[i] = { overall, india_all, indo_all, india_comp, indo_comp }
  const counts = { overall: 0, india_all: 0, indo_all: 0, india_comp: 0, indo_comp: 0 };
  for (let i = 0; i < data.rows.length; i++) {
    const row = data.rows[i] || [];
    const country = countryColIdx >= 0 ? String(row[countryColIdx] || '').trim() : '';
    const q4 = q4ColIdx >= 0 ? row[q4ColIdx] : null;
    const q4Num = (q4 == null || q4 === '') ? null : Number(q4);
    const isIndia = country === '印度';
    const isIndo = country === '印度尼西亚';
    const notTecnoInfinix = (q4Num !== 8 && q4Num !== 9);
    const cat = {
      overall: true,
      india_all: isIndia,
      indo_all: isIndo,
      india_comp: isIndia && notTecnoInfinix,
      indo_comp: isIndo && notTecnoInfinix,
    };
    rowCat.push(cat);
    for (const k of Object.keys(counts)) if (cat[k]) counts[k]++;
  }

  // 构建 qid → 题目（题型 单选/多选 的，跳过 情景展示 / 开放题 / 开放追问）
  // design.questions 来自 parseDesignSheet
  const analyzable = [];
  for (const q of design.questions) {
    if (q.qtype !== '单选题' && q.qtype !== '多选题') continue;
    const qid = q.position?.qid;
    if (qid == null) continue;
    analyzable.push(q);
  }

  // 构建 sheet2 列索引: qid + optionIndex → colIndex
  // 单选题: 用 kind=main 的列；多选题: 用 kind=option 的列
  const colByQid = {};       // qid → colIndex (单选)
  const optionColsByQid = {}; // qid → { optionIndex → colIndex } (多选)
  for (const c of data.columns) {
    if (!c.parsed) continue;
    const qid = c.parsed.qid;
    if (qid == null) continue;
    if (c.parsed.kind === 'main') {
      // 多个 main 列时（A/B/C 组），保留第一个；后续支持时再扩展
      if (colByQid[qid] == null) colByQid[qid] = c.colIndex;
    } else if (c.parsed.kind === 'option') {
      if (!optionColsByQid[qid]) optionColsByQid[qid] = {};
      optionColsByQid[qid][c.parsed.optionIndex] = c.colIndex;
    }
  }

  // 计算每道题
  const questionResults = [];
  for (const q of analyzable) {
    const qid = q.position.qid;
    const isMulti = q.qtype === '多选题';

    // 短标签：尝试从题目里抽简短描述
    const shortLabel = makeShortLabel(qid, q.title);

    const result = {
      qid,
      qtype: q.qtype,
      isMulti,
      shortLabel,
      title: q.title || '',
      options: q.options.map(o => ({ index: o.index, text: o.text })),
      // 每个类别 { denominator, rows: [{optionIndex, optionText, percent}] }
      categories: {},
    };

    for (const cat of CATEGORIES) {
      const catData = { denominator: 0, rows: [], note: '' };

      if (isMulti) {
        // 多选题：分母 = 至少选了一个选项的人数（即所有 q_oX 列中任意 = 1）
        const optMap = optionColsByQid[qid] || {};
        const optionIndices = q.options.map(o => o.index).filter(i => optMap[i] != null);
        if (optionIndices.length === 0) {
          catData.note = '未在数据 sheet 中找到选项列';
          result.categories[cat.key] = catData;
          continue;
        }
        // 每个选项的勾选数
        const optCount = {};
        for (const oi of optionIndices) optCount[oi] = 0;
        let denom = 0;
        for (let i = 0; i < data.rows.length; i++) {
          if (!rowCat[i][cat.key]) continue;
          const row = data.rows[i] || [];
          let answered = false;
          for (const oi of optionIndices) {
            const v = row[optMap[oi]];
            if (Number(v) === 1) {
              optCount[oi]++;
              answered = true;
            }
          }
          if (answered) denom++;
        }
        catData.denominator = denom;
        catData.rows = q.options.map(o => ({
          optionIndex: o.index,
          optionText: o.text,
          count: optCount[o.index] || 0,
          percent: denom > 0 ? (optCount[o.index] || 0) / denom : null,
          missing: optMap[o.index] == null,
        }));
      } else {
        // 单选题：分母 = 答了这道题的人数（值非空 且 不为 0）
        const colIdx = colByQid[qid];
        if (colIdx == null) {
          catData.note = '未在数据 sheet 中找到该列';
          result.categories[cat.key] = catData;
          continue;
        }
        const optCount = {};
        for (const o of q.options) optCount[o.index] = 0;
        let denom = 0;
        for (let i = 0; i < data.rows.length; i++) {
          if (!rowCat[i][cat.key]) continue;
          const row = data.rows[i] || [];
          const v = row[colIdx];
          if (v == null || v === '' || Number(v) === 0) continue;
          denom++;
          const n = Number(v);
          if (optCount[n] != null) optCount[n]++;
          else {
            // 有数据里出现了设计中没定义的选项值
            if (!result.unknownOptionValues) result.unknownOptionValues = {};
            result.unknownOptionValues[n] = (result.unknownOptionValues[n] || 0) + 1;
          }
        }
        catData.denominator = denom;
        catData.rows = q.options.map(o => ({
          optionIndex: o.index,
          optionText: o.text,
          count: optCount[o.index] || 0,
          percent: denom > 0 ? (optCount[o.index] || 0) / denom : null,
        }));
      }

      result.categories[cat.key] = catData;
    }
    questionResults.push(result);
  }

  return {
    countryColIndex: countryColIdx,
    q4ColIndex: q4ColIdx,
    categories: CATEGORIES,
    categoryCounts: counts,
    questions: questionResults,
  };
}

// 从题目内容生成简短标签
function makeShortLabel(qid, title) {
  if (!title) return `Q${qid}`;
  const t = String(title).trim();
  // 已知映射（参考用户原示例）
  const knownMap = {
    1: '性别', 2: '年龄', 3: '职业', 4: '手机品牌', 5: '购机价格',
  };
  if (knownMap[qid]) return `Q${qid}.${knownMap[qid]}`;
  // 尝试从"您的XXX是？"提取
  let m = t.match(/^您的(.{1,8}?)是[？?]/);
  if (m) return `Q${qid}.${m[1]}`;
  // 尝试取问号前的最短一段
  m = t.match(/^(.{2,12}?)[？?:：]/);
  if (m) return `Q${qid}.${m[1]}`;
  // 截断
  return `Q${qid}.${t.length > 16 ? t.slice(0, 16) + '…' : t}`;
}

function matchDesignAndData(design, data) {
  // design.questions[].position.qid
  // data.columns[].parsed.qid
  const designQids = new Set();
  const designQuestionsByQid = {};
  for (const q of design.questions) {
    if (q.qtype === '情景展示') continue;
    const qid = q.position?.qid;
    if (qid != null) {
      designQids.add(qid);
      if (!designQuestionsByQid[qid]) designQuestionsByQid[qid] = [];
      designQuestionsByQid[qid].push(q);
    }
  }

  const dataQids = new Set();
  for (const c of data.columns) {
    if (c.parsed?.qid != null) dataQids.add(c.parsed.qid);
  }

  const designOnly = [...designQids].filter(q => !dataQids.has(q)).sort((a,b)=>a-b);
  const dataOnly = [...dataQids].filter(q => !designQids.has(q)).sort((a,b)=>a-b);

  // 给每个 sheet2 列匹配一个题目描述
  const byCol = {};
  for (const c of data.columns) {
    if (!c.parsed) continue;
    const qid = c.parsed.qid;
    const candidates = designQuestionsByQid[qid] || [];
    if (candidates.length === 0) continue;

    let chosen = candidates[0];
    let optionText = null;
    let followupText = null;

    if (c.parsed.kind === 'option' || c.parsed.kind === 'option-followup') {
      // 找匹配选项的题
      const opt = c.parsed.optionIndex;
      // 优先在第一个候选中找
      for (const cand of candidates) {
        const o = cand.options.find(o => o.index === opt);
        if (o) { chosen = cand; optionText = o.text; break; }
      }
      if (c.parsed.kind === 'option-followup') {
        const fu = (chosen.followups || []).find(f => f.optionIndex === c.parsed.optionIndex && (f.subFollowupIndex || 1) === (c.parsed.subFollowupIndex || 1));
        if (fu) followupText = fu.text;
      }
    } else if (c.parsed.kind === 'main-suffixed') {
      // q58 A组不符合原因 → 在 candidates 里找最接近的（如 suffix 含 "A组"）
      const sfx = c.parsed.suffix || '';
      const better = candidates.find(cand => {
        const t = (cand.title || '') + ' ' + (cand.position?.suffix || '');
        return sfx && t.includes(sfx.split('组')[0]);
      });
      if (better) chosen = better;
    }

    // 拼接题目原描述
    let title = chosen.title || '';
    if (optionText) title = `${title} → 选项${c.parsed.optionIndex}：${optionText}`;
    if (c.parsed.kind === 'option-followup') {
      title = `${title}（开放追问${followupText ? '：' + followupText : ''}）`;
    }
    if (c.parsed.kind === 'main-suffixed' && c.parsed.suffix) {
      title = `${title} [${c.parsed.suffix}]`;
    }

    byCol[c.colIndex] = {
      title,
      qid,
      kind: c.parsed.kind,
      optionIndex: c.parsed.optionIndex,
      designRowIndex: chosen.rowIndex,
    };
  }

  return {
    unmatchedDesign: designOnly,
    unmatchedData: dataOnly,
    matchMap: { byCol },
  };
}
