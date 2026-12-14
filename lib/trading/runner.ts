import { analyzeTicker, type TickerAnalysis } from "./signals";
import { WATCHLIST } from "./watchlist";
import { fetchTickerData } from "./tencent";
import { fetchFxQuotes, fxToRawData, isFxSymbol } from "./sina-fx";

/**
 * Fetch + analyze the entire watchlist in parallel. Failures are
 * non-fatal — the affected ticker is silently dropped from the output.
 *
 * Order in the returned array follows WATCHLIST so the renderer can
 * group by AssetGroup without further sorting.
 */
/** 两次请求之间的间隔，毫秒 */
const REQUEST_GAP_MS = 900;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function analyzeWatchlist(): Promise<TickerAnalysis[]> {
  // 串行 + 间隔，不再 Promise.all 并发打。
  //
  // 2026-12-11 实测：几秒内向腾讯行情接口打 35 个请求会被 WAF 拦下，返回
  // 一段跳转 HTML 而不是 JSON，封禁持续数十分钟。盯盘表有 36 个标的，
  // 并发打必中。
  //
  // 2026-12-14 把间隔从 350ms 调到 900ms。那天整轮跑完（36 个请求、约 13 秒）
  // 本身没被拦，但跑完两三分钟后我另外打了 4 个请求就触发了封禁——说明限流
  // 窗口比单轮耗时长得多，36 个请求已经贴着上限吃掉了大部分预算。只要当天
  // 还有任何额外操作（手动重跑、regen-trading、调试），就会把行情数据打掉。
  // 900ms 让整轮摊到约 32 秒，相对整轮 20 多分钟仍然可以忽略。
  // 汇率走新浪，一个请求拿齐三条——腾讯那个接口不支持外汇代码（12-14 实测
  // 三条全军覆没）。放在循环外先取，避免在串行节流里白等三轮。
  const fxSymbols = WATCHLIST.filter((d) => isFxSymbol(d.symbol)).map(
    (d) => d.symbol,
  );
  const fxQuotes = await fetchFxQuotes(fxSymbols);

  const out: TickerAnalysis[] = [];
  let failed = 0;
  for (const def of WATCHLIST) {
    // 汇率已经在上面批量取过，不走腾讯也不占节流间隔
    if (isFxSymbol(def.symbol)) {
      const q = fxQuotes.get(def.symbol);
      if (q) {
        out.push(analyzeTicker(def, fxToRawData(q)));
      } else {
        console.warn(`[trading] ${def.symbol}（${def.displayName}）无数据`);
        failed++;
      }
      continue;
    }
    try {
      const raw = await fetchTickerData(def.symbol);
      if (!raw) {
        console.warn(`[trading] ${def.symbol}（${def.displayName}）无数据`);
        failed++;
      } else {
        out.push(analyzeTicker(def, raw));
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.warn(`[trading] ${def.symbol}（${def.displayName}）失败：${msg}`);
      failed++;
    }
    await sleep(REQUEST_GAP_MS);
  }
  console.log(
    `[trading] 盯盘表完成：${out.length}/${WATCHLIST.length} 个标的取到数据` +
      (failed > 0 ? `，${failed} 个失败` : ""),
  );
  return out;
}
