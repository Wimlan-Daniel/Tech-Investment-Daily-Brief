/**
 * 数据指标盯盘表。
 *
 * ── 2026-12-11 重做 ─────────────────────────────────────────────
 * 用户把关注重心移到二级市场，提了四件事：中美关键指数固定输出且不遗漏、
 * 每个配近 3 个月 K 线、公司数量扩充且把 A 股提到主位、指数不该带货币符号。
 *
 * 随之换掉了数据源。Yahoo 当天实测持续 429（三个代码全挂），而且它的 A 股
 * 历史数据本来就常缺——科创 50 的 sma/rsi 长期是 null 就是因为条数不够。
 * 改用腾讯日线接口，代码格式跟着变：sh/sz/hk 前缀 + 数字，美股 us<代码>.<所>。
 *
 * 原先这份表刻意不放费城半导体，注释里写的理由是"读者反馈不关心"。现在用户
 * 明确要了，而且它和前沿科技赛道最相关，所以加回来。
 *
 * ── 两处拿不到指数本体，用了跟踪 ETF ────────────────────────────
 *   · 费城半导体 → SOXX
 *   · 纳斯达克 100 → QQQ
 *   走势几乎一致但报的不是指数点位，所以 note 字段写明，页面上如实标注。
 *   罗素 2000 两条路都取不到，用户确认不收。
 *
 * ── kind 字段的用处 ─────────────────────────────────────────────
 * 指数报「点」，个股报货币。原先渲染层对所有标的一律加 ¥/$/HK$，于是页面上
 * 出现「¥3633.18（上证指数）」「$24063.38（纳斯达克）」——用户指出来的 bug。
 * 有了 kind，渲染层才能分开处理。
 *
 * ── 汇率那三条还没验证 ──────────────────────────────────────────
 * 腾讯这个接口对外汇的支持没测成（当天抓得太急被 WAF 限流了），代码先按
 * 腾讯的外汇格式写。首次实跑要专门确认这三条有没有数据，没有就得换源。
 */

export type AssetGroup =
  | "cn-index" // 中国指数
  | "us-index" // 美国指数
  | "a-shares" // A股公司
  | "hk-stocks" // 港股公司
  | "us-stocks" // 美股公司
  | "fx"; // 汇率

export interface TickerDef {
  /** 腾讯行情代码，如 sh000001 / hk00700 / usNVDA.OQ */
  symbol: string;
  displayName: string;
  displayNameEn?: string;
  group: AssetGroup;
  /** 指数报点、个股报价，决定渲染时加不加货币符号 */
  kind: "index" | "stock" | "fx";
  /** 配近 3 个月 K 线图。只给指数——用户明确说"K 线就重点指数配" */
  chart?: boolean;
  /** 实为跟踪 ETF 而非指数本身时标注，页面上如实说明 */
  note?: string;
}

export function getDisplayName(t: TickerDef, locale: "zh" | "en"): string {
  return locale === "en" ? (t.displayNameEn ?? t.displayName) : t.displayName;
}

const ASSET_GROUP_LABELS_ZH: Record<AssetGroup, string> = {
  "cn-index": "中国指数",
  "us-index": "美国指数",
  "a-shares": "A股公司",
  "hk-stocks": "港股公司",
  "us-stocks": "美股公司",
  fx: "汇率",
};

const ASSET_GROUP_LABELS_EN: Record<AssetGroup, string> = {
  "cn-index": "China Indices",
  "us-index": "US Indices",
  "a-shares": "A-Shares",
  "hk-stocks": "HK Stocks",
  "us-stocks": "US Stocks",
  fx: "FX",
};

export function getAssetGroupLabels(
  locale: "zh" | "en",
): Record<AssetGroup, string> {
  return locale === "en" ? ASSET_GROUP_LABELS_EN : ASSET_GROUP_LABELS_ZH;
}

/** A 股排在美股之前——用户要求提升 A 股权重，页面顺序也体现这一点 */
export const ASSET_GROUP_ORDER: AssetGroup[] = [
  "cn-index",
  "us-index",
  "a-shares",
  "hk-stocks",
  "us-stocks",
  "fx",
];

