/**
 * Next.js instrumentation hook
 *
 * 在 Next.js 启动时执行（生产 standalone 与 dev 均生效）：
 * 0. 等待数据库就绪（指数退避，根治开机竞态）
 * 1. 复用 lifecycle/phases.ts 的启动阶段流程
 * 2. 初始化 AppContext（触发 PaymentService.initDefault）
 * 3. Meilisearch 健康检查与索引初始化（非阻塞）
 * 4. 启动第一档后台任务（reportCacheCleanup/timers）
 * 5. 启动第二档任务（searchSync 每 5 秒 / sitemap 快照每 4 小时）
 * 6. 预热（后台异步）
 * 7. 注册 SIGTERM 处理器
 *
 * 后台任务在开发环境默认全部跳过（见 backgroundJobsEnabled）：开发机经 SSH 隧道
 * 访问远端库，单次查询固定 ~350ms，后台任务会把页面请求一起拖慢。
 *
 * 二档任务说明（2026-08-28 根治性回归）：
 *   原计划外置独立 worker，但 compose/Dockerfile 均无 worker 入口，导致
 *   生产环境 Meilisearch 增量同步完全不运行（外部管道新数据陈旧）。
 *   现默认在本进程启动（SYNC_WORKER_IN_APP=on），单实例部署零额外成本；
 *   未来多实例部署时设 SYNC_WORKER_IN_APP=off 并另行部署 worker 进程。
 *   （宽表 notice_search 已于 2026-11-28 退役，二档任务里不再有宽表同步。）
 */
import type { Pool } from "mysql2/promise";

// dev 热重载守卫：防止热重载重复注册
let started = false;

/**
 * 致命启动失败：真正结束进程。
 *
 * 【为什么不能只 throw】Next.js 对 instrumentation hook 的抛错只记一条
 * "An error occurred while loading instrumentation hook" 日志、**不退出进程**。
 * 于是本函数后续全部初始化（getContext / 六路同步任务 / 预热 / SIGTERM 关闭钩子）
 * 永远不会执行，而进程仍以 online 姿态对外服务——2026-10-08 事故正是这个形态：
 * 网站能开、内存还在涨，但数据管道全停，只能靠人肉 pm2 list 发现。
 * 「服务终止」这句话必须兑现，故这里直接 exit(1) 交给 PM2 重启，让故障在监控上可见。
 *
 * 构建期例外：`next build` 的环境没有生产 DB、也可能没有 PAYMENT_MODE，
 * 此时退出会把 build 打死，故退回 throw。
 */
function abortStartup(reason: string): never {
  console.error(`[bootstrap] ✗ ${reason}`);
  if (process.env.NEXT_PHASE === "phase-production-build") {
    throw new Error(reason);
  }
  // 绕过 Edge Runtime 静态扫描：Next.js 会把本模块同时编进 Edge bundle，Turbopack 按
  // 语法匹配成员表达式 `process.exit` 就报 "A Node.js API is used (process.exit ...)
  // not supported in the Edge Runtime"。它不认 register() 顶部的 NEXT_RUNTIME 守卫
  // （那是运行时判断，非静态判断）。先把 process 存成本地别名再取 .exit，打破
  // `process.exit` 的字面成员访问模式；本函数只在 nodejs 分支被调用，行为完全不变。
  const nodeProcess = process;
  nodeProcess.exit(1);
  // nodeProcess.exit 类型上返回 void；显式 throw 满足 never，并防御被 mock 的 exit
  throw new Error(reason);
}

