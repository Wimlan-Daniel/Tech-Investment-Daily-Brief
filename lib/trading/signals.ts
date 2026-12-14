import {
  detectRecentCross,
  ema,
  last,
  macd as macdFn,
  rsi as rsiFn,
  sma,
} from "./indicators";
import type { OHLC, TickerRawData } from "./yahoo";
import { getDisplayName, type TickerDef } from "./watchlist";
import { REPORT_LOCALE } from "../sources/registry";

export type SignalType =
  | "golden-cross" // SMA50 crosses above SMA200 — bullish trend confirmation
  | "death-cross" // SMA50 crosses below SMA200 — bearish trend confirmation
  | "macd-bull-cross" // MACD crosses above signal — momentum turning up
  | "macd-bear-cross" // MACD crosses below signal — momentum turning down
  | "rsi-overbought" // RSI > 70
  | "rsi-oversold" // RSI < 30
  | "near-52w-high" // within 3% of 52-week high
  | "near-52w-low" // within 3% of 52-week low
  | "above-sma50-sma200" // price > both SMAs, classic uptrend
  | "below-sma50-sma200"; // price < both SMAs, classic downtrend

export interface Signal {
  type: SignalType;
  label: string; // human-friendly Chinese
  daysAgo?: number; // for cross signals
}

export interface TickerAnalysis {
  symbol: string;
  displayName: string;
  group: string;
  currency: string;
  exchangeName: string;
  currentPrice: number;
  pct1Day: number;
  pct5Day: number;
  /**
   * 距 52 周高点的百分比，负数表示在高点下方（-2.3 = 低于高点 2.3%）。
   * 日线不足一年时为 null——此时算出来的根本不是"52 周"，见下方 MIN_52W_BARS。
   */
  pct52WeekHigh: number | null;
  /** 距 52 周低点的百分比，正数表示在低点上方。不足一年时为 null */
  pct52WeekLow: number | null;
  sma20: number | null;
  sma50: number | null;
  sma200: number | null;
  rsi14: number | null;
  macd: number | null;
  macdSignal: number | null;
  macdHistogram: number | null;
  trend: "bullish" | "bearish" | "neutral";
  rsiState: "overbought" | "oversold" | "normal";
  signals: Signal[];
  /** 指数报点、个股报货币，渲染层据此决定加不加 ¥/$/HK$ */
  kind: "index" | "stock" | "fx";
  /** 跟踪 ETF 代替指数本体时的说明，原样透传到页面 */
  note?: string;
  /**
   * 近 3 个月日线，供页面画 K 线图。只有 TickerDef.chart 为真时才带上——
   * 全量标的都存一份会让边车 JSON 大出一截，而个股按用户要求不配图。
   *
   * ⚠ 注意时区：date 序列化进边车 JSON 后是 UTC。A 股一根 12-11 的日线
   * 存下来是 "2026-12-10T16:00:00.000Z"，直接截前 10 位会以为数据过期一天。
   * 2026-12-14 我自己就这么误判过一次。要看交易日请转成北京时间再取日期；
   * 页面渲染用的是本地时间，显示正确。
   */
  chartCandles?: OHLC[];
}

/**
 * 信号的展示文案。读者不熟悉二级市场术语（原话："死叉、金叉、多头排列这类
 * 表述我看不懂"），所以先说人话，术语放括号里给懂的人对照。
 */
const SIGNAL_LABELS: Record<SignalType, string> = {
  "golden-cross": "中期走势转强（金叉）",
  "death-cross": "中期走势转弱（死叉）",
  "macd-bull-cross": "短期动能转强",
  "macd-bear-cross": "短期动能转弱",
  "rsi-overbought": "短期涨得偏快，注意回调",
  "rsi-oversold": "短期跌得偏多，可能反弹",
  "near-52w-high": "接近一年最高",
  "near-52w-low": "接近一年最低",
  "above-sma50-sma200": "站在中长期均价上方，走势偏强",
  "below-sma50-sma200": "跌破中长期均价，走势偏弱",
};

/** K 线图取多少根日线。62 个交易日约等于 3 个自然月 */
const CHART_BARS = 62;

/** 要有这么多根日线，"52 周高低点"才名副其实（一年约 250 个交易日，留点余量） */
const MIN_52W_BARS = 200;

