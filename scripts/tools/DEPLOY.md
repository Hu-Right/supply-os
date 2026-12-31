# 部署与产物下发（Turbopack 口径 · 2026-11-18 更新）

> 本文档是仓库内**唯一**的部署流程说明。每次部署按本文执行，不要临时改路径、换构建工具或手改服务器产物。

## 0. 铁律（先看这里）

1. **构建工具只用 Turbopack**（Next.js 16 默认）。**禁止 webpack 构建**，仓库内不保留任何 webpack 配置。
2. **8G 生产机不做本地构建**：Turbopack 全量构建峰值 RSS 7GB+，会触发 OOM killer（事故见 §2）。
3. **构建必须在 CI（16G runner）完成**，服务器只接收产物。
4. **本机 `.env` 的 `127.0.0.1:3307` 是到生产库的 Docker 隧道**（容器 `intelligence-daily-tunnel`），不是本地测试库。任何迁移 / 数据清洗都会直接作用于生产——操作前先确认：
   ```bash
   docker ps | grep tunnel   # 看到 127.0.0.1:3307->3307 即为生产库隧道
   ```
5. **产物安装必须走 `scripts/tools/deploy-artifact.sh`**，禁止手工替换 `.next/standalone`。
6. 任何一次部署都必须校验：产物 sha256、含 `server.js`、部署后 HTTP 200、`BUILD_ID` 变化、pm2 重启次数为 0。

## 1. 组件职责

| 组件 | 作用 | 现状 |
|---|---|---|
| `.github/workflows/build-artifact.yml` | CI（16G runner）Turbopack 构建 + 上传 `next-standalone` 产物 | ✅ **当前唯一稳定构建入口** |
| `.github/workflows/deploy.yml` | CI 构建 + runner 直传服务器 | ⚠️ 跨境链路不可靠（见 §5），暂不作为主路径 |
| `scripts/tools/deploy-artifact.sh` | 服务器侧安装产物：备份旧版 → 校验 `server.js` → 替换 → 重启 → 360s 探活 | ✅ 产物安装唯一入口 |
| `scripts/tools/deploy.sh` | 服务器本地构建（8G 会 OOM） | ⚠️ 仅 16G+ 内存机器可用 |
| `.github/workflows/ci.yml` | push 触发 CI；构建成功后上传产物（保留 1 天） | 参考 |

## 2. 事故复盘（背景，2026-11-13）

- 8G 服务器跑 `deploy.sh` 本地 Turbopack 构建 → OOM killer 杀 `next-build`，`.next/standalone` 被清空；
- 旧脚本失败后仍 `pm2 start` → 崩溃循环 657 次；
- 处置：构建移至 CI（16G），服务器只安装产物；`deploy-artifact.sh` 增加备份/校验/探活/失败回滚提示；
- 服务器保留 12G swap 作为兜底，但**这不代表可以在服务器本地构建**。

## 3. 标准部署流程（当前唯一稳定路径）

> 适用范围：本机 Windows（PowerShell）+ GitHub CI + 腾讯云服务器 `117.72.108.14`（`/root/supply-os`，pm2 `supply-os`，端口 3039）。
> 背景：GitHub runner → 国内服务器上传只有约 160KB/s 且经常超时/半包；本机 → 服务器实测约 1.5MB/s。因此采用「CI 构建 → 本机中转 → 服务器安装」。

### 3.1 前置检查

1. 代码已提交并推送到 `origin/main`：
   ```bash
   git status --porcelain   # 必须干净（除明确不发布的 WIP；next-env.d.ts 的 dev 再生成噪音先还原）
   # 本机 .gitconfig 配了 http.proxy 127.0.0.1:7897（Clash 系）——代理没在跑时 push 会
   # "Could not connect to server"，绕过即可（github.com 直连可达）：
   git -c http.proxy= -c https.proxy= push origin main
   ```
2. 本机 SSH 可用（密钥是 `id_ed25519_prod`，走 `prod` 别名——config 内含 3307 隧道转发；
   隧道已被 Docker 容器占用时加 `-o ExitOnForwardFailure=no`，只执行命令不需要转发）：
   ```bash
   ssh -o BatchMode=yes -o ExitOnForwardFailure=no prod "echo ok"
   ```
3. GitHub token 可用（下面命令从 git 凭据读取，不落盘）：
   ```powershell
   $cred = "protocol=https`nhost=github.com`n`n" | git credential fill
   $token = ($cred -split "`n" | Where-Object { $_ -like "password=*" } | Select-Object -First 1).Substring(9)
   ```

### 3.2 Step 1 — 触发 CI 构建（Turbopack）

GitHub UI：Actions → **Build Artifact** → Run workflow（branch = main）。

或本地 API 触发（PowerShell）：

```powershell
curl.exe -sS --ssl-no-revoke -X POST `
  -H "Authorization: Bearer $token" -H "Accept: application/vnd.github+json" `
  -H "Content-Type: application/json" `
  --data-binary '{"ref":"main"}' `
  https://api.github.com/repos/Hu-Right/supply-os/actions/workflows/build-artifact.yml/dispatches