export const WATCHLIST: TickerDef[] = [
  // === 中国指数（全部配 K 线）===
  { symbol: "sh000001", displayName: "上证指数", displayNameEn: "SSE Composite", group: "cn-index", kind: "index", chart: true },
  { symbol: "sz399001", displayName: "深证成指", displayNameEn: "SZSE Component", group: "cn-index", kind: "index", chart: true },
  { symbol: "sh000300", displayName: "沪深 300", displayNameEn: "CSI 300", group: "cn-index", kind: "index", chart: true },
  { symbol: "sz399006", displayName: "创业板指", displayNameEn: "ChiNext", group: "cn-index", kind: "index", chart: true },
  { symbol: "sh000688", displayName: "科创 50", displayNameEn: "STAR 50", group: "cn-index", kind: "index", chart: true },
  { symbol: "sh000905", displayName: "中证 500", displayNameEn: "CSI 500", group: "cn-index", kind: "index", chart: true },
  { symbol: "hkHSI", displayName: "恒生指数", displayNameEn: "Hang Seng", group: "cn-index", kind: "index", chart: true },
  { symbol: "hkHSTECH", displayName: "恒生科技", displayNameEn: "Hang Seng TECH", group: "cn-index", kind: "index", chart: true },

  // === 美国指数（全部配 K 线）===
  // 道指必须用 us.DJI（带点）—— usDJI 只返回 1 根日线，实测过
  { symbol: "us.DJI", displayName: "道琼斯", displayNameEn: "Dow Jones", group: "us-index", kind: "index", chart: true },
  { symbol: "us.IXIC", displayName: "纳斯达克", displayNameEn: "Nasdaq Composite", group: "us-index", kind: "index", chart: true },
  { symbol: "us.INX", displayName: "标普 500", displayNameEn: "S&P 500", group: "us-index", kind: "index", chart: true },
  { symbol: "usQQQ.OQ", displayName: "纳斯达克 100", displayNameEn: "Nasdaq 100", group: "us-index", kind: "index", chart: true, note: "跟踪 ETF（QQQ）报价，非指数点位" },
  { symbol: "usSOXX.OQ", displayName: "费城半导体", displayNameEn: "Semiconductors", group: "us-index", kind: "index", chart: true, note: "跟踪 ETF（SOXX）报价，非指数点位" },

  // === A股公司 ===
  { symbol: "sh688256", displayName: "寒武纪", displayNameEn: "Cambricon", group: "a-shares", kind: "stock" },
  { symbol: "sh688981", displayName: "中芯国际", displayNameEn: "SMIC", group: "a-shares", kind: "stock" },
  { symbol: "sh688041", displayName: "海光信息", displayNameEn: "Hygon", group: "a-shares", kind: "stock" },
  { symbol: "sz300308", displayName: "中际旭创", displayNameEn: "Innolight", group: "a-shares", kind: "stock" },
  { symbol: "sz300502", displayName: "新易盛", displayNameEn: "Eoptolink", group: "a-shares", kind: "stock" },
  { symbol: "sh601138", displayName: "工业富联", displayNameEn: "Foxconn Industrial", group: "a-shares", kind: "stock" },
  { symbol: "sz300750", displayName: "宁德时代", displayNameEn: "CATL", group: "a-shares", kind: "stock" },
  { symbol: "sz002594", displayName: "比亚迪", displayNameEn: "BYD", group: "a-shares", kind: "stock" },
  { symbol: "sh600519", displayName: "贵州茅台", displayNameEn: "Kweichow Moutai", group: "a-shares", kind: "stock" },

  // === 港股公司 ===
  { symbol: "hk00700", displayName: "腾讯控股", displayNameEn: "Tencent", group: "hk-stocks", kind: "stock" },
  { symbol: "hk09988", displayName: "阿里巴巴", displayNameEn: "Alibaba", group: "hk-stocks", kind: "stock" },
  { symbol: "hk01810", displayName: "小米集团", displayNameEn: "Xiaomi", group: "hk-stocks", kind: "stock" },
  { symbol: "hk00981", displayName: "中芯国际(港)", displayNameEn: "SMIC HK", group: "hk-stocks", kind: "stock" },

  // === 美股公司 ===
  { symbol: "usNVDA.OQ", displayName: "英伟达", displayNameEn: "Nvidia", group: "us-stocks", kind: "stock" },
  { symbol: "usTSM.N", displayName: "台积电", displayNameEn: "TSMC", group: "us-stocks", kind: "stock" },
  { symbol: "usAVGO.OQ", displayName: "博通", displayNameEn: "Broadcom", group: "us-stocks", kind: "stock" },
  { symbol: "usMSFT.OQ", displayName: "微软", displayNameEn: "Microsoft", group: "us-stocks", kind: "stock" },
  { symbol: "usGOOGL.OQ", displayName: "谷歌", displayNameEn: "Alphabet", group: "us-stocks", kind: "stock" },
  { symbol: "usAAPL.OQ", displayName: "苹果", displayNameEn: "Apple", group: "us-stocks", kind: "stock" },
  { symbol: "usTSLA.OQ", displayName: "特斯拉", displayNameEn: "Tesla", group: "us-stocks", kind: "stock" },

  // === 汇率：全部以人民币为基准（用户要求，美元兑日元这类交叉盘对他无意义）===
  // 这三条的腾讯代码尚未实测，首次实跑要确认，见文件顶部说明
  { symbol: "USDCNY", displayName: "美元 / 人民币", displayNameEn: "USD / CNY", group: "fx", kind: "fx" },
  { symbol: "JPYCNY", displayName: "日元 / 人民币", displayNameEn: "JPY / CNY", group: "fx", kind: "fx" },
  { symbol: "SGDCNY", displayName: "新加坡元 / 人民币", displayNameEn: "SGD / CNY", group: "fx", kind: "fx" },
];
