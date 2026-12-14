import type {
  ArticleInput,
  BriefItem,
  DailyReport,
  TradingSection,
} from "../ai/pipeline";
import type { WatchlistPick } from "../ai/trading-commentary";
import { REPORT_LOCALE, sources as REGISTRY } from "../sources/registry";
import { BOARDS, boardLabel, boardLimit } from "../../boards.config";
import {
  ABOUT_TITLE,
  ABOUT_LEAD,
  ABOUT_BLOCKS,
  type AboutBlock,
} from "../../about.config";
import { getReportTz } from "../utils";
import type { Category, SourceDef } from "../sources/types";
import { V2EX_OFF_TOPIC_RE } from "../sources/v2ex";
import type { TickerAnalysis } from "../trading/signals";
import type { OHLC } from "../trading/yahoo";
import {
  getAssetGroupLabels,
  ASSET_GROUP_ORDER,
  type AssetGroup,
} from "../trading/watchlist";

// ----- i18n -----

/**
 * Localized UI strings. `t` resolves to TEXTS_ZH or TEXTS_EN at module
 * init based on REPORT_LOCALE. All hardcoded display text routes through
 * this object so adding a third locale = adding one more table.
 */
const TEXTS_ZH = {
  siteTitle: "前沿科技 · 投资简报",
  catDigest: "每日简报",
  catTrading: "数据指标",
  catAbout: "关于本项目",
  subMain: "全部",
  tierFirst: "第一手",
  tierMedia: "媒体报道",
  langEnBadge: "英文报道",
  tickerDriver: "异动原因",
  digestEmpty: "今日简报生成失败或无内容。下方各板块的原始列表仍然可用。",
  subAiNews: "AI 媒体",
  subTrendingPapers: "热门论文",
  subXViral: "X 推文",
  subBlogWeekly: "博客周刊",
  subCnCommunity: "中文社区",
  subOverseasCommunity: "海外社区",
  subFinanceNews: "财经新闻",
  subFinanceCommunity: "社区讨论",
  subWorld: "国际要闻",
  subOverseasNews: "海外科技",
  subOverseas: "海外",
  emptySource: "该源今日无内容。",
  emptyCategory: "该分类今日无内容。",
  emptyGroup: "该组今日无数据。",
  footer: "内容均来自原媒体，本站仅作摘要整理与回链。",
  summaryLabelNews: "中文摘要",
  summaryLabelIntro: "中文介绍",
  tradingMarketOverview: "市场总览",
  tradingTodayFocus: "今日关注",
  tradingAllAssets: "全部资产",
  tradingRiskCaveat: "风险提示",
  widgetCryptoFearGreed: "加密恐慌贪婪",
  widgetCryptoCap: "加密总市值",
  widgetBtcDom: "BTC 主导率",
  widgetVolume24h: "24h 成交量",
  widgetActiveCoins: "活跃币",
  ticker5d: "近 5 日",
  tickerVs52wHigh: "距一年最高",
  tickerTrend: "趋势",
  tickerMacd: "动量 MACD / 信号线",
  signalToday: "今天",
  signalDaysAgoSuffix: "天前",
  trendBullish: "偏强",
  trendBearish: "偏弱",
  trendNeutral: "震荡",
  mdTodayOverview: "今日总览",
  mdEditorNote: "编辑短评",
  mdTodayKeywords: "今日关键词",
  mdImportance: "重要度",
  archiveLink: "← 历史归档",
};

const TEXTS_EN: typeof TEXTS_ZH = {
  siteTitle: "Frontier Tech · Investor Brief",
  catDigest: "Daily Brief",
  catTrading: "Market Data",
  catAbout: "About",
  subMain: "All",
  tierFirst: "First-party",
  tierMedia: "Media",
  langEnBadge: "EN source",
  tickerDriver: "What moved it",
  digestEmpty: "Today's brief could not be generated. The raw lists below are still available.",
  subAiNews: "AI Media",
  subTrendingPapers: "Trending Papers",
  subXViral: "X Viral",
  subBlogWeekly: "Blog Weekly",
  subCnCommunity: "Chinese Community",
  subOverseasCommunity: "Overseas Community",
  subFinanceNews: "Finance News",
  subFinanceCommunity: "Community",
  subWorld: "World News",
  subOverseasNews: "Overseas Tech",
  subOverseas: "Overseas",
  emptySource: "No content from this source today.",
  emptyCategory: "No content in this category today.",
  emptyGroup: "No data for this group today.",
  footer:
    "Content sourced from original publishers; this site provides summary and backlinks only.",
  summaryLabelNews: "Summary",
  summaryLabelIntro: "Summary",
  tradingMarketOverview: "Market Overview",
  tradingTodayFocus: "Today's Focus",
  tradingAllAssets: "All Assets",
  tradingRiskCaveat: "Risk Disclaimer",
  widgetCryptoFearGreed: "Crypto Fear/Greed",
  widgetCryptoCap: "Crypto Market Cap",
  widgetBtcDom: "BTC Dominance",
  widgetVolume24h: "24h Volume",
  widgetActiveCoins: "Active coins",
  ticker5d: "5d",
  tickerVs52wHigh: "vs 52w High",
  tickerTrend: "Trend",
  tickerMacd: "MACD / Signal",
  signalToday: "today",
  signalDaysAgoSuffix: "d ago",
  trendBullish: "Bullish",
  trendBearish: "Bearish",
  trendNeutral: "Neutral",
  mdTodayOverview: "Today's Overview",
  mdEditorNote: "Editor's Note",
  mdTodayKeywords: "Keywords",
  mdImportance: "Importance",
  archiveLink: "← Archive",
};

const STR = REPORT_LOCALE === "en" ? TEXTS_EN : TEXTS_ZH;

/**
 * 作品样本模式（环境变量 SAMPLE_MODE=true 开启，供 export-pdf 使用）。
 *
 * 完整版 38 页对「给人看的样本」来说太长。开启后：
 *   · 「关于本项目」挪到最前，先说清这是什么再看内容
 *   · 每个板块只展示前 SAMPLE_ITEMS 条，并注明完整版有多少条
 *   · 打印时保留顶部标签栏——那是这份东西来自网页最直观的证据
 */
const SAMPLE_MODE = process.env.SAMPLE_MODE === "true";
const SAMPLE_ITEMS = Number(process.env.SAMPLE_ITEMS) || 8;

/**
 * 各板块单独的样本条数。
 *
 * 一刀切必然有的满有的空——各板块条目的摘要长度差异不小（一级市场的融资
 * 摘要普遍比前沿技术的论文摘要长）。这组值是按实际排版逐页目测调出来的，
 * 目标是每个板块的最后一页尽量填满，不留半页空白。
 */
const SAMPLE_ITEMS_BY_BOARD: Record<string, number> = {
  "china-vc": 10,
  "frontier-tech": 10,
  "tech-business": 9,
  "capital-markets": 9,
  "global-business": 10,
};
const ASSET_GROUP_LABELS_LOCALIZED = getAssetGroupLabels(REPORT_LOCALE);

// ----- types -----

export type SourceGroup = {
  sourceId: string;
  sourceName: string;
  items: ArticleInput[];
  /**
   * When true, items come from multiple merged sources and the renderer
   * should label each article with `a.source` since the source-tab row
   * is suppressed (only one synthetic group).
   */
  merged?: boolean;
};

export type SubGroup = {
  id: string;
  name: string;
  sources: SourceGroup[];
};

export type RawByCategory = Record<Category, SubGroup[]>;

// ----- labels & ordering -----

// 板块的名字、顺序、条数统统来自 boards.config.ts —— 想增删板块或改条数
// 只改那个文件，这里不需要动。
const CATEGORY_LABELS = Object.fromEntries(
  BOARDS.map((b) => [b.id, boardLabel(b.id, REPORT_LOCALE)]),
) as Record<Category, string>;

/** 页面上板块的排列顺序 = boards.config.ts 里数组的顺序 */
const CATEGORY_ORDER: Category[] = BOARDS.map((b) => b.id);

const CATEGORY_DIGEST_LABELS: Record<Category, string> = CATEGORY_LABELS;

/**
 * L2 ordering per category. Categories not listed render flat (no L2 tabs).
 */
const SUBCATEGORY_ORDER: Partial<Record<Category, string[]>> = {
  // cn-community + overseas-community are listed last so the L1 "community"
  // panel (rendered separately via TECH_COMMUNITY_SUBS) can extract them.
  // Within the "tech" L1 panel itself, COMMUNITY_SUBS is filtered out.
  // Locale filtering at registry level decides which actually appears:
  // zh mode keeps cn-community (V2EX / LinuxDo); en mode keeps
  // overseas-community (Hacker News / r/stocks).
  // 每个板块只渲染一个按时间合并的列表：内容归类由 AI 逐条判断
  // （见 lib/ai/classify.ts），同一板块内再按来源切二级页签只会打散时间线。
  ...Object.fromEntries(BOARDS.map((b) => [b.id, ["main"]])),
};



const SUBCATEGORY_LABELS: Record<string, string> = {
  main: STR.subMain,
};

/**
 * Per-source item caps in the raw display, keyed by "category:subcategory".
 * Each source inside the subcategory shows up to N items. Missing keys = no cap.
 *
 * Default 20 across all L3-tabbed subcategories keeps each tab a single
 * comfortable scroll instead of 25-30 items. Merged subgroups (blog-weekly,
 * finance:news, politics:world) ignore this — they use MERGED_SUBGROUP_LIMITS.
 */
const SOURCE_DISPLAY_LIMITS: Record<string, number> = {};

/**
 * Sources whose fetcher returns items already sorted by an engagement/heat
 * algorithm we want to preserve. groupRaw skips its default date-desc sort
 * for these so the final render reflects the source's own ranking.
 */
const PRESERVE_FETCH_ORDER_SOURCES = new Set([
  "attentionvc-ai",
  "huggingface-papers",
]);

function displayLimitFor(
  category: Category,
  subId: string | undefined,
): number | undefined {
  if (!subId) return undefined;
  return SOURCE_DISPLAY_LIMITS[`${category}:${subId}`];
}

/**
 * Subcategories that should collapse their sources into a single flat
 * time-sorted list (no L3 source tabs), keyed by "category:subcategory".
 * Value = number of items kept after merging. Each rendered article
 * will display its `source` label inline since the per-source tab row
 * is suppressed.
 *
 * Used when:
 *  - sources are heterogeneous but each publishes few items (blog-weekly)
 *  - the user explicitly wants a curated time-sorted feed rather than
 *    per-source browsing (finance:news, only authoritative sources)
 *
 * Exported so daily.ts can read the cap to keep enrichment in sync.
 */
export const MERGED_SUBGROUP_LIMITS: Record<string, number> = {
  // 每个板块页面展示多少条 —— 数值定义在 boards.config.ts 的 limit 字段
  ...Object.fromEntries(BOARDS.map((b) => [`${b.id}:main`, boardLimit(b.id)])),
};

/**
 * Politics sources (especially Al Jazeera / BBC / The Diplomat) regularly
 * mix in World Cup / Olympic / football coverage. Filter at the title level
 * so the merged "国际要闻" stream stays politics-only.
 *
 * Pattern is intentionally specific — avoid generic words like "team" or
 * "match" that overlap with diplomacy headlines.
 */