```

构建约 2–5 分钟。确认状态：

```powershell
curl.exe -sS --ssl-no-revoke -H "Authorization: Bearer $token" `
  "https://api.github.com/repos/Hu-Right/supply-os/actions/workflows/build-artifact.yml/runs?per_page=1"
```

> 记录本次 `run_id` 与 artifact `id`，写进 §9 部署记录。

### 3.3 Step 2 — 下载产物（必须分片并行/断点续传）

GitHub → 本机单连接约 30KB/s，51MB 单线程会超时（实测 900s 只到 29.6MB）。必须用 **8 分片 Range 并行**下载：

```powershell
# 8 分片并行下载（总大小以 API 返回为准，本例 53,360,713 字节）
# 每片：curl -L -r start-end -H "Authorization: Bearer $token" <artifact zip URL>
# 全部完成后按 part0..part7 顺序拼接为 tmp/next-standalone.zip
```

artifact zip URL：

```
https://api.github.com/repos/Hu-Right/supply-os/actions/artifacts/<artifact_id>/zip
```

分片下载后校验并解压：

```powershell
Expand-Archive -Path tmp\next-standalone.zip -DestinationPath tmp\artifact -Force
# 找到 next-standalone.tar.gz，复制到 tmp\next-standalone.tar.gz
```

### 3.4 Step 3 — 本地校验（不过不传）

```powershell
(Get-Item tmp\next-standalone.tar.gz).Length          # 与 API size 接近
tar -tzf tmp\next-standalone.tar.gz | Select-String '^\./server\.js$'
(Get-FileHash tmp\next-standalone.tar.gz -Algorithm SHA256).Hash.ToLower()
```

必须同时满足：`server.js` 存在、sha256 已记录、tar 可正常列出（Windows 无 gzip 命令时用 `tar -tzf` 代替校验）。

### 3.5 Step 4 — 上传服务器并二次校验

```powershell
scp -i ~/.ssh/id_ed25519 tmp\next-standalone.tar.gz root@117.72.108.14:/tmp/next-standalone.tar.gz
ssh -i ~/.ssh/id_ed25519 root@117.72.108.14 "sha256sum /tmp/next-standalone.tar.gz"
```

**远程 sha256 必须与本地一致**，否则删除重传；不要用半包部署。

### 3.6 Step 5 — 服务器安装产物

```powershell
scp -i ~/.ssh/id_ed25519 scripts\tools\deploy-artifact.sh root@117.72.108.14:/tmp/deploy-artifact.sh
ssh -i ~/.ssh/id_ed25519 root@117.72.108.14 "cd /root/supply-os && APP_DIR=/root/supply-os bash /tmp/deploy-artifact.sh /tmp/next-standalone.tar.gz"
```

脚本行为：备份旧版到 `runtime/standalone-bak` → 解包到临时目录 → 校验 `server.js` → 原子替换 → 回填 `runtime/public-downloads` → `pm2` 重启 → **最长 360s 探活**（bootstrap 冷启动可能 5 分钟，不要提前判失败）。

### 3.7 Step 6 — 部署后验证（必须全绿）

```bash
# 1) 站点
curl -s -o /dev/null -w "%{http_code}\n" https://osneosmart.com/

# 2) 运行态
ssh root@117.72.108.14 "cat /root/supply-os/.next/standalone/.next/BUILD_ID; \
  pm2 list | grep supply-os; \
  tail -50 /root/.pm2/logs/supply-os-out.log | grep -E 'bootstrap|Ready'"

# 3) 迁移账本（末位版本应为当前最新）
ssh root@117.72.108.14 "mysql -D crm -N -e 'SELECT MAX(version) FROM schema_migrations'"
```

验证标准：HTTP 200、`BUILD_ID` 为新构建、pm2 uptime 重新计时且重启次数 0、bootstrap 三项（schema/featured/payment）完成、ledger 版本符合预期。

### 3.8 Step 7 — 清理与记录

```powershell
ssh -i ~/.ssh/id_ed25519 root@117.72.108.14 "rm -f /tmp/next-standalone.tar.gz /tmp/deploy-artifact.sh"
Remove-Item tmp\next-standalone.zip,tmp\artifact -Recurse -Force
```

按 §9 填写本次部署记录。

## 4. 大静态资源（public/downloads）

`public/downloads`（约 82MB 培训 PDF/报告）**不打进产物**：打包时 `--exclude='./public/downloads'`，服务器由持久目录 `/root/supply-os/runtime/public-downloads` 回填。

- 首次部署：`deploy-artifact.sh` 会从旧产物播种；
- 更新资料：直接替换持久目录文件后 `pm2 restart supply-os`，无需重新部署；
- 换服务器：除 `.env` 外必须拷贝 `runtime/public-downloads/`，否则 `/downloads/*` 404。

## 5. 禁用 / 不推荐路径

