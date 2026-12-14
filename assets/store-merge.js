/* 名单合并的数据层：window.MergeStore
 * 业务代码只通过它读写，不直接使用 localStorage。
 * 存储内容：
 *   state:'state'       —— 名单、选项、手动定夺（刷新不丢）
 *   state:'last-result' —— 最近一次合并结果留档（含时间、条数、来源分布）
 */
(function () {
  'use strict';
  if (!window.StudioStore) {
    if (window.console && console.warn) console.warn('store-base.js 未加载，MergeStore 不可用');
    return;
  }
  window.MergeStore = window.StudioStore.create('merge', {
    /* 默认值集中放在这里，业务代码拿不到就按这个走 */
    defaults: {
      state: null,
      'last-result': null
    }
  });
})();
