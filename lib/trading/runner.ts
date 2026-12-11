import { analyzeTicker, type TickerAnalysis } from "./signals";
import { WATCHLIST } from "./watchlist";
import { fetchTickerData } from "./tencent";

/**
 * Fetch + analyze the entire watchlist in parallel. Failures are
 * non-fatal — the affected ticker is silently dropped from the output.
 *
 * Order in the returned array follows WATCHLIST so the renderer can
 * group by AssetGroup without further sorting.
 */
/** 两次请求之间的间隔，毫秒 */
const REQUEST_GAP_MS = 350;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function analyzeWatchlist(): Promise<TickerAnalysis[]> {
  // 串行 + 间隔，不再 Promise.all 并发打。
  //
  // 2026-12-11 实测：几秒内向腾讯行情接口打 35 个请求会被 WAF 拦下，返回
  // 一段跳转 HTML 而不是 JSON，而且封禁持续数十分钟。盯盘表现在有 36 个
  // 标的，并发打必中。350ms 的间隔让整轮摊到约 13 秒——相对整轮 20 分钟
  // 可以忽略，换来的是不被封。
  const out: TickerAnalysis[] = [];
  let failed = 0;
  for (const def of WATCHLIST) {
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