export function analyzeTicker(
  def: TickerDef,
  raw: TickerRawData,
): TickerAnalysis {
  const closes = raw.candles.map((c) => c.close);
  const n = closes.length;

  const currentPrice = raw.regularMarketPrice;
  const prev1 = closes[n - 2];
  const prev5 = closes[n - 6];
  const pct1Day = prev1 ? ((currentPrice - prev1) / prev1) * 100 : 0;
  const pct5Day = prev5 ? ((currentPrice - prev5) / prev5) * 100 : 0;
  // 条数不够一年就不叫"52 周"。两种情况会不够：数据源本来就缺历史，
  // 以及 runner.ts 的 dropPreSplitBars 砍掉了拆股前的日线（usSOXX.OQ 实测只
  // 剩 26 根）。拿 26 天的高点标成"52 周高点"是在编数字，宁可显示「—」。
  const hasYear = n >= MIN_52W_BARS;
  const pct52WeekHigh =
    hasYear && raw.fiftyTwoWeekHigh > 0
      ? ((currentPrice - raw.fiftyTwoWeekHigh) / raw.fiftyTwoWeekHigh) * 100
      : null;
  const pct52WeekLow =
    hasYear && raw.fiftyTwoWeekLow > 0
      ? ((currentPrice - raw.fiftyTwoWeekLow) / raw.fiftyTwoWeekLow) * 100
      : null;

  const sma20arr = sma(closes, 20);
  const sma50arr = sma(closes, 50);
  const sma200arr = sma(closes, 200);
  const rsiArr = rsiFn(closes, 14);
  const m = macdFn(closes);

  const sma20Val = last(sma20arr) ?? null;
  const sma50Val = last(sma50arr) ?? null;
  const sma200Val = last(sma200arr) ?? null;
  const rsi14 = last(rsiArr) ?? null;
  const macdVal = last(m.macd) ?? null;
  const macdSignal = last(m.signal) ?? null;
  const macdHistogram = last(m.histogram) ?? null;

  const trend: TickerAnalysis["trend"] =
    sma50Val && sma200Val
      ? currentPrice > sma50Val && sma50Val > sma200Val
        ? "bullish"
        : currentPrice < sma50Val && sma50Val < sma200Val
          ? "bearish"
          : "neutral"
      : "neutral";

  const rsiState: TickerAnalysis["rsiState"] =
    rsi14 != null
      ? rsi14 > 70
        ? "overbought"
        : rsi14 < 30
          ? "oversold"
          : "normal"
      : "normal";

  const signals: Signal[] = [];

  // SMA50 / SMA200 cross (golden / death)
  if (sma50arr.length && sma200arr.length) {
    const aligned50 = sma50arr.slice(sma50arr.length - sma200arr.length);
    const cross = detectRecentCross(aligned50, sma200arr, 10);
    if (cross) {
      signals.push({
        type: cross.direction === "up" ? "golden-cross" : "death-cross",
        label: SIGNAL_LABELS[
          cross.direction === "up" ? "golden-cross" : "death-cross"
        ],
        daysAgo: cross.daysAgo,
      });
    }
  }

  // MACD cross
  if (m.macd.length && m.signal.length) {
    const alignedMacd = m.macd.slice(m.macd.length - m.signal.length);
    const cross = detectRecentCross(alignedMacd, m.signal, 5);
    if (cross) {
      signals.push({
        type: cross.direction === "up" ? "macd-bull-cross" : "macd-bear-cross",
        label: SIGNAL_LABELS[
          cross.direction === "up" ? "macd-bull-cross" : "macd-bear-cross"
        ],
        daysAgo: cross.daysAgo,
      });
    }
  }

  // RSI extremes
  if (rsiState === "overbought") {
    signals.push({
      type: "rsi-overbought",
      label: SIGNAL_LABELS["rsi-overbought"],
    });
  } else if (rsiState === "oversold") {
    signals.push({
      type: "rsi-oversold",
      label: SIGNAL_LABELS["rsi-oversold"],
    });
  }

  // 52-week extremes
  //
  // 这里过去直接判 pct52WeekHigh >= -3。缺数据时上面会算出 0，0 >= -3 成立，
  // 于是页面挂一个凭空来的「接近 52 周高点」徽章。改成 null 后必须显式跳过。
  if (pct52WeekHigh !== null && pct52WeekHigh >= -3) {
    signals.push({
      type: "near-52w-high",
      label: SIGNAL_LABELS["near-52w-high"],
    });
  } else if (pct52WeekLow !== null && pct52WeekLow <= 3) {
    signals.push({
      type: "near-52w-low",
      label: SIGNAL_LABELS["near-52w-low"],
    });
  }

  // Trend alignment
  if (trend === "bullish") {
    signals.push({
      type: "above-sma50-sma200",
      label: SIGNAL_LABELS["above-sma50-sma200"],
    });
  } else if (trend === "bearish") {
    signals.push({
      type: "below-sma50-sma200",
      label: SIGNAL_LABELS["below-sma50-sma200"],
    });
  }

  return {
    symbol: def.symbol,
    displayName: getDisplayName(def, REPORT_LOCALE),
    group: def.group,
    currency: raw.currency,
    exchangeName: raw.exchangeName,
    currentPrice,
    pct1Day,
    pct5Day,
    pct52WeekHigh,
    pct52WeekLow,
    sma20: sma20Val,
    sma50: sma50Val,
    sma200: sma200Val,
    rsi14,
    macd: macdVal,
    macdSignal,
    macdHistogram,
    trend,
    rsiState,
    signals,
    kind: def.kind,
    ...(def.note ? { note: def.note } : {}),
    // 约 3 个月的交易日。多取无用，少了画不出形态。
    ...(def.chart ? { chartCandles: raw.candles.slice(-CHART_BARS) } : {}),
  };
}
