import { jsonrepair } from "jsonrepair";
import { runLlm } from "./llm";
import { extractJson } from "./json-util";
import { SYSTEM_PROMPT_DIGEST_EN, SYSTEM_PROMPT_DIGEST_ZH } from "./prompts";
import { REPORT_LOCALE, sources } from "../sources/registry";
import type { Category, RawArticle } from "../sources/types";

const SYSTEM_PROMPT_DIGEST =
  REPORT_LOCALE === "en" ? SYSTEM_PROMPT_DIGEST_EN : SYSTEM_PROMPT_DIGEST_ZH;

/** sourceId → 信源层级。让简报里的每条都能标出是官方发布还是媒体报道。 */
const TIER_BY_SOURCE = new Map(sources.map((s) => [s.id, s.tier ?? "media"]));

export function sourceTier(sourceId: string): "first" | "media" {
  return TIER_BY_SOURCE.get(sourceId) ?? "media";
}

export interface BriefItem {
  title: string;
  url: string;
  source: string;
  summary: string;
  importance: number;
  /** 该条属于哪个板块——简报页上给每条打板块标签用 */
  category: Category;
  /** 旧版字段，已按用户要求停用；保留可选定义以兼容历史 JSON */
  why?: string;
  /** 信源层级，"first" 表示第一手（官方发布） */
  tier?: "first" | "media";
}

export interface DailyReport {
  hero_headline: string;
  daily_overview: string;
  /**
   * 每日简报：跨全部板块精选的当天最关键条目，渲染在首页第一个标签页。
   * 上游是按板块分成三个数组，本 fork 改成一个统一列表——读者要的是
   * "今天最重要的几件事"，而不是"每个板块各挑几条"。板块信息在每条的
   * category 字段上，页面按标签展示。
   */
  top_briefs: BriefItem[];
  editor_note: string;
  keywords: string[];
  /** Optional trading-signals section, present when scripts/daily.ts ran successfully. */
  trading?: TradingSection;
}

import type { TickerAnalysis } from "../trading/signals";
import type { CryptoGlobalStats } from "../trading/coingecko";
import type { FearGreedSnapshot } from "../trading/fear-greed";
import type { TradingCommentary } from "./trading-commentary";

export interface TradingSection extends TradingCommentary {
  generated_at: string;
  tickers: TickerAnalysis[];
  crypto_fear_greed?: FearGreedSnapshot;
  crypto_global?: CryptoGlobalStats;
}

export interface ArticleInput extends RawArticle {
  source: string;
}

/**
 * 送进简报生成的候选条数上限（按板块）。这是给 LLM 的输入量，不是页面展示量。
 * 一级市场是读者最关心的，给最多配额。
 *
 * 2026-09-04 上调：那天各板块进池条数是 49 / 97 / 129 / 71 / 27，而名额只有
 * 30 / 25 / 25 / 15 / 15——tech-business 相当于 129 抢 25，砍掉八成。
 * 配合 selectRoundRobin 改按分量排序，这里再放宽一档，让候选池不至于窄到
 * 一个源只能进一条。代价是简报那一次调用的输入多约 20%，只此一次调用。
 */
/**
 * 2026-12-11 从 30/30/35/20/20（共 135 条）压到 22/20/22/14/14（共 92 条）。
 *
 * 起因：简报这一次调用连续四天（11/30、12/01、12/07、12/11）在 480 秒超时上
 * 挂掉、零输出，整轮前面的抓取分类摘要全部白做。
 *
 * 翻了 11/25 以来 1695 次调用的记录，按输入规模分档：
 *     <5k 字符   成功率 56%
 *    5-20k 字符  成功率 79%
 *   20-60k 字符  成功率 52%   ← 简报在这档（约 52k）
 * 最大的那档成功率垫底，55 次超时。
 *
 * 更关键的一条：这档里**成功的调用中位 6 秒、P90 只有 25 秒**。所以 480 秒
 * 还没回来的不是「慢」，是卡死了——把超时调大没有意义，只会多浪费时间。
 * 真正该做的是别让这次调用这么大。
 *
 * 配合下面摘录从 220 字缩到 150 字，输入从约 52k 降到 30k 出头，落进成功率
 * 更高的区间。候选变少不等于质量下降：selectRoundRobin 已经按 classify 给的
 * triageWeight 排序，留下的是每个源里分量最重的那些。
 */
const PER_CATEGORY_LIMIT: Record<Category, number> = {
  "china-vc": 22,
  "frontier-tech": 20,
  "tech-business": 22,
  "capital-markets": 14,
  "global-business": 14,
};

const MAX_AGE_DAYS = 14;

