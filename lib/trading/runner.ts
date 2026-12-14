import { analyzeTicker, type TickerAnalysis } from "./signals";
import { WATCHLIST } from "./watchlist";
import type { TickerRawData } from "./yahoo";
import { fetchTickerData as fetchFromTencent } from "./tencent";
import { fetchTickerData as fetchFromSina, sinaSupports } from "./sina-kline";
import { fetchFxQuotes, fxToRawData, isFxSymbol } from "./sina-fx";

/** 两次请求之间的间隔，毫秒 */
const REQUEST_GAP_MS = 900;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Source = "sina" | "tencent";

/**
 * 每个标的的主源。另一家做兜底。
 *
 * 2026-12-14 之前 36 个标的全压在腾讯上，当天 WAF 封了一整天，整个板块瘫掉。
 * 改成按市场分流有两个好处：腾讯的请求数从 33 砍到 16，本身就离限流阈值远了；
 * 而且任何一家挂掉都还有另一家接。
 *
 *   A 股 + A 股指数（17 条）→ 新浪主、腾讯备
 *     新浪这条路支持 datalen，响应几十 KB，比腾讯还轻。
 *   美股 + 美股指数（12 条）→ 腾讯主、新浪备
 *     新浪美股接口不认 datalen，单个响应约 945KB（AAPL 回到 1984 年），
 *     常态用它太浪费，只在腾讯失败时顶上。
 *   港股（6 条）→ 只有腾讯
 *     新浪的 HK_MinKService 一律报 "Service not valid"，没找到可用路径。
 *     这 6 条目前没有兜底，腾讯挂就是空，见 sina-kline.ts 顶部说明。
 *   汇率（3 条）→ 新浪 hq 接口，一个请求拿齐，走单独的 sina-fx.ts
 */
function primarySourceOf(code: string): Source {
  if (code.startsWith("sh") || code.startsWith("sz")) return "sina";
  return "tencent";
}

const FETCHERS: Record<
  Source,
  (code: string) => Promise<TickerRawData | null>
> = {
  sina: fetchFromSina,
  tencent: fetchFromTencent,
};

/**
 * 主源取不到就换另一家。
 *
 * 只有「抛错」才换源（限流、HTTP 错、返回格式不对）。返回 null 表示这家
 * 明确说没这个代码，换一家多半也没有，但代价很低，所以也试一次。
 */
async function fetchWithFallback(
  code: string,
  displayName: string,
): Promise<TickerRawData | null> {
  const primary = primarySourceOf(code);
  const backup: Source = primary === "sina" ? "tencent" : "sina";

  let primaryErr = "";
  try {
    const raw = await FETCHERS[primary](code);
    if (raw) return raw;
    primaryErr = "无数据";
  } catch (e) {
    primaryErr = e instanceof Error ? e.message : String(e);
  }

  // 港股没有第二家，不用白等一个间隔
  if (backup === "sina" && !sinaSupports(code)) {
    throw new Error(`${primary} 失败（${primaryErr}），且该代码无备用源`);
  }

  console.warn(
    `[trading] ${code}（${displayName}）${primary} 失败：${primaryErr}，改用 ${backup}`,
  );
  await sleep(REQUEST_GAP_MS);
  try {
    const raw = await FETCHERS[backup](code);
    if (raw) {
      console.log(`[trading] ${code}（${displayName}）已由 ${backup} 补上`);
      return raw;
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(`${primary} 失败（${primaryErr}），${backup} 也失败（${msg}）`);
  }
  throw new Error(`${primary} 失败（${primaryErr}），${backup} 也没有数据`);
}

/**
 * 抓取并分析整张盯盘表。单个标的失败不影响其余——调用方（daily.ts /
 * regen-trading.ts）按返回条数自己决定要不要写盘。
 *
 * 返回顺序跟 WATCHLIST 一致，渲染层直接按 AssetGroup 分组即可。
 */
export async function analyzeWatchlist(): Promise<TickerAnalysis[]> {
  // 串行 + 间隔，不并发打。
  //
  // 2026-12-11 实测：几秒内向腾讯打 35 个请求会被 WAF 拦下，返回一段跳转
  // HTML 而不是 JSON，封禁持续数十分钟。
  //
  // 2026-12-14 把间隔从 350ms 调到 900ms。那天整轮跑完（36 个请求、约 13 秒）
  // 本身没被拦，但跑完两三分钟后另外打了 4 个请求就触发封禁——说明限流窗口
  // 比单轮耗时长得多。同一天又因为单源把整个板块跑空，于是加了上面的分流。
  //
  // 汇率走新浪，一个请求拿齐三条——腾讯那个接口不支持外汇代码（12-14 实测
  // 三条全军覆没）。放在循环外先取，避免在串行节流里白等三轮。
  const fxSymbols = WATCHLIST.filter((d) => isFxSymbol(d.symbol)).map(
    (d) => d.symbol,
  );
  const fxQuotes = await fetchFxQuotes(fxSymbols);

  const out: TickerAnalysis[] = [];
  let failed = 0;
  for (const def of WATCHLIST) {
    // 汇率已经在上面批量取过，不占节流间隔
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
      const raw = await fetchWithFallback(def.symbol, def.displayName);
      if (raw) out.push(analyzeTicker(def, raw));
      else {
        console.warn(`[trading] ${def.symbol}（${def.displayName}）无数据`);
        failed++;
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
