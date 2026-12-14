/* 离线缓存：只缓存本站静态资源，网络请求失败时回退缓存 */
var CACHE = 'studio-merge-v20261215a';
var ASSETS = [
  './',
  './assets/studio-store.js?v=20261215a',
  './index.html',
  './manifest.json',
  './assets/style.css?v=20261215a',
  './assets/tool.css?v=20261215a',
  './assets/tool-merge.css?v=20261215a',
  './assets/main.js?v=20261215a',
  './assets/store-merge.js?v=20261215a',
  './assets/vendor/xlsx.full.min.js?v=20261215a',
  './assets/tool-merge.js?v=20261215a',
  './assets/app-icon-192.png',
  './assets/app-icon-512.png'
];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) {
      /* 单个资源失败不影响整体安装 */
      return Promise.all(ASSETS.map(function (u) {
        return c.add(new Request(u, { cache: 'reload' })).catch(function () { });
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        return k === CACHE ? null : caches.delete(k);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  /* 数据接口一律走网络，不进缓存，否则远程模式会读到过期数据 */
  if (new URL(req.url).pathname.indexOf('/api/') === 0) return;

  /* 页面：先要网络（拿最新版本），失败再回退缓存 */
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req).then(function (res) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(req, copy); });
        return res;
      }).catch(function () {
        return caches.match(req).then(function (hit) { return hit || caches.match('./index.html'); });
      })
    );
    return;
  }

  /* 静态资源：缓存优先，后台顺手更新 */
  e.respondWith(
    caches.match(req).then(function (hit) {
      if (hit) {
        fetch(req).then(function (res) {
          if (res && res.ok) caches.open(CACHE).then(function (c) { c.put(req, res); });
        }).catch(function () { });
        return hit;
      }
      return fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copy); });
        }
        return res;
      });
    })
  );
});