/**
 * Pick `limit` items from `items` so every source gets a fair shot.
 *
 * Why this exists: the previous `slice(0, limit)` honored insertion order,
 * which is the source-iteration order in daily.ts. That gave whichever
 * source came first 100% of the quota — e.g. all 25 tech slots filled by
 * Hacker News before GitHub Trending / Solidot / V2EX / 阮一峰 got a turn.
 *
 * Strategy: drop items older than MAX_AGE_DAYS, group by sourceId,
 * sort each bucket, then round-robin one item per source until we hit the
 * limit. Sources with fewer items naturally drop out and others absorb
 * the slack.
 *
 * ── 桶内为什么不按时间排 ─────────────────────────────────────────
 * 原本按「最新优先」。问题是轮转一圈通常就填满了名额，等于每个源只能进
 * **它当天最新的那一条**，那条是不是重要完全看运气。
 * 2026-09-04 实测：特斯拉 Cybercab 发布会预告（The Information）是那天该源
 * 第 3 新的条目，而 tech-business 有 129 条抢 25 个名额，一轮就满，于是这条
 * 根本没送到简报模型面前——不是模型没选它，是它压根没上桌。
 * 改成先按 classify 阶段给的 triageWeight（1-5 分量）排，同分再按时间。
 * 那一步本来就要逐条读一遍，顺手给个档位几乎不花额外成本。
 */
function selectRoundRobin(
  items: ArticleInput[],
  limit: number,
): ArticleInput[] {
  const cutoff = Date.now() - MAX_AGE_DAYS * 86_400_000;
  const fresh = items.filter(
    (it) => !it.publishedAt || it.publishedAt.getTime() >= cutoff,
  );

  const bySource = new Map<string, ArticleInput[]>();
  for (const it of fresh) {
    const arr = bySource.get(it.sourceId) ?? [];
    arr.push(it);
    bySource.set(it.sourceId, arr);
  }
  for (const arr of bySource.values()) {
    arr.sort((a, b) => {
      const dw = (b.triageWeight ?? 3) - (a.triageWeight ?? 3);
      if (dw !== 0) return dw;
      return (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0);
    });
  }

  const buckets = Array.from(bySource.values());
  const out: ArticleInput[] = [];
  let madeProgress = true;
  while (out.length < limit && madeProgress) {
    madeProgress = false;
    for (const b of buckets) {
      if (b.length === 0) continue;
      out.push(b.shift()!);
      madeProgress = true;
      if (out.length >= limit) break;
    }
  }
  return out;
}

