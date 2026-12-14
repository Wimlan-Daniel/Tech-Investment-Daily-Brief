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
 * 2026-12-14 之前 36 条全压在腾讯上，当天 WAF 封了一整天，整个板块瘫掉，
 * 手动重跑也救不回来。单源就是单点故障。
 *
 *   A 股指数（6 条）→ 新浪主、腾讯备
 *     指数不除权，实测两边 260 根收盘价分毫不差，换源零风险。
 *     新浪这条路还支持 datalen，响应几十 KB，比腾讯轻。
 *   其余（A 股个股、港股、美股）→ 腾讯主、新浪备
 *   汇率（3 条）→ 新浪 hq 接口，一个请求拿齐，走单独的 sina-fx.ts
 *
 * ── 为什么个股不跟着走新浪 ──────────────────────────────────────
 * 一开始把 17 条 A 股全切到新浪，为的是多卸载腾讯的请求量。实测否掉了：
 * 新浪不复权，腾讯是前复权，个股序列里的除权缺口只有腾讯填上了——
 *   sh688256  新浪 2026-05-08 -36.7%，腾讯无
 *   sz300502  新浪 2026-06-11 -31.9%，腾讯无
 * 科创板跌停是 20%，-36.7% 物理上不可能是真跌，就是没复权。这种缺口会把
 * sma200 和 52 周高低点算歪。用户留着技术面是为了学东西，不能喂错数。
 * （两边都有的 ±15~20% 是真的涨跌停，20.0% 正好顶着创业板限价，已核对。）
 *
 * 所以只把"换源零代价"的指数挪走。腾讯请求数 33 → 27，减得不多，但真正
 * 的收益在兜底：腾讯再被封时，A 股个股和美股会退到新浪，技术面略有偏差
 * 但有数；只有港股 6 条还是空白——新浪的 HK_MinKService 一律报
 * "Service not valid"，没找到可用路径，见 sina-kline.ts 顶部。
 */
const SINA_PRIMARY = new Set([
  "sh000001",
  "sz399001",
  "sh000300",
  "sz399006",
  "sh000688",
  "sh000905",
]);

function primarySourceOf(code: string): Source {
  return SINA_PRIMARY.has(code) ? "sina" : "tencent";
}

/**
 * 砍掉拆股/除权断点之前的所有日线。
 *
 * 2026-12-14 发现 usSOXX.OQ 在 2026-11-05 单日 -70.7%，腾讯和新浪都这样——
 * 两家都没给这只 ETF 复权。后果是现价 133.75 而 sma200 算出 450.4，52 周
 * 高低点同样废掉，K 线图上一道断崖。
 *
 * 单日超过 50% 的跌幅不可能是真实行情：A 股跌停 20%，美股再惨的财报也到不了
 * 这个量级，只有拆股和除权会这样。所以在断点处截断，宁可条数不够让 sma200
 * 返回 null，也不输出一个错的数字——跟项目里「找不到就不输出，不编造」一致。
 *
 * 阈值定在 50% 而不是 35%：个股真有可能单日 -40%（暴雷财报），不能误伤。
 */
const SPLIT_JUMP = 0.5;

export function dropPreSplitBars(
  raw: TickerRawData,
  displayName: string,
): TickerRawData {
  const cs = raw.candles;
  let cut = 0;
  for (let i = 1; i < cs.length; i++) {
    const prev = cs[i - 1].close;
    if (!(prev > 0)) continue;
    if (Math.abs(cs[i].close / prev - 1) > SPLIT_JUMP) cut = i; // 取最近的一处
  }
  if (cut === 0) return raw;

  const kept = cs.slice(cut);
  const when = cs[cut].date.toLocaleDateString("sv-SE");
  console.warn(
    `[trading] ${raw.symbol}（${displayName}）${when} 单日跳变超过 ` +
      `${SPLIT_JUMP * 100}%，判定为拆股/除权且数据源未复权；` +
      `已丢弃该日之前的 ${cut} 根日线，只留 ${kept.length} 根`,
  );
  return {
    ...raw,
    regularMarketPrice: kept[kept.length - 1].close,
    fiftyTwoWeekHigh: Math.max(...kept.map((c) => c.high)),
    fiftyTwoWeekLow: Math.min(...kept.map((c) => c.low)),
    candles: kept,
  };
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
      if (raw) out.push(analyzeTicker(def, dropPreSplitBars(raw, def.displayName)));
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