export async function register() {
  if (started) return;
  started = true;

  /**
   * 是否在本进程启动后台任务。
   *
   * [2026-12-05] 开发环境默认关闭。
   * 开发机连的是经 SSH 隧道的远端生产库，实测每次查询固定约 350ms 往返
   * （TCP 到远端仅 31ms，慢在链路往返而非查询本身）。
   *
   * 本进程实际会起的定时任务（宽表已于 2026-11-28 退役，`startPublicSync` 现为空实现，
   * 这里不再有宽表对账）：
   *   - Meilisearch 增量同步：每 5 秒一轮；
   *   - sitemap 快照：启动 30 秒后预热一次，之后每 4 小时一轮，单轮是 18 万行的窗口查询；
   *   - 一档定时器：检索日志清理（启动 10 秒后 + 每 24 小时）、支付维护（每 60 分钟）、
   *     供应商认领过期释放（启动 25 秒后 + 每小时）、国家缓存（每日 05:00）；
   *   - 报告缓存清理。
   *
   * 这些任务会与页面请求抢同一条隧道和同一个远端库，把「偶发慢」放大成「每个接口都慢」。
   * 生产维持原默认（开启）。需要在开发环境调试后台任务时设 `BACKGROUND_JOBS=on`。
   */
  function backgroundJobsEnabled(): boolean {
    const explicit = String(process.env.BACKGROUND_JOBS ?? "").toLowerCase();
    if (explicit === "on") return true;
    if (explicit === "off") return false;
    return process.env.NODE_ENV !== "development";
  }

  // instrumentation 只应在 Node.js runtime 执行
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  // 构建期跳过全部启动引导：这里注册的是常驻进程才需要的连接池、定时器与关闭钩子，
  // 在 `next build` 中既无意义，又会因构建环境无生产 DB / 未配 PAYMENT_MODE 而打死 build。
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  // 支付模式 fail-fast（审查 F21）：PAYMENT_MODE 缺省回落 mock，生产漏配时
  // mock-paid 等自激活端点可达，支付形同虚设；生产必须显式 live
  if (process.env.NODE_ENV === "production" && process.env.PAYMENT_MODE !== "live") {
    abortStartup(
      "生产环境必须显式配置 PAYMENT_MODE=live（当前值：" +
        (process.env.PAYMENT_MODE || "(未配置)") +
        "），拒绝以 mock 支付模式启动"
    );
  }

  // 生产消息通道配置告警（P1-5）：SMS_PROVIDER/SMTP 漏配时注册/找回静默降级
  // （短信验证码只进日志），不 fail-fast 但必须在部署检查单中人工确认
  if (process.env.NODE_ENV === "production") {
    const smsProvider = (process.env.SMS_PROVIDER || "mock").toLowerCase();
    if (smsProvider === "mock") {
      console.error(
        "[bootstrap] ⚠ 生产环境 SMS_PROVIDER 为 mock：短信验证码仅打印日志、不会真实发送，" +
          "注册/手机找回流程将不可用！请配置 SMS_PROVIDER=aliyun 及对应密钥"
      );
    }
    if (!process.env.SMTP_HOST) {
      console.error(
        "[bootstrap] ⚠ 生产环境未配置 SMTP_HOST：邮箱验证码/找回密码邮件将无法发送，" +
          "请配置 SMTP 连接信息"
      );
    }
  }

  const { getPool, getSyncPool } = await import("./lib/db/pool");
  const { getContext } = await import("./lib/db/context");
  const { schemaPhase, paymentPhase, executePhase } = await import("./lib/lifecycle/phases");
  const { runWarmup } = await import("./lib/lifecycle/warmup");
  const { waitForDatabase } = await import("./lib/lifecycle/db-readiness");
  const { startBackgroundTasks, registerShutdownHooks } =
    await import("./lib/lifecycle/background");

  const dbPool: Pool = getPool();
  // 后台同步专用池（2 连接）：所有定时任务只用它，永不与 HTTP 请求争业务池连接
  const syncPool: Pool = getSyncPool();

  const jobsEnabled = backgroundJobsEnabled();
  if (!jobsEnabled) {
    console.log(
      "[instrumentation] 后台任务已跳过（开发环境默认关闭；需要时设 BACKGROUND_JOBS=on）"
    );
  }

  // ── 阶段 0：等待数据库就绪 ──
  // 服务器开机时 mysqld 与 PM2 拉起的应用几乎同时启动，而 InnoDB crash recovery
  // 可能持续数分钟（此窗口 3306 尚未 bind → ECONNREFUSED 秒失败）。撞一次就放弃
  // 会让应用永久停在半初始化状态，故先退避轮询把开机竞态自愈掉。
  const ready = await waitForDatabase(dbPool, {
    onWait: ({ attempt, waitedMs, nextDelayMs, reason }) =>
      console.warn(
        `[bootstrap] 等待数据库就绪：第 ${attempt} 次探测失败（已等 ${waitedMs}ms，${nextDelayMs}ms 后重试）${reason}`
      ),
  });
  if (!ready.ok) {
    abortStartup(
      `数据库在 ${ready.budgetMs}ms 预算内始终不可用（共探测 ${ready.attempts} 次），放弃启动。最后一次失败：${ready.lastError}`
    );
  }
  if (ready.attempts > 1) {
    console.log(`[bootstrap] ✓ 数据库就绪（等待 ${ready.waitedMs}ms / 探测 ${ready.attempts} 次）`);
  }

  // 阶段 1-4：与 Express 启动完全一致（种子数据已禁用，不再对数据库进行任何读写）
  // schema 阶段已恢复：账本已是终态时它只做账本检查，不产生 DDL（从基线建库的环境需先补账本）。
  const phases = [schemaPhase, paymentPhase];
  for (const phase of phases) {
    const ok = await executePhase(phase, { dbPool });
    if (!ok && !phase.optional) {
      // 提供更详细的错误信息，帮助诊断数据库连接问题
      const dbHost = process.env.DB_HOST || "127.0.0.1";
      const dbUser = process.env.DB_USER || "root";
      const dbName = process.env.DB_NAME || "crm";
      console.error(
        `\n[bootstrap] 启动失败诊断信息：\n` +
          `  - 失败阶段：${phase.name}\n` +
          `  - 数据库配置：${dbUser}@${dbHost}/${dbName}\n` +
          `  - 可能原因：\n` +
          `    1. 数据库服务未运行\n` +
          `    2. 数据库凭据错误（DB_USER/DB_PASSWORD）\n` +
          `    3. 数据库主机不可达（网络问题）\n` +
          `    4. 数据库不存在（DB_NAME=${dbName}）\n` +
          `  - 请检查 .next/standalone/.env 文件中的数据库配置\n`
      );
      abortStartup(`启动阶段 ${phase.name} 失败，进程退出（exit 1）等待数据库恢复后重试`);
    }
  }

  // 触发 PaymentService.initDefault 与所有 Repo 初始化
  const ctx = getContext();

  // ── 第二档 5s 级同步任务（根治：默认随进程启动）──
  const stops: Array<() => void> = [];
  const meiliEnabled = String(process.env.MEILI_ENABLED ?? "off").toLowerCase() === "on";

  // Meilisearch 初始化（非阻塞）；就绪后拉起 Meili 同步与重试队列
  if (meiliEnabled && jobsEnabled) {
    void (async () => {
      try {
        const { initMeilisearch, ensureIndex } = await import("./lib/services/meilisearch/index");
        const client = initMeilisearch();
        if (!client) return;
        // [2026-11-15 事故] 就绪检查失败不再 return 掉整条同步链路。
        // Meilisearch 常常比应用晚起（本机实测晚 4 分钟：dev server 14:37 起、
        // meili 14:41 起），旧实现在这里 return 后 startSearchSync 从未注册，
        // 健康位再没人翻转 → 搜索永久降级 MySQL（实测一次搜索 32 秒且返回 0 条），
        // 只能靠重启应用恢复。现在无论就绪与否都启动循环，由循环内每 5 秒的
        // tryRecover() 在服务到位后自动接上。
        const ready = await ensureIndex();
        if (!ready) {
          console.warn(
            "[meilisearch] 启动时索引未就绪，搜索先降级；同步循环照常启动，服务恢复后自动接上"
          );
        }
        const { startSearchSync } = await import("./lib/services/search-sync/index");
        stops.push(startSearchSync(syncPool, { intervalMs: 5 * 1000 }));
      } catch (e) {
        console.warn("[meilisearch] 初始化失败（静默降级）:", (e as Error).message);
      }
    })();
  }

  if (jobsEnabled && String(process.env.SYNC_WORKER_IN_APP ?? "on").toLowerCase() !== "off") {
    // startPublicSync 现为兼容空实现：宽表（notice_search）已于 2026-11-28 退役，
    // 平台对账器 2026-12-03 一并退役（notice_public 里 platform 行为 0）。
    // 保留调用只为不移除既有 stop 句柄结构，本身不再产生任何轮询。
    const { startPublicSync } = await import("./lib/services/search-sync/index");
    stops.push(startPublicSync(syncPool, { reconcileIntervalMs: 10 * 60 * 1000 }));

    // 爬虫库 → 主表增量同步：应用内 crawler-sync 已于 2026-11-13 摘除（用户拍板：
    // 同步唯一入口 = scripts/tools/daily-sync.cjs，消除双写入者）。

    // 精选状态刷新已随旧 bid_notices 主表退役；新 notice.is_opportunity 由抽取确认写入。

    // sitemap 快照：默认每 4 小时重建（单轮是 18 万行的窗口查询，digest 未变直接跳过），
    // 用 syncPool 避免与 HTTP 抢连接。生成后 /sitemap/{id}.xml 只读文件，
    // 替代旧的逐请求深 OFFSET 扫库（单片 20–55 s）。
    const { startSitemapSnapshotScheduler } = await import("./lib/services/seo/sitemap-snapshot");
    const seoSnapshotIntervalMs = Number(process.env.SEO_SITEMAP_INTERVAL_MS ?? 4 * 60 * 60 * 1000);
    stops.push(startSitemapSnapshotScheduler(syncPool, seoSnapshotIntervalMs));
  } else if (jobsEnabled) {
    // 只有「后台任务开关是开的、但 SYNC_WORKER_IN_APP=off」时才是这条语义；
    // 开发环境整体关闭后台任务时不该打印「SYNC_WORKER_IN_APP=off」造成误导。
    console.log(
      "[instrumentation] SYNC_WORKER_IN_APP=off：二档同步任务未在本进程启动（预期由独立 worker 承担）"
    );
  }

  // 启动第一档后台任务（同样只走 syncPool：清理类任务在 96 万行表上同样是分钟级，
  // 让它与 HTTP 请求共享业务池会把「偶尔慢」放大成「登录排队」）
  const backgroundHandle = jobsEnabled ? startBackgroundTasks(syncPool) : { stop: () => {} };

  // 预热（后台异步，不阻塞）
  void runWarmup({ dbPool, directoryRepo: ctx.supplier.directoryRepo }).catch((e) =>
    console.error("[warmup] 失败:", (e as Error).message)
  );

  // 注册优雅关闭
  registerShutdownHooks(() => {
    backgroundHandle.stop();
    stops.forEach((stop) => stop());
    // 关闭连接池由 Next.js 进程退出自动回收；
    // 如需显式关闭，可在此调用 dbPool.end()。
  });
}
