/* 名单合并去重：A/B 两张名单 -> 按键去重 -> 预览 / 复制 / CSV */
(function () {
  'use strict';

  var $ = function (s) { return document.querySelector(s); };
  var aEl = $('#mgA');
  var bEl = $('#mgB');
  var bodyEl = $('#mgBody');
  var statsEl = $('#mgStats');
  var kpisEl = $('#mgKpis');
  var footEl = $('#mgFoot');
  var SAMPLE_A = '张建国,13800001101\n李海涛,13800001102\n王丽娟,13800001103\n赵志强,13800001104';
  var SAMPLE_B = '李海涛,13800001102\n孙晓梅,13800001105\n周国庆,13800001106\n王丽娟,13800001103';
  var last = { rows: [], duplicates: 0, a: 0, b: 0 };

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function trimCell(s, on) { return on ? s.trim() : s; }

  function normalize(line) {
    var doTrim = $('#mgTrim').checked;
    line = line.replace(/\r/g, '');
    if (!doTrim) return line.trim();
    if (/[,，\t]/.test(line)) {
      return line.split(/[,，\t]/).map(function (s) { return s.trim(); }).join(',');
    }
    return line.trim();
  }

  function keyOf(line) {
    var mode = $('#mgKey').value;
    if (mode === 'phone') {
      var nums = line.match(/\d{7,}/g);
      if (nums && nums.length) {
        var n = nums[nums.length - 1].replace(/\D/g, '');
        return 'p:' + (n.length > 11 ? n.slice(-11) : n);
      }
      mode = 'name';
    }
    if (mode === 'name') {
      var first = line.split(/[,，\t]/)[0].replace(/\s+/g, '');
      return 'n:' + first.toLowerCase();
    }
    return 'l:' + line.replace(/\s+/g, ' ').trim().toLowerCase();
  }

  function collect(text, source) {
    var skipEmpty = $('#mgSkipEmpty').checked;
    return text.split(/\r?\n/).map(normalize).filter(function (l) {
      return skipEmpty ? l.trim() !== '' : l !== '';
    }).map(function (l) {
      return { line: l, source: source, key: keyOf(l) };
    });
  }

  function run() {
    var a = collect(aEl.value, 'A');
    var b = collect(bEl.value, 'B');
    var entries = a.concat(b);
    var keep = $('#mgKeep').value;
    var map = {};
    var order = [];
    var count = {};
    var sources = {};
    var duplicates = 0;

    entries.forEach(function (e) {
      count[e.key] = (count[e.key] || 0) + 1;
      sources[e.key] = sources[e.key] || {};
      sources[e.key][e.source] = 1;
      if (map[e.key]) {
        duplicates++;
        if (keep === 'last') map[e.key] = e;
      } else {
        map[e.key] = e;
        order.push(e.key);
      }
    });

    var rows = order.map(function (k) {
      var e = map[k];
      var keys = Object.keys(sources[k]).sort();
      return {
        line: e.line,
        source: keys.join('+'),
        copies: count[k]
      };
    });

    last = { rows: rows, duplicates: duplicates, a: a.length, b: b.length };

    statsEl.textContent = 'A ' + a.length + ' · B ' + b.length + ' → ' + rows.length;
    kpisEl.innerHTML =
      '<div class="mg-kpi"><span>A 行数</span><b>' + a.length + '</b></div>' +
      '<div class="mg-kpi"><span>B 行数</span><b>' + b.length + '</b></div>' +
      '<div class="mg-kpi warn"><span>去掉重复</span><b>' + duplicates + '</b></div>' +
      '<div class="mg-kpi"><span>合并后</span><b>' + rows.length + '</b></div>';
    footEl.textContent = '共 ' + entries.length + ' 条 → ' + rows.length + ' 条';

    if (!rows.length) {
      bodyEl.innerHTML = '<tr class="empty-row"><td colspan="4">— 没有可合并的内容 —</td></tr>';
      return;
    }
    bodyEl.innerHTML = rows.map(function (r, i) {
      var status = r.copies > 1 ? '合并 ' + r.copies + ' 条' : '保留';
      return '<tr><td class="num">' + (i + 1) + '</td><td>' + esc(r.line) + '</td>' +
        '<td class="src">' + esc(r.source) + '</td>' +
        '<td class="' + (r.copies > 1 ? 'dup' : '') + '">' + status + '</td></tr>';
    }).join('');
  }

  function copy() {
    if (!last.rows.length) { window.alert('还没有结果。'); return; }
    var text = last.rows.map(function (r) { return r.line; }).join('\n');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        var btn = $('#mgCopy');
        var old = btn.textContent;
        btn.textContent = '已复制';
        setTimeout(function () { btn.textContent = old; }, 1400);
      });
    } else {
      var ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
  }

  function csv() {
    if (!last.rows.length) { window.alert('还没有结果。'); return; }
    var lines = ['序号,内容,来源,状态'];
    last.rows.forEach(function (r, i) {
      lines.push([i + 1, r.line, r.source, r.copies > 1 ? '合并' + r.copies + '条' : '保留'].map(function (v) {
        return '"' + String(v).replace(/"/g, '""') + '"';
      }).join(','));
    });
    var blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '合并名单.csv';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  }

  $('#mgRun').addEventListener('click', run);
  $('#mgCopy').addEventListener('click', copy);
  $('#mgCsv').addEventListener('click', csv);
  $('#mgReset').addEventListener('click', function () {
    aEl.value = SAMPLE_A;
    bEl.value = SAMPLE_B;
    run();
  });
  [aEl, bEl, $('#mgKey'), $('#mgKeep'), $('#mgSkipEmpty'), $('#mgTrim')].forEach(function (el) {
    el.addEventListener('input', run);
    el.addEventListener('change', run);
  });

  run();
})();
