/**
 * 新浪日线接口。和 tencent.ts 互为备份。
 *
 * ── 为什么要第二个源 ────────────────────────────────────────────
 * 2026-12-14 腾讯 WAF 封了一整天，数据指标板块直接瘫掉，连手动重跑都救不回来。
 * 单源就是单点故障。新浪的行情接口是另一套基础设施，两家同时挂的概率很低。
 *
 * ── 覆盖范围（2026-12-14 实测）────────────────────────────────────
 *   A 股 + A 股指数   ✓  quotes.sina.cn，支持 datalen，响应几十 KB
 *   美股 + 美股指数   ✓  stock.finance.sina.com.cn，但只能返回全历史
 *   港股              ✗  HK_MinKService 一律回 "Service not valid"，没找到可用路径
 *
 * 所以港股（恒指、恒生科技、4 只港股）目前只有腾讯一个源。这是已知缺口，
 * 不是忘了写——腾讯挂的时候港股那 6 条就是会空。
 *
 * ── 美股响应体积的坑 ────────────────────────────────────────────
 * US_MinKService.getDailyK 不认 datalen，AAPL 从 1984 年返回到今天，单个响应
 * 约 945KB。试过 datalen / num / len 都无效。所以美股让腾讯打头阵，新浪只在
 * 腾讯失败时兜底，不要把它设成美股主源。
 *
 * ── 复权差异（2026-12-14 实测）──────────────────────────────────
 * 腾讯走的是前复权（qfq），新浪这两条路都是不复权。两边对了 260 根收盘价：
 *   指数     分毫不差（指数本来就不除权）
 *   usNVDA   最大差 0.106%
 *   sh600519 最大差 3.853%，出现在最老的那一根，越靠近今天越小
 * 这是分红除权造成的，签名很典型。影响范围仅限 sma200 和 52 周高低点，
 * 当日价格和涨跌幅不受影响。拿 4% 量级的技术指标偏差换掉"一家挂了整个板块
 * 就空白"，这笔买卖划算，所以不去折腾新浪的复权数据源。
 *
 * ── 返回结构 ────────────────────────────────────────────────────
 *   A 股：纯 JSON 数组，[{day, open, high, low, close, volume}]
 *   美股：JSONP，前面裹一段 `/*<script>...<\/script>*\/` 和 `x(`，字段缩写成
 *         {d, o, h, l, c, v}。必须先剥壳再 parse。
 *   两者都是升序（最老的在前）。
 */
import type { OHLC, TickerRawData } from "./yahoo";

const CN_BASE =
  "https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData";
const US_BASE =
  "https://stock.finance.sina.com.cn/usstock/api/jsonp_v2.php/x/US_MinKService.getDailyK";

/** 要多少根日线。200 根才够算 sma200，再多留一些算 52 周高低点 */
const BARS = 260;

const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  Accept: "*/*",
  // 不带 Referer 新浪直接 403
  Referer: "https://finance.sina.com.cn",
};

/** 新浪能不能处理这个代码。港股一律不行，见文件顶部说明 */
export function sinaSupports(code: string): boolean {
  return (
    code.startsWith("sh") || code.startsWith("sz") || code.startsWith("us")
  );
}

/**
 * 腾讯代码 → 新浪美股代码。
 *   usNVDA.OQ → NVDA     （去 us 前缀、去交易所后缀）
 *   usQQQ.OQ  → QQQ
 *   us.DJI    → .DJI     （指数保留那个点，新浪也用 .DJI/.IXIC/.INX）
 */
function toSinaUsSymbol(code: string): string {
  const body = code.slice(2); // 去掉 "us"
  if (body.startsWith(".")) return body; // 指数：.DJI / .IXIC / .INX
  return body.replace(/\.(OQ|N|A|P)$/i, "");
}

function marketOf(code: string): { currency: string; exchangeName: string } {
  if (code.startsWith("sh")) return { currency: "CNY", exchangeName: "SSE" };
  if (code.startsWith("sz")) return { currency: "CNY", exchangeName: "SZSE" };
  return { currency: "USD", exchangeName: "US" };
}