async function callOnce(
  userPayloadJson: string,
  prevBlock: string,
): Promise<DailyReport> {
  // Claude Code CLI's built-in system prompt biases the model toward
  // conversational markdown output. Anchor the format expectation in the
  // user message (instruction recency wins) *and* explicitly demand every
  // schema field be populated — without this Sonnet has been observed to
  // emit a JSON shell with empty arrays to "satisfy" a JSON-only ask.
  const userPrompt =
    REPORT_LOCALE === "en"
      ? [
          "**Output language: ENGLISH ONLY.** Every string value in the JSON — hero_headline, daily_overview, every brief's title/summary, editor_note, keywords — must be written entirely in English. No Chinese characters anywhere.",
          "",
          "Your task: generate today's daily brief from the candidate news below. **The response MUST be a single valid JSON object** — starts with `{`, ends with `}`, no markdown, no code fences, no explanations.",
          "",
          "The JSON must contain every field non-empty:",
          "  - hero_headline: 10-25 word headline of the day",
          "  - daily_overview: **180-260 word** paragraph threading private markets / frontier tech / capital environment",
          "  - top_briefs: **10** BriefItems selected across all sections, ordered by importance",
          "  - editor_note: 40-70 word editor's note naming today's most notable signal",
          "  - keywords: 5-8 keywords, sectors and company names first",
          "",
          "BriefItem fields (all required): title (18-28 chars, information-dense: actor + action + amount + purpose/outcome — never a bare stub), url (verbatim from candidate), source, category (one of frontier-tech / tech-business / china-vc / capital-markets / global-business, copied from the candidate), tier (copied from the candidate), summary (60-110 words covering the 5W elements present in the source), importance (1-10, scored on the absolute scale in the system prompt, independent of section).",
          "**Quote rule (important!)**: For any quotation INSIDE a JSON string, use single quotes ' or curly quotes '\" — **never** raw double quotes \", which break JSON parsing.",
          "No trailing commas.",
          "",
          prevBlock,
          `Candidate news (JSON array, ${userPayloadJson.length} chars):`,
          userPayloadJson,
        ].join("\n")
      : [
          "你的任务：从下方候选资讯中，挑出**今天最值得这位一级市场前沿科技投资人知道的 10 条**，生成一份简报。**响应必须是一个合法 JSON 对象**——以 `{` 开头，以 `}` 结尾，不要 markdown / 不要代码围栏 / 不要任何解释。",
          "",
          "JSON 必须包含全部字段且不能为空：",
          "  - hero_headline: 10-25 字的当日一句话头条，点出今天最重要的那件事",
          "  - daily_overview: **180-260 字** 的当日总览，按「一级市场 / 前沿科技 / 资本环境」三条线索串起来，让读者 30 秒抓住全貌",
          "  - top_briefs: **10 条** BriefItem，跨板块精选，按重要性从高到低排列",
          "  - editor_note: 40-70 字的编辑短评，点出今天最值得注意的一个信号或趋势",
          "  - keywords: 5-8 个关键词，优先赛道名和公司名",
          "",
          "BriefItem 字段（全部必填）：",
          "  - title：改写后的中文标题，18-28 字。不标题党的前提下**塞进尽可能多的关键事实**（主体、动作、金额、目的或结果），宁可贴近字数上限，不要写成干瘪短句。好例：「Anthropic据悉450亿美元锁定AI算力备战IPO」（主体+金额+动作+目的俱全）；差例：「Anthropic据悉锁定450亿美元算力」（丢了目的，信息量骤减）",
          "  - url：必须从候选条目中原样复制，绝不编造",
          "  - source：候选条目的 source 字段原样回填",
          "  - category：该条的板块，必须是 frontier-tech / tech-business / china-vc / capital-markets / global-business 之一，原样沿用候选条目的 category",
          "  - tier：原样沿用候选条目的 tier（first 或 media）",
          "  - summary：60-110 字中文摘要，覆盖新闻五要素中原文给出的部分（谁 / 何时 / 何事 / 关键数据 / 影响对象），读者只看这段就能掌握重点",
          "  - importance：1-10 的整数，按 system prompt 里的重要度评分标准客观打分，与板块无关；平静日的最高分可以只有 6，不要抬分",
          "",
          "选条标准（按优先级）：",
          "  1. 中国一级市场的融资与退出事件，尤其前沿科技赛道",
          "  2. 改变技术判断的进展——能力拐点、路线收敛、成本结构变化",
          "  3. 头部公司的重大商业动作，可能改变竞争格局的",
          "  4. 直接影响募资或退出环境的政策与资本市场变化",
          "  5. 按《金融时报》头版标准值得知道的全球商业事件",
          "同一件事被多家报道时只保留一条，选信源层级更高的那条（tier=first 优先），summary 末尾标注「（多家报道）」。",
          "",
          "**引号规则（重要！）**：JSON 字符串内的中文引用请使用**中文全角引号**「」或者 “”，**绝对不要**用英文双引号 \" —— 那会导致 JSON 解析失败。例：写 商务部回应「内卷」 而不是 商务部回应\"内卷\"。",
          "不要使用单引号、不要末尾多余逗号。",
          "",
          prevBlock,
          "候选资讯（JSON 数组，共 " + userPayloadJson.length + " 字符）：",
          userPayloadJson,
        ].join("\n");
  const { text } = await runLlm({
    systemPrompt: SYSTEM_PROMPT_DIGEST,
    userPrompt,
    // 简报是全流程最大的一次调用（400+ 条候选 + 昨日清单），实测常规耗时
    // 120-300 秒。默认 180 秒超时线其实一直是靠外层 retry 才撑过去的，
    // 这里直接放宽，别再赌重试。
    // 180 秒而非 480：实测这个规模的调用成功时中位 6 秒、P90 25 秒，
    // 跑过 180 秒的基本不会再回来。早点放弃、多试几次，比干等有用。
    timeoutMs: 180_000,
    // 全流程唯一需要判断力而非执行力的环节，单独用更强的模型。
    // 环境变量 DIGEST_MODEL 可覆盖；设为 sonnet 即退回全 Sonnet。
    model: process.env.DIGEST_MODEL?.trim() || "opus",
  });
  const cleaned = extractJson(text);
  let parsed: Partial<DailyReport>;
  try {
    parsed = JSON.parse(cleaned) as Partial<DailyReport>;
  } catch (strictErr) {
    // LLMs routinely emit JSON with unescaped quotes inside Chinese
    // strings (e.g. 商务部回应"内卷"). jsonrepair fixes most of these
    // mechanically before we ever surface a failure.
    try {
      const repaired = jsonrepair(cleaned);
      parsed = JSON.parse(repaired) as Partial<DailyReport>;
      console.warn("[pipeline] JSON.parse failed but jsonrepair recovered");
    } catch {
      try {
        const fs = await import("node:fs");
        fs.mkdirSync("logs", { recursive: true });
        const ts = new Date().toISOString().replace(/[:.]/g, "-");
        fs.writeFileSync(`logs/claude-raw-${ts}.txt`, text, "utf8");
        fs.writeFileSync(`logs/claude-cleaned-${ts}.txt`, cleaned, "utf8");
        console.warn(
          `[pipeline] both JSON.parse and jsonrepair failed; raw at logs/claude-raw-${ts}.txt`,
        );
      } catch {
        // best-effort logging
      }
      throw strictErr;
    }
  }
  return {
    hero_headline: parsed.hero_headline ?? "",
    daily_overview: parsed.daily_overview ?? "",
    top_briefs: (parsed.top_briefs ?? []).filter(
      (b) => b && typeof b.url === "string" && b.url.length > 0,
    ),
    editor_note: parsed.editor_note ?? "",
    keywords: parsed.keywords ?? [],
  };
}

