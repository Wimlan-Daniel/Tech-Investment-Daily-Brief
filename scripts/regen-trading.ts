import "./_env";

import fs from "node:fs";
import path from "node:path";

import type { ArticleInput, DailyReport, TradingSection } from "../lib/ai/pipeline";
import { generateTradingCommentary } from "../lib/ai/trading-commentary";
import { validateBackendCredentials } from "../lib/ai/llm";
import { fetchCryptoFearGreed } from "../lib/trading/fear-greed";
import { fetchCryptoGlobal } from "../lib/trading/coingecko";
import { analyzeWatchlist } from "../lib/trading/runner";
import { WATCHLIST } from "../lib/trading/watchlist";
import { todayKey } from "../lib/utils";

const OUTPUT_DIR = "daily_reports";

/**
 * 从当天的边车文件读回资讯，供异动归因使用。
 *
 * 2026-12-14 之前这个脚本不读新闻，直接把 tickers 丢给模型——结果 drivers
 * 永远是空的，和 daily.ts 跑出来的不等价。而归因（「这家公司最近因为什么事
 * 股价在动」）正是用户最看重的一栏，regen 一次就把它清掉了。
 *
 * 口径与 scripts/daily.ts 保持一致：四个内容板块、按时间倒序取 150 条。
 * 两边不一致的话，regen 出来的归因质量会和日跑的对不上。
 */
function loadNewsHeadlines(
  date: string,
): { title: string; summary?: string }[] {
  const file = path.join(OUTPUT_DIR, date, `${date}-articles.json`);
  if (!fs.existsSync(file)) {
    console.warn(
      `[regen-trading] 找不到 ${file}，本次没有新闻素材，drivers 会是空的`,
    );
    return [];
  }
  const data = JSON.parse(fs.readFileSync(file, "utf8")) as {
    articles: Array<
      Omit<ArticleInput, "publishedAt"> & { publishedAt?: string }
    >;
  };
  return data.articles
    .filter(
      (a) =>
        a.category === "tech-business" ||
        a.category === "capital-markets" ||
        a.category === "china-vc" ||
        a.category === "global-business",
    )
    .sort(
      (a, b) =>
        new Date(b.publishedAt ?? 0).getTime() -
        new Date(a.publishedAt ?? 0).getTime(),
    )
    .slice(0, 150)
    .map((a) => ({
      title: a.title,
      summary: (a.summary ?? a.excerpt ?? "").slice(0, 120) || undefined,
    }));
}

/**
 * Re-run ONLY the trading section (Yahoo + F&G + CoinGecko + Sonnet
 * commentary) and patch the result into the existing <date>.json.
 *
 * Use this when the main digest is fine but trading commentary failed
 * to parse / produced empty fields, so you don't have to spend the
 * full daily run (~5min, 5 LLM calls) again.
 *
 * Usage:
 *   npm run regen-trading
 *   npm run regen-trading -- 2026-05-15
 *
 * Follow up with `npm run render` to refresh the HTML.
 */
async function main() {
  validateBackendCredentials();

  const date = process.argv[2] || todayKey();
  const base = path.join(OUTPUT_DIR, date, date);
  const jsonPath = `${base}.json`;
  if (!fs.existsSync(jsonPath)) {
    throw new Error(`Report JSON not found: ${jsonPath}`);
  }
  const report = JSON.parse(fs.readFileSync(jsonPath, "utf8")) as DailyReport;

  console.log(`[regen-trading] fetching tickers + crypto context…`);
  const t0 = Date.now();
  const [tickers, fg, cg] = await Promise.all([
    analyzeWatchlist(),
    fetchCryptoFearGreed(),
    fetchCryptoGlobal(),
  ]);
  console.log(
    `[regen-trading] data ready in ${((Date.now() - t0) / 1000).toFixed(1)}s — ${tickers.length} tickers` +
      (fg ? `, F&G ${fg.value}` : ", F&G ✗") +
      (cg ? `, BTC dom ${cg.btcDominance.toFixed(1)}%` : ", CG ✗"),
  );

  console.log(`[regen-trading] calling Sonnet commentary…`);
  const t1 = Date.now();
  const newsHeadlines = loadNewsHeadlines(date);
  console.log(
    `[regen-trading] 归因素材 ${newsHeadlines.length} 条`,
  );
  const commentary = await generateTradingCommentary({
    tickers,
    cryptoFearGreed: fg ?? undefined,
    cryptoGlobal: cg ?? undefined,
    newsHeadlines,
  });
  console.log(
    `[regen-trading] commentary ready in ${((Date.now() - t1) / 1000).toFixed(1)}s` +
      ` (overview ${commentary.market_overview.length} 字, ${commentary.watchlist.length} picks, ${commentary.drivers?.length ?? 0} 条归因)`,
  );

  // ── 写入前的两道闸门 ────────────────────────────────────────────
  //
  // 2026-12-14 实测教训：那天 regen 的三次点评调用全部超时、抓取又被腾讯
  // 限流，脚本照样把「0 字总览 / 0 条点评 / 0 条归因 / 3 个标的」写进了
  // 报告，把上午跑成功的那版整个覆盖掉。失败的重跑**绝不能**比不跑更糟。
  //
  // 判定标准对齐 daily.ts 的做法：拿不到实质内容就保留原样、非零退出，
  // 让调用方知道这次没成。
  const old = report.trading;
  if (!commentary.market_overview?.trim()) {
    throw new Error(
      "点评为空（多半是调用超时），原报告保持不动。等后端缓过来再重试。",
    );
  }
  // 标的数量塌方通常意味着行情源被限流。少几个可以接受（个别代码偶尔没数据），
  // 掉到一半以下就不是「少几个」，是这一轮根本没抓到。
  const floor = Math.ceil(WATCHLIST.length / 2);
  if (tickers.length < floor && (old?.tickers?.length ?? 0) > tickers.length) {
    throw new Error(
      `只取到 ${tickers.length}/${WATCHLIST.length} 个标的（低于 ${floor} 的下限），` +
        `多半是行情源被限流。原报告保持不动（原有 ${old?.tickers?.length} 个标的）。`,
    );
  }

  const trading: TradingSection = {
    ...commentary,
    tickers,
    crypto_fear_greed: fg ?? undefined,
    crypto_global: cg ?? undefined,
    generated_at: new Date().toISOString(),
  };
  report.trading = trading;
  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2), "utf8");
  console.log(`[regen-trading] patched ${jsonPath}`);
  console.log(`[regen-trading] now run \`npm run render\` to refresh HTML.`);
}

main().catch((e) => {
  console.error("[regen-trading] FAILED:", e instanceof Error ? e.message : e);
  process.exit(1);
});