| 路径 | 结论 | 原因 |
|---|---|---|
| `deploy.yml`（CI 构建 + runner 直传） | ⚠️ 网络好时才可用 | 2026-11-18 实测：51MB 上传 15 分钟超时（约 60KB/s），重试 3 次仍失败；`Upload & deploy` 步骤 30 分钟超时 |
| 服务器本地构建（`deploy.sh`） | ❌ 8G 禁用 | Turbopack 峰值 7GB+，必 OOM（§2） |
| webpack 构建 | ❌ 禁止 | 项目只用 Turbopack；任何 `next build --webpack` 都不允许 |
| 手动替换 `.next/standalone` / 半包安装 | ❌ 禁止 | 绕过备份与校验，易造成 502 / 崩溃循环 |
| 在 `127.0.0.1:3307` 上直接跑迁移/清洗脚本 | ❌ 禁止未确认 | 那是生产库隧道（§0.4） |

## 6. 故障排查清单

```bash
free -h; swapon --show
dmesg -T | grep -iE "out of memory|killed process" | tail
pm2 list; pm2 logs supply-os --lines 100 --nostream
```

- `Cannot find module .next/standalone/server.js` → 产物缺失，按 §3 重新下发；
- OOM → 确认构建是否在服务器本地跑；立即停止并改走 §3；
- pm2 重启次数暴涨 → 先 `pm2 delete supply-os` 止血，再排查产物/启动错误；
- 探活超时但端口在听 → 冷启动 bootstrap（Meili 全量重建）可能 5 分钟以上，查看 bootstrap 日志后再判断。

## 7. 回滚

- 产物回滚：`deploy-artifact.sh` 部署前已备份到 `runtime/standalone-bak/`，按脚本输出提示恢复；
- 代码回滚：服务器 `git reset --hard <上一提交>` 后按 §3 重新下发；
- 数据库/结构回滚见各 ADR（与部署独立）。

## 8. 定时任务：公告推送（SEO）

新公告的「发布 → 被搜索引擎发现」靠这条 cron 压到分钟级（不装它就只能等 sitemap 的 4 小时周期 + 每天 5–50 次抓取）。
取数口径与 sitemap 同源，由 `npm run check:seo-where-sync` 门禁强制；失效模式（跑了但推错 URL）与阈值设计见
`docs/deploy/seo-push-cron.md`（本地文档，按 `.gitignore` 规则不入库——**crontab 以本节为准**）。

```cron
SHELL=/bin/bash
# cron 不加载登录 shell 的 PATH：把 `command -v npx` 的目录硬写进 PATH
# （2026-12-05 实测本机没有 nvm，node/npx 在 /usr/bin；换机器先用 `command -v npx` 核对）
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

# IndexNow：无配额，10 分钟一轮（每轮约 46 条新公告）
*/10 * * * * cd /root/supply-os && npx tsx --env-file=.env scripts/tools/push-new-notices.mts --channel=indexnow >> runtime/logs/seo-push.log 2>&1

# 百度：配额≈10/天，一天两次（上面是北京时间 09:00/21:00；服务器若为 UTC 改成 0 1,13）
0 9,21 * * * cd /root/supply-os && npx tsx --env-file=.env scripts/tools/push-new-notices.mts --channel=baidu >> runtime/logs/seo-push.log 2>&1

# 健康检查：心跳 + 游标落后度，异常时退出码 1
*/30 * * * * cd /root/supply-os && npx tsx --env-file=.env scripts/tools/push-new-notices.mts --status >> runtime/logs/seo-push-health.log 2>&1
```

三条铁律：

1. **不要用一条 `*/10` 跑 `--channel=both`**：百度那一路每轮都会因配额耗尽返回 400，日志全是「未受理」，真失败会被淹掉。
2. **首次启用必须先 dry-run**：旧游标（`bid_notices` id 空间）会被识别并作废，真跑一次只做「重置游标 + 写心跳」，**不推存量**；确认 `--status` 返回 `"ok":true` 后再装 cron。
3. **日志只落 `runtime/logs/seo-push*.log`**（已 gitignore），不要写进 `.next` 或仓库目录。

验收（装 cron 后 15 分钟内）：

```bash
cd /root/supply-os
tail -n 20 runtime/logs/seo-push.log                                   # 应出现「游标 → N」
npx tsx --env-file=.env scripts/tools/push-new-notices.mts --status    # 期望 "ok":true 且 lagIds 不持续增长
curl -s -o /dev/null -w "%{http_code}\n" https://osneosmart.com/procurement/notice/<最近推送的 id>   # 期望 200
```

回滚：注释掉以上三行即可；`runtime/seo/push-cursor.json` 保留，重开时接着推。

## 9. 部署记录（每次部署后填写）