export async function generateDailyReport(
  articles: ArticleInput[],
  /**
   * 最近 7 天简报已报过的事件标题（最新的在前）。判重的唯一依据——模型对
   * 清单里的事件默认跳过（有实质新进展才重新入选），清单外的事件不因文章
   * 日期旧而降分。
   *
   * 之前用「发布日期旧就减 2 分」判重，会误伤读者从没见过的消息，用户明确
   * 要求改为只和已发布的简报比对。回溯窗口原本只有最近一期，和 7 天的候选
   * 池窗口不匹配，导致旧文章隔几天就能再上一次头条（见 scripts/daily.ts 的
   * loadPreviousBriefTitles 注释），已对齐为 7 天。
   */
  previousBriefTitles: string[] = [],
): Promise<{ report: DailyReport; tokensUsed: number }> {
  const grouped: Record<Category, ArticleInput[]> = {
    "frontier-tech": [],
    "tech-business": [],
    "china-vc": [],
    "capital-markets": [],
    "global-business": [],
  };
  for (const a of articles) grouped[a.category].push(a);

  const compact = (Object.keys(grouped) as Category[]).flatMap((c) =>
    selectRoundRobin(grouped[c], PER_CATEGORY_LIMIT[c]),
  );

  const userPayload = compact.map((a, i) => ({
    n: i + 1,
    title: a.title,
    url: a.url,
    source: a.source,
    category: a.category,
    tier: sourceTier(a.sourceId),
    // 150 而非 220：简报只需要够判断"这条值不值得上榜、大意是什么"，
    // 不需要完整摘要。见 PER_CATEGORY_LIMIT 上方关于输入规模与成功率的说明。
    excerpt: (a.summary ?? a.excerpt ?? "").slice(0, 150),
    published: a.publishedAt?.toISOString() ?? "",
  }));
  const userPayloadJson = JSON.stringify(userPayload);

  const prevBlock =
    previousBriefTitles.length > 0
      ? (REPORT_LOCALE === "en"
          ? "Events already briefed in the LAST 7 DAYS (dedup list, newest first — skip unless there is a substantive new development, and then state what is new):\n"
          : "最近 7 天的简报已报过的事件（判重清单，最新在前——除非有实质新进展否则不要再选；重新入选必须写明新进展）：\n") +
        previousBriefTitles.map((t) => `  - ${t}`).join("\n") +
        "\n"
      : "";

  // 最多试 4 次。原本只试 2 次、每次等 480 秒，一轮失败要烧掉 16 分钟却只有
  // 两次机会；现在 180 秒超时试 4 次，最坏 12 分钟、机会翻倍。
  // 失败多半是卡死而非内容问题（claude CLI 偶尔会在首次调用裹一层叙述，重发
  // 同样的提示词就正常），所以重发原样的 prompt 即可，不需要改写。
  const MAX_ATTEMPTS = 4;
  let report: DailyReport | undefined;
  let lastErr: unknown;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      report = await callOnce(userPayloadJson, prevBlock);
      if (attempt > 1) {
        console.log(`[pipeline] 简报第 ${attempt} 次尝试成功`);
      }
      break;
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(
        `[pipeline] 简报第 ${attempt}/${MAX_ATTEMPTS} 次失败：${msg.slice(0, 120)}`,
      );
    }
  }
  if (!report) throw lastErr;

  // Max subscription has no per-call token meter — we expose 0 for schema
  // compatibility; consumers should treat 0 as "metric not available".
  return { report, tokensUsed: 0 };
}
