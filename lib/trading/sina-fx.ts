/**
 * 新浪财经汇率。
 *
 * ── 为什么汇率单独走一个源 ──────────────────────────────────────
 * 2026-12-14 实测腾讯那个日线接口不支持外汇代码，USDCNY / JPYCNY / SGDCNY
 * 三条全部取不到数据。汇率本来也不配 K 线（用户只要求指数配图），所以不需要
 * 历史日线，拿到当前价和涨跌幅就够——新浪这个接口正好只给这些。
 *
 * ── 一次请求拿齐 ────────────────────────────────────────────────
 * list= 支持逗号分隔多个代码，三条汇率一个请求搞定。这点很重要：腾讯那边
 * 已经被限流教育过一次，能少打就少打。
 *
 * ── 返回格式 ────────────────────────────────────────────────────
 *   var hq_str_fx_susdcny="09:46:02,6.6794,6.6796,6.6829,31.0,6.6817,
 *                          6.6820,6.6789,6.6797,在岸人民币,-0.0479,...";
 *   下标 1=昨收  8=当前价  10=涨跌幅(%)  9=名称
 * 编码是 GBK，必须显式解码，否则中文名是乱码。
 * 必须带 Referer，否则新浪返回 403。
 */
import type { TickerRawData } from "./yahoo";

const BASE = "https://hq.sinajs.cn/list=";

const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  // 新浪校验来路，缺了直接 403
  Referer: "https://finance.sina.com.cn",
};

/** 盯盘表里的代码 → 新浪代码 */
const SINA_CODE: Record<string, string> = {
  USDCNY: "fx_susdcny",
  JPYCNY: "fx_sjpycny",
  SGDCNY: "fx_ssgdcny",
};

export function isFxSymbol(symbol: string): boolean {
  return symbol in SINA_CODE;
}

export interface FxQuote {
  symbol: string;
  price: number;
  /** 日涨跌幅，百分数 */
  pct1Day: number;
}

/**
 * 一次取回全部汇率。取不到的条目直接不出现在返回的 Map 里，调用方按缺失处理。
 * 整个请求失败时返回空 Map 而不是抛错——汇率是辅助信息，不该拖垮整轮行情。
 */
export async function fetchFxQuotes(
  symbols: string[],
): Promise<Map<string, FxQuote>> {
  const out = new Map<string, FxQuote>();
  const codes = symbols.filter(isFxSymbol).map((s) => SINA_CODE[s]);
  if (codes.length === 0) return out;

  let text: string;
  try {
    const res = await fetch(BASE + codes.join(","), { headers: HEADERS });
    if (!res.ok) {
      console.warn(`[trading] 新浪汇率接口 HTTP ${res.status}`);
      return out;
    }
    // GBK，用 TextDecoder 显式解码，否则中文名乱码
    const buf = await res.arrayBuffer();
    text = new TextDecoder("gbk").decode(buf);
  } catch (e) {
    console.warn(
      `[trading] 新浪汇率接口失败：${e instanceof Error ? e.message : String(e)}`,
    );
    return out;
  }

  const bySinaCode = new Map(
    Object.entries(SINA_CODE).map(([k, v]) => [v, k]),
  );
  for (const line of text.split("\n")) {
    const m = line.match(/hq_str_(\w+)="([^"]*)"/);
    if (!m) continue;
    const symbol = bySinaCode.get(m[1]);
    if (!symbol) continue;
    const f = m[2].split(",");
    const price = Number(f[8]);
    const pct = Number(f[10]);
    // 新浪偶尔返回空串或全 0，那种当作没拿到，不要写进页面
    if (!Number.isFinite(price) || price === 0) continue;
    out.set(symbol, {
      symbol,
      price,
      pct1Day: Number.isFinite(pct) ? pct : 0,
    });
  }
  return out;
}

/**
 * 包装成 TickerRawData，好让汇率走和其他标的一样的分析与渲染路径。
 *
 * 只有两根"日线"：昨收与今收。这是刻意的——signals.ts 算均线和 RSI 需要
 * 几十根历史数据，拿不到就返回 null，页面上那几项显示为空，而汇率本来也
 * 不需要技术指标。给两根是为了让 pct1Day 算得出来。
 */
export function fxToRawData(q: FxQuote): TickerRawData {
  const prev = q.pct1Day !== 0 ? q.price / (1 + q.pct1Day / 100) : q.price;
  const today = new Date();
  const yesterday = new Date(today.getTime() - 86_400_000);
  return {
    symbol: q.symbol,
    currency: "CNY",
    exchangeName: "SINA",
    regularMarketPrice: q.price,
    fiftyTwoWeekHigh: Math.max(prev, q.price),
    fiftyTwoWeekLow: Math.min(prev, q.price),
    candles: [
      { date: yesterday, open: prev, high: prev, low: prev, close: prev, volume: 0 },
      { date: today, open: prev, high: q.price, low: q.price, close: q.price, volume: 0 },
    ],
  };
}
