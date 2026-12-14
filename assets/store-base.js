/* 统一数据层 StudioStore
 * 业务代码只调 store 的 get/set/list/push/remove/clear，不直接碰 localStorage。
 * 两套后端：
 *   local  —— localStorage，键名 studio-<tool>-state:<key> / studio-<tool>-items:<collection>
 *   remote —— REST：GET /<tool>/items?collection=x、POST /<tool>/items、
 *             DELETE /<tool>/items/<id>、GET /<tool>/state?key=x、PUT /<tool>/state
 * 开关：window.STUDIO_STORE_MODE = 'local'（默认）| 'remote'；window.STUDIO_API 默认 '/api'。
 * remote 不可用时自动回退 local，并通过 data-store-badge 显示当前模式。
 */
(function () {
  'use strict';

  if (window.StudioStore) return;

  var TIMEOUT = 8000;

  function clone(v) {
    if (v === undefined) return undefined;
    try { return JSON.parse(JSON.stringify(v)); } catch (e) { return v; }
  }
  function newId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }
  function request(url, options) {
    var ctrl = ('AbortController' in window) ? new AbortController() : null;
    var opts = options || {};
    opts.headers = opts.headers || {};
    if (opts.body && !opts.headers['Content-Type']) opts.headers['Content-Type'] = 'application/json';
    opts.cache = 'no-store';
    var timer = null;
    if (ctrl) {
      opts.signal = ctrl.signal;
      timer = setTimeout(function () { ctrl.abort(); }, TIMEOUT);
    }
    return fetch(url, opts).then(function (res) {
      if (timer) clearTimeout(timer);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      if (res.status === 204) return null;
      var ct = res.headers.get('content-type') || '';
      return ct.indexOf('application/json') >= 0 ? res.json() : res.text();
    }, function (err) {
      if (timer) clearTimeout(timer);
      throw err;
    });
  }

  function create(tool, opt) {
    opt = opt || {};
    var prefix = 'studio-' + tool + '-';
    var api = String(window.STUDIO_API || '/api').replace(/\/+$/, '') + '/' + tool;
    var want = String(window.STUDIO_STORE_MODE || 'local').toLowerCase();
    var mode = want === 'remote' ? 'remote' : 'local';
    var listeners = [];
    var degraded = false;         /* 一次失败后不再反复打服务器 */

    /* ---------- 模式显示 ---------- */
    function paintBadge() {
      var el = document.querySelector('[data-store-badge]');
      if (!el) return;
      el.textContent = mode === 'remote' ? '已连接' : '本地模式';
      el.setAttribute('data-mode', mode);
      el.title = mode === 'remote'
        ? '数据保存在单位服务器（' + api + '）'
        : '数据只保存在这台设备的浏览器里';
    }
    function emit() {
      paintBadge();
      listeners.forEach(function (fn) { try { fn(mode); } catch (e) { } });
    }
    function degrade(err) {
      if (mode !== 'remote') return;
      mode = 'local';
      degraded = true;
      emit();
      if (window.console && console.warn) console.warn('[store:' + tool + '] 远程接口不可用，已回退本地模式', err && err.message);
    }

    /* ---------- 本地实现 ---------- */
    function lsGet(k) {
      try {
        var raw = localStorage.getItem(prefix + k);
        return raw == null ? undefined : JSON.parse(raw);
      } catch (e) { return undefined; }
    }
    function lsSet(k, v) {
      try {
        localStorage.setItem(prefix + k, JSON.stringify(v));
        return true;
      } catch (e) { return false; }
    }
    function lsRemove(k) {
      try { localStorage.removeItem(prefix + k); } catch (e) { }
    }
    function lsKeys() {
      var out = [];
      try {
        for (var i = 0; i < localStorage.length; i++) {
          var k = localStorage.key(i);
          if (k && k.indexOf(prefix) === 0) out.push(k);
        }
      } catch (e) { }
      return out;
    }

    function localGet(key, fallback) {
      var v = lsGet('state:' + key);
      return v === undefined ? clone(fallback) : v;
    }
    function localSet(key, value) {
      lsSet('state:' + key, value);
      return clone(value);
    }
    function localList(collection) {
      var v = lsGet('items:' + collection);
      return Array.isArray(v) ? v : [];
    }
    function localPush(collection, item) {
      var list = localList(collection);
      var rec = clone(item) || {};
      if (!rec.id) rec.id = newId();
      var idx = list.map(function (x) { return x.id; }).indexOf(rec.id);
      if (idx >= 0) list[idx] = rec; else list.push(rec);
      lsSet('items:' + collection, list);
      return rec;
    }
    function localRemove(collection, id) {
      var list = localList(collection).filter(function (x) { return String(x.id) !== String(id); });
      lsSet('items:' + collection, list);
      return true;
    }
    function localClear(collection) {
      if (collection) { lsRemove('items:' + collection); return true; }
      lsKeys().forEach(function (k) { lsRemove(k); });
      return true;
    }

    /* ---------- 远程实现（失败自动回退并落本地，避免丢数据） ---------- */
    function remoteGet(key, fallback) {
      return request(api + '/state?key=' + encodeURIComponent(key)).then(function (d) {
        var v = d && Object.prototype.hasOwnProperty.call(d, 'value') ? d.value : d;
        if (v === undefined || v === null) {
          var f = localGet(key, fallback);
          return f;
        }
        lsSet('state:' + key, v);          /* 本地留一份镜像 */
        return v;
      });
    }
    function remoteSet(key, value) {
      return request(api + '/state', { method: 'PUT', body: JSON.stringify({ key: key, value: value }) })
        .then(function () { lsSet('state:' + key, value); return clone(value); });
    }
    function remoteList(collection) {
      return request(api + '/items?collection=' + encodeURIComponent(collection)).then(function (d) {
        var items = Array.isArray(d) ? d : (d && Array.isArray(d.items) ? d.items : []);
        lsSet('items:' + collection, items);
        return items;
      });
    }
    function remotePush(collection, item) {
      var rec = clone(item) || {};
      if (!rec.id) rec.id = newId();
      return request(api + '/items', { method: 'POST', body: JSON.stringify({ collection: collection, item: rec }) })
        .then(function (d) {
          var saved = (d && d.item) ? d.item : rec;
          localPush(collection, saved);
          return saved;
        });
    }
    function remoteRemove(collection, id) {
      return request(api + '/items/' + encodeURIComponent(id) + '?collection=' + encodeURIComponent(collection),
        { method: 'DELETE' }).then(function () { localRemove(collection, id); return true; });
    }
    function remoteClear(collection) {
      var q = collection ? '?collection=' + encodeURIComponent(collection) : '';
      return request(api + '/items' + q, { method: 'DELETE' }).then(function () {
        localClear(collection);
        return true;
      });
    }

    function viaRemote(fn, localFn) {
      if (mode !== 'remote' || degraded) return Promise.resolve(localFn());
      return fn().catch(function (err) {
        degrade(err);
        return localFn();
      });
    }

    /* ---------- 对外接口：一律返回 Promise ---------- */
    var store = {
      tool: tool,
      api: api,
      prefix: prefix,

      mode: function () { return mode; },
      setMode: function (m) {
        mode = (m === 'remote') ? 'remote' : 'local';
        degraded = false;
        emit();
        return mode;
      },
      onChange: function (fn) {
        listeners.push(fn);
        return function () { listeners = listeners.filter(function (f) { return f !== fn; }); };
      },
      ready: function () { return readyPromise; },

      get: function (key, fallback) {
        return viaRemote(function () { return remoteGet(key, fallback); }, function () { return localGet(key, fallback); });
      },
      set: function (key, value) {
        return viaRemote(function () { return remoteSet(key, value); }, function () { return localSet(key, value); });
      },
      list: function (collection) {
        return viaRemote(function () { return remoteList(collection); }, function () { return localList(collection); });
      },
      push: function (collection, item) {
        return viaRemote(function () { return remotePush(collection, item); }, function () { return localPush(collection, item); });
      },
      remove: function (collection, id) {
        return viaRemote(function () { return remoteRemove(collection, id); }, function () { return localRemove(collection, id); });
      },
      clear: function (collection) {
        return viaRemote(function () { return remoteClear(collection); }, function () { return localClear(collection); });
      }
    };

    /* ---------- 启动探测 ---------- */
    var readyPromise = Promise.resolve(mode);
    if (mode === 'remote') {
      readyPromise = request(api + '/state?key=__ping').then(function () {
        return mode;
      }).catch(function (err) {
        degrade(err);
        return mode;
      });
    }
    readyPromise.then(function () { paintBadge(); });
    if (document.readyState !== 'loading') setTimeout(paintBadge, 0);
    else document.addEventListener('DOMContentLoaded', paintBadge);

    return store;
  }

  window.StudioStore = { create: create };
})();