function toRawData(code: string, candles: OHLC[]): TickerRawData | null {
  if (candles.length === 0) return null;
  const { currency, exchangeName } = marketOf(code);
  return {
    symbol: code,
    currency,
    exchangeName,
    regularMarketPrice: candles[candles.length - 1].close,
    fiftyTwoWeekHigh: Math.max(...candles.map((c) => c.high)),
    fiftyTwoWeekLow: Math.min(...candles.map((c) => c.low)),
    candles,
  };
}

function pushCandle(
  out: OHLC[],
  day: string,
  o: string,
  h: string,
  l: string,
  c: string,
  v: string,
  tzOffset: string,
): void {
  const open = Number(o);
  const high = Number(h);
  const low = Number(l);
  const close = Number(c);
  if (![open, high, low, close].every(Number.isFinite)) return;
  const date = new Date(`${day}T00:00:00${tzOffset}`);
  if (Number.isNaN(date.getTime())) return;
  out.push({ date, open, high, low, close, volume: Number(v) || 0 });
}

async function fetchCn(code: string): Promise<TickerRawData | null> {
  const url = `${CN_BASE}?symbol=${encodeURIComponent(code)}&scale=240&ma=no&datalen=${BARS}`;
  const res = await fetch(url, { headers: HEADERS });
  const text = (await res.text()).trim();
  if (!res.ok) throw new Error(`新浪 A 股日线 HTTP ${res.status}`);
  // 代码不存在时返回字面量 null；被拦或改版时返回 HTML。两者要分开。
  if (text === "null" || text === "") return null;
  if (!text.startsWith("[")) {
    throw new Error(
      `新浪 A 股日线返回的不是 JSON 数组（HTTP ${res.status}，开头「${text.slice(0, 40)}」）`,
    );
  }
  const rows = JSON.parse(text) as Array<Record<string, string>>;
  const candles: OHLC[] = [];
  for (const r of rows) {
    pushCandle(
      candles,
      r.day,
      r.open,
      r.high,
      r.low,
      r.close,
      r.volume,
      "+08:00",
    );
  }
  return toRawData(code, candles);
}

async function fetchUs(code: string): Promise<TickerRawData | null> {
  const sym = toSinaUsSymbol(code);
  const url = `${US_BASE}?symbol=${encodeURIComponent(sym)}&___qn=3n`;
  const res = await fetch(url, { headers: HEADERS });
  const text = await res.text();
  if (!res.ok) throw new Error(`新浪美股日线 HTTP ${res.status}`);

  // JSONP 剥壳：掐头到第一个 '['，去尾到最后一个 ']'
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start < 0 || end <= start) {
    if (text.includes("__ERROR")) return null; // 代码不认识
    throw new Error(
      `新浪美股日线返回里找不到数组（HTTP ${res.status}，开头「${text.slice(0, 60)}」）`,
    );
  }
  const rows = JSON.parse(text.slice(start, end + 1)) as Array<
    Record<string, string>
  >;
  // 返回的是全历史（AAPL 从 1984 年起约一万条），只留尾部
  const tail = rows.slice(-BARS);
  const candles: OHLC[] = [];
  for (const r of tail) {
    // 统一用 +08:00，和 tencent.ts 一致。
    //
    // 这个偏移不表示交易时间，只是把"哪一天"锚住：render.ts 取日期标签用的是
    // getFullYear/getMonth/getDate（本机时区，北京时间），+08:00 构造的 Date
    // 取回来正好还是原来那天。两个源若用不同偏移，同一根 K 线在图上会差一天，
    // 腾讯兜底上来的时候就会看出来。
    pushCandle(candles, r.d, r.o, r.h, r.l, r.c, r.v, "+08:00");
  }
  return toRawData(code, candles);
}

export async function fetchTickerData(
  code: string,
): Promise<TickerRawData | null> {
  if (code.startsWith("sh") || code.startsWith("sz")) return fetchCn(code);
  if (code.startsWith("us")) return fetchUs(code);
  // 港股走不通，明确抛错而不是静默返回 null
  throw new Error(`新浪日线不支持该代码：${code}（港股只有腾讯一个源）`);
}
