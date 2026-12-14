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
    keep: 'first',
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

  /* ---------------- 存取：统一走 MergeStore，业务代码不直接碰 localStorage ---------------- */
  var Store = window.MergeStore || null;

  function snapshot() {
    return {
      lists: state.lists, key: state.key, miss: state.miss, keep: state.keep,
      skipEmpty: state.skipEmpty, trim: state.trim, header: state.header, choices: state.choices
    };
  }
  function save() {
    if (!Store) return Promise.resolve(null);
    return Store.set('state', snapshot()).catch(function () { return null; });
  }
  var saveSoon = debounce(save, 350);
  /* 关页/切后台时立刻落盘，避免防抖窗口内的改动丢失 */
  window.addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') save();
  });

  function load() {
    if (!Store) return Promise.resolve(false);
    return Store.get('state', null).then(function (d) {
      if (!d || !Array.isArray(d.lists) || !d.lists.length) return false;
      state.lists = d.lists.map(function (l) { return newList(l.name || '名单', l.text || ''); });
      state.key = d.key || 'phone';
      state.miss = d.miss || 'keep';
      state.keep = d.keep || 'first';
      state.skipEmpty = d.skipEmpty !== false;
      state.trim = d.trim !== false;
      state.header = d.header !== false;
      state.choices = d.choices && typeof d.choices === 'object' ? d.choices : {};
      return true;
    }).catch(function () { return false; });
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
            '<input id="f_' + l.id + '" type="file" data-csv-target="[data-id=\'' + l.id + '\'] textarea" accept=".csv,.txt,.tsv" hidden>' +
            '<span class="mg-count" data-f="count">' + listRowCount(l.text) + ' 行</span>' +
          '</div>' +
        '</div>';
    }).join('');
    $('#mgSrcCount').textContent = state.lists.length + ' 份';
    /* 动态创建的名单卡片，main.js 只绑定首屏已有的元素，这里补一遍同样的导入逻辑 */
    [].slice.call(box.querySelectorAll('input[type="file"][data-csv-target]')).forEach(bindCsv);
  }

  /* 与 main.js 的 data-csv-target 行为一致：UTF-8 优先，乱码回退 GBK，去掉表头 */
  function bindCsv(input) {
    input.addEventListener('change', function () {
      var file = input.files && input.files[0];
      var target = document.querySelector(input.getAttribute('data-csv-target'));
      if (!file || !target) return;
      var reader = new FileReader();
      reader.onload = function () {
        var buf = reader.result;
        var text = new TextDecoder('utf-8').decode(buf);
        if (text.indexOf('\uFFFD') !== -1) {
          try { text = new TextDecoder('gbk').decode(buf); } catch (e) { }
        }
        text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
        var lines = text.split('\n');
        if (lines.length > 1 && /^(序号|姓名|名字|name|编号|电话|手机号|单位|部门)/i.test(lines[0].trim())) lines.shift();
        target.value = lines.join('\n').replace(/\n+$/, '');
        target.dispatchEvent(new Event('input', { bubbles: true }));
        target.dispatchEvent(new Event('change', { bubbles: true }));
        input.value = '';
      };
      reader.readAsArrayBuffer(file);
    });
  }

  /* ---------------- 解析 ---------------- */
  function splitCells(line) {
    return line.split(/[,，\t]/).map(function (c) { return state.trim ? c.trim() : c; });
  }
  function normalizeLine(line) {
    var t = line.replace(/\s+/g, ' ').trim();
    return state.trim ? t.split(/\s*[,，\t]\s*/).join(',') : t;
  }
  function phoneOf(line) {
    var digits = line.replace(/[\s\-()（）]/g, '');
    var nums = digits.match(/\d{7,}/g);
    if (!nums || !nums.length) return '';
    var n = nums[nums.length - 1];
    return n.length > 11 ? n.slice(-11) : n;
  }
  function nameOf(cells) {
    return (cells[0] || '').replace(/\s+/g, '').toLowerCase();
  }

  function keyOf(cells, line) {
    var mode = state.key;
    var phone = phoneOf(line);
    var name = nameOf(cells);
    if (mode === 'phone') {
      if (phone) return { key: 'p:' + phone, ok: true };
      mode = 'name';                      /* 没有号码就退到姓名，仍算有键 */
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
    var perSource = {};
    state.lists.forEach(function (l) {
      perSource[l.name] = perSource[l.name] || { rows: 0, kept: 0, dup: 0 };
      var lines = String(l.text || '').split(/\r?\n/);
      var started = false;
      lines.forEach(function (raw, idx) {
        var line = state.trim ? raw.trim() : raw;
        if (line.trim() === '') {
          if (state.skipEmpty) return;
          if (line === '') return;
        }
        if (state.header && idx === 0 && !started && /^(序号|姓名|名字|name|编号|电话|手机号|单位|部门|备注)/i.test(line.trim())) return;
        started = true;
        var cells = splitCells(line);
        var k = keyOf(cells, line);
        perSource[l.name].rows++;
        if (!k.ok) {
          if (state.miss === 'drop') { dropped++; return; }
          if (state.miss === 'fallback') k = { key: 'l:' + normalizeLine(line).toLowerCase(), ok: true };
          else k = { key: '#u' + (++uid), ok: true };   /* 键缺失但保留：各自独立，不参与合并 */
        }
        entries.push({
          line: line,
          cells: cells,
          source: l.name,
          key: k.key,
          norm: normalizeLine(line).toLowerCase()
        });
      });
    });
    return { entries: entries, dropped: dropped, perSource: perSource };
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
      if (!pick) pick = state.keep === 'last' ? g.entries[g.entries.length - 1] : g.entries[0];
      var srcNames = [];
      g.entries.forEach(function (e) { if (srcNames.indexOf(e.source) < 0) srcNames.push(e.source); });
      rows.push({
        line: pick.line,
        cells: pick.cells,
        sources: srcNames,
        copies: g.entries.length,
        key: g.key,
        manual: !!manual && pick.line === manual
      });
      if (g.variants.length > 1) conflicts.push({ key: g.key, variants: g.variants, entries: g.entries });
    });

    /* 每份名单贡献了多少条 */
    var perSource = c.perSource;
    rows.forEach(function (r) {
      r.sources.forEach(function (s) { if (perSource[s]) perSource[s].kept++; });
    });
    groups.forEach(function (g) {
      g.entries.forEach(function (e) {
        if (perSource[e.source]) perSource[e.source].dup += Math.max(0, g.entries.length - 1) / g.entries.length;
      });
    });
    Object.keys(perSource).forEach(function (k) {
      perSource[k].dup = Math.round(perSource[k].dup);
    });

    return {
      rows: rows, conflicts: conflicts, perSource: perSource,
      total: c.entries.length, dropped: c.dropped,
      dupCount: dupCount, choiceUsed: choiceUsed,
      listCount: state.lists.length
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
  }

  function keyLabel() {
    return { phone: '手机号', name: '姓名', namephone: '姓名+手机号', line: '整行内容' }[state.key] || state.key;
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
      return '<tr' + (multi ? ' class="conflict"' : '') + '>' +
        '<td class="num">' + (i + 1) + '</td>' +
        '<td>' + esc(row.line) + '</td>' +
        '<td class="src">' + esc(row.sources.join(' + ')) + '</td>' +
        '<td class="' + (multi ? 'dup' : 'kept') + '">' + (multi ? '并 ' + row.copies + ' 条' : '单条') +
        (row.manual ? ' · 手选' : '') + '</td></tr>';
    }).join('');
    var more = $('#mgMore');
    more.hidden = r.rows.length <= shown;
    more.textContent = '显示更多（还有 ' + Math.max(0, r.rows.length - shown) + ' 条）';
  }

  function renderConflicts(r) {
    var box = $('#mgConflicts');
    if (!r.conflicts.length) {
      box.innerHTML = '<div class="tl-empty" style="margin-top:12px">没有需要定夺的冲突：同一个键的内容都一致。</div>';
      return;
    }
    box.innerHTML = r.conflicts.map(function (c) {
      var base = c.variants[0].cells;
      var vars = c.variants.map(function (v) {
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
      var plain = c.variants.length === 1 ? '内容一致' : c.variants.length + ' 种写法';
      return '<div class="mg-conflict" data-key="' + esc(c.key) + '">' +
        '<div class="mg-conflict-h"><b>' + esc(c.variants[0].cells[0] || c.key) + '</b>' +
          '<span class="k">' + esc(plain) + ' · ' + c.entries.length + ' 条记录</span></div>' +
        vars + '</div>';
    }).join('');
  }

  function renderStats(r) {
    var names = state.lists.map(function (l) { return l.name; });
    var max = 1;
    names.forEach(function (n) { max = Math.max(max, (r.perSource[n] || {}).rows || 0); });
    $('#mgSrcBars').innerHTML = names.map(function (n) {
      var s = r.perSource[n] || { rows: 0, kept: 0, dup: 0 };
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

  /* 结果留档：合并结果写到 store 的 last-result，方便下次打开核对上一版 */
  var archiveSoon = debounce(function (r) {
    if (!Store || !r || !r.rows.length) return;
    Store.set('last-result', {
      at: new Date().toISOString(),
      key: state.key,
      total: r.total,
      unique: r.rows.length,
      dup: r.dupCount,
      manual: r.choiceUsed,
      sources: state.lists.map(function (l) {
        var s = r.perSource[l.name];
        return { name: l.name, rows: s ? s.rows : 0, kept: s ? s.kept : 0 };
      })
    }).then(renderArchive).catch(function () { });
  }, 900);

  function renderArchive(a) {
    var el = $('#mgArchive');
    if (!el) return;
    if (!a || !a.at) { el.textContent = '还没有合并留档。'; return; }
    var d = new Date(a.at);
    var pad = function (n) { return String(n).padStart(2, '0'); };
    el.textContent = '上次合并留档：' + (d.getMonth() + 1) + '月' + d.getDate() + '日 ' +
      pad(d.getHours()) + ':' + pad(d.getMinutes()) + ' · ' + a.unique + ' 条（原始 ' + a.total + ' 行，重复 ' + a.dup + ' 条）';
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
  function csvCell(v) {
    var s = String(v == null ? '' : v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCsv(rows) {
    return rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n');
  }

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
      renderLists();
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
    }).catch(function (err) {
      if (window.console) console.error('[merge] 初始化失败', err);
      state.lists = state.lists.length ? state.lists : SAMPLE.map(function (s) { return newList(s.name, s.text); });
      renderLists();
      renderAll();
    });
  }
  boot();

  /* 离线：注册 Service Worker（file:// 打开会静默失败，不影响使用） */
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () { });
    });
  }
})();
