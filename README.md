# 名单合并去重

工作室的独立小工具：把几份表格名单合并成一份，按指定键去重，冲突项可以逐条挑选保留哪条，结果导出 CSV。
纯前端、零依赖，合并计算全在浏览器本地完成，不上传原始名单；结果可留档到工作室服务器。

- 官网入口：<https://studio.jevious.top/>
- 在线使用：<https://zhangshaohua12138.github.io/studio-merge/>

## 功能

- **多份名单**：默认 3 份，可增删（最少 2 份），↑↓ 调顺序决定「谁先出现」。
- **导入**：粘贴，或「导入 CSV」直接读本地文件（UTF-8 / GBK 自动识别，自动跳过表头）。
- **去重依据**：手机号 / 姓名 / 姓名+手机号 / 整行内容。
- **键缺失处理**：照样保留（当作独立条目）/ 退回整行比对 / 丢弃该行，并给出丢弃条数提示。
- **冲突预览**：同一个键出现两种写法时并排显示，差异字段标橙，点一行决定保留哪条，结果与统计实时更新。
- **统计面板**：原始行数、重复条数、需人工定夺数、合并后条数；按来源看导入行数与贡献条数。
- **导出**：合并结果 CSV、重复明细 CSV（含「保留 / 未采用」状态），一键复制结果到剪贴板。
- **持久化**：名单、选项、手动定夺都存在 `localStorage`（`studio-merge-*`），刷新不丢；可「恢复示例名单」或「清空全部内容」。
- **性能**：单次遍历 + Map 计数，没有两两比较；结果表按 200 行分页渲染，几千行也不卡。
- **离线**：`manifest.json` + `sw.js`，装成桌面/主屏应用后断网可用。

## 场景

- 几份报名表 / 走访表各录了一部分人，要合成一份不重复的总表。
- 合并前想知道「同名但手机号不同」的有几个人。
- 合并后要交给别人，需要一份带来源标注的 CSV。

## 数据层（本地 / 服务器双模式）

页面不直接读写 `localStorage`，统一走 `assets/store-merge.js` 暴露的 `window.MergeStore`
（底层是 `assets/store-base.js` 的 `StudioStore`），所有方法返回 Promise：

| 方法 | 说明 |
|---|---|
| `get(key, fallback)` | 读一份状态，如 `get('state')`、`get('last-result')` |
| `set(key, value)` | 写状态，如合并结果留档 `set('last-result', {...})` |
| `list(collection)` | 读集合 |
| `push(collection, item)` | 写入一条（自动补 `id`） |
| `remove(collection, id)` | 删除一条 |
| `clear(collection?)` | 清空集合或本工具全部数据 |

两套后端，用 `window.STUDIO_STORE_MODE` 切换：

- `'local'`（默认）：`localStorage`，键名前缀 `studio-merge-`。
- `'remote'`：`fetch(`${window.STUDIO_API || '/api'}/merge/...`)`，REST 约定
  `GET /merge/items?collection=x`、`POST /merge/items`、`DELETE /merge/items/<id>`、
  `GET /merge/state?key=x`、`PUT /merge/state`。远程不可用时自动回退本地并保留镜像，
  页头小字从「已连接」变回「本地模式」。

启用服务器模式（在 `index.html` 的脚本之前插入）：

```html
<script>window.STUDIO_STORE_MODE='remote'; window.STUDIO_API='/api';</script>
```

## 技术

| 项 | 说明 |
|---|---|
| 依赖 | 无。原生 HTML/CSS/JS，无框架、无 CDN、无外部字体 |
| 共享样式 | `assets/style.css`、`assets/tool.css`（只读复用） |
| 共享脚本 | `assets/main.js`（主题切换、滚动进度、打印、CSV 导入约定） |
| 页面样式 | `assets/tool-merge.css` |
| 逻辑 | `assets/tool-merge.js` |
| 存储 | `localStorage`，键前缀 `studio-merge-` |
| 导出 | CSV + UTF-8 BOM（Excel 双击不乱码） |

## 本地运行

直接双击 `index.html` 也能用；起静态服务可以验证 Service Worker 与离线：

```bash
cd studio-merge
python -m http.server 8000
```

打开 <http://localhost:8000/>。

## 部署

GitHub Pages：`main` 分支根目录，推送即自动更新。静态资源带 `?v=20261214a` 版本号，
更新时同步改 `index.html` 里的版本号与 `sw.js` 的 `CACHE` 名，避免旧缓存。

## 更新日志

### 2026-12-14
- 数据层改造：新增 `store-base.js` / `store-merge.js`，业务代码不再直接读写 `localStorage`；
  支持本地 / 服务器（REST）双模式，远程失败自动回退，页头显示当前模式。
- 合并结果自动留档到 `last-result`，页内显示上次合并的时间与条数。
- 从「两张名单」升级为多份名单，可增删、可调顺序。
- 去重键新增「姓名 + 手机号」；新增键缺失策略（保留 / 回退整行 / 丢弃）。
- 新增冲突明细面板：差异字段高亮，可逐条手动定夺，结果实时更新。
- 新增统计面板（来源分布条形图）与「重复明细 CSV」导出。
- 名单与选项本地持久化，带恢复示例与清空。
- 结果表分页渲染，几千行不卡；新增 `manifest.json`、`sw.js` 离线支持。
- 新增页内「使用说明」、打印样式、手机端适配。

### 2026-12-09
- 首版：两张名单，按手机号 / 姓名 / 整行去重，导出 CSV。