const POLITICS_SPORTS_RE =
  /\b(World\s*Cup|Olympics?|UEFA|FIFA|NBA|NFL|NHL|MLB|ATP|WTA|Premier\s*League|Bundesliga|La\s*Liga|Serie\s*A|Champions\s*League|Eurovision|Wimbledon|Grand\s*Slam|F1|Formula\s*1|Ronaldo|Messi|Mbappe|Beckham|Lukaku|Mitoma|sportsman|footballer|squad)\b|世界杯|奥运|残奥|冬奥|欧冠|英超|西甲|意甲|德甲|网球|足球|篮球|高尔夫|棒球|板球|橄榄球/i;

export function isSportsArticle(title: string): boolean {
  return POLITICS_SPORTS_RE.test(title);
}

function mergedLimitFor(
  category: Category,
  subId: string,
): number | undefined {
  return MERGED_SUBGROUP_LIMITS[`${category}:${subId}`];
}

// ----- grouping -----

export function groupRaw(
  articles: ArticleInput[],
  registry: SourceDef[],
): RawByCategory {
  const subcatOf = new Map<string, string | undefined>();
  for (const s of registry) subcatOf.set(s.id, s.subcategory);
  // Drop articles from sources that have since been disabled — important
  // when scripts/render.ts re-renders against a stale sidecar that still
  // contains the disabled sources' fetched data.
  const enabledIds = new Set(
    registry.filter((s) => s.enabled !== false).map((s) => s.id),
  );

  type Bucket = { sourceName: string; items: ArticleInput[] };
  const buckets: Record<Category, Map<string, Bucket>> = {
    "frontier-tech": new Map(),
    "tech-business": new Map(),
    "china-vc": new Map(),
    "capital-markets": new Map(),
    "global-business": new Map(),
  };
  // Pre-seed empty buckets for every enabled source so per-source-tabbed
  // subcategories (e.g. cn-community) still render a tab for sources that
  // returned 0 items today. Without this, a transient LinuxDo Cloudflare
  // block would silently collapse the L3 tab nav, making users wonder
  // whether the other forum even exists.
  for (const s of registry) {
    if (s.enabled === false) continue;
    if (!buckets[s.category].has(s.id)) {
      buckets[s.category].set(s.id, { sourceName: s.name, items: [] });
    }
  }

  for (const a of articles) {
    if (!enabledIds.has(a.sourceId)) continue;
    // 体育内容不属于任何板块；分类器通常已判 drop，这里再兜一层。
    if (isSportsArticle(a.title)) continue;
    if (
      (a.sourceId === "v2ex-hot" || a.sourceId === "linuxdo") &&
      V2EX_OFF_TOPIC_RE.test(a.title)
    )
      continue;
    const map = buckets[a.category];
    let b = map.get(a.sourceId);
    if (!b) {
      b = { sourceName: a.source, items: [] };
      map.set(a.sourceId, b);
    }
    b.items.push(a);
  }

  for (const cat of Object.keys(buckets) as Category[]) {
    for (const [id, b] of buckets[cat].entries()) {
      if (PRESERVE_FETCH_ORDER_SOURCES.has(id)) continue;
      b.items.sort(
        (a, b) =>
          (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0),
      );
    }
  }

  function toSourceGroup(
    sourceId: string,
    b: Bucket,
    limit: number | undefined,
  ): SourceGroup {
    return {
      sourceId,
      sourceName: b.sourceName,
      items: limit ? b.items.slice(0, limit) : b.items,
    };
  }

  function sortByRegistry(list: SourceGroup[]): SourceGroup[] {
    return [...list].sort((a, b) => {
      const ia = registry.findIndex((s) => s.id === a.sourceId);
      const ib = registry.findIndex((s) => s.id === b.sourceId);
      return ia - ib;
    });
  }

  const out: RawByCategory = {
    "frontier-tech": [],
    "tech-business": [],
    "china-vc": [],
    "capital-markets": [],
    "global-business": [],
  };

  for (const cat of Object.keys(buckets) as Category[]) {
    const order = SUBCATEGORY_ORDER[cat];
    if (!order) {
      // Flat: one synthetic subgroup with every source.
      const sources: SourceGroup[] = [];
      for (const [id, b] of buckets[cat].entries()) {
        sources.push(toSourceGroup(id, b, undefined));
      }
      out[cat] = sources.length
        ? [{ id: "all", name: CATEGORY_LABELS[cat], sources: sortByRegistry(sources) }]
        : [];
      continue;
    }
    // Subcategory split: bucket each source under its registered subcategory.
    const subs: SubGroup[] = [];
    for (const subId of order) {
      const mergeLimit = mergedLimitFor(cat, subId);
      if (mergeLimit !== undefined) {
        // Merge: flatten all sources under this subcategory into a single
        // time-sorted SourceGroup. Articles keep their `source` field so
        // the renderer can label them.
        const flat: ArticleInput[] = [];
        for (const [id, b] of buckets[cat].entries()) {
          if (subcatOf.get(id) === subId) flat.push(...b.items);
        }
        if (flat.length === 0) continue;
        flat.sort(
          (a, b) =>
            (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0),
        );
        subs.push({
          id: subId,
          name: SUBCATEGORY_LABELS[subId] ?? subId,
          sources: [
            {
              sourceId: "_merged",
              sourceName: SUBCATEGORY_LABELS[subId] ?? subId,
              items: flat.slice(0, mergeLimit),
              merged: true,
            },
          ],
        });
        continue;
      }

      const limit = displayLimitFor(cat, subId);
      const sources: SourceGroup[] = [];
      for (const [id, b] of buckets[cat].entries()) {
        if (subcatOf.get(id) === subId) sources.push(toSourceGroup(id, b, limit));
      }
      if (sources.length === 0) continue;
      subs.push({
        id: subId,
        name: SUBCATEGORY_LABELS[subId] ?? subId,
        sources: sortByRegistry(sources),
      });
    }
    out[cat] = subs;
  }

  return out;
}

// ----- HTML helpers -----

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * sourceId → 信源层级。读者明确要求"第一手为主、优质二手补充"，所以每条都标出来，
 * 让他一眼分辨这条是官方原始发布还是媒体转述。
 */
const TIER_BY_SOURCE = new Map(REGISTRY.map((s) => [s.id, s.tier ?? "media"]));

/**
 * 原文为英文的信源。标题和摘要都已翻译成中文展示，这个标注告诉读者
 * 点开链接看到的是英文原文。GitHub Trending 除外——仓库名不是"报道"。
 */
const EN_SOURCE_IDS = new Set(
  REGISTRY.filter(
    (s) => (s.lang ?? "en") !== "zh" && s.id !== "github-trending",
  ).map((s) => s.id),
);

function tierBadge(tier: "first" | "media" | undefined): string {
  if (tier === "first") {
    return `<span class="tier tier-first">${STR.tierFirst}</span>`;
  }
  return `<span class="tier tier-media">${STR.tierMedia}</span>`;
}

