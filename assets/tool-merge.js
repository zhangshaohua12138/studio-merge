/* 名单合并去重
 * 多份名单 -> 按键去重（可增删/调序）-> 冲突逐条定夺 -> 统计 / 复制 / CSV
 * 全部单次遍历（Map 计数），不做两两比较，几千行也不卡。
 */
(function () {
  'use strict';

  var PAGE = 200;                 /* 结果表一次渲染多少行，剩下的点「显示更多」 */
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var uid = 0;

  var SAMPLE = [
    { name: '名单 A', text: '姓名,手机号,部门,备注\n张建国,13800001101,办公室,\n李海涛,13800001102,财务科,\n王丽娟,13800001103,人事科,\n赵志强,13800001104,信息中心,' },
    { name: '名单 B', text: '李海涛,13800001102,财务科,已确认\n孙晓梅,13800001105,办公室,\n周国庆,13800001106,后勤,\n王丽娟,13800001103,人事科（借调）,' },
    { name: '名单 C', text: '周国庆,13800001106,后勤,\n吴海燕,13800001107,宣传科,\n张建国,13800001101,办公室,请假一周' }
  ];

  var state = {
    lists: [],
    key: 'phone',
    miss: 'keep',
    keep: 'merge',
    skipEmpty: true,
    trim: true,
    header: true,
    choices: {}                   /* 去重键 -> 用户选定的那一行内容 */
  };

  var result = null;              /* 最近一次合并的计算结果 */
  var shown = PAGE;
  var activePane = 'result';

  /* ---------------- 工具 ---------------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function newList(name, text) {
    return { id: 'l' + (++uid) + '_' + Math.random().toString(36).slice(2, 6), name: name, text: text || '' };
  }
  function debounce(fn, ms) {
    var t = null;
    return function () {
      var args = arguments, self = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(self, args); }, ms);
    };
  }

  /* ---------------- 存取：业务代码不直接碰 localStorage（S-3 / Q-2 方案 a） ----------------
   * 原始名单不上传：studio-store 的 remote set() 会把任意键都 PUT 到服务端，所以 lists 不能走
   * MergeStore.set —— 只写本机键 studio-merge-lists-local；
   * 同步到服务器的 state 只放选项，不含任何名单原文。 */
  var Store = window.MergeStore || null;
  /* 键名 = studio-store.js 的 prefix('studio-merge-') + 'lists-local'；与会话无关，换 session 名单不丢 */
  var LISTS_KEY = 'studio-merge-lists-local';
  var ToolStorage = {
    read: function () {
      try {
        var raw = window.localStorage.getItem(LISTS_KEY);
        if (raw === null) return null;
        var v = JSON.parse(raw);
        return Array.isArray(v) ? v : null;
      } catch (e) { return null; }
    },
    write: function (v) {
      try { window.localStorage.setItem(LISTS_KEY, JSON.stringify(v)); return true; } catch (e) { return false; }
    }
  };

  function snapshot() {
    /* 只同步选项；lists 永不进快照 */
    return {
      key: state.key, miss: state.miss, keep: state.keep,
      skipEmpty: state.skipEmpty, trim: state.trim, header: state.header, choices: state.choices
    };
  }
  function listsSnapshot() {
    return state.lists.map(function (l) { return { name: l.name, text: l.text }; });
  }
  function save() {
    ToolStorage.write(listsSnapshot());
    if (!Store) return Promise.resolve(null);
    return Store.set('state', snapshot()).catch(function () { return null; });
  }
  var saveSoon = debounce(save, 350);
  /* 关页/切后台时立刻落盘，避免防抖窗口内的改动丢失 */
  window.addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') save();
  });

  function applyOption(d) {
    state.key = d.key || 'phone';
    state.miss = d.miss || 'keep';
    state.keep = d.keep || 'merge';
    state.skipEmpty = d.skipEmpty !== false;
    state.trim = d.trim !== false;
    state.header = d.header !== false;
    state.choices = d.choices && typeof d.choices === 'object' ? d.choices : {};
  }

  function load() {
    var hadLegacy = false;
    var localLists = ToolStorage.read();
    if (localLists && localLists.length) {
      state.lists = localLists.map(function (l) { return newList(l.name || '名单', l.text || ''); });
    }
    if (!Store) return Promise.resolve(!!(localLists && localLists.length));
    return Store.get('state', null).then(function (d) {
      if (d && typeof d === 'object') {
        /* 旧版本把 lists 一起 PUT 了：读到就地清掉（下面立刻重写 state），下次 GET 不再含原文 */
        if (Array.isArray(d.lists) && d.lists.length) {
          hadLegacy = true;
          if (!localLists || !localLists.length) {
            state.lists = d.lists.map(function (l) { return newList(l.name || '名单', l.text || ''); });
            ToolStorage.write(listsSnapshot());
          }
        }
        applyOption(d);
      }
      if (hadLegacy) Store.set('state', snapshot()).catch(function () { return null; });
      return !!(localLists && localLists.length) || hadLegacy;
    }).catch(function () {
      return !!(localLists && localLists.length);
    });
  }

  /* ---------------- 名单卡片 ---------------- */
  function listRowCount(text) {
    var n = String(text || '').split(/\r?\n/).filter(function (l) { return l.trim() !== ''; }).length;
    return n;
  }

  function renderLists() {
    var box = $('#mgLists');
    box.innerHTML = state.lists.map(function (l, i) {
      return '' +
        '<div class="mg-card" data-id="' + l.id + '">' +
          '<div class="mg-card-h">' +
            '<input class="mg-name" data-f="name" value="' + esc(l.name) + '" aria-label="名单名称" maxlength="16">' +
            '<div class="mg-ops">' +
              '<button type="button" data-act="up" title="上移" aria-label="上移"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
              '<button type="button" data-act="down" title="下移" aria-label="下移"' + (i === state.lists.length - 1 ? ' disabled' : '') + '>↓</button>' +
              '<button type="button" data-act="del" title="删除这份名单" aria-label="删除"' + (state.lists.length <= 2 ? ' disabled' : '') + '>×</button>' +
            '</div>' +
          '</div>' +
          '<textarea data-f="text" spellcheck="false" aria-label="' + esc(l.name) + ' 内容">' + esc(l.text) + '</textarea>' +
          '<div class="mg-card-f">' +
            '<label class="btn ghost sm" for="f_' + l.id + '">导入 CSV</label>' +
            '<input id="f_' + l.id + '" type="file" data-csv-target="[data-id=\'' + l.id + '\'] textarea" accept=".csv,.txt,.tsv,.xlsx,.xls" hidden>' +
            '<span class="mg-count" data-f="count">' + listRowCount(l.text) + ' 行</span>' +
          '</div>' +
        '</div>';
    }).join('');
    $('#mgSrcCount').textContent = state.lists.length + ' 份';
    /* 动态创建的名单卡片，main.js 只绑定首屏已有的元素，这里补一遍同样的导入逻辑 */
    [].slice.call(box.querySelectorAll('input[type="file"][data-csv-target]')).forEach(bindCsv);
  }

  /* 与 main.js 的 data-csv-target 行为一致：UTF-8 优先，乱码回退 GBK，去掉表头。
   * .xlsx 走本地 SheetJS（assets/vendor/xlsx.full.min.js，断网也能用）；
   * .xls 老格式只提示另存为，不清空当前内容（US-1.3）。 */
  function importFile(file, input, target) {
    var name = String(file.name || '').toLowerCase();
    if (/\.xlsx?$/.test(name)) {
      if (/\.xls$/.test(name)) {
        flashHint('检测到旧版 .xls 文件：本工具只直接读 .xlsx，请在 Excel 里「另存为 .xlsx」后再导入。当前内容未改动。');
        input.value = '';
        return;
      }
      readXlsx(file, target, input);
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      var buf = reader.result;
      var text = new TextDecoder('utf-8').decode(buf);
      if (text.indexOf('\uFFFD') !== -1) {
        try { text = new TextDecoder('gbk').decode(buf); } catch (e) { }
      }
      text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
      /* 表头不在这里删：交给 collect() 统一判定，这样「表头判定」提示才能如实说明哪份跳了 */
      target.value = text.replace(/\n+$/, '');
      target.dispatchEvent(new Event('input', { bubbles: true }));
      target.dispatchEvent(new Event('change', { bubbles: true }));
      input.value = '';
      flashHint('已导入 ' + listRowCount(text) + ' 行。');
    };
    reader.readAsArrayBuffer(file);
  }
  function bindCsv(input) {
    input.addEventListener('change', function () {
      var file = input.files && input.files[0];
      var target = document.querySelector(input.getAttribute('data-csv-target'));
      if (!file || !target) return;
      importFile(file, input, target);
    });
  }

  /* 顶部提示条：xls / 解析失败时用，不弹 alert */
  function flashHint(msg) {
    var el = $('#mgImportHint');
    if (!el) { window.alert(msg); return; }
    el.hidden = false;
    el.textContent = msg;
    clearTimeout(flashHint._t);
    flashHint._t = setTimeout(function () { el.hidden = true; }, 6000);
  }

  /* xlsx -> 文本：每行用逗号拼，含逗号/引号/换行的单元格加引号（往返不拆列） */
  function xlsxToText(buf) {
    var XLSX = window.XLSX;
    if (!XLSX || !XLSX.read) throw new Error('xlsx library missing');
    var wb = XLSX.read(new Uint8Array(buf), { type: 'array' });
    var ws = wb.Sheets[wb.SheetNames[0]];
    if (!ws) return '';
    var rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false, blankrows: false });
    return rows.map(function (r) {
      return r.map(function (c) {
        var s = String(c == null ? '' : c);
        return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      }).join(',');
    }).join('\n');
  }
  function readXlsx(file, target, input) {
    var reader = new FileReader();
    reader.onload = function () {
      var text;
      try {
        text = xlsxToText(reader.result);
      } catch (err) {
        if (window.console) console.error('[merge] xlsx 解析失败', err);
        flashHint('这个 .xlsx 没读出来，可能已损坏或被加密。当前内容未改动。');
        if (input) input.value = '';
        return;
      }
      if (!text) { flashHint('这个 .xlsx 里没有数据（第一张表是空的）。'); if (input) input.value = ''; return; }
      /* 表头不在这里删：交给 collect() 统一判定，这样「表头判定」提示才能如实说明哪份跳了 */
      target.value = text;
      target.dispatchEvent(new Event('input', { bubbles: true }));
      target.dispatchEvent(new Event('change', { bubbles: true }));
      flashHint('已导入 ' + text.split('\n').filter(function (l) { return l.trim() !== ''; }).length + ' 行（取第一张工作表）。');
      if (input) input.value = '';
    };
    reader.readAsArrayBuffer(file);
  }

  /* ---------------- 解析 ---------------- */
  /* 按 CSV 规则切单元格：引号内的逗号不拆（导入 xlsx 导出 / 手工 CSV 都会用到），引号用 "" 还原 */
  function splitCells(line) {
    var out = [], cur = '', inQ = false;
    for (var i = 0; i < line.length; i++) {
      var ch = line.charAt(i);
      if (inQ) {
        if (ch === '"') {
          if (line.charAt(i + 1) === '"') { cur += '"'; i++; } else inQ = false;
        } else cur += ch;
      } else if (ch === '"' && cur === '') {
        inQ = true;
      } else if (ch === ',' || ch === '\t' || ch === '，') {
        out.push(state.trim ? cur.trim() : cur); cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(state.trim ? cur.trim() : cur);
    return out;
  }
  function normalizeLine(line) {
    var t = line.replace(/\s+/g, ' ').trim();
    return state.trim ? t.split(/\s*[,，\t]\s*/).join(',') : t;
  }
  /* 全角数字 / 全角符号先转半角再取号：全角 １３８… 不能被当成「没有号码」 */
  function toHalf(s) {
    return String(s || '').replace(/[\uFF01-\uFF5E]/g, function (c) {
      return String.fromCharCode(c.charCodeAt(0) - 0xFEE0);
    }).replace(/\u3000/g, ' ');
  }
  function phoneOf(line) {
    var digits = toHalf(line).replace(/[\s\-()]/g, '');
    var nums = digits.match(/\d{7,}/g);
    if (!nums || !nums.length) return '';
    var n = nums[nums.length - 1];
    return n.length > 11 ? n.slice(-11) : n;
  }
  function nameOf(cells) {
    return (cells[0] || '').replace(/\s+/g, '').toLowerCase();
  }

  /* 表头词表：首行「每一格」都在表头词里才判为表头（D-4）。单格首列以姓名开头的人名不再被误跳 */
  var HEADER_WORDS = /^(序号|编号|序|no|no\.|姓名|名字|名称|name|联系人|联系电话|电话|手机号|手机号码|手机|联系方式|职务|岗位|职称|身份证|身份证号|证件号|证件号码|邮箱|地址|单位|部门|备注|说明|岗位名称|工作单位|所在单位)$/i;
  var HEADER_PREFIX = /^(姓名|名字|name|序号|编号|联系电话|电话|手机号|手机号码|职务|岗位|身份证|证件号|邮箱|地址|单位|部门|备注|联系人)/i;

  /* 判断某行是否表头：每格都能匹配表头词，或者一格是表头词 + 其余是空/表头词/表头短语 */
  function isHeaderLine(line) {
    var cells = splitCells(line);
    var nonEmpty = cells.filter(function (c) { return String(c).trim() !== ''; });
    if (!nonEmpty.length) return false;
    var hits = 0, strong = false;
    for (var i = 0; i < nonEmpty.length; i++) {
      var c = String(nonEmpty[i]).trim();
      if (HEADER_WORDS.test(c)) { hits++; strong = true; }
      else if (HEADER_PREFIX.test(c) && c.length <= 8 && !/\d{5,}/.test(c)) hits++;
      else return false;
    }
    if (nonEmpty.length === 1) return HEADER_WORDS.test(nonEmpty[0].trim());
    return hits >= 1 && strong && hits === nonEmpty.length;
  }

  function keyOf(cells, line) {
    var mode = state.key;
    var phone = phoneOf(line);
    var name = nameOf(cells);
    if (mode === 'phone') {
      /* 取不到号 → 交给调用方按 miss 策略处置；不能再悄悄退成 n:姓名（D-2） */
      if (phone) return { key: 'p:' + phone, ok: true };
      return { key: '', ok: false };
    }
    if (mode === 'name') {
      if (name) return { key: 'n:' + name, ok: true };
      return { key: '', ok: false };
    }
    if (mode === 'namephone') {
      if (name && phone) return { key: 'np:' + name + '|' + phone, ok: true };
      return { key: '', ok: false };
    }
    return { key: 'l:' + normalizeLine(line).toLowerCase(), ok: true };
  }

  function collect() {
    var entries = [];
    var dropped = 0;
    var perSource = {};           /* 键用 l.id：两份名单同名也不能互相覆盖（D-7） */
    var headerInfo = { skipped: [], kept: [] };
    state.lists.forEach(function (l) {
      perSource[l.id] = { rows: 0, kept: 0, dup: 0, name: l.name };
      var rawLines = String(l.text || '').split(/\r?\n/);
      /* 先丢掉空行再判断表头：名单第一行留空时表头落在第二行，也要认出来 */
      var lines = [];
      rawLines.forEach(function (raw) {
        var t = state.trim ? raw.trim() : raw;
        if (t === '') { if (state.skipEmpty) return; }
        lines.push(raw);
      });
      if (state.header && lines.length && isHeaderLine((state.trim ? lines[0].trim() : lines[0]))) {
        headerInfo.skipped.push(l.name);
        lines.shift();
      } else if (lines.length) {
        headerInfo.kept.push(l.name);
      }
      lines.forEach(function (raw) {
        var line = state.trim ? raw.trim() : raw;
        var cells = splitCells(line);
        var k = keyOf(cells, line);
        perSource[l.id].rows++;
        if (!k.ok) {
          if (state.miss === 'drop') { dropped++; return; }
          if (state.miss === 'fallback') k = { key: 'l:' + normalizeLine(line).toLowerCase(), ok: true };
          else k = { key: '#u' + (++uid), ok: true };   /* 键缺失但保留：各自独立，不参与合并 */
        }
        entries.push({
          line: line,
          cells: cells,
          source: l.name,
          sourceId: l.id,
          key: k.key,
          ok: k.ok,
          norm: normalizeLine(line).toLowerCase()
        });
      });
    });
    return { entries: entries, dropped: dropped, perSource: perSource, headerInfo: headerInfo };
  }

  /* 字段级合并（US-2）：同键各行按来源顺序逐列比对，空列用后面的非空值补全；
   * 多个不同非空值取最先出现的，并记下冲突列号供面板标橙。 */
  function mergeCells(g) {
    var n = 0;
    g.entries.forEach(function (e) { n = Math.max(n, e.cells.length); });
    var out = [];
    var diffs = [];
    for (var i = 0; i < n; i++) {
      var val = '', first = null, clash = false;
      for (var j = 0; j < g.entries.length; j++) {
        var v = g.entries[j].cells[i];
        if (v === undefined || v === null || String(v).trim() === '') continue;
        v = String(v);
        if (!val) { val = v; first = v; }
        else if (v !== first) { clash = true; }
      }
      if (clash) diffs.push(i);
      out.push(val);
    }
    return { cells: out, diffs: diffs };
  }
  function lineFromCells(cells) {
    return cells.map(function (c) {
      var s = String(c == null ? '' : c);
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }).join(',');
  }

  function compute() {
    var c = collect();
    var groups = new Map();
    c.entries.forEach(function (e) {
      var g = groups.get(e.key);
      if (!g) { g = { key: e.key, entries: [], variants: [], vmap: {} }; groups.set(e.key, g); }
      g.entries.push(e);
      if (!g.vmap[e.norm]) { g.vmap[e.norm] = true; g.variants.push(e); }
    });

    var rows = [];
    var conflicts = [];
    var dupCount = 0;
    var choiceUsed = 0;

    groups.forEach(function (g) {
      dupCount += g.entries.length - 1;
      var pick = null;
      var manual = state.choices[g.key];
      if (manual) {
        pick = g.entries.filter(function (e) { return e.line === manual; })[0] || null;
        if (pick) choiceUsed++;
      }
      var merged = null;
      if (!pick && state.keep === 'merge' && g.entries.length >= 1) {
        merged = mergeCells(g);
      }
      if (!pick) pick = state.keep === 'last' ? g.entries[g.entries.length - 1] : g.entries[0];
      var srcNames = [];
      var entryIds = [];
      g.entries.forEach(function (e) {
        if (srcNames.indexOf(e.source) < 0) srcNames.push(e.source);
        if (entryIds.indexOf(e.sourceId) < 0) entryIds.push(e.sourceId);
      });
      rows.push({
        line: merged ? lineFromCells(merged.cells) : pick.line,
        cells: merged ? merged.cells : pick.cells,
        sources: srcNames,
        entryIds: entryIds,
        copies: g.entries.length,
        key: g.key,
        manual: !!manual && pick.line === manual,
        merged: !!merged,
        diffs: merged ? merged.diffs : []
      });
      if (g.variants.length > 1) conflicts.push({ key: g.key, variants: g.variants, entries: g.entries });
    });

    /* 每份名单贡献了多少条：按 sourceId 归属，同名名单各自算（D-7） */
    var perSource = c.perSource;
    rows.forEach(function (r) {
      r.entryIds.forEach(function (id) {
        if (perSource[id]) perSource[id].kept++;
      });
    });
    groups.forEach(function (g) {
      g.entries.forEach(function (e) {
        if (perSource[e.sourceId]) perSource[e.sourceId].dup += Math.max(0, g.entries.length - 1) / g.entries.length;
      });
    });
    Object.keys(perSource).forEach(function (k) {
      perSource[k].dup = Math.round(perSource[k].dup);
    });

    return {
      rows: rows, conflicts: conflicts, perSource: perSource,
      total: c.entries.length, dropped: c.dropped,
      dupCount: dupCount, choiceUsed: choiceUsed,
      listCount: state.lists.length,
      headerInfo: c.headerInfo
    };
  }

  /* ---------------- 渲染 ---------------- */
  function renderKpis(r) {
    var k = $('#mgKpis').children;
    k[0].querySelector('b').textContent = r.total + (r.dropped ? '（另弃 ' + r.dropped + '）' : '');
    k[1].querySelector('b').textContent = r.dupCount;
    k[2].querySelector('b').textContent = r.conflicts.length;
    k[3].querySelector('b').textContent = r.rows.length;
    $('#mgStats').textContent = r.listCount + ' 份 · ' + r.total + ' 行 → ' + r.rows.length + ' 条';
    $('#mgFoot').textContent = '去重键：' + keyLabel() + ' · 共 ' + r.rows.length + ' 条';
    $('#mgTabConflict').textContent = '冲突明细' + (r.conflicts.length ? '（' + r.conflicts.length + '）' : '');
    $('#mgConflictFoot').textContent = r.conflicts.length
      ? r.conflicts.length + ' 处冲突 · 已手动定夺 ' + r.choiceUsed + ' 处'
      : '没有冲突';
    $('#mgStatFoot').textContent = '合计 ' + r.total + ' 行 → ' + r.rows.length + ' 条';

    var warn = $('#mgWarn');
    if (r.dropped > 0) {
      warn.hidden = false;
      warn.textContent = '有 ' + r.dropped + ' 行没有取到「' + keyLabel() + '」，按当前策略已丢弃。换成「照样保留」或「退回整行比对」可以保住它们。';
    } else { warn.hidden = true; }

    var note = $('#mgHeaderNote');
    if (note) {
      var hi = r.headerInfo || { skipped: [], kept: [] };
      note.textContent = '表头判定：本页首行被当作表头并列的多列标题才会跳过；已跳 ' + hi.skipped.length +
        ' 份' + (hi.skipped.length ? '（' + hi.skipped.join('、') + '）' : '') +
        '，保留首行 ' + hi.kept.length + ' 份。';
    }
  }
  function renderHeaderNote(hint) {
    var note = $('#mgHeaderNote');
    if (!note) return;
    note.textContent = hint;
  }

  function keyLabel() {
    return { phone: '手机号', name: '姓名', namephone: '姓名+手机号', line: '整行内容' }[state.key] || state.key;
  }

  /* 没留档时 #mgMore 也藏起来：0 条还挂个「还有 0 条」的按钮没有信息量 */
  function renderMore(r) {
    var more = $('#mgMore');
    if (!more) return;
    var rest = r.rows.length - shown;
    more.hidden = rest <= 0;
    more.textContent = '显示更多（还有 ' + Math.max(0, rest) + ' 条）';
  }

  function renderResult(r) {
    var body = $('#mgBody');
    if (!r.rows.length) {
      body.innerHTML = '<tr class="empty-row"><td colspan="4">— 没有可合并的内容 —</td></tr>';
      $('#mgMore').hidden = true;
      return;
    }
    var slice = r.rows.slice(0, shown);
    body.innerHTML = slice.map(function (row, i) {
      var multi = row.copies > 1;
      var clash = row.diffs.length > 0;
      return '<tr' + (multi ? ' class="conflict"' : '') + '>' +
        '<td class="num">' + (i + 1) + '</td>' +
        '<td>' + (clash ? '<i class="mg-diffdot" title="有列的内容不一致，已在合并时取最先出现的值"></i>' : '') + esc(row.line) + '</td>' +
        '<td class="src">' + esc(row.sources.join(' + ')) + '</td>' +
        '<td class="' + (multi ? 'dup' : 'kept') + '">' + (multi ? '并 ' + row.copies + ' 条' : '单条') +
        (row.manual ? ' · 已手选' : (row.merged && multi ? ' · 合并' : '')) + '</td></tr>';
    }).join('');
    renderMore(r);
  }

  function renderConflicts(r) {
    var box = $('#mgConflicts');
    if (!r.conflicts.length) {
      box.innerHTML = '<div class="tl-empty" style="margin-top:12px">没有需要定夺的冲突：同一个键的内容都一致。</div>';
      return;
    }
    var CAP = 20;                  /* 一个冲突最多渲染 20 个变体（D-6）；多了只列前 20 并提示 */
    var GROUPS = 60;               /* 冲突组本身也可能很多：只画前 60 组，避免 DOM 爆炸 */
    var list = r.conflicts.slice(0, GROUPS);
    var html = list.map(function (c) {
      var base = c.variants[0].cells;
      var shownVars = c.variants.slice(0, CAP);
      var cut = c.variants.length - shownVars.length;
      var vars = shownVars.map(function (v) {
        var picked = state.choices[c.key] ? state.choices[c.key] === v.line : false;
        var cells = v.cells.map(function (cell, ci) {
          var diff = String(cell || '') !== String(base[ci] || '');
          return '<span' + (diff ? ' class="diff"' : '') + '>' + esc(cell || '—') + '</span>';
        }).join('');
        var times = c.entries.filter(function (e) { return e.line === v.line; }).length;
        return '<label class="mg-var' + (picked ? ' on' : '') + '">' +
          '<input type="radio" name="c_' + esc(c.key) + '" value="' + esc(v.line) + '"' + (picked ? ' checked' : '') +
            ' data-key="' + esc(c.key) + '" data-line="' + esc(v.line) + '">' +
          '<span class="mg-var-body">' +
            '<span class="mg-cells">' + cells + '</span>' +
            '<span class="mg-var-meta">来源 ' + esc(v.source) + ' · 出现 ' + times + ' 次' +
              (picked ? ' · <em>已选定</em>' : '') + '</span>' +
          '</span></label>';
      }).join('');
      if (cut > 0) {
        vars += '<p class="mg-var-more">还有 ' + cut + ' 种写法没有列出（共 ' + c.variants.length + ' 种）。' +
          '如需逐条定夺，请先把名单范围缩小到这一组，或直接以「合并」结果为准。</p>';
      }
      var plain = c.variants.length === 1 ? '内容一致' : c.variants.length + ' 种写法';
      return '<div class="mg-conflict" data-key="' + esc(c.key) + '">' +
        '<div class="mg-conflict-h"><b>' + esc(c.variants[0].cells[0] || c.key) + '</b>' +
          '<span class="k">' + esc(plain) + ' · ' + c.entries.length + ' 条记录</span></div>' +
        vars + '</div>';
    }).join('');
    if (r.conflicts.length > GROUPS) {
      html += '<p class="mg-var-more">共 ' + r.conflicts.length + ' 组冲突，以上只列出前 ' + GROUPS + ' 组。</p>';
    }
    box.innerHTML = html;
  }

  /* 同名名单显示时加 #1/#2 后缀（D-7）；无同名时保持原名 */
  function listLabels() {
    var seen = {};
    state.lists.forEach(function (l) { seen[l.name] = (seen[l.name] || 0) + 1; });
    var idx = {};
    var out = {};
    state.lists.forEach(function (l) {
      if (seen[l.name] > 1) { idx[l.name] = (idx[l.name] || 0) + 1; out[l.id] = l.name + '#' + idx[l.name]; }
      else out[l.id] = l.name;
    });
    return out;
  }
  function renderStats(r) {
    var labels = listLabels();
    var ids = state.lists.map(function (l) { return l.id; });
    var max = 1;
    ids.forEach(function (id) { max = Math.max(max, (r.perSource[id] || {}).rows || 0); });
    $('#mgSrcBars').innerHTML = ids.map(function (id) {
      var n = labels[id] || id;
      var s = r.perSource[id] || { rows: 0, kept: 0, dup: 0 };
      var w = Math.round((s.rows / max) * 100);
      var kw = s.rows ? Math.round((s.kept / s.rows) * 100) : 0;
      return '<div class="row">' +
        '<span class="nm" title="' + esc(n) + '">' + esc(n) + '</span>' +
        '<span class="tr"><i style="width:' + w + '%"><i class="kept" style="width:' + kw + '%"></i></i></span>' +
        '<span class="n">' + s.rows + ' 行<small> / 贡献 ' + s.kept + '</small></span>' +
        '</div>';
    }).join('') +
      '<div class="lg"><span><i style="background:#CC785C"></i>导入行数</span>' +
      '<span><i style="background:#1c7a49"></i>进入结果</span></div>';
  }

  function renderAll(rebuildConflicts) {
    result = compute();
    shown = Math.min(shown || PAGE, Math.max(PAGE, result.rows.length));
    renderKpis(result);
    renderResult(result);
    renderStats(result);
    if (rebuildConflicts !== false) renderConflicts(result);
    archiveSoon(result);
  }

  /* 结果留档：合并结果写到 store 的 last-result，方便下次打开核对上一版。
   * 只存聚合统计，不存 resultLines 原文（Q-1 方案 a）；state 快照也不含 lists，原文名单只在本机。 */
  var archiveSoon = debounce(function (r) {
    if (!Store || !r || !r.rows.length) return;
    Store.set('last-result', {
      at: new Date().toISOString(),
      key: state.key,
      total: r.total,
      unique: r.rows.length,
      dup: r.dupCount,
      manual: r.choiceUsed,
      conflicts: r.conflicts.length,
      sources: state.lists.map(function (l) {
        var s = r.perSource[l.id];
        return { name: l.name, rows: s ? s.rows : 0, kept: s ? s.kept : 0 };
      })
    }).then(renderArchive).catch(function () { });
  }, 900);

  function renderArchive(a) {
    var el = $('#mgArchive');
    if (!el) return;
    /* 没留档就不显示这行：留档卡片里的空状态已经说明过一次，避免两处重复 */
    if (!a || !a.at) { el.hidden = true; return; }
    var d = new Date(a.at);
    var pad = function (n) { return String(n).padStart(2, '0'); };
    el.hidden = false;
    el.textContent = '上次合并留档：' + (d.getMonth() + 1) + '月' + d.getDate() + '日 ' +
      pad(d.getHours()) + ':' + pad(d.getMinutes()) + ' · ' + a.unique + ' 条（原始 ' + a.total + ' 行，重复 ' + a.dup + ' 条）';
  }

  /* ---------------- 服务端留档（US-3） ---------------- */
  var ARC_MAX = 10;                 /* 最近 10 条显示，archives 不自动删（Q-4） */
  var archivesShown = null;         /* 当前内存里的 archives 列表 */
  var ARC_VIEW_ON = false;

  function fmtArcTime(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso || '—');
    var pad = function (n) { return String(n).padStart(2, '0'); };
    return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function renderArchives(list) {
    archivesShown = list || [];
    var box = $('#mgArcList');
    if (!box) return;
    if (!archivesShown.length) {
      box.innerHTML = '<div class="tl-empty">还没有留档。合并一次后点「保存到服务器」。</div>';
      return;
    }
    box.innerHTML = archivesShown.slice(0, ARC_MAX).map(function (a, i) {
      var d = new Date(a.at);
      var pad = function (n) { return String(n).padStart(2, '0'); };
      return '<button class="mg-arc-item" type="button" data-arc="' + i + '">' +
        '<b>' + esc(fmtArcTime(a.at)) + '</b>' +
        '<span>' + (a.unique != null ? a.unique + ' 条' : '—') +
          ' · ' + (a.total != null ? a.total + ' 行' : '—') +
          (a.dup != null ? ' · 重复 ' + a.dup : '') + '</span>' +
        '<i>' + esc(a.key || '') + '</i>' +
        '</button>';
    }).join('') +
      (archivesShown.length > ARC_MAX
        ? '<p class="mg-var-more">共 ' + archivesShown.length + ' 条留档，以上显示最近 ' + ARC_MAX + ' 条。</p>'
        : '');
  }
  function showArchiveDetail(i) {
    var view = $('#mgArcView');
    var a = archivesShown && archivesShown[i];
    if (!view || !a) return;
    if (ARC_VIEW_ON && view.getAttribute('data-idx') === String(i)) {
      ARC_VIEW_ON = false; view.hidden = true; return;
    }
    ARC_VIEW_ON = true;
    view.hidden = false;
    view.setAttribute('data-idx', String(i));
    var src = (a.sources || []).map(function (s) {
      return esc(s.name) + '（' + (s.rows || 0) + ' 行 / 贡献 ' + (s.kept || 0) + '）';
    }).join('、') || '—';
    view.innerHTML = '<div class="mg-arc-d">' +
      '<b>留档详情</b>' +
      '<p>时间：' + esc(fmtArcTime(a.at)) + ' · 去重键：' + esc(a.key || '—') + '</p>' +
      '<p>合计 ' + (a.total || 0) + ' 行 → ' + (a.unique || 0) + ' 条，重复 ' + (a.dup || 0) +
        '，冲突 ' + (a.conflicts != null ? a.conflicts : '—') + '，手动定夺 ' + (a.manual || 0) + '</p>' +
      '<p>来源：' + src + '</p>' +
      '<p class="k">只保存聚合统计，不保存名单内容。</p>' +
      '</div>';
  }
  function loadArchives() {
    if (!Store || !Store.list) return Promise.resolve([]);
    return Store.list('archives').then(function (list) {
      renderArchives(list || []);
      return list || [];
    }).catch(function () { return []; });
  }
  /* US-3.4：本地模式（?store=local 或接口不通已回退）不上传，保存按钮置灰并说明原因。
   * 模式可能随时变（启动 ping 失败才回退、用户切回 remote），所以 mode 和 status 都挂。 */
  var ARC_LOCAL_TIP = '本地模式不上传，仅保存在本机';
  function syncArcBtn() {
    var btn = $('#mgSaveArc');
    if (!btn) return;
    var remote = !!(Store && Store.isRemote && Store.isRemote());
    if (remote) {
      btn.disabled = false;
      btn.title = '把本次合并的聚合统计（不含名单内容）存到服务器，换设备也能看';
    } else {
      btn.disabled = true;
      btn.title = ARC_LOCAL_TIP + '；连上服务器后可保存留档';
    }
  }

  function pushArchive(r) {
    if (Store && Store.isRemote && !Store.isRemote()) {
      window.alert(ARC_LOCAL_TIP + '。');
      return;
    }
    if (!Store || !r || !r.rows.length) { window.alert('还没有可留档的合并结果。'); return; }
    var item = {
      at: new Date().toISOString(),
      key: state.key,
      total: r.total,
      unique: r.rows.length,
      dup: r.dupCount,
      manual: r.choiceUsed,
      conflicts: r.conflicts.length,
      sources: state.lists.map(function (l) {
        var s = r.perSource[l.id];
        return { name: l.name, rows: s ? s.rows : 0, kept: s ? s.kept : 0 };
      })
    };
    var btn = $('#mgSaveArc');
    if (btn) { btn.disabled = true; btn.textContent = '保存中…'; }
    Store.push('archives', item).then(function () {
      if (btn) { btn.textContent = '保存到服务器'; }
      syncArcBtn();              /* 推送途中若已回退本地，按钮要跟着置灰 */
      return loadArchives();
    }).then(function () {
      flash($('#mgSaveArc'), '已留档');
    }).catch(function () {
      if (btn) { btn.textContent = '保存到服务器'; }
      syncArcBtn();
      window.alert('留档失败：当前网络不可用或服务端未响应。列表与合并结果不受影响，可稍后重试。');
    });
  }

  /* ---------------- 交互 ---------------- */
  function setPane(name) {
    activePane = name;
    [].slice.call(document.querySelectorAll('.mg-tabs button')).forEach(function (b) {
      b.setAttribute('aria-selected', b.getAttribute('data-pane') === name ? 'true' : 'false');
    });
    $('#mgPaneResult').hidden = name !== 'result';
    $('#mgPaneConflict').hidden = name !== 'conflict';
    $('#mgPaneStat').hidden = name !== 'stat';
  }

  function syncOptions() {
    $('#mgKey').value = state.key;
    $('#mgMiss').value = state.miss;
    $('#mgKeep').value = state.keep;
    $('#mgSkipEmpty').checked = state.skipEmpty;
    $('#mgTrim').checked = state.trim;
    $('#mgHeader').checked = state.header;
  }

  function download(name, text, mime) {
    var blob = new Blob(['\ufeff' + text], { type: mime || 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  }
  /* 导出卫生（US-4 / D-1）：以 = + - @ Tab CR 开头的单元格，在 Excel/WPS 里会被当公式执行。
   * 统一前置单引号，让表格软件把它当纯文本；只对字符串单元格做，数字不受影响。 */
  function csvCell(v) {
    var s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCsv(rows) {
    /* US-4.2：首行提示注释（Excel 双击打开时首行是纯文本，不参与公式；提示把手机号/编号列设成文本格式） */
    return CSV_HINT + '\r\n' + rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n');
  }
  var CSV_HINT = '# 手机号/编号列为文本，若 Excel 自动转数字请将该列设为文本格式';

  function flash(btn, text) {
    var old = btn.textContent;
    btn.textContent = text;
    setTimeout(function () { btn.textContent = old; }, 1400);
  }

  /* 事件绑定 */
  function bind() {
    var lists = $('#mgLists');

    lists.addEventListener('input', function (e) {
      var card = e.target.closest('.mg-card');
      if (!card) return;
      var l = state.lists.filter(function (x) { return x.id === card.getAttribute('data-id'); })[0];
      if (!l) return;
      var f = e.target.getAttribute('data-f');
      if (f === 'text') {
        l.text = e.target.value;
        card.querySelector('[data-f="count"]').textContent = listRowCount(l.text) + ' 行';
        state.choices = {};                    /* 内容变了，之前的定夺作废 */
      } else if (f === 'name') {
        l.name = e.target.value || '名单';
        state.choices = {};
      }
      saveSoon();
      renderAll();
    });

    lists.addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-act]');
      if (!btn) return;
      var card = btn.closest('.mg-card');
      var id = card.getAttribute('data-id');
      var i = state.lists.map(function (x) { return x.id; }).indexOf(id);
      var act = btn.getAttribute('data-act');
      if (act === 'up' && i > 0) {
        state.lists.splice(i - 1, 0, state.lists.splice(i, 1)[0]);
      } else if (act === 'down' && i < state.lists.length - 1) {
        state.lists.splice(i + 1, 0, state.lists.splice(i, 1)[0]);
      } else if (act === 'del' && state.lists.length > 2) {
        state.lists.splice(i, 1);
      } else { return; }
      state.choices = {};
      save();
      renderLists();
      renderAll();
    });

    $('#mgAdd').addEventListener('click', function () {
      var n = state.lists.length + 1;
      state.lists.push(newList('名单 ' + String.fromCharCode(64 + n), ''));
      save();
      renderLists();
      var last = $('#mgLists').lastElementChild;
      if (last) last.querySelector('textarea').focus();
      renderAll();
    });

    $('#mgKey').addEventListener('change', function () { state.key = this.value; state.choices = {}; save(); renderAll(); });
    $('#mgMiss').addEventListener('change', function () { state.miss = this.value; save(); renderAll(); });
    $('#mgKeep').addEventListener('change', function () { state.keep = this.value; save(); renderAll(); });
    $('#mgSkipEmpty').addEventListener('change', function () { state.skipEmpty = this.checked; save(); renderAll(); });
    $('#mgTrim').addEventListener('change', function () { state.trim = this.checked; state.choices = {}; save(); renderAll(); });
    $('#mgHeader').addEventListener('change', function () { state.header = this.checked; save(); renderAll(); });

    $('#mgRun').addEventListener('click', function () { shown = PAGE; renderAll(); });

    $('#mgSaveArc').addEventListener('click', function () { pushArchive(result || compute()); });

    $('#mgArcList').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-arc]');
      if (!btn) return;
      showArchiveDetail(Number(btn.getAttribute('data-arc')));
    });

    $('#mgSample').addEventListener('click', function () {
      state.lists = SAMPLE.map(function (s) { return newList(s.name, s.text); });
      state.choices = {};
      save();
      renderLists();
      shown = PAGE;
      renderAll();
    });

      $('#mgClearAll').addEventListener('click', function () {
        if (!window.confirm('清空所有名单内容？清空后可以点「恢复示例名单」找回示例。')) return;
        state.lists = [newList('名单 A', ''), newList('名单 B', '')];
        state.choices = {};
        save();
        renderLists();   /* 卡片 DOM 重建后旧的文件 input 引用失效，必须重新绑定 */
        bind();
        shown = PAGE;
        renderAll();
      });

    $('#mgMore').addEventListener('click', function () {
      shown += PAGE;
      if (result) renderResult(result);
    });

    [].slice.call(document.querySelectorAll('.mg-tabs button')).forEach(function (b) {
      b.addEventListener('click', function () { setPane(b.getAttribute('data-pane')); });
    });

    /* 冲突面板：点一下决定保留哪条，只重画结果与统计 */
    $('#mgConflicts').addEventListener('change', function (e) {
      var input = e.target.closest('input[type="radio"]');
      if (!input) return;
      state.choices[input.getAttribute('data-key')] = input.getAttribute('data-line');
      save();
      var card = input.closest('.mg-conflict');
      [].slice.call(card.querySelectorAll('.mg-var')).forEach(function (v) {
        v.classList.toggle('on', v.contains(input));
      });
      result = compute();
      renderKpis(result);
      renderResult(result);
      renderStats(result);
    });

    $('#mgCopy').addEventListener('click', function () {
      if (!result || !result.rows.length) { window.alert('还没有可复制的结果。'); return; }
      var text = result.rows.map(function (r) { return r.line; }).join('\n');
      var btn = this;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { flash(btn, '已复制 ' + result.rows.length + ' 条'); })
          .catch(function () { fallback(); });
      } else { fallback(); }
      function fallback() {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select();
        try { document.execCommand('copy'); flash(btn, '已复制'); } catch (err) { window.alert('复制失败，请手动选择表格内容。'); }
        ta.remove();
      }
    });

    $('#mgCsv').addEventListener('click', function () {
      if (!result || !result.rows.length) { window.alert('还没有可导出的结果。'); return; }
      var out = [['序号', '内容', '来源', '合并条数']];
      result.rows.forEach(function (r, i) { out.push([i + 1, r.line, r.sources.join(' + '), r.copies]); });
      download('合并名单_' + stamp() + '.csv', toCsv(out));
    });

    $('#mgCsvDup').addEventListener('click', function () {
      if (!result || !result.rows.length) { window.alert('还没有可导出的结果。'); return; }
      var out = [['去重键', '内容', '来源', '状态']];
      result.conflicts.forEach(function (c) {
        var chosen = state.choices[c.key] ||
          (state.keep === 'last' ? c.variants[c.variants.length - 1].line : c.variants[0].line);
        c.variants.forEach(function (v) {
          out.push([c.key, v.line, v.source, v.line === chosen ? '保留' : '未采用']);
        });
      });
      if (out.length === 1) {
        out.push(['—', '没有内容冲突的重复项', '—', '—']);
      }
      download('重复明细_' + stamp() + '.csv', toCsv(out));
    });
  }

  function stamp() {
    var d = new Date();
    return d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  }

  /* ---------------- 启动 ---------------- */
  function boot() {
    load().then(function (ok) {
      if (!ok) state.lists = SAMPLE.map(function (s) { return newList(s.name, s.text); });
      syncOptions();
      renderLists();
      bind();
      shown = PAGE;
      renderAll();
      return Store ? Store.get('last-result', null) : null;
    }).then(function (arc) {
      renderArchive(arc);
      syncArcBtn();
      return loadArchives();
    }).catch(function (err) {
      if (window.console) console.error('[merge] 初始化失败', err);
      state.lists = state.lists.length ? state.lists : SAMPLE.map(function (s) { return newList(s.name, s.text); });
      renderLists();
      syncArcBtn();
      renderAll();
    });
  }
  /* 徽标/模式变化（local 直接进、或请求失败回退）时同步按钮状态；
   * onStatus 立刻回放当前状态，保证 boot 之前发生的回退也不会漏掉。 */
  if (Store && Store.onStatus) Store.onStatus(syncArcBtn);
  window.addEventListener('studio-store', syncArcBtn);
  window.addEventListener('studio-store-status', syncArcBtn);
  boot();

  /* 离线：注册 Service Worker（file:// 打开会静默失败，不影响使用） */
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () { });
    });
  }
})();
