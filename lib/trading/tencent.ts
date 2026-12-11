/**
 * 腾讯行情日线接口。
 *
 * ── 为什么换掉 Yahoo ────────────────────────────────────────────
 * 2026-12-11 实测 query2.finance.yahoo.com 对我们持续返回 429，三个代码全挂，
 * 不是偶发——数据指标板块等于在靠运气跑（12/10 碰巧拿到，12/11 就没有）。
 * 另外 Yahoo 的 A 股数据本来就常缺：科创 50 的 sma/rsi 长期是 null，因为
 * 历史条数不够。而用户要把 A 股提到主位，这条不能忍。
 *
 * 腾讯这个接口一次返回日线 OHLC，A股/港股/美股/指数都覆盖，A 股尤其完整。
 *
 * ── 返回结构 ────────────────────────────────────────────────────
 *   data[code].qfqday（前复权）或 .day，每行：
 *     [日期, 开, 收, 高, 低, 量]            ← 注意顺序，收在第 2 位不是第 4 位
 *   个别行末尾还会多一个分红送配的对象，解析时要容忍。
 *
 * ── 速率限制 ────────────────────────────────────────────────────
 * 2026-12-11 实测：几秒内打 35 个请求会被腾讯 WAF 拦截（返回一段跳转 HTML
 * 而不是 JSON），且封禁会持续一段时间。所以调用方必须串行加间隔，见
 * runner.ts 里的节流说明。
 */
import type { OHLC, TickerRawData } from "./yahoo";

const BASE = "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get";

/** 要多少根日线。200 根才够算 sma200，再多留一些算 52 周高低点 */
const BARS = 260;

const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
};

/** 代码前缀决定计价货币与交易所 */
function marketOf(code: string): { currency: string; exchangeName: string } {
  if (code.startsWith("sh")) return { currency: "CNY", exchangeName: "SSE" };
  if (code.startsWith("sz")) return { currency: "CNY", exchangeName: "SZSE" };
  if (code.startsWith("hk")) return { currency: "HKD", exchangeName: "HKEX" };
  return { currency: "USD", exchangeName: "US" };
}

interface KlinePayload {
  data?: Record<string, { day?: unknown[][]; qfqday?: unknown[][] }>;
}

export async function fetchTickerData(
  code: string,
): Promise<TickerRawData | null> {
  const url = `${BASE}?param=${encodeURIComponent(code)},day,,,${BARS},qfq`;
  const res = await fetch(url, { headers: HEADERS });
  const text = await res.text();

  // WAF 拦截时返回 501 + 一段 HTML 跳转页。必须单独认出来并抛错，不能当成
  // 「这个代码没数据」静默返回 null——否则限流期间 36 个标的全写「无数据」，
  // 看日志的人完全不知道真实原因。2026-12-11 第一版就犯了这个错。
  const looksBlocked = !text.trimStart().startsWith("{");
  if (looksBlocked) {
    throw new Error(
      `腾讯行情接口被限流（HTTP ${res.status}，返回的不是 JSON）。` +
        `请求过密会触发腾讯 WAF，封禁持续数十分钟；见 runner.ts 的节流说明。`,
    );
  }
  if (!res.ok) {
    throw new Error(`腾讯行情接口 HTTP ${res.status}`);
  }

  const payload = JSON.parse(text) as KlinePayload;
  const node = payload.data?.[code];
  if (!node) return null;
  const rows = node.qfqday ?? node.day ?? [];
  if (rows.length === 0) return null;

  const candles: OHLC[] = [];
  for (const r of rows) {
    // [日期, 开, 收, 高, 低, 量]
    const [d, o, c, h, l, v] = r as [string, string, string, string, string, string];
    const open = Number(o);
    const close = Number(c);
    const high = Number(h);
    const low = Number(l);
    if (![open, close, high, low].every(Number.isFinite)) continue;
    const date = new Date(`${d}T00:00:00+08:00`);
    if (Number.isNaN(date.getTime())) continue;
    candles.push({ date, open, high, low, close, volume: Number(v) || 0 });
  }
  if (candles.length === 0) return null;

  const { currency, exchangeName } = marketOf(code);
  const closes = candles.map((c) => c.close);
  return {
    symbol: code,
    currency,
    exchangeName,
    regularMarketPrice: closes[closes.length - 1],
    fiftyTwoWeekHigh: Math.max(...candles.map((c) => c.high)),
    fiftyTwoWeekLow: Math.min(...candles.map((c) => c.low)),
    candles,
  };
}
