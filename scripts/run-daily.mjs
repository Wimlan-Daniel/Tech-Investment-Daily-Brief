#!/usr/bin/env node
/**
 * Scheduler wrapper for `npm run daily`. Runs the pipeline, tees stdout+stderr
 * to logs/daily-<YYYY-MM-DD>.log, and triggers `npm run open` on success so
 * the report pops up in Chrome (on the user's interactive session).
 *
 * Returns non-zero exit code on pipeline failure so the OS scheduler marks
 * the run as errored.
 *
 * Invoked by:
 *   - Windows Task Scheduler  →  node.exe scripts\run-daily.mjs
 *   - macOS launchd            →  node scripts/run-daily.mjs
 *   - Linux cron / systemd     →  node scripts/run-daily.mjs
 */

import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Mirror deploy stdout/stderr into the daily log instead of the parent
// stdio (which the scheduler swallowed anyway). Returns the spawnSync result.
function spawnSyncShim(cmd, args, opts) {
  const r = spawnSync(cmd, args, { ...opts, stdio: "pipe", shell: true });
  const out = (r.stdout?.toString("utf8") ?? "") + (r.stderr?.toString("utf8") ?? "");
  if (out) fs.appendFileSync(logFile, out);
  return r;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");
process.chdir(projectRoot);

const today = (() => {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
})();

const now = () =>
  new Date().toTimeString().slice(0, 8); // HH:MM:SS

const logDir = path.join(projectRoot, "logs");
fs.mkdirSync(logDir, { recursive: true });
const logFile = path.join(logDir, `daily-${today}.log`);

// ── 失败通知 ────────────────────────────────────────────────────
// 为什么需要：这套流程的失败是**静默**的。预检在抓取之前就中止，不写空
// 报告、不覆盖归档，线上安静停在前一天，页面上看不出任何异常。这个设计
// 保护了数据，但也意味着除非主动查日志，否则不会知道它停了。
//
// 2026-11-19 到 20 实测：claude 命令行的 OAuth 过期，补跑网每 30 分钟
// 试一次、连试了 19 次全挂，整整两天没有简报，而我直到被问起才发现。
// 前三次（9/2、9/9、9/19）都是当天发现的，只少跑半天；这次隔了两天。
//
// 触发时机：连续失败满 2 次才弹。单次失败多半是网络抖动，下一轮补跑
// （半小时后）自己就好了，为它弹窗属于狼来了。之后每 6 小时最多再提醒
// 一次——补跑一天触发约 48 次，不限频会把通知中心刷爆。
//
// 计数**跨天累计**，只有成功才清零：11/19 的失败和 11/20 的失败是同一
// 件事，按天重置会让每天的第 1 次失败都不触发。
const NOTIFY_STATE = path.join(logDir, "notify-state.json");
const RUN_OUTPUT_KEEP = 8192;
/** 本轮 npm run daily 的输出尾部，diagnose() 据此判断失败类型 */
let runOutput = "";
const NOTIFY_AFTER_FAILURES = 2;
const NOTIFY_COOLDOWN_MS = 6 * 60 * 60 * 1000;

function readNotifyState() {
  try {
    return JSON.parse(fs.readFileSync(NOTIFY_STATE, "utf8"));
  } catch {
    // 文件不存在或被手改坏了都当作「从没失败过」——通知是辅助功能，
    // 不该因为它自己的状态文件出问题而影响主流程
    return { failures: 0, lastNotifiedAt: 0 };
  }
}

function writeNotifyState(st) {
  try {
    fs.writeFileSync(NOTIFY_STATE, JSON.stringify(st, null, 2), "utf8");
  } catch {
    /* 写不进去就算了，不值得为此让整轮失败 */
  }
}

/**
 * 弹一条 macOS 通知。
 *
 * 用 osascript 而不是第三方工具，是为了不引入依赖。注意 launchd 启动的
 * 进程属于用户的图形会话，所以这里能弹出来；首次弹出时 macOS 可能要求
 * 在「系统设置 → 通知」里允许「脚本编辑器」发送通知。
 *
 * 不传 shell，参数走数组，省得为引号转义操心（消息文本里有中文和路径）。
 */
function notify(title, message) {
  if (process.platform !== "darwin") return;
  const esc = (t) => t.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  try {
    spawnSync(
      "osascript",
      [
        "-e",
        `display notification "${esc(message)}" with title "${esc(title)}" sound name "Basso"`,
      ],
      { stdio: "ignore", timeout: 10_000 },
    );
  } catch {
    /* 通知失败不该影响任何事 */
  }
}

/**
 * 认出失败类型，好把处理办法直接写进通知里。
 *
 * 只看**本轮**的输出，不读日志文件。
 *
 * 2026-11-30 踩过：原本读的是当天日志文件的末尾 6000 字符，而那个文件
 * 是整天追加的。那天上午十几次认证失败的记录都还躺在里面，下午登录修好
 * 之后、真实原因是大模型超时的那一轮，尾部同时命中 auth 和 timeout 两组
 * 关键词，auth 判断在前就赢了——通知让人去重新登录，而登录根本没问题。
 *
 * 本轮输出在 runOutput 里按 8KB 滚动保留，天然不会混进上一轮的内容。
 */
function diagnose() {
  const tail = runOutput;
  if (/OAuth session expired|未登录或登录已过期|Failed to authenticate/.test(tail)) {
    return { kind: "auth", hint: "Claude 登录过期，在终端执行 claude auth login" };
  }
  if (/claude CLI timeout|大模型不可用/.test(tail)) {
    return { kind: "llm", hint: "大模型没响应，可能是机器中途睡了或在限流" };
  }
  return { kind: "other", hint: `看 logs/daily-${today}.log` };
}

function noteFailure() {
  const st = readNotifyState();
  st.failures = (st.failures ?? 0) + 1;
  const { kind, hint } = diagnose();
  const due =
    st.failures === NOTIFY_AFTER_FAILURES ||
    (st.failures > NOTIFY_AFTER_FAILURES &&
      Date.now() - (st.lastNotifiedAt ?? 0) >= NOTIFY_COOLDOWN_MS);
  if (due) {
    notify("简报没跑起来", `连续失败 ${st.failures} 次。${hint}`);
    st.lastNotifiedAt = Date.now();
    fs.appendFileSync(logFile, `[${now()}] 已弹通知（连续失败 ${st.failures} 次，${kind}）\n`);
  }
  st.lastKind = kind;
  writeNotifyState(st);
}

function noteSuccess() {
  const st = readNotifyState();
  if ((st.failures ?? 0) >= NOTIFY_AFTER_FAILURES) {
    notify("简报恢复了", `此前连续失败 ${st.failures} 次，这一轮已正常产出。`);
  }
  writeNotifyState({ failures: 0, lastNotifiedAt: 0 });
}

// ── 两道闸门 ────────────────────────────────────────────────────
// 定时任务除了每天 08:00 的准点触发，还挂了一个每 30 分钟的 StartInterval
// 作为补跑网（见 scripts/install.mjs）。launchd 会把睡眠期间错过的间隔触发
// 在**机器醒来时立刻**补上，所以合盖一上午、中午掀开盖子几秒内就会跑起来。
//
// 代价是一天要触发约 48 次，绝大多数应该什么都不做。两道闸门：
//
//   闸门一：今天的报告已存在 → 退出。
//     判断依据是 HTML 在不在——daily.ts 在简报为空且零摘要时会拒绝写文件，
//     所以「有 HTML」正好等于「这轮真的成了」，失败的轮次不会挡住补跑。
//
//   闸门二：现在还没到计划时刻 → 退出。
//     少了这道，半夜 0 点掀一下盖子就会生成一份几乎没有当天新闻的简报，
//     而且因为闸门一，早上 8 点那次反而会被挡掉。
//
// 两种跳过都不写日志：一天 47 次「已跳过」会把日志淹掉，而日志是用来查
// 「哪一轮跑了、结果如何」的。要确认今天跑没跑，看 daily_reports/<日期>/ 即可。
const force = process.argv.includes("--force");
const todayHtml = path.join(projectRoot, "daily_reports", today, `${today}.html`);
if (!force && fs.existsSync(todayHtml)) process.exit(0);

const earliestHour = Number(process.env.DAILY_BRIEF_EARLIEST_HOUR ?? 8);
if (!force && Number.isFinite(earliestHour) && new Date().getHours() < earliestHour) {
  process.exit(0);
}

fs.appendFileSync(logFile, `[${now()}] running npm run daily\n`);

// `shell: true` lets us write 'npm' instead of resolving npm.cmd vs npm
// across platforms. The downside (shell injection) is not a concern here
// since we're not passing user-controlled args.
// 用 caffeinate 包住整轮：macOS 定时任务把机器从睡眠唤醒后，若无电源断言
// 会很快回到 DarkWake/Sleep 循环，网络随之中断。2026-08-31 实测：08:03 启动，
// 前 15 个源正常，之后连续 27 个源全部 curl 失败，而同样的地址手动测全部 200。
//   -i 阻止空闲睡眠  -m 阻止磁盘休眠  -s 阻止系统睡眠（**仅接电源时生效**）
//   -u 声明「用户处于活跃状态」
//
// 2026-09-04 补上 -u。那天早上机器用电池深睡眠，08:14 被定时器叫成 DarkWake，
// 任务刚起来机器就睡回去了。-i/-m 只挡空闲睡眠，-s 在电池上根本不生效，
// 三个加起来都拉不住一次 DarkWake。-u 会把 DarkWake 提升成完整唤醒，
// 这是电池供电下唯一可靠的办法。
// 副作用：屏幕会亮（合盖时无影响）。跑完断言自动释放。
const child = spawn("caffeinate", ["-imsu", "npm", "run", "daily"], {
  cwd: projectRoot,
  shell: true,
  stdio: ["ignore", "pipe", "pipe"],
});

const logStream = fs.createWriteStream(logFile, { flags: "a" });
child.stdout.pipe(logStream);
child.stderr.pipe(logStream);

// 本轮输出的滚动缓冲，供 diagnose() 判断失败类型。
// 只留末尾 8KB：失败原因总在最后，而整轮输出有几百 KB，全留没必要。
// 与上面的 pipe 并存——同一个流可以既被 pipe 又被监听。
child.stdout.on("data", (b) => {
  runOutput = (runOutput + b.toString("utf8")).slice(-RUN_OUTPUT_KEEP);
});
child.stderr.on("data", (b) => {
  runOutput = (runOutput + b.toString("utf8")).slice(-RUN_OUTPUT_KEEP);
});

child.on("close", (code) => {
  if (code === 0) {
    fs.appendFileSync(logFile, `\n[${now()}] OK\n`);
    noteSuccess();

    // Deploy to remote host (no-op if DEPLOY_HOST not set in .env.local).
    // Runs synchronously so the log captures the outcome, but a failure
    // here is non-fatal — daily.html is on disk, the user can rerun
    // `npm run deploy` later.
    fs.appendFileSync(logFile, `[${now()}] deploying…\n`);
    const deployResult = spawnSyncShim("node", ["scripts/deploy.mjs"], {
      cwd: projectRoot,
    });
    if (deployResult.status === 0) {
      fs.appendFileSync(logFile, `[${now()}] deploy OK\n`);
    } else {
      fs.appendFileSync(
        logFile,
        `[${now()}] deploy FAILED (exit ${deployResult.status}) — non-fatal, run \`npm run deploy\` to retry\n`,
      );
    }

    // Detached so we don't block on Chrome's lifetime. Errors here are
    // cosmetic — the report exists on disk regardless.
    // 发布到 GitHub Pages。没配远程仓库时只生成 docs/ 不推送，
    // 所以本地部署阶段加着也无害。
    spawnSyncShim("node", ["scripts/publish.mjs"], { cwd: projectRoot });

    const opener = spawn("npm", ["run", "open"], {
      cwd: projectRoot,
      shell: true,
      detached: true,
      stdio: "ignore",
    });
    opener.unref();
    process.exit(0);
  } else {
    fs.appendFileSync(logFile, `\n[${now()}] FAILED: npm run daily exited ${code}\n`);
    noteFailure();
    process.exit(1);
  }
});

child.on("error", (err) => {
  fs.appendFileSync(logFile, `\n[${now()}] FAILED to spawn: ${err.message}\n`);
  noteFailure();
  process.exit(1);
});