function formatDate(d: Date | undefined, dateOnly = false): string {
  if (!d) return "";
  try {
    const localeTag = REPORT_LOCALE === "en" ? "en-GB" : "zh-CN";
    // 只知道日期的条目（dateOnly）不显示时刻——展示一个合成的钟点等于造假
    if (dateOnly) {
      return d.toLocaleString(localeTag, {
        timeZone: getReportTz(),
        month: "2-digit",
        day: "2-digit",
      });
    }
    return d.toLocaleString(localeTag, {
      timeZone: getReportTz(),
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  } catch {
    return "";
  }
}

// ----- raw article renderers -----

function renderArticleHtml(a: ArticleInput, showSource = false): string {
  const title = escapeHtml(a.title);
  const url = escapeHtml(a.url);
  // 原文摘录只是没有 AI 摘要时的兜底显示。抓取层保留 800 字是为了喂给模型，
  // 直接摊在页面上会又长又乱（2026-09-01 一级市场摘要整批失败时就是如此）。
  const EXCERPT_DISPLAY_MAX = 180;
  const rawExcerpt = a.excerpt ?? "";
  const excerpt = rawExcerpt
    ? escapeHtml(
        rawExcerpt.length > EXCERPT_DISPLAY_MAX
          ? rawExcerpt.slice(0, EXCERPT_DISPLAY_MAX) + "…"
          : rawExcerpt,
      )
    : "";
  // Backwards-compat: old sidecar JSON files may carry `cnSummary` instead.
  const summaryText = a.summary ?? (a as unknown as { cnSummary?: string }).cnSummary;
  const summary = summaryText ? escapeHtml(summaryText) : "";
  const meta = a.meta ? escapeHtml(a.meta) : "";
  const time = formatDate(a.publishedAt, a.dateOnly === true);
  const sourceLabel = showSource && a.source ? escapeHtml(a.source) : "";
  const metaLine = [sourceLabel, time].filter(Boolean).join(" · ");
  const badge = tierBadge(TIER_BY_SOURCE.get(a.sourceId));
  const langBadge = EN_SOURCE_IDS.has(a.sourceId)
    ? `<span class="tier tier-lang">${STR.langEnBadge}</span>`
    : "";
  // 有 AI 摘要（五要素）就只显示摘要——excerpt 只是原文开头的截取，
  // 两者并排会重复且显得敷衍。摘要缺失时（如该批调用失败）才回退到 excerpt。
  const body = summary
    ? `<p class="article-summary">${summary}</p>`
    : excerpt
      ? `<p class="article-excerpt">${excerpt}</p>`
      : "";
  return `<article class="article">
  <h3 class="article-title">${badge}${langBadge}<a href="${url}" target="_blank" rel="noopener noreferrer">${title}</a></h3>
  ${meta ? `<p class="article-stats">${meta}</p>` : ""}
  ${metaLine ? `<p class="article-meta">${metaLine}</p>` : ""}
  ${body}
</article>`;
}

function renderSourceContent(
  category: Category,
  subId: string,
  source: SourceGroup,
  isActive: boolean,
): string {
  const showSource = source.merged === true;
  return `<div class="source-content${isActive ? " active" : ""}" data-source-content="${escapeHtml(source.sourceId)}" data-sub="${escapeHtml(subId)}" data-cat="${category}">
    ${source.items.length === 0 ? `<p class="empty">${STR.emptySource}</p>` : source.items.map((a) => renderArticleHtml(a, showSource)).join("\n")}
  </div>`;
}

function renderSourceTabs(
  category: Category,
  subId: string,
  sources: SourceGroup[],
): string {
  // Single-source L2s (X 推文 / GitHub Trending) skip the L3 row — the L2 tab
  // label already identifies the dataset. L3 only earns its row when there
  // are ≥2 sources to switch between (e.g. 社区讨论 V2EX vs LinuxDo).
  if (sources.length < 2) return "";
  return `<nav class="source-tabs">${sources
    .map(
      (s, i) =>
        `<button class="source-tab${i === 0 ? " active" : ""}" data-source="${escapeHtml(s.sourceId)}" data-sub="${escapeHtml(subId)}" data-cat="${category}">${escapeHtml(s.sourceName)}<span class="count">${s.items.length}</span></button>`,
    )
    .join("")}</nav>`;
}

function renderSubContent(category: Category, sub: SubGroup, isActive: boolean): string {
  return `<div class="sub-content${isActive ? " active" : ""}" data-sub-content="${escapeHtml(sub.id)}" data-cat="${category}">
    ${renderSourceTabs(category, sub.id, sub.sources)}
    <div class="source-contents">
      ${sub.sources.map((s, i) => renderSourceContent(category, sub.id, s, i === 0)).join("\n")}
    </div>
  </div>`;
}

/**
 * 每日简报页——本 fork 新建的功能。
 *
 * 上游其实每天都在花 LLM 调用生成简报（hero_headline / briefs / overview），
 * 但 renderHtml 从来没有渲染它，只有 Markdown 输出会带上，而 Markdown 默认还
 * 不生成。也就是说这份简报每天生成、每天被丢掉。这里把它接到网页第一页上。
 *
 * 与下方各板块的原始列表相比，这一页的增量是 why 字段——"这件事为什么今天重要"，
 * 那是读者真正付钱买的判断，不是新闻本身。
 */
function renderDigestPanel(report: DailyReport): string {
  // 样本模式下截到 8 条：实测 10 条刚好溢出到第三页且只填满 20%，
  // 为两条内容多印一页不划算。网页版不受影响，仍是完整 10 条。
  const SAMPLE_DIGEST = 8;
  const all = report.top_briefs ?? [];
  const briefs = SAMPLE_MODE ? all.slice(0, SAMPLE_DIGEST) : all;
  const overview = report.daily_overview
    ? `<p class="digest-overview">${escapeHtml(report.daily_overview)}</p>`
    : "";
  const hero = report.hero_headline
    ? `<h2 class="digest-hero">${escapeHtml(report.hero_headline)}</h2>`
    : "";
  const note = report.editor_note
    ? `<aside class="digest-note"><span class="digest-note-label">${STR.mdEditorNote}</span>${escapeHtml(report.editor_note)}</aside>`
    : "";
  const kw =
    report.keywords && report.keywords.length > 0
      ? `<div class="keywords">${report.keywords
          .map((k) => `<span class="kw">#${escapeHtml(k)}</span>`)
          .join("")}</div>`
      : "";

  if (briefs.length === 0 && !overview) {
    return `<p class="empty">${STR.digestEmpty}</p>`;
  }
  const digestMore =
    SAMPLE_MODE && all.length > briefs.length
      ? `<p class="sample-more">本页共 ${all.length} 条，样本展示前 ${briefs.length} 条</p>`
      : "";

  const cards = briefs
    .map((b, i) => {
      const cat = CATEGORY_LABELS[b.category as Category];
      const imp = Number.isFinite(b.importance) ? Number(b.importance) : 0;
      const impClass = imp >= 8 ? "high" : imp >= 6 ? "mid" : "low";
      return `<article class="digest-card">
    <div class="digest-card-head">
      <span class="digest-rank">${i + 1}</span>
      ${cat ? `<span class="digest-cat">${escapeHtml(cat)}</span>` : ""}
      ${tierBadge(b.tier)}
      <span class="digest-imp digest-imp-${impClass}">${STR.mdImportance} ${imp}</span>
    </div>
    <h3 class="digest-title"><a href="${escapeHtml(b.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(b.title)}</a></h3>
    <p class="digest-source">${escapeHtml(b.source ?? "")}</p>
    ${b.summary ? `<p class="digest-summary">${escapeHtml(b.summary)}</p>` : ""}
  </article>`;
    })
    .join("\n");

  return `${hero}${overview}${kw}<div class="digest-list">${cards}</div>${digestMore}${note}`;
}

/**
 * 「关于本项目」页。内容来自 about.config.ts，与当日资讯数据无关——
 * 改文案只需 npm run render，不必重跑整轮。
 */
function renderAboutPanel(): string {
  const md = (t: string) =>
    escapeHtml(t).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");

  const block = (b: AboutBlock): string => {
    switch (b.type) {
      case "heading":
        return `<h3 class="about-h">${escapeHtml(b.text)}</h3>`;
      case "para":
        return `<p class="about-p">${md(b.text)}</p>`;
      case "list":
        return `<ol class="about-list">${b.items
          .map((i) => `<li>${md(i)}</li>`)
          .join("")}</ol>`;
      case "table": {
        const [head, ...rows] = b.rows;
        return `<table class="about-table">
  <thead><tr>${head.map((c) => `<th>${md(c)}</th>`).join("")}</tr></thead>
  <tbody>${rows
    .map((r) => `<tr>${r.map((c) => `<td>${md(c)}</td>`).join("")}</tr>`)
    .join("")}</tbody>
</table>`;
      }
      case "links":
        return `<div class="about-links">${b.items
          .map(
            (i) => `<a class="about-link" href="${escapeHtml(i.url)}" target="_blank" rel="noopener noreferrer">
      <span class="about-link-label">${escapeHtml(i.label)}</span>
      <span class="about-link-url">${escapeHtml(i.url)}</span>
      ${i.note ? `<span class="about-link-note">${escapeHtml(i.note)}</span>` : ""}
    </a>`,
          )
          .join("")}</div>`;
      case "note":
        return `<p class="about-note">${md(b.text)}</p>`;
    }
  };

  return `<div class="about">
    <h2 class="about-title">${escapeHtml(ABOUT_TITLE)}</h2>
    <p class="about-lead">${md(ABOUT_LEAD)}</p>
    ${ABOUT_BLOCKS.map(block).join("\n    ")}
  </div>`;
}

function renderRawCategoryPanel(
  category: Category,
  subs: SubGroup[],
): string {
  if (subs.length === 0) {
    return `<p class="empty">${STR.emptyCategory}</p>`;
  }
  // 样本模式下每个板块只留前几条，并在末尾说明完整版条数
  const shown = SAMPLE_MODE
    ? subs.map((sub) => ({
        ...sub,
        sources: sub.sources.map((src) => ({
          ...src,
          items: src.items.slice(
            0,
            SAMPLE_ITEMS_BY_BOARD[category] ?? SAMPLE_ITEMS,
          ),
        })),
      }))
    : subs;
  const total = subs.reduce(
    (n, sub) => n + sub.sources.reduce((m, src) => m + src.items.length, 0),
    0,
  );
  const moreNote =
    SAMPLE_MODE && total > (SAMPLE_ITEMS_BY_BOARD[category] ?? SAMPLE_ITEMS)
      ? `<p class="sample-more">本页共 ${total} 条，样本展示前 ${SAMPLE_ITEMS_BY_BOARD[category] ?? SAMPLE_ITEMS} 条</p>`
      : "";

  if (shown.length === 1) {
    return renderSubContent(category, shown[0], true) + moreNote;
  }
  const subs2 = shown;
  const subTabs = subs2
    .map((s, i) => {
      const count = s.sources.reduce((n, src) => n + src.items.length, 0);
      return `<button class="sub-tab${i === 0 ? " active" : ""}" data-sub="${escapeHtml(s.id)}" data-cat="${category}">${escapeHtml(s.name)}<span class="count">${count}</span></button>`;
    })
    .join("");
  const panels = subs2
    .map((s, i) => renderSubContent(category, s, i === 0))
    .join("\n");
  return `<nav class="sub-tabs">${subTabs}</nav>\n<div class="sub-contents">${panels}</div>${moreNote}`;
}

// ----- top-level renderer -----

export function renderHtml(
  report: DailyReport,
  raw: RawByCategory,
  date: string,
): string {
  const trading = report.trading;

  const sumItems = (subs: SubGroup[]) =>
    subs.reduce(
      (n, sg) => n + sg.sources.reduce((m, s) => m + s.items.length, 0),
      0,
    );
  const counts = Object.fromEntries(
    CATEGORY_ORDER.map((c) => [c, sumItems(raw[c] ?? [])]),
  ) as Record<Category, number>;

  return `<!doctype html>
<html lang="${REPORT_LOCALE === "en" ? "en" : "zh-CN"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${STR.siteTitle} · ${date}</title>
<style>
  :root {
    --bg: #fafaf9;
    --bg-elevated: #ffffff;
    --fg: #18181b;
    --fg-soft: #3f3f46;
    --muted: #71717a;
    --rule: #e4e4e7;
    --card: #f4f4f5;
    --link: #1d4ed8;
    --accent: #18181b;
    --accent-fg: #fafaf9;
    --rank-high-bg: #fee2e2;
    --rank-high-fg: #991b1b;
    --rank-mid-bg: #fef3c7;
    --rank-mid-fg: #92400e;
    --rank-low-bg: #e0e7ff;
    --rank-low-fg: #3730a3;
    --hero-grad-from: #fafaf9;
    --hero-grad-to: #f4f4f5;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #0a0a0a;
      --bg-elevated: #18181b;
      --fg: #fafafa;
      --fg-soft: #d4d4d8;
      --muted: #a1a1aa;
      --rule: #27272a;
      --card: #18181b;
      --link: #93c5fd;
      --accent: #fafafa;
      --accent-fg: #0a0a0a;
      --rank-high-bg: rgba(239,68,68,0.18);
      --rank-high-fg: #fca5a5;
      --rank-mid-bg: rgba(245,158,11,0.18);
      --rank-mid-fg: #fcd34d;
      --rank-low-bg: rgba(99,102,241,0.18);
      --rank-low-fg: #a5b4fc;
      --hero-grad-from: #18181b;
      --hero-grad-to: #0a0a0a;
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: var(--bg);
    color: var(--fg);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI",
      "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    line-height: 1.6;
    -webkit-font-smoothing: antialiased;
  }
  main { max-width: 960px; margin: 0 auto; padding: 2.5rem 1.5rem 4rem; }

  /* ===== header ===== */
  header.report-header { margin-bottom: 1.25rem; }
  .eyebrow {
    font-size: 0.72rem;
    text-transform: uppercase;
    letter-spacing: 0.2em;
    color: var(--muted);
    font-weight: 500;
  }
  h1.report-title {
    font-size: 2.2rem;
    font-weight: 700;
    margin: 0.4rem 0 1.2rem;
    letter-spacing: -0.02em;
    line-height: 1.1;
  }
  .archive-link {
    display: inline-block;
    margin-bottom: 1rem;
    font-size: 0.85rem;
    color: var(--muted);
    text-decoration: none;
    border-bottom: 1px dashed var(--rule);
    padding-bottom: 1px;
  }
  .archive-link:hover { color: var(--accent); border-bottom-style: solid; }
  .hero-card {
    background: linear-gradient(135deg, var(--hero-grad-from) 0%, var(--hero-grad-to) 100%);
    border: 1px solid var(--rule);
    border-left: 4px solid var(--accent);
    padding: 1rem 1.4rem;
    border-radius: 0.6rem;
  }
  .hero-eyebrow {
    font-size: 0.7rem;
    letter-spacing: 0.2em;
    text-transform: uppercase;
    color: var(--muted);
    font-weight: 500;
  }
  .hero-headline {
    font-size: 1.25rem;
    font-weight: 600;
    margin: 0.35rem 0 0;
    line-height: 1.45;
    color: var(--fg);
  }
  .overview-card {
    margin: 0.7rem 0 0;
    padding: 0.7rem 1.1rem;
    background: var(--card);
    border-radius: 0.5rem;
    border-left: 3px solid var(--muted);
  }
  .overview-card .eyebrow { display: block; margin-bottom: 0.3rem; }
  .overview-text {
    margin: 0;
    font-size: 0.88rem;
    line-height: 1.65;
    color: var(--fg-soft);
  }

  /* ===== primary tabs ===== */
  .tabs {
    display: flex;
    gap: 0.25rem;
    margin: 1.25rem 0 0.75rem;
    border-bottom: 1px solid var(--rule);
    flex-wrap: wrap;
  }
  .tab {
    background: none;
    border: none;
    padding: 0.7rem 1.1rem;
    font-size: 0.95rem;
    font-weight: 500;
    color: var(--muted);
    cursor: pointer;
    border-bottom: 2px solid transparent;
    margin-bottom: -1px;
    font-family: inherit;
    transition: color 0.15s;
  }
  .tab:hover { color: var(--fg); }
  .tab.active {
    color: var(--fg);
    border-bottom-color: var(--accent);
  }
  .tab .count {
    font-size: 0.72rem;
    color: var(--muted);
    margin-left: 0.4rem;
    font-weight: 400;
  }
  .panel { display: none; }
  .panel.active { display: block; }

  /* ===== digest (AI 简报) — compact ===== */
  .digest-category { margin-bottom: 1.1rem; }
  .category-header {
    display: flex;
    align-items: baseline;
    gap: 0.55rem;
    margin: 0 0 0.55rem;
    padding-bottom: 0.35rem;
    border-bottom: 1px solid var(--rule);
  }
  .category-title {
    font-size: 0.9rem;
    font-weight: 600;
    color: var(--fg);
    margin: 0;
    letter-spacing: 0.05em;
  }
  .category-count {
    font-size: 0.7rem;
    color: var(--muted);
    background: var(--card);
    padding: 0.12rem 0.45rem;
    border-radius: 999px;
  }
  .brief-list {
    display: grid;
    grid-template-columns: 1fr;
    gap: 0.5rem;
  }
  @media (min-width: 720px) {
    .brief-list { grid-template-columns: 1fr 1fr; }
  }
  .brief {
    background: var(--bg-elevated);
    border: 1px solid var(--rule);
    border-radius: 0.5rem;
    padding: 0.7rem 0.95rem;
    transition: border-color 0.15s, transform 0.15s;
  }
  .brief:hover {
    border-color: var(--muted);
    transform: translateY(-1px);
  }
  .brief-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
    margin-bottom: 0.3rem;
  }
  .brief-source {
    font-size: 0.72rem;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    font-weight: 500;
  }
  .brief-rank {
    font-size: 0.7rem;
    padding: 0.12rem 0.5rem;
    border-radius: 999px;
    font-weight: 600;
    flex-shrink: 0;
  }
  .brief-rank.high { background: var(--rank-high-bg); color: var(--rank-high-fg); }
  .brief-rank.mid  { background: var(--rank-mid-bg);  color: var(--rank-mid-fg); }
  .brief-rank.low  { background: var(--rank-low-bg);  color: var(--rank-low-fg); }
  .brief-title {
    font-size: 0.98rem;
    font-weight: 600;
    margin: 0 0 0.3rem;
    line-height: 1.35;
  }
  .brief-title a { color: var(--fg); text-decoration: none; }
  .brief-title a:hover { color: var(--link); text-decoration: underline; }
  .brief-summary {
    margin: 0;
    color: var(--fg-soft);
    font-size: 0.86rem;
    line-height: 1.55;
  }

  .editor-card {
    background: var(--card);
    border-left: 3px solid var(--muted);
    border-radius: 0.5rem;
    padding: 1rem 1.3rem;
    margin: 1.5rem 0 1.2rem;
  }
  .editor-card .eyebrow { display: block; margin-bottom: 0.4rem; }
  .editor-text {
    margin: 0;
    font-size: 0.95rem;
    line-height: 1.7;
    color: var(--fg);
  }
  .sample-more {
    margin: 1rem 0 0;
    padding-top: 0.7rem;
    border-top: 1px dashed var(--rule);
    font-size: 0.8rem;
    color: var(--muted);
    text-align: center;
  }

  /* ===== 关于本项目页 ===== */
  .about { max-width: 46rem; }
  .about-title { font-size: 1.5rem; font-weight: 680; margin: 0.2rem 0 0.8rem; letter-spacing: -0.01em; }
  .about-lead {
    font-size: 1rem; line-height: 1.85; color: var(--fg-soft);
    background: var(--card); border-left: 3px solid var(--accent);
    padding: 0.9rem 1.1rem; margin: 0 0 1.6rem; border-radius: 0 6px 6px 0;
  }
  .about-links {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.6rem;
    margin: 0 0 1.5rem;
  }
  .about-link {
    display: block;
    padding: 0.7rem 0.9rem;
    border: 1px solid var(--rule);
    border-radius: 7px;
    background: var(--bg-elevated);
    text-decoration: none;
  }
  .about-link:hover { border-color: var(--link); }
  .about-link-label {
    display: block; font-size: 0.9rem; font-weight: 620;
    color: var(--link); margin-bottom: 0.15rem;
  }
  .about-link-url {
    display: block; font-size: 0.72rem; color: var(--muted);
    word-break: break-all; line-height: 1.4;
  }
  .about-link-note {
    display: block; font-size: 0.75rem; color: var(--fg-soft); margin-top: 0.25rem;
  }
  @media (max-width: 600px) {
    .about-links { grid-template-columns: 1fr; }
  }

  .about-h {
    font-size: 1.06rem; font-weight: 650; margin: 1.7rem 0 0.6rem;
    padding-bottom: 0.35rem; border-bottom: 1px solid var(--rule);
  }
  .about-p { font-size: 0.94rem; line-height: 1.9; color: var(--fg-soft); margin: 0 0 0.85rem; }
  .about-list { margin: 0 0 0.9rem; padding-left: 1.3rem; }
  .about-list li { font-size: 0.94rem; line-height: 1.85; color: var(--fg-soft); margin-bottom: 0.4rem; }
  .about-table {
    width: 100%; border-collapse: collapse; margin: 0.5rem 0 1.2rem;
    font-size: 0.88rem; display: block; overflow-x: auto;
  }
  .about-table th, .about-table td {
    border: 1px solid var(--rule); padding: 0.5rem 0.7rem;
    text-align: left; vertical-align: top; line-height: 1.7;
  }
  .about-table th { background: var(--card); font-weight: 620; white-space: nowrap; }
  .about-table td:first-child { white-space: nowrap; font-weight: 550; color: var(--fg); }
  .about-table td { color: var(--fg-soft); }
  .about-note {
    margin: 1.6rem 0 0; padding-top: 0.9rem; border-top: 1px solid var(--rule);
    font-size: 0.8rem; color: var(--muted);
  }

  /* ===== 打印 / 导出 PDF =====
     网页靠标签页切换，未激活的板块被 display:none 藏起来。直接打印会只剩
     当前一页，其余全部消失。所以打印时把所有板块展开、隐藏交互控件，并在
     每个板块前插入标题和分页符，让 PDF 有清晰的章节结构。 */
  @media print {
    /* 标签栏保留——它是这份 PDF 来自网页最直观的证据。做成静态导航条，
       出现在每页顶部（position: fixed 在打印时会被浏览器重复到每页）。*/
    .sub-tabs, .source-tabs, .trading-group-tab { display: none !important; }
    .tabs {
      display: flex !important;
      flex-wrap: wrap;
      gap: 0.9rem;
      padding: 0 0 0.5rem;
      border-bottom: 1px solid #ddd;
      margin-bottom: 1.2rem;
    }
    .tabs .tab {
      border: none !important;
      background: none !important;
      color: #999 !important;
      font-size: 0.78rem !important;
      padding: 0 !important;
    }
    .tabs .tab .count { color: #bbb !important; }
    .panel { display: block !important; page-break-before: always; }
    .panel:first-of-type { page-break-before: avoid; }
    .sub-content, .source-content, .trading-group-content { display: block !important; }
    .panel::before {
      content: attr(data-panel-label);
      display: block;
      font-size: 1.3rem;
      font-weight: 700;
      margin: 0 0 1rem;
      padding-bottom: 0.4rem;
      border-bottom: 2px solid #333;
    }
    .article, .digest-card, .ticker-card { page-break-inside: avoid; }
    a { text-decoration: none; color: inherit; }
    body { background: #fff; }

    /* 压紧排版：文字量只有 9 页，但默认间距撑到 23 页。屏幕上留白是舒适，
       打印出来就是浪费纸。收紧卡片内外边距与行高，并让行情卡片走两栏。 */
    main { padding: 0 !important; max-width: none !important; }
    .digest-card, .article, .ticker-card {
      margin-bottom: 0.5rem !important;
      padding: 0.5rem 0.65rem !important;
    }
    .digest-summary, .digest-why, .article-summary, .article-excerpt {
      line-height: 1.55 !important;
      margin-bottom: 0.3rem !important;
    }
    .digest-hero { font-size: 1.15rem !important; margin-bottom: 0.5rem !important; }
    .digest-overview { padding: 0.6rem 0.8rem !important; margin-bottom: 0.7rem !important; line-height: 1.6 !important; }
    .digest-list { gap: 0.45rem !important; }
    .article { padding-bottom: 0.5rem !important; }
    /* 说明部分要收进两页：实测第三页只剩一行注脚，纯属浪费。
       再压一档行高与段距，并禁止在说明页内部分页。 */
    /* 说明部分的目标是「正好铺满两页」——压到极限会显得局促，放太松又会
       溢出到第三页只剩一行注脚。下面这组值是两者之间试出来的。 */
    .about-p, .about-list li {
      line-height: 1.62 !important;
      margin-bottom: 0.4rem !important;
      font-size: 0.9rem !important;
    }
    .about-h {
      margin: 0.85rem 0 0.38rem !important;
      font-size: 1.02rem !important;
      padding-bottom: 0.26rem !important;
    }
    .about-title { font-size: 1.35rem !important; margin-bottom: 0.5rem !important; }
    .about-list { margin-bottom: 0.6rem !important; }
    .about-note {
      margin-top: 0.9rem !important;
      padding-top: 0.5rem !important;
      font-size: 0.75rem !important;
    }
    .about-lead { padding: 0.6rem 0.8rem !important; margin-bottom: 0.8rem !important; line-height: 1.6 !important; }
    .about-links { gap: 0.4rem !important; margin-bottom: 0.9rem !important; }
    .about-link { padding: 0.45rem 0.6rem !important; }
    /* 打印/PDF 里链接必须看得见颜色，否则读者不知道那是可点的 */
    .about-link-label { color: #1d4ed8 !important; font-size: 0.85rem !important; }
    .about-link-url { color: #666 !important; }
    .about-table {
      margin: 0.35rem 0 0.85rem !important;
      font-size: 0.83rem !important;
      break-inside: avoid;
    }
    .about-table td, .about-table th {
      padding: 0.28rem 0.5rem !important;
      line-height: 1.5 !important;
    }
    /* 行情 19 张卡片排成两列。
       注意不能用 CSS columns——卡片内部的指标本身是 3 列网格，外层再套
       多栏流式布局会让两套布局打架，实测数值与标签直接重叠。用 grid 排
       卡片就没这个问题，每张卡片仍是独立的块。
       同时把卡片内的指标从 3 列压到 2 列，窄栏下才排得开。 */
    .trading-group-content {
      display: grid !important;
      grid-template-columns: 1fr 1fr;
      gap: 0.5rem;
      align-items: start;
    }
    .ticker-card { break-inside: avoid; }
    .ticker-indicators {
      font-size: 0.7rem !important;
      grid-template-columns: 1fr 1fr !important;
      gap: 0.2rem 0.6rem !important;
    }
    .ticker-indicators dt { font-size: 0.66rem !important; }
    .ticker-head { margin-bottom: 0.3rem !important; }
    .ticker-signals { margin-top: 0.3rem !important; }
    .report-header { margin-bottom: 0.6rem !important; }
    .report-title { font-size: 1.6rem !important; }
  }

  /* ===== 每日简报页 ===== */
  .digest-hero {
    font-size: 1.45rem;
    line-height: 1.4;
    font-weight: 650;
    margin: 0.2rem 0 0.9rem;
    letter-spacing: -0.01em;
  }
  .digest-overview {
    font-size: 0.98rem;
    line-height: 1.85;
    color: var(--fg-soft);
    background: var(--card);
    border-left: 3px solid var(--accent);
    padding: 0.9rem 1.1rem;
    margin: 0 0 1.1rem;
    border-radius: 0 6px 6px 0;
  }
  .kw {
    background: var(--card);
    color: var(--muted);
    padding: 0.2rem 0.6rem;
    border-radius: 999px;
    font-size: 0.76rem;
  }
  .digest-list { display: flex; flex-direction: column; gap: 0.85rem; margin: 0.4rem 0 1.4rem; }
  .digest-card {
    background: var(--bg-elevated);
    border: 1px solid var(--rule);
    border-radius: 8px;
    padding: 0.95rem 1.05rem;
  }
  .digest-card-head {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.45rem;
    margin-bottom: 0.5rem;
  }
  .digest-rank {
    background: var(--accent);
    color: var(--accent-fg);
    width: 1.35rem;
    height: 1.35rem;
    border-radius: 4px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 0.75rem;
    font-weight: 600;
  }
  .digest-cat {
    background: var(--card);
    color: var(--fg-soft);
    padding: 0.14rem 0.55rem;
    border-radius: 4px;
    font-size: 0.74rem;
    font-weight: 500;
  }
  .digest-imp { padding: 0.14rem 0.5rem; border-radius: 4px; font-size: 0.72rem; margin-left: auto; }
  .digest-imp-high { background: var(--rank-high-bg); color: var(--rank-high-fg); }
  .digest-imp-mid  { background: var(--rank-mid-bg);  color: var(--rank-mid-fg); }
  .digest-imp-low  { background: var(--rank-low-bg);  color: var(--rank-low-fg); }
  .digest-title { font-size: 1.02rem; line-height: 1.5; margin: 0 0 0.25rem; font-weight: 600; }
  .digest-title a { color: var(--fg); text-decoration: none; }
  .digest-title a:hover { color: var(--link); text-decoration: underline; }
  .digest-source { font-size: 0.76rem; color: var(--muted); margin: 0 0 0.45rem; }
  .digest-summary { font-size: 0.9rem; line-height: 1.75; color: var(--fg-soft); margin: 0 0 0.5rem; }
  .digest-why {
    font-size: 0.88rem;
    line-height: 1.7;
    color: var(--fg);
    background: var(--card);
    padding: 0.55rem 0.75rem;
    border-radius: 5px;
    margin: 0;
  }
  .digest-why-label {
    font-weight: 650;
    margin-right: 0.4rem;
    color: var(--accent);
  }
  .digest-note {
    border-top: 1px solid var(--rule);
    padding-top: 0.9rem;
    font-size: 0.88rem;
    line-height: 1.75;
    color: var(--fg-soft);
  }
  .digest-note-label { font-weight: 650; margin-right: 0.4rem; color: var(--fg); }

  /* ===== 信源层级标注 ===== */
  .tier {
    display: inline-block;
    font-size: 0.68rem;
    font-weight: 500;
    padding: 0.1rem 0.4rem;
    border-radius: 3px;
    margin-right: 0.45rem;
    vertical-align: middle;
    white-space: nowrap;
  }
  .ticker-driver {
    font-size: 0.85rem;
    line-height: 1.7;
    color: var(--fg-soft);
    background: var(--card);
    padding: 0.5rem 0.7rem;
    border-radius: 5px;
    margin: 0.6rem 0 0;
  }
  .ticker-driver-label { font-weight: 650; margin-right: 0.4rem; color: var(--accent); }
  /* ── 近 3 个月 K 线（内联 SVG，见 renderCandlestick）────────────── */
  .k-chart { margin: 0.55rem 0 0; position: relative; }
  .k-chart svg {
    display: block;
    width: 100%;
    height: 150px;
    background: var(--card);
    border-radius: 5px;
    cursor: crosshair;
  }
  /* 网格线与刻度文字：存在感要低，不能抢蜡烛 */
  .k-chart .k-grid { stroke: var(--rule); stroke-width: 0.5; opacity: 0.55; }
  .k-chart .k-axis {
    fill: var(--muted);
    font-size: 9px;
    font-family: inherit;
    font-variant-numeric: tabular-nums;
  }
  .k-chart .k-cross { stroke: var(--fg-soft); stroke-width: 0.7; stroke-dasharray: 3 2; }
  /* 悬停数据条。绝对定位贴在图上沿，脚本控制左右位置 */
  .k-tip {
    position: absolute;
    top: 2px;
    display: flex;
    gap: 0.5rem;
    /* 绝对定位元素的宽度会被容器右边界挤扁，靠右悬停时整条会折成竖排
       （translateX 只是视觉位移，不改变布局宽度）。max-content 让它
       始终按内容撑开，左右位置都是同一条横排。 */
    width: max-content;
    max-width: 100%;
    background: var(--bg);
    border: 1px solid var(--rule);
    border-radius: 4px;
    padding: 0.2rem 0.45rem;
    font-size: 0.68rem;
    line-height: 1.5;
    color: var(--fg-soft);
    font-variant-numeric: tabular-nums;
    pointer-events: none;
    white-space: nowrap;
    z-index: 2;
  }
  .k-tip b { color: var(--fg); font-weight: 650; }
  .k-tip .pos { color: #d6342c; }
  .k-tip .neg { color: #17913c; }
  /* 涨红跌绿——中国习惯，读者在国内看盘，不用欧美配色 */
  .k-chart .k-up { fill: #d6342c; stroke: #d6342c; }
  .k-chart .k-down { fill: #17913c; stroke: #17913c; }
  .k-caption {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
    font-size: 0.72rem;
    color: var(--muted);
    margin-top: 0.25rem;
    font-variant-numeric: tabular-nums;
  }
  .k-caption .pos { color: #d6342c; }
  .k-caption .neg { color: #17913c; }
  .k-caption .k-range { margin-left: auto; }
  .ticker-unit { font-size: 0.72em; margin-left: 0.12em; color: var(--muted); font-weight: 500; }
  .ticker-note {
    font-size: 0.74rem;
    color: var(--muted);
    margin: 0.35rem 0 0;
  }
  .tier-lang { background: #ede9fe; color: #5b21b6; }
  .tier-first { background: #dcfce7; color: #166534; }
  .tier-media { background: var(--card); color: var(--muted); }
  @media (prefers-color-scheme: dark) {
    .tier-first { background: #14532d; color: #bbf7d0; }
    .tier-lang { background: #3b0764; color: #ddd6fe; }
  }

  .keywords { display: flex; flex-wrap: wrap; gap: 0.4rem; margin: 0 0 1.5rem; }
  .keyword {
    background: var(--card);
    color: var(--fg-soft);
    padding: 0.25rem 0.7rem;
    border-radius: 999px;
    font-size: 0.8rem;
  }

  /* ===== L2 sub-tabs ===== */
  .sub-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    margin: 1rem 0;
  }
  .sub-tab {
    background: var(--card);
    border: 1px solid transparent;
    padding: 0.5rem 1.05rem;
    border-radius: 0.5rem;
    font-size: 0.9rem;
    font-weight: 500;
    color: var(--fg-soft);
    cursor: pointer;
    font-family: inherit;
    transition: all 0.15s;
  }
  .sub-tab:hover { border-color: var(--muted); color: var(--fg); }
  .sub-tab.active {
    background: var(--accent);
    color: var(--accent-fg);
  }
  .sub-tab .count {
    font-size: 0.7rem;
    opacity: 0.75;
    margin-left: 0.4rem;
    font-weight: 400;
  }
  .sub-content { display: none; }
  .sub-content.active { display: block; }

  /* ===== L3 source-tabs ===== */
  .source-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    margin: 0.9rem 0 1.3rem;
    padding-bottom: 0.7rem;
    border-bottom: 1px solid var(--rule);
  }
  .source-tab {
    background: none;
    border: 1px solid var(--rule);
    padding: 0.35rem 0.85rem;
    border-radius: 999px;
    font-size: 0.83rem;
    color: var(--fg-soft);
    cursor: pointer;
    font-family: inherit;
    transition: all 0.15s;
  }
  .source-tab:hover { border-color: var(--muted); color: var(--fg); }
  .source-tab.active {
    background: var(--fg);
    color: var(--bg);
    border-color: var(--fg);
  }
  .source-tab .count {
    font-size: 0.7rem;
    opacity: 0.75;
    margin-left: 0.3rem;
  }
  .source-content { display: none; }
  .source-content.active { display: block; }

  /* ===== article cards in raw panels ===== */
  .article {
    padding: 1rem 0;
    border-bottom: 1px solid var(--rule);
  }
  .article:first-child { padding-top: 0; }
  .article:last-child { border-bottom: none; }
  .article-title {
    font-size: 1rem;
    margin: 0 0 0.3rem;
    font-weight: 500;
    line-height: 1.45;
  }
  .article-title a { color: var(--fg); text-decoration: none; }
  .article-title a:hover { color: var(--link); text-decoration: underline; }
  .article-meta { color: var(--muted); font-size: 0.76rem; margin: 0 0 0.35rem; }
  .article-stats {
    color: var(--muted);
    font-size: 0.8rem;
    margin: 0 0 0.4rem;
    font-feature-settings: "tnum";
  }
  .article-excerpt {
    margin: 0;
    color: var(--fg-soft);
    font-size: 0.9rem;
    line-height: 1.6;
  }
  .article-summary {
    margin: 0.55rem 0 0;
    padding: 0.6rem 0.85rem;
    background: var(--card);
    border-left: 2px solid var(--link);
    border-radius: 0.3rem;
    font-size: 0.9rem;
    line-height: 1.6;
    color: var(--fg);
  }
  .summary-label {
    display: inline-block;
    font-size: 0.68rem;
    color: var(--link);
    margin-right: 0.4rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.08em;
  }

  .empty {
    color: var(--muted);
    text-align: center;
    padding: 2rem 0;
    font-size: 0.9rem;
  }

  /* ===== trading panel ===== */
  .crypto-widgets {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 0.55rem;
    margin: 0.4rem 0 1.2rem;
  }
  @media (min-width: 720px) {
    .crypto-widgets { grid-template-columns: repeat(4, 1fr); }
  }
  .crypto-widget {
    background: var(--bg-elevated);
    border: 1px solid var(--rule);
    border-radius: 0.5rem;
    padding: 0.7rem 0.85rem;
    text-align: center;
  }
  .widget-label {
    font-size: 0.7rem;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.08em;
    margin-bottom: 0.3rem;
  }
  .widget-value {
    font-size: 1.5rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--fg);
    line-height: 1.1;
  }
  .widget-sub {
    font-size: 0.78rem;
    color: var(--muted);
    margin-top: 0.25rem;
  }
  .widget-sub.positive { color: #16a34a; }
  .widget-sub.negative { color: #dc2626; }
  @media (prefers-color-scheme: dark) {
    .widget-sub.positive { color: #4ade80; }
    .widget-sub.negative { color: #fca5a5; }
  }
  .crypto-widget.fg-fear-extreme { border-left: 4px solid #b91c1c; }
  .crypto-widget.fg-fear-extreme .widget-value { color: #b91c1c; }
  .crypto-widget.fg-fear { border-left: 4px solid #d97706; }
  .crypto-widget.fg-fear .widget-value { color: #d97706; }
  .crypto-widget.fg-neutral { border-left: 4px solid var(--muted); }
  .crypto-widget.fg-greed { border-left: 4px solid #65a30d; }
  .crypto-widget.fg-greed .widget-value { color: #65a30d; }
  .crypto-widget.fg-greed-extreme { border-left: 4px solid #16a34a; }
  .crypto-widget.fg-greed-extreme .widget-value { color: #16a34a; }
  @media (prefers-color-scheme: dark) {
    .crypto-widget.fg-fear-extreme .widget-value,
    .crypto-widget.fg-fear .widget-value { color: #fca5a5; }
    .crypto-widget.fg-greed .widget-value,
    .crypto-widget.fg-greed-extreme .widget-value { color: #4ade80; }
  }

  .trading-overview-card {
    margin: 0 0 1.5rem;
    padding: 1rem 1.3rem;
    background: var(--card);
    border-radius: 0.5rem;
    border-left: 3px solid var(--accent);
  }
  .trading-overview-card .eyebrow { display: block; margin-bottom: 0.4rem; }
  .trading-overview-text { font-size: 0.92rem; line-height: 1.75; color: var(--fg-soft); margin: 0; }

  .trading-section-title {
    font-size: 0.95rem;
    font-weight: 600;
    margin: 1.5rem 0 0.8rem;
    padding-bottom: 0.4rem;
    border-bottom: 1px solid var(--rule);
    color: var(--fg);
    letter-spacing: 0.05em;
  }

  /* picks (Sonnet's watchlist) */
  .trading-picks {
    display: grid;
    grid-template-columns: 1fr;
    gap: 0.6rem;
  }
  @media (min-width: 720px) {
    .trading-picks { grid-template-columns: 1fr 1fr; }
  }
  .trading-pick {
    background: var(--bg-elevated);
    border: 1px solid var(--rule);
    border-left: 4px solid var(--muted);
    border-radius: 0.5rem;
    padding: 0.8rem 1rem;
  }
  .trading-pick.stance-bull { border-left-color: #16a34a; }
  .trading-pick.stance-bear { border-left-color: #dc2626; }
  .trading-pick.stance-neutral { border-left-color: var(--muted); }
  .pick-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
    margin-bottom: 0.45rem;
  }
  .pick-symbol-block {
    display: flex;
    align-items: baseline;
    gap: 0.5rem;
    flex-wrap: wrap;
  }
  .pick-symbol { font-weight: 700; font-size: 1rem; color: var(--fg); }
  .pick-name { color: var(--muted); font-size: 0.82rem; }
  .pick-stance {
    font-size: 0.75rem;
    font-weight: 600;
    padding: 0.2rem 0.6rem;
    border-radius: 999px;
    white-space: nowrap;
  }
  .pick-stance-bull { background: rgba(22,163,74,0.12); color: #16a34a; }
  .pick-stance-bear { background: rgba(220,38,38,0.12); color: #dc2626; }
  .pick-stance-neutral { background: var(--card); color: var(--muted); }
  .pick-rationale { margin: 0; font-size: 0.88rem; line-height: 1.65; color: var(--fg-soft); }

  /* asset-group tabs */
  .trading-group-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    margin: 0.6rem 0 1.2rem;
  }
  .trading-group-tab {
    background: var(--card);
    border: 1px solid transparent;
    padding: 0.5rem 1rem;
    border-radius: 0.5rem;
    font-size: 0.88rem;
    font-weight: 500;
    color: var(--fg-soft);
    cursor: pointer;
    font-family: inherit;
    transition: all 0.15s;
  }
  .trading-group-tab:hover { border-color: var(--muted); color: var(--fg); }
  .trading-group-tab.active {
    background: var(--accent);
    color: var(--accent-fg);
  }
  .trading-group-tab .count {
    font-size: 0.7rem;
    opacity: 0.75;
    margin-left: 0.4rem;
    font-weight: 400;
  }
  .trading-group-content { display: none; }
  .trading-group-content.active { display: block; }

  /* ticker cards */
  .ticker-card {
    background: var(--bg-elevated);
    border: 1px solid var(--rule);
    border-radius: 0.55rem;
    padding: 0.85rem 1.1rem;
    margin-bottom: 0.7rem;
  }
  .ticker-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 1rem;
    margin-bottom: 0.65rem;
  }
  .ticker-id { min-width: 0; }
  .ticker-symbol { margin: 0; font-size: 1rem; font-weight: 700; font-family: ui-monospace, "SFMono-Regular", Menlo, monospace; }
  .ticker-name { margin: 0.15rem 0 0; font-size: 0.82rem; color: var(--muted); }
  .ticker-price-block { text-align: right; flex-shrink: 0; }
  .ticker-price { display: block; font-size: 1.05rem; font-weight: 600; font-variant-numeric: tabular-nums; }
  .ticker-pct { display: inline-block; font-size: 0.82rem; font-weight: 500; margin-top: 0.15rem; font-variant-numeric: tabular-nums; }
  .ticker-pct.positive, .positive { color: #16a34a; }
  .ticker-pct.negative, .negative { color: #dc2626; }

  .ticker-indicators {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 0.35rem 0.9rem;
    margin: 0;
    font-size: 0.82rem;
    color: var(--fg-soft);
  }
  @media (min-width: 720px) {
    .ticker-indicators { grid-template-columns: repeat(3, 1fr); }
  }
  .ticker-indicators > div { display: flex; gap: 0.4rem; align-items: baseline; min-width: 0; }
  .ticker-indicators dt { color: var(--muted); font-size: 0.74rem; margin: 0; white-space: nowrap; }
  .ticker-indicators dd { margin: 0; font-variant-numeric: tabular-nums; font-weight: 500; color: var(--fg); }
  .trend-bullish { color: #16a34a; }
  .trend-bearish { color: #dc2626; }
  .trend-neutral { color: var(--muted); }
  .rsi-overbought { color: #d97706; }
  .rsi-oversold { color: #2563eb; }

  .ticker-signals {
    margin-top: 0.65rem;
    padding-top: 0.55rem;
    border-top: 1px dashed var(--rule);
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }
  .signal-pill {
    font-size: 0.72rem;
    padding: 0.18rem 0.55rem;
    border-radius: 999px;
    font-weight: 500;
  }
  .signal-pill.tone-bull { background: rgba(22,163,74,0.13); color: #166534; }
  .signal-pill.tone-bear { background: rgba(220,38,38,0.13); color: #991b1b; }
  .signal-pill.tone-caution { background: rgba(217,119,6,0.15); color: #92400e; }
  @media (prefers-color-scheme: dark) {
    .signal-pill.tone-bull { color: #4ade80; }
    .signal-pill.tone-bear { color: #fca5a5; }
    .signal-pill.tone-caution { color: #fcd34d; }
    .trend-bullish, .positive, .ticker-pct.positive { color: #4ade80; }
    .trend-bearish, .negative, .ticker-pct.negative { color: #fca5a5; }
    .rsi-overbought { color: #fcd34d; }
    .rsi-oversold { color: #93c5fd; }
    .trading-pick.stance-bull { border-left-color: #4ade80; }
    .trading-pick.stance-bear { border-left-color: #fca5a5; }
    .pick-stance-bull { background: rgba(74,222,128,0.15); color: #4ade80; }
    .pick-stance-bear { background: rgba(252,165,165,0.15); color: #fca5a5; }
  }
  .signal-age { opacity: 0.7; font-weight: 400; }

  .trading-risk {
    margin: 1.5rem 0 0;
    padding: 0.9rem 1.2rem;
    background: var(--card);
    border-radius: 0.45rem;
    border-left: 3px solid #d97706;
  }
  .trading-risk .eyebrow { display: block; margin-bottom: 0.35rem; }
  .trading-risk p { margin: 0; font-size: 0.82rem; line-height: 1.65; color: var(--fg-soft); }

  footer {
    margin-top: 2.5rem;
    border-top: 1px solid var(--rule);
    padding-top: 1.1rem;
    color: var(--muted);
    font-size: 0.82rem;
  }
</style>
</head>
<body>
<main>
  <header class="report-header">
    <span class="eyebrow">${STR.siteTitle}</span>
    <h1 class="report-title">${date}</h1>
    ${process.env.WEB_MODE === "true" ? `<a class="archive-link" href="../archive.html">${STR.archiveLink}</a>` : ""}
  </header>

  <nav class="tabs" role="tablist">
    <button class="tab active" data-tab="digest">${STR.catDigest}<span class="count">${report.top_briefs.length}</span></button>
    ${CATEGORY_ORDER.map((c) => `<button class="tab" data-tab="${c}">${CATEGORY_LABELS[c]}<span class="count">${counts[c]}</span></button>`).join("\n    ")}
    ${trading ? `<button class="tab" data-tab="trading">${STR.catTrading}<span class="count">${trading.tickers.length}</span></button>` : ""}
    ${SAMPLE_MODE ? "" : `<button class="tab" data-tab="about">${STR.catAbout}</button>`}
  </nav>

  ${SAMPLE_MODE ? `<section class="panel" data-panel="about" data-panel-label="${STR.catAbout}">
    ${renderAboutPanel()}
  </section>` : ""}
  <section class="panel active" data-panel="digest" data-panel-label="${STR.catDigest}">
    ${renderDigestPanel(report)}
  </section>
  ${CATEGORY_ORDER.map((c) => `<section class="panel" data-panel="${c}" data-panel-label="${CATEGORY_LABELS[c]}">
    ${renderRawCategoryPanel(c, raw[c] ?? [])}
  </section>`).join("\n  ")}
  ${trading ? `<section class="panel" data-panel="trading" data-panel-label="${STR.catTrading}">${renderTradingPanel(trading)}</section>` : ""}
  ${SAMPLE_MODE ? "" : `<section class="panel" data-panel="about" data-panel-label="${STR.catAbout}">
    ${renderAboutPanel()}
  </section>`}

  <footer>
    ${STR.footer}
  </footer>
</main>
<script>
  // ── K 线悬停 ────────────────────────────────────────────────────
  // 鼠标移到图上时显示十字线和当日数据，类似行情终端但只保留必要字段。
  // 为什么要这个：原先的图只能看个大致走势，看不出具体某天是什么价位。
  //
  // 事件挂在 figure 上而不是每根蜡烛上——62 根 × 13 张图 = 800 多个元素，
  // 逐个挂监听既慢又占内存。这里按鼠标横坐标反算出是第几根。
  // 移动端没有 hover，改用 touch 事件，效果一样。
  document.querySelectorAll('.k-chart').forEach(function (fig) {
    var raw = fig.getAttribute('data-k');
    if (!raw) return;
    var data;
    try { data = JSON.parse(raw); } catch (e) { return; }
    var svg = fig.querySelector('svg');
    var tip = fig.querySelector('.k-tip');
    var cross = fig.querySelector('.k-cross');
    var plotW = parseFloat(fig.getAttribute('data-plotw'));
    var slot = parseFloat(fig.getAttribute('data-slot'));
    if (!svg || !tip || !cross) return;

    function show(clientX) {
      var box = svg.getBoundingClientRect();
      // 图是按 viewBox 等比拉伸的，先把屏幕坐标换算回 viewBox 坐标
      var vx = ((clientX - box.left) / box.width) * 620;
      var i = Math.floor(vx / slot);
      if (i < 0) i = 0;
      if (i >= data.length) i = data.length - 1;
      var d = data[i];
      var cx = slot * (i + 0.5);
      if (cx > plotW) return;
      cross.setAttribute('x1', cx);
      cross.setAttribute('x2', cx);
      cross.style.display = '';
      var chg = d.o ? ((d.c - d.o) / d.o) * 100 : 0;
      var cls = chg >= 0 ? 'pos' : 'neg';
      tip.innerHTML =
        '<b>' + d.d + '</b>' +
        '<span>开 ' + d.o + '</span>' +
        '<span>高 ' + d.h + '</span>' +
        '<span>低 ' + d.l + '</span>' +
        '<span>收 ' + d.c + '</span>' +
        '<span class="' + cls + '">' + (chg >= 0 ? '+' : '') + chg.toFixed(2) + '%</span>';
      tip.hidden = false;
      // 贴着鼠标走，但右边界压在绘图区边上——再往右就盖住价格刻度了
      var maxPct = plotW / 620;
      var pct = Math.max(0, Math.min(maxPct, (clientX - box.left) / box.width));
      tip.style.left = (pct * 100) + '%';
      // 过了一半就向左展开，否则会顶出绘图区
      tip.style.transform = 'translateX(' + (pct > 0.5 ? '-100%' : '0') + ')';
    }
    function hide() {
      cross.style.display = 'none';
      tip.hidden = true;
    }
    fig.addEventListener('mousemove', function (e) { show(e.clientX); });
    fig.addEventListener('mouseleave', hide);
    fig.addEventListener('touchstart', function (e) {
      if (e.touches[0]) show(e.touches[0].clientX);
    }, { passive: true });
    fig.addEventListener('touchmove', function (e) {
      if (e.touches[0]) show(e.touches[0].clientX);
    }, { passive: true });
    fig.addEventListener('touchend', hide);
  });

  // 支持用网址片段直接打开指定标签页，例如 …/#china-vc
  // 两个用处：把某个板块单独分享给别人；截图工具能定位到指定页面。
  function activateTab(target) {
    if (!target) return false;
    var btn = document.querySelector('.tabs > .tab[data-tab="' + target + '"]');
    if (!btn) return false;
    document.querySelectorAll('.tabs > .tab').forEach(function (b) {
      b.classList.toggle('active', b === btn);
    });
    document.querySelectorAll('.panel').forEach(function (p) {
      p.classList.toggle('active', p.dataset.panel === target);
    });
    return true;
  }
  activateTab(location.hash.replace(/^#/, ''));
  window.addEventListener('hashchange', function () {
    activateTab(location.hash.replace(/^#/, ''));
  });

  document.querySelectorAll('.tabs > .tab').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var target = btn.dataset.tab;
      if (history.replaceState) history.replaceState(null, '', '#' + target);
      document.querySelectorAll('.tabs > .tab').forEach(function (b) {
        b.classList.toggle('active', b === btn);
      });
      document.querySelectorAll('.panel').forEach(function (p) {
        p.classList.toggle('active', p.dataset.panel === target);
      });
    });
  });
  // Scope sub-tab / source-tab toggles to the parent .panel so two L1 panels
  // can share the same data-cat (e.g. tech main + community both data-cat=tech)
  // without stomping on each other's active state.
  document.querySelectorAll('.sub-tab').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var panel = btn.closest('.panel');
      if (!panel) return;
      var sub = btn.dataset.sub;
      panel.querySelectorAll('.sub-tab').forEach(function (b) {
        b.classList.toggle('active', b === btn);
      });
      panel.querySelectorAll('.sub-content').forEach(function (p) {
        p.classList.toggle('active', p.dataset.subContent === sub);
      });
    });
  });
  document.querySelectorAll('.source-tab').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var subContent = btn.closest('.sub-content');
      if (!subContent) return;
      var src = btn.dataset.source;
      subContent.querySelectorAll('.source-tab').forEach(function (b) {
        b.classList.toggle('active', b === btn);
      });
      subContent.querySelectorAll('.source-content').forEach(function (p) {
        p.classList.toggle('active', p.dataset.sourceContent === src);
      });
    });
  });
  // Trading panel: asset-group sub-tabs (US/crypto/china/commodity)
  document.querySelectorAll('.trading-group-tab').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var grp = btn.dataset.group;
      document.querySelectorAll('.trading-group-tab').forEach(function (b) {
        b.classList.toggle('active', b === btn);
      });
      document.querySelectorAll('.trading-group-content').forEach(function (p) {
        p.classList.toggle('active', p.dataset.group === grp);
      });
    });
  });
</script>
</body>
</html>`;
}

// ----- trading panel -----

const SIGNAL_TONE: Record<string, "bull" | "bear" | "caution"> = {
  "golden-cross": "bull",
  "macd-bull-cross": "bull",
  "above-sma50-sma200": "bull",
  "near-52w-high": "bull",
  "death-cross": "bear",
  "macd-bear-cross": "bear",
  "below-sma50-sma200": "bear",
  "near-52w-low": "bear",
  "rsi-overbought": "caution",
  "rsi-oversold": "caution",
};

const TREND_LABEL: Record<TickerAnalysis["trend"], string> = {
  bullish: STR.trendBullish,
  bearish: STR.trendBearish,
  neutral: STR.trendNeutral,
};

function stanceClass(stance: string): "bull" | "bear" | "neutral" {
  // Supports both legacy ("看多"/"看空") and current ("偏上行"/"偏下行")
  // stance values. The current values were chosen to avoid Sonnet's
  // "no investment advice" guardrail; rendering keeps both readable.
  if (/多|涨|上行|bull/i.test(stance)) return "bull";
  if (/空|跌|下行|bear/i.test(stance)) return "bear";
  return "neutral";
}

function fmtNum(n: number | null | undefined, dp = 2): string {
  if (n == null || !Number.isFinite(n)) return "—";
  // Use thousand separators only for prices >= 1000
  const abs = Math.abs(n);
  if (abs >= 1000) return n.toFixed(dp).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return n.toFixed(dp);
}

function fmtPct(n: number, dp = 2): string {
  const sign = n >= 0 ? "+" : "";
  return `${sign}${n.toFixed(dp)}%`;
}

/** 允许缺值的百分比。52 周高低点在日线不足一年时是 null，见 signals.ts */
function fmtPctOrDash(n: number | null | undefined, dp = 2): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return fmtPct(n, dp);
}

function renderPickCard(p: WatchlistPick): string {
  const cls = stanceClass(p.stance);
  const symbol = escapeHtml(p.symbol);
  const name = escapeHtml(p.display_name ?? p.symbol);
  const stance = escapeHtml(p.stance);
  const rationale = escapeHtml(p.rationale ?? "");
  return `<article class="trading-pick stance-${cls}">
    <header class="pick-head">
      <div class="pick-symbol-block">
        <span class="pick-symbol">${symbol}</span>
        <span class="pick-name">${name}</span>
      </div>
      <span class="pick-stance pick-stance-${cls}">${stance}</span>
    </header>
    <p class="pick-rationale">${rationale}</p>
  </article>`;
}

function renderTickerCard(t: TickerAnalysis, driver?: string): string {
  const trendCls = t.trend;
  const priceCls = t.pct1Day >= 0 ? "positive" : "negative";
  const pct5Cls = t.pct5Day >= 0 ? "positive" : "negative";
  const signals = t.signals
    .map((s) => {
      const tone = SIGNAL_TONE[s.type] ?? "caution";
      const ageSuffix =
        s.daysAgo !== undefined
          ? ` <span class="signal-age">(${s.daysAgo === 0 ? STR.signalToday : `${s.daysAgo} ${STR.signalDaysAgoSuffix}`})</span>`
          : "";
      return `<span class="signal-pill tone-${tone}">${escapeHtml(s.label)}${ageSuffix}</span>`;
    })
    .join("");
  // 指数报的是点位，不是钱。2026-12-11 之前这里对所有标的一律加货币符号，
  // 页面上于是出现「¥3633.18（上证指数）」「$24063.38（纳斯达克）」——
  // 用户指出来的 bug。只有个股才带货币符号，指数后缀「点」。
  const isIndex = t.kind === "index";
  const currencyPrefix =
    isIndex || t.kind === "fx"
      ? ""
      : t.currency === "USD"
        ? "$"
        : t.currency === "HKD"
          ? "HK$"
          : t.currency === "CNY"
            ? "¥"
            : "";
  const priceSuffix = isIndex ? '<span class="ticker-unit">点</span>' : "";
  const noteLine = t.note
    ? `<p class="ticker-note">${escapeHtml(t.note)}</p>`
    : "";
  const chart = t.chartCandles?.length
    ? renderCandlestick(t.chartCandles)
    : "";
  return `<article class="ticker-card">
    <header class="ticker-head">
      <div class="ticker-id">
        <h3 class="ticker-symbol">${escapeHtml(t.symbol)}</h3>
        <p class="ticker-name">${escapeHtml(t.displayName)}</p>
      </div>
      <div class="ticker-price-block">
        <span class="ticker-price">${currencyPrefix}${fmtNum(t.currentPrice)}${priceSuffix}</span>
        <span class="ticker-pct ${priceCls}">${fmtPct(t.pct1Day)}</span>
      </div>
    </header>
    <dl class="ticker-indicators">
      <div><dt>${STR.ticker5d}</dt><dd class="${pct5Cls}">${fmtPct(t.pct5Day)}</dd></div>
      <div><dt>${STR.tickerVs52wHigh}</dt><dd>${fmtPctOrDash(t.pct52WeekHigh, 1)}</dd></div>
      <div><dt>强弱指标 RSI</dt><dd class="rsi-${t.rsiState}">${fmtNum(t.rsi14, 1)}</dd></div>
      <div><dt>${STR.tickerTrend}</dt><dd class="trend-${trendCls}">${TREND_LABEL[t.trend]}</dd></div>
      <div><dt>20 / 50 / 200 日均价</dt><dd>${fmtNum(t.sma20)} / ${fmtNum(t.sma50)} / ${fmtNum(t.sma200)}</dd></div>
      <div><dt>${STR.tickerMacd}</dt><dd>${fmtNum(t.macd, 3)} / ${fmtNum(t.macdSignal, 3)}</dd></div>
    </dl>
    ${chart}
    ${noteLine}
    ${signals ? `<div class="ticker-signals">${signals}</div>` : ""}
    ${driver ? `<p class="ticker-driver"><span class="ticker-driver-label">${STR.tickerDriver}</span>${escapeHtml(driver)}</p>` : ""}
  </article>`;
}

/**
 * 近 3 个月日线蜡烛图，内联 SVG。
 *
 * 为什么手写 SVG 而不是引图表库：整个项目的产出是单文件 HTML，样式和交互
 * 全部内嵌，可以直接转发或离线打开（见 README「产出」一节）。引 ECharts 之类
 * 要么打破这一点，要么把几百 KB 的库塞进每天的页面里。
 *
 * 画法是最朴素的蜡烛：上下影线一条竖线，实体一个矩形。涨红跌绿按中国习惯
 * （不是欧美的涨绿跌红）——读者在国内看盘。
 *
 * viewBox 固定、宽度 100%，所以在手机上也能自适应缩放，不需要额外的响应式处理。
 */
function renderCandlestick(raw: OHLC[]): string {
  if (raw.length < 2) return "";
  // date 在整轮跑的时候是 Date 对象，但从边车 JSON 重新渲染（npm run render）
  // 时是字符串——JSON 没有日期类型。不统一的话 getMonth() 直接报错，
  // 2026-12-14 实测 npm run render 必崩。这里统一成 Date。
  const candles: OHLC[] = raw.map((c) => ({
    ...c,
    date: c.date instanceof Date ? c.date : new Date(c.date),
  }));
  // 右侧留出价格刻度，底部留出日期刻度
  const W = 620;
  const H = 150;
  const PAD_T = 8;
  const PAD_B = 18;
  const PAD_R = 46;
  const plotH = H - PAD_T - PAD_B;
  const plotW = W - PAD_R;

  const hi = Math.max(...candles.map((c) => c.high));
  const lo = Math.min(...candles.map((c) => c.low));
  const span = hi - lo || 1;
  const y = (v: number) => PAD_T + ((hi - v) / span) * plotH;

  const slot = plotW / candles.length;
  const bodyW = Math.max(slot * 0.62, 1);

  // 横向网格线 + 右侧价格刻度。5 档（含首尾）在 150px 高度上不至于拥挤
  const LEVELS = 5;
  const grid = Array.from({ length: LEVELS }, (_, i) => {
    const v = hi - (span * i) / (LEVELS - 1);
    const yy = y(v);
    return (
      `<line class="k-grid" x1="0" x2="${plotW}" y1="${yy.toFixed(1)}" y2="${yy.toFixed(1)}"/>` +
      `<text class="k-axis" x="${plotW + 4}" y="${(yy + 3).toFixed(1)}">${fmtNum(v)}</text>`
    );
  }).join("");

  // 底部日期刻度：每逢月份变化打一个，避免 62 根全标上去糊成一片
  let prevMonth = -1;
  const xAxis = candles
    .map((c, i) => {
      const m = c.date.getMonth();
      if (m === prevMonth) return "";
      prevMonth = m;
      const cx = slot * (i + 0.5);
      if (cx > plotW - 18) return ""; // 太靠右会和价格刻度叠上
      // 最左边那个居中对齐会被画布裁掉一半，改成左对齐贴边
      const anchor = cx < 14 ? "start" : "middle";
      const x = cx < 14 ? 1 : cx;
      return `<text class="k-axis" x="${Number(x).toFixed(1)}" y="${H - 5}" text-anchor="${anchor}">${m + 1}月</text>`;
    })
    .join("");

  const bars = candles
    .map((c, i) => {
      const cx = slot * (i + 0.5);
      const up = c.close >= c.open;
      // 中国习惯：涨红跌绿
      const cls = up ? "k-up" : "k-down";
      const yO = y(c.open);
      const yC = y(c.close);
      const top = Math.min(yO, yC);
      // 平盘时实体高度是 0，撑成 1px 否则这根蜡烛会整个消失
      const h = Math.max(Math.abs(yC - yO), 1);
      return (
        `<line class="${cls}" x1="${cx.toFixed(1)}" x2="${cx.toFixed(1)}" y1="${y(c.high).toFixed(1)}" y2="${y(c.low).toFixed(1)}" stroke-width="1"/>` +
        `<rect class="${cls}" x="${(cx - bodyW / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${bodyW.toFixed(1)}" height="${h.toFixed(1)}"/>`
      );
    })
    .join("");

  // 鼠标跟随的十字线，默认隐藏，由下方脚本控制
  const crosshair =
    `<line class="k-cross" x1="0" x2="0" y1="${PAD_T}" y2="${PAD_T + plotH}" style="display:none"/>`;

  // 每根蜡烛的数据塞进 data 属性，交给脚本读。只带必要字段，
  // 62 根 × 13 张图也不过几十 KB，相对整页 150KB 可以接受。
  const data = candles
    .map((c) => ({
      d: `${c.date.getFullYear()}-${String(c.date.getMonth() + 1).padStart(2, "0")}-${String(c.date.getDate()).padStart(2, "0")}`,
      o: c.open,
      h: c.high,
      l: c.low,
      c: c.close,
    }));

  const first = candles[0];
  const lastC = candles[candles.length - 1];
  const pct = ((lastC.close - first.close) / first.close) * 100;
  const d = (c: OHLC) => `${c.date.getMonth() + 1}/${c.date.getDate()}`;

  return `<figure class="k-chart" data-k='${escapeHtml(JSON.stringify(data))}' data-plotw="${plotW}" data-slot="${slot.toFixed(4)}">
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="近三个月日线">
      ${grid}${bars}${xAxis}${crosshair}
    </svg>
    <div class="k-tip" hidden></div>
    <figcaption class="k-caption">
      <span>${d(first)} → ${d(lastC)}</span>
      <span class="${pct >= 0 ? "pos" : "neg"}">区间 ${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%</span>
      <span class="k-range">最高 ${fmtNum(hi)} · 最低 ${fmtNum(lo)}</span>
    </figcaption>
  </figure>`;
}

function fearGreedTone(value: number): "fear-extreme" | "fear" | "neutral" | "greed" | "greed-extreme" {
  if (value <= 24) return "fear-extreme";
  if (value <= 44) return "fear";
  if (value <= 55) return "neutral";
  if (value <= 74) return "greed";
  return "greed-extreme";
}

function fmtBigUsd(n: number): string {
  if (n >= 1e12) return `$${(n / 1e12).toFixed(2)} T`;
  if (n >= 1e9) return `$${(n / 1e9).toFixed(1)} B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)} M`;
  return `$${n.toFixed(0)}`;
}

function renderCryptoWidgets(t: TradingSection): string {
  const fg = t.crypto_fear_greed;
  const cg = t.crypto_global;
  if (!fg && !cg) return "";
  const items: string[] = [];
  if (fg) {
    const tone = fearGreedTone(fg.value);
    items.push(`<div class="crypto-widget fg-${tone}">
      <div class="widget-label">${STR.widgetCryptoFearGreed}</div>
      <div class="widget-value">${fg.value}</div>
      <div class="widget-sub">${escapeHtml(fg.classificationCn)}</div>
    </div>`);
  }
  if (cg) {
    const tone = cg.marketCapChangePct24h >= 0 ? "positive" : "negative";
    items.push(`<div class="crypto-widget">
      <div class="widget-label">${STR.widgetCryptoCap}</div>
      <div class="widget-value">${fmtBigUsd(cg.totalMarketCapUsd)}</div>
      <div class="widget-sub ${tone}">${fmtPct(cg.marketCapChangePct24h)} / 24h</div>
    </div>`);
    items.push(`<div class="crypto-widget">
      <div class="widget-label">${STR.widgetBtcDom}</div>
      <div class="widget-value">${cg.btcDominance.toFixed(1)}%</div>
      <div class="widget-sub">ETH ${cg.ethDominance.toFixed(1)}%</div>
    </div>`);
    items.push(`<div class="crypto-widget">
      <div class="widget-label">${STR.widgetVolume24h}</div>
      <div class="widget-value">${fmtBigUsd(cg.total24hVolumeUsd)}</div>
      <div class="widget-sub">${STR.widgetActiveCoins} ${cg.activeCryptocurrencies.toLocaleString()}</div>
    </div>`);
  }
  return `<div class="crypto-widgets">${items.join("")}</div>`;
}

function renderTradingPanel(trading: TradingSection): string {
  const tickers = trading.tickers;
  // 异动归因只对科技巨头生成，模型找不到对应新闻时不会给，所以这里是稀疏的
  const driverBySymbol = new Map(
    (trading.drivers ?? []).map((d) => [d.symbol, d.reason]),
  );
  // 从 ASSET_GROUP_ORDER 初始化而不是手写字面量——分组定义在 watchlist.ts，
  // 这里再抄一份的话每次增删分组都要记得同步改两处，2026-12-11 就漏过一次。
  const groupCounts = Object.fromEntries(
    ASSET_GROUP_ORDER.map((g) => [g, 0]),
  ) as Record<AssetGroup, number>;
  for (const t of tickers) {
    const g = t.group as AssetGroup;
    groupCounts[g] = (groupCounts[g] ?? 0) + 1;
  }

  const groupTabs = ASSET_GROUP_ORDER.map(
    (g, i) =>
      `<button class="trading-group-tab${i === 0 ? " active" : ""}" data-group="${g}">${escapeHtml(ASSET_GROUP_LABELS_LOCALIZED[g])}<span class="count">${groupCounts[g] ?? 0}</span></button>`,
  ).join("");

  const groupPanels = ASSET_GROUP_ORDER.map((g, i) => {
    const groupTickers = tickers.filter((t) => t.group === g);
    // 原版这里给加密货币分组挂了恐慌贪婪指数等小组件；本 fork 已无加密分组。
    return `<div class="trading-group-content${i === 0 ? " active" : ""}" data-group="${g}">
      ${groupTickers.length === 0 ? `<p class="empty">${STR.emptyGroup}</p>` : groupTickers.map((t) => renderTickerCard(t, driverBySymbol.get(t.symbol))).join("")}
    </div>`;
  }).join("");

  const overview = escapeHtml(trading.market_overview ?? "");
  const risk = escapeHtml(trading.risk_caveat ?? "");

  return `<section class="trading-overview-card">
    <span class="eyebrow">${STR.tradingMarketOverview}</span>
    <p class="overview-text trading-overview-text">${overview}</p>
  </section>

  ${
    trading.watchlist.length > 0
      ? `<section class="trading-watchlist">
    <h2 class="category-title trading-section-title">${STR.tradingTodayFocus}</h2>
    <div class="trading-picks">
      ${trading.watchlist.map(renderPickCard).join("\n")}
    </div>
  </section>`
      : ""
  }

  <section class="trading-tickers">
    <h2 class="category-title trading-section-title">${STR.tradingAllAssets}</h2>
    <nav class="trading-group-tabs">${groupTabs}</nav>
    <div class="trading-group-contents">${groupPanels}</div>
  </section>

  ${
    risk
      ? `<section class="trading-risk">
    <span class="eyebrow">${STR.tradingRiskCaveat}</span>
    <p>${risk}</p>
  </section>`
      : ""
  }`;
}

// ----- markdown -----

function renderBriefMarkdown(b: BriefItem, rank: number): string {
  const importance = Number.isFinite(b.importance) ? b.importance : 0;
  const cat = CATEGORY_DIGEST_LABELS[b.category as Category] ?? "";
  const tier = b.tier === "first" ? STR.tierFirst : STR.tierMedia;
  const meta = [cat, tier, b.source, `${STR.mdImportance} ${importance}/10`]
    .filter(Boolean)
    .join(" · ");
  return `### ${rank}. [${b.title}](${b.url})\n${meta}\n\n${b.summary}\n`;
}

export function renderMarkdown(report: DailyReport, date: string): string {
  const blocks: string[] = [];
  blocks.push(`# ${STR.siteTitle} · ${date}\n`);
  if (report.hero_headline) blocks.push(`> ${report.hero_headline}\n`);
  if (report.daily_overview) {
    blocks.push(`## ${STR.mdTodayOverview}\n\n${report.daily_overview}\n`);
  }
  if (report.top_briefs.length > 0) {
    blocks.push(
      `## ${STR.catDigest}\n\n${report.top_briefs
        .map((b, i) => renderBriefMarkdown(b, i + 1))
        .join("\n")}\n`,
    );
  }
  if (report.editor_note) {
    blocks.push(`## ${STR.mdEditorNote}\n\n${report.editor_note}\n`);
  }
  if (report.keywords.length > 0) {
    blocks.push(
      `## ${STR.mdTodayKeywords}\n\n${report.keywords.map((k) => `\`#${k}\``).join(" ")}\n`,
    );
  }
  return blocks.filter(Boolean).join("\n");
}