| 日期时间 | 提交 | BUILD_ID | 产物 sha256（前 16 位） | 产物大小 | 操作人 | 验证结果 | 回滚点 |
|---|---|---|---|---|---|---|---|
| 2026-11-19 00:05 | cb5916fb | h8IuYoqDhSlJDACAtVetK | 2ce71c47d3270970 | 53.5 MB | 苏御凡(AI) | HTTP 200 / BUILD_ID 更新 / pm2 重启 0 / ledger 55 / bootstrap ✓ | runtime/standalone-bak |
| 2026-11-19 12:31 | 33ed0c58 | 5r-UiVBI39-xgkUUoQGtJ | 652f3a7615e1fad7 | 53.2 MB | 苏御凡(AI) | HTTP 200 / BUILD_ID 更新 / pm2 重启 0 / ledger 57 / bootstrap ✓ | runtime/standalone-bak |
| 2026-11-19 21:2x | 68eecae7 | WJL5QsoqXj5VTWbOxRZxypm2 | 35be1e0a9dd73f39 | 54.6 MB | 苏御凡(AI) | HTTP 200 / BUILD_ID 更新 / pm2 重启 0 / ledger 61 / bootstrap ✓ / E2E 59 用例先行全绿（vip/free） | runtime/standalone-bak |
| 2026-11-20 00:4x | a3b5764a | k2tMN2n-3oVreLMH2Ny9w | 6fd7db67853028a1 | 54.6 MB | 苏御凡(AI) | HTTP 200 / BUILD_ID 更新 / pm2 重启 0 / ledger 61 / bootstrap ✓ / E2E 59 用例先行全绿 + 生产 curl 实测新错误 envelope（ADR-0021） | runtime/standalone-bak |
| 2026-11-20 13:52 | 42e00825 | EWPWG3ls4f9OQkJhxQNgR | 0e89c7486cfd7f8b | 55.1 MB | 苏御凡(AI) | HTTP 200 / BUILD_ID 更新（k2tMN2n→EWPWG3l）/ pm2 重启 0 / bootstrap schema 74ms ✓ / OG 图 200（98,860 B PNG）/ /downloads 200 / 迁移 065 已就位 | runtime/standalone-bak |
| 2026-11-20 16:07 | b4407579 | psJAyOGRVSEsmu8m7nvbM | 0b8edb8dd63e29e3 | 55.0 MB | 苏御凡(AI) | HTTP 200 / BUILD_ID 更新（EWPWG3l→psJAyOGR）/ pm2 重启 0 / bootstrap schema·featured·payment ✓ / ledger 65 / 权益矩阵链路线上实测通过（free.qualification_access=1 后 detail 200、qualificationAccess=true） | runtime/standalone-bak |
| 2026-11-23 12:00 | 0e5193fe | gmiB3HLUNP4RqqqcSdzp- | a72c646684dfa836 | 53.3 MB | 苏御凡(AI) | HTTP 200 / BUILD_ID 更新（psJAyOGR→gmiB3HLU）/ pm2 重启 0 / ledger 68（067·068 迁移已就位）/ bootstrap schema 541ms·featured 76s·payment 121ms ✓ / CI 全绿（4 job，run 45108176788，artifact 14787984997）/ 产物 sha256 本机↔服务器一致 / /downloads 资源 200 | runtime/standalone-bak |
| 2026-11-24 16:40 | 42301dfc | 3KwDcbHP7hM5zonYXXdMW | b5f72952eed7acb8 | 55.4 MB | 苏御凡(AI) | HTTP 200 / BUILD_ID 更新（gmiB3HLU→3KwDcbH）/ pm2 重启 0 / bootstrap schema·featured·payment ✓ / ledger 78 / about·contact·faq·llms 200 / 软 404 返回真 404 / 公告详情要点与相关公告上线 | runtime/standalone-bak |
| 2026-11-24 16:55 | 584d6f7c | h-fzqwdc1c69ZCgvtvumc | aa2d852d990638c5 | 55.4 MB | 苏御凡(AI) | HTTP 200 / BUILD_ID 更新（3KwDcbH→h-fzqwd）/ pm2 重启 0 / bootstrap schema·featured·payment ✓ / ledger 78 / 首页 ISR 60s，二次命中后统计 375,468·8,437·189·146,632 / 软 404 仍 404 | runtime/standalone-bak |
| 2026-11-25 16:18 | e1614a31 | ahOwheSjoYxg6Q6wAY6iQ | 863a5a0b6d30e5ec | 56.5 MB | 苏御凡(AI) | HTTP 200 / BUILD_ID 更新（q1ecwpH→ahOwheS）/ pm2 重启 0 / ledger 81 / 商机首屏 10 条 SSR / 供应商首屏 8 家 SSR / sitemap 分片 50,000 URL / free+vip 双账号登录与详情通过 / 英文 about·services·faq·contact·supplier·procurement 200 / 软 404 仍 404 | runtime/standalone-bak |
| 2026-11-25 23:04 | d42d65d1 | Jupf-pUfnQWs9u07a3bEA82 | 33af91ad1c56b3b5 | 55.97 MB | 苏御凡(AI) | HTTP 200 / BUILD_ID 更新（rjXmwEf→Jupf-pUfn，含 16:18 后一次未记录部署）/ pm2 重启 0 / ledger 81（迁移 082 物化表方案已撤销：生产孤儿表 DROP + 账本行 82 删除）/ sitemap 快照架构上线：首次重建 4 片 151,737 条 216s，热路径读文件 / /en·/llms.txt·/billing·国别 slug 全部 404 / 静态片 22 页（补 rfq·learning·copyright）/ 首页与 10 公开页新关键词标题上线 / 公告详情 title_cn 中文优先（无译文回退原文）/ 英文站与 AI 专享页退役（ADR-0023/0024/0025/0026） | runtime/standalone-bak |
| 2026-11-26 16:05 | a2aecfe8 | Ye_Zm5FpT2dc8vIz7KuEk | 5b97eb1d905bc52c | 55.9 MB | 苏御凡(AI) | HTTP 200 / BUILD_ID 更新（Jupf-pUfn→Ye_Zm5Fp）/ pm2 重启 0 / bootstrap schema·featured·payment ✓ / ledger 82 / 学习资料全站下线（/learning 404，/training·/ecosystem 200）/ 国别页 ?country=BR 200 / CI+构建产物 run 45778250551·artifact 15096922713 | runtime/standalone-bak |
| 2026-11-26 16:57 | e4a33f8a | TsX-tgGumElfe5fVejep- | d39c485675aadec8 | 55.8 MB | 苏御凡(AI) | HTTP 200 / BUILD_ID 更新（Ye_Zm5Fp→TsX-tgGu）/ pm2 重启 0 / bootstrap schema·featured·payment ✓ / ledger 82 / CI 5/5 全绿（run 45785678955）/ 构建 run 45785680947·artifact 15100810489 / /learning 404 · /training·/ecosystem 200 · ?country=BR 200 | runtime/standalone-bak |
| 2026-11-26 17:35 | b80d7820 | Ed0usDxd_SZA9WYiQpepU | a9e0205a217f9080 | 55.7 MB | 苏御凡(AI) | HTTP 200 / BUILD_ID 更新（TsX-tgGu→Ed0usDxd）/ pm2 重启 0 / bootstrap ✓ / ledger 82 / CI 5/5（run 45791189164）/ 构建 run 45791198312·artifact 15103570069 / 能力档案证书收口 150 字典：78 条重复证书行已从 enterprise_capability_items 移除（仅留 1 条业绩） | runtime/standalone-bak |
| 2026-11-27 17:15 | c277c1c4 | DGGjQrTXTh45e_GjAlFX8 | 90d022f2fcbbd9ef | 55.6 MB | 苏御凡(AI) | HTTP 200 / BUILD_ID 更新（Ed0usDxd→DGGjQrTX）/ pm2 重启 0 / bootstrap ✓ / ledger 83 / CI 5/5（run 45970077597）/ 构建 run 45970094541·artifact 15184631762 / 门户 V5 评分上线（门户算分、后台消费快照）/ 后台 api 已重建并映射 127.0.0.1:3200 | runtime/standalone-bak |
| 2026-11-27 23:56 | 78a694be | g5sMD_WUfV3CjFrZwCPPq87 | e97239b137c45246 | 56.3 MB | 苏御风(AI) | HTTP 200 / BUILD_ID 更新（DGGjQrTX→g5sMD_WUf）/ pm2 重启 0 / ledger 87 / bootstrap schema·featured·payment ✓ / 诊断 V5 改为门户本地落库（后台零同步调用）/ 注销账号验证码+冷静期+自动执行上线 / /account-cancellation 与 /settings/security 200 / 未登录注销 API 401 | runtime/standalone-bak |
| 2026-11-28 10:45 | 3a03b1ba | aPt_51fqLYfMAyyI5rQEk | bc537cf6863f8a1 | 56.1 MB | 苏御凡(AI) | HTTP 200 / BUILD_ID 更新（DGGjQrTX→aPt_51fq）/ pm2 重启 0 / bootstrap schema·featured·payment ✓ / ledger 87 / CI 5/5（run 46098715083）/ 构建 run 46098720415·artifact 15244542626 / 诊断提交结果页移除废标项·可补项判定卡（只保留完成卡/报告获取/下一步） | runtime/standalone-bak |
| 2026-11-29 21:29 | a122e8fc | MY02OtmGntdcQjEgRNxAC | 85a34e2f91394645 | 53.7 MB | 苏御凡(AI) | HTTP 200 / BUILD_ID 更新（O-ezYxhZ→MY02OtmG）/ pm2 重启 0 / bootstrap schema 83ms·featured 69.9s·payment 83ms ✓ / ledger 93 / CI 4/4（run 46266220537）/ 构建 run 46266715023·artifact 15312716269 / 产物 sha256 本机↔服务器一致 / 公告详情·搜索页 200（搜索 10 条结果）/ /downloads 资源 200 | runtime/standalone-bak |
| 2026-11-30 11:10 | de4e31a4 | xl43dftCzxgAMbZNYsTdE | f03fbdf7c7d78015 | 53.7 MB | 苏御凡(AI) | HTTP 200 / BUILD_ID 更新（MY02OtmG→xl43dftC）/ pm2 重启 0 / bootstrap schema 35ms·featured 58.1s·payment 14ms ✓ / ledger 94 / CI 4/4（run 46343905847）/ 构建 run 46344504211·artifact 15343931453 / 产物 sha256 本机↔服务器一致 / 供应商主页 en·zh 双语言实测 / 采购·公告·供应商目录 200（搜索 10 条结果） | runtime/standalone-bak |
| 2026-12-05 11:16 | a3bd046c | wSnIKRsEcN6Kqsuhn6Ejf | 680199cd298c4e00 | 55.4 MB | 苏御凡(AI) | HTTP 200 / BUILD_ID 更新（→wSnIKRsE）/ pm2 重启 0 / bootstrap schema·payment ✓ / ledger 96 / Meili 全量重建 543,633 条（19min，7 天清退口径）→ 搜索 total 429,370、只看精选 1,996，与 /api/notices/stats 一致 / 首页 0.53s | runtime/standalone-bak |
| 2026-12-05 15:07 | cfb56c75 | NnNsuG9rmpyo5nUAlahGu | 19056ded0973f582 | 55.5 MB | 苏御凡(AI) | HTTP 200 / BUILD_ID 更新（wSnIKRsE→NnNsuG9r）/ pm2 重启 0 / bootstrap schema 22ms·payment 8ms ✓（featured 阶段已随旧主表退役）/ ledger 96 / 构建 run 47491682692·artifact 15920617237 / 产物 sha256 本机↔服务器一致 / 含 a3bd046c..cfb56c75 共 42 个提交；服务器仓库同步 4dcdaf2b→cfb56c75 / canonical 自指修复实测（/terms·/privacy·/complaint 与公告详情页，根 layout 不再输出站点级 canonical）/ 公告页 JSON-LD publisher @id=#organization、isPartOf @id=#website / Meili 545,373 vs 7 天准入 545,061（100.06%，schema 含 procurement_type·has_deadline）→ 无需重建 / SEO 推送 cron 三条上线（旧 */15 单条已替换；游标 v2 重置 833290，dry-run→status ok） | runtime/standalone-bak |
| 2026-12-10 16:42 | de879d08 | 6KLzP8cc7AKpyu3TK-YA4 | 36fd12268f73d9bc | 55.3 MB | 苏御凡(AI) | HTTP 200 / BUILD_ID 更新（txTAnh9w→6KLzP8cc）/ pm2 重启 0 / ledger 106 / bootstrap schema 412ms·payment 123ms ✓ / 构建 run 48505815255·artifact 16385185112 / 产物 sha256 本机↔服务器一致 / 含 379abdd0..de879d08 共 117 个提交；服务器仓库同步 379abdd0→de879d08 / 新客服电话 18072876743·邮箱 info@neosilks.com 上线（首页·contact·about·privacy·complaint 实测，JSON-LD telephone/email 同步，旧值 0 命中）/ sitemap-index·sitemap/static·robots 200 / /downloads/templates 文件 200 | runtime/standalone-bak |
| 2026-12-12 11:57 | b4947644 | gb2qrGcZOKwreO76js5EM | afa6028a21e0ddce | 56.6 MB | 苏御凡(AI) | HTTP 200 / BUILD_ID 更新（6KLzP8cc→gb2qrGcZ）/ pm2 重启 0 / ledger 109（迁移 108·109 已就位）/ bootstrap schema 120ms·payment 500ms ✓ / 构建 run 48927275610·artifact 16596770573 / 产物 sha256 本机↔服务器一致 / 含 9c836915..b4947644 共 14 个提交 / /industry-belt 404（独立路由下线，集群入口并入 /supplier 地图下钻）/ 中国侧证书 CCC·CQC·GJB9001 已从 /api/certifications 消失 / /supplier·/procurement 200 / /downloads 文件 200（220,293 B） | runtime/standalone-bak |
| 2026-12-12 18:38 | 5156cb3c | UVrQki22EP7YRpiJW4qua | 9bbad1dd26708f29 | 56.6 MB | 苏御凡(AI) | HTTP 200 / BUILD_ID 更新（gb2qrGcZ→UVrQki22）/ pm2 重启 0 / ledger 109 / bootstrap schema 766ms·payment 75ms ✓ / 构建 run 48963531066·artifact 16611829675 / 产物 sha256 本机↔服务器一致 / 含 d9dfc056·5156cb3c 两个提交（集群供应商计数统一审核口径、baseline 同步）/ /supplier 200，肥城集群徽标 33→22 与列表一致 | runtime/standalone-bak |
| 2026-12-14 17:16 | a3d5ffb7 | Y-9JsNn8JobohpQnlpg9x | 164dbe106995ae43 | 56.6 MB | 苏御凡(AI) | HTTP 200 / BUILD_ID 更新（UVrQki22→Y-9JsNn8）/ pm2 重启 0 / ledger 110 / bootstrap schema 157ms·payment 108ms ✓ / 构建 run 49250804642·artifact 16734381824 / 产物 sha256 本机↔服务器一致 / 含 a1977cf2..a3d5ffb7 共 4 个提交 / 公告详情 966520 线上实测联系人正常、无「公告加载失败」/ /downloads 模板 200 / 服务器仓库同步 9c836915→a3d5ffb7 | runtime/standalone-bak |
| 2026-12-14 17:47 | 222e2ca4 | REE5Bj1KOfmAeKVaCRK_x | 7f0324cf9cb37be1 | 56.6 MB | 苏御凡(AI) | HTTP 200 / BUILD_ID 更新（Y-9JsNn8→REE5Bj1K）/ pm2 重启 0 / ledger 110 / bootstrap schema 50ms·payment 19ms ✓ / 构建 run 49256530979·artifact 16734934703 / 产物 sha256 本机↔服务器一致 / 含 f2df1a0b..222e2ca4 共 1 个提交（附件代理改流式透传）/ 线上实测 NEA 附件（Bolpatra 1.5MB）下载 200·PDF·117.5s（旧版 30s 即 500），TED 202 与 HTML 错误页改 502 / 服务器仓库同步 a3d5ffb7→222e2ca4 | runtime/standalone-bak |
| 2026-12-18 16:40 | 0580f3ff | FpSKyhiZ4UlWaRodnIT00 | 38dc91a322c368c0 | 56.7 MB | 苏御凡(AI) | HTTP 200（首页·/procurement·/api/notices/stats）/ BUILD_ID 更新（REE5Bj1K→FpSKyhiZ）/ pm2 重启 0 / ledger 112 / bootstrap schema 348ms·payment 73ms ✓ / 构建 run 50257729743·artifact 17208169781 / 产物 sha256 本机↔服务器一致 / 含 222e2ca4..0580f3ff 共 14 个提交（公告编号改站内主键、notice-sync 通道、跨平台去重、notice_winner 同步等）/ 部署后 Meili 检测 ghost IDs 触发全量重建（旧索引保持可查） | runtime/standalone-bak |
| 2026-12-21 12:00 | dce78479 | n58Dyx-oFaZdEwjy1yww2 | 262d3e1378254c39 | 56.7 MB | 苏御凡(AI) | HTTP 200 / BUILD_ID 更新（FpSKyhiZ→n58Dyx-o）/ pm2 重启 0 / ledger 113（migration 113 已应用）/ bootstrap schema 88ms·payment 65ms ✓ / 构建 run 50724175834·artifact 17405667976 / 产物 sha256 本机↔服务器一致 / 含 5f425b9e..dce78479 共 1 个提交（采购说明免费试读 30%/200字 + 权益矩阵）/ 线上免费账号 1105123：contentOrig/contentZh 为空，descriptionPreview 平台整理与官方原文各 199 字；VIP 完整 903/4388；浏览器免费账号显示免费试读标记、两 tab 截断与升级 CTA，无告警 / 服务器仓库同步 222e2ca4→dce78479 | runtime/standalone-bak |
| 2026-12-22 16:34 | 684f79b7 | F7ggg9YYMbUsAj2GlANEL | 283ba8110dc34fae | 59.6 MB | 苏御凡(AI) | HTTP 200（首页·/procurement/industries）/ BUILD_ID 更新（n58Dyx-o→F7ggg9YY）/ pm2 重启 0 / ledger 114（migration 114 notice-pack 已应用）/ bootstrap schema 37ms·payment 59ms ✓ / 构建 run 51009552383·artifact 17526825301 / 产物 sha256 本机↔服务器一致 / 含 c2808ca0..684f79b7 共 5 个提交（notice-pack 资料包·试读 50%/500 字·L1 品目墙切 notice_ugt_label 主品目 + 搜索域收敛·search:baseline）/ 部署触发 Meili settingsUpdate 25.6min 重索引 + 自动 fullSync 等待 30min 超时未 swap → 手工 swap 已完成的临时索引（605,299 条）并删旧索引 → 品目墙=搜索命中（UGT-01 60,249=60,249、UGT-08 31,510=31,510、UGT-04 25,501=25,501）；深层码 UGT-0101 595 / UGT-1401 156 / 服务器仓库同步 222e2ca4→684f79b7（git bundle） | runtime/standalone-bak |
| 2026-12-22 17:42 | 3f8c3332 | tHSu62G-cluYM6oNLh08O | 11a84f90048e0e94 | 59.6 MB | 苏御凡(AI) | HTTP 200（首页·/procurement/industries·/api/commodity/tree）/ BUILD_ID 更新（F7ggg9YY→tHSu62G）/ pm2 重启 0 / ledger 114 / bootstrap schema 57ms·payment 19ms ✓ / 构建 run 51023756196·artifact 17533325079 / 产物 sha256 本机↔服务器一致 / 含 3e5844ee..3f8c3332 共 2 个提交（上一轮部署记录 + 品目树级联排序统一 ORDER BY sort, code：前台 tree.ts 与后台分类树/开放 API 同口径）/ Meili 无重索引（docs 605,299 不变、队列 0）/ 验证 /api/commodity/tree 32 个 L1、UGT-01 子级 4 个、搜索 UGT-01=60,141 / 服务器仓库 684f79b7→3f8c3332 | runtime/standalone-bak |
| 2026-12-26 15:29 | 9d4d32dd | hJ_Kr7W-pXsz5cc5qeQwQ | cbaab2dde15588ba | 59.9 MB | 苏御凡(AI) | HTTP 200（首页·/procurement·摘要页·/api/notices/stats）/ BUILD_ID 更新（C9O65VNf→hJ_Kr7Wp）/ pm2 重启数 0 / bootstrap schema 21ms·payment 13ms ✓ / ledger 115 / 构建 run 51914796464·artifact 17899340770（run success；ZIP sha256 与 GitHub digest 一致；tar 与部署脚本本机↔服务器 sha256 一致）/ 含 ea79eabf..9d4d32dd 10 个提交（摘要页免费档信息/原模块/1200px/新面包屑、目录数据修复与 ISR、分享元数据与内容修改时间、社媒下线、统计及会员口径统一等）/ 线上摘要页实测中文采购类型、BRL 金额、新面包屑、无资格条件/相似机会模块；重复请求 x-nextjs-cache HIT、s-maxage=3600；/procurement 首屏显示有效公告 481,708 与统计接口一致；首页/品目/国别/会员/FAQ 新文案实测生效；旧社媒链接 0 命中；sitemap-index 含 0.xml + static.xml，公告分片 4,546 条全为摘要 URL、无 /detail；Meili available、595,287 docs、队列空、搜索 fallback=none（最近全量 swap 为当日 11:32 CST，本次未重复重建）/ 服务器源码 backup patch 后同步至 9d4d32dd | runtime/standalone-bak |
| 2026-12-29 17:16 | 473ead3c | qSLb2PcacF5ctdy8VayEv | f3b4e0febf21b8bd | 61.1 MB | 苏御凡(AI) | HTTP 200（首页·/procurement·/api/notices/stats·/rfq/204/publish）/ BUILD_ID 更新（hJ_Kr7W→qSLb2Pca）/ pm2 重启 0 / ledger 140 / bootstrap schema 20ms·payment 10ms ✓ / 构建 run 52486230122·artifact 18128868884（ZIP sha256 与 GitHub digest 一致；tar 本机↔服务器 sha256 一致）/ 含 d6770463..473ead3c 4 个提交（标题/背景原文列为源、必填与 1000 字上限、发布表单精简、附件编写提醒与 Word 清单）/ /api/procurement/attachment-checklist?locale=zh 返回 DOCX 200；服务器仓库同步 9d4d32dd→473ead3c / 首次安装遇旧进程写 route-cache 致 rm 失败，pm2 stop 并从 backup 恢复旧版后重跑成功 | runtime/standalone-bak |
| 2026-12-30 16:45 | 50e87576 | 6IBZnnONwCmh4-OplkcCH | 01aa0730c176ffe4 | 62.2 MB | 苏御凡(AI) | HTTP 200（首页·/partners/apply·/partner/login）/ BUILD_ID 更新（qSLb2Pca→6IBZnnON）/ pm2 重启 0 / ledger 143 / bootstrap schema 10ms·payment 3ms ✓ / 构建 run 52713431529·artifact 18225287890（tar 本机↔服务器 sha256 一致）/ 含 ba8f16bf..50e87576 共 7 个提交（单次审核、标准公告详情、整单报价、主站 /partner 工作区合并且强制独立 partner_session 登录、样式隔离布局修复）/ /partner/overview 未登录 307→/partner/login?next=%2Fpartner%2Foverview；/api/partner/me 401；/partner/login 200；首页出现 /partner 入口；主站页面不再依赖 PARTNER_PORTAL_URL | runtime/standalone-bak |
| 2026-12-31 10:58 | a8a22812 | oGt9PcePqN1IPX0rSt_bQ | 549c019d6547dd1d | 62.1 MB | 苏御凡(AI) | HTTP 200 / BUILD_ID 更新（6IBZnnON→oGt9PceP）/ CI 构建 run 52888256195 success·artifact 18298306734（ZIP sha256 ca687f23… 与 digest 一致；tar 本机↔服务器 sha256 一致）/ 含 97a925be..a8a22812（sitemap 去脏：静态片 2,173→27，去 ?country= 与供应商；按类型拆分：/sitemap/pages.xml 27 条、/sitemap/notices.xml 4,522 条（每国 30 配额）、旧 static.xml 与 0.xml 301 新地址、sitemap-index 列出两个文件（ISR 10 分钟后重算生效）/ 首次部署遇旧进程写 route-cache 导致 rm 失败 → pm2 stop + 从 runtime/standalone-bak 恢复后重跑成功；pm2 重启数 0、bootstrap schema/payment ✓ / 服务器源码经 git bundle 同步至 a8a22812（远端代理不可达） | runtime/standalone-bak |
| 2026-12-31 15:43 | 27462d90 | YxBSHhFjHbVdcgFgwK0TH | 8ee36ca44befdd72 | 62.2 MB | 苏御凡(AI) | HTTP 200 / BUILD_ID 更新（oGt9PceP→YxBSHhFj）/ CI 构建 run 52924551000 success·artifact 18312489732（ZIP sha256 f6c6bf01… 与 digest 一致；tar 本机↔服务器 sha256 一致）/ 含 e177b6ae..27462d90（sitemap 公告口径切换：只提交抽取确认商机 is_opportunity=1 AND active_extract_id IS NOT NULL + 内容门槛，取消每国 30 配额与 SITEMAP_RANK_ORDER；快照 4,588→274 条，/sitemap/notices.xml 274 条实测全部 200，sitemap-index 已列出 notices.xml + pages.xml（约 10 分钟 ISR 刷新）/ 部署前先 pm2 stop 规避 route-cache 写冲突；pm2 重启数 0、bootstrap ✓ / 服务器源码经 git bundle 同步至 27462d90 | runtime/standalone-bak |
