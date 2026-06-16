/**
 * Two-tier query streaming implementation for WikiLlmService.
 * 
 * Flow:
 *   Step 1: Search Wiki knowledge pages → score → answer
 *   Step 2: LLM self-evaluate confidence (+ keyword score check)
 *   Step 3: If insufficient → fallback to raw source files (Map-Reduce)
 *   Step 4: Auto-learn → save extracted knowledge back to Wiki
 *   Step 5: Merge Wiki answer + raw file supplement → final answer
 *
 * This file exports a single generator function that should be called
 * from WikiLlmService.queryStreaming with `this` bound to the service.
 */

// Confidence threshold: below this triggers raw file fallback
export const CONFIDENCE_THRESHOLD = 0.6;
// Min keyword score for wiki pages — below this on best page triggers fallback
export const WIKI_SCORE_LOW_THRESHOLD = 3;

/**
 * Ask LLM to self-evaluate how confident its wiki-based answer is.
 * Returns a number between 0 and 1.
 */
export function buildConfidencePrompt(question: string, wikiAnswer: string): {
  systemPrompt: string;
  userMsg: string;
} {
  const systemPrompt = `You are a quality evaluator. Given a question and an answer derived from a knowledge base, evaluate the answer's completeness and confidence.

Rate on a scale of 0.0 to 1.0:
- 1.0 = answer is complete, specific, with concrete data/numbers
- 0.7 = answer is mostly complete but may lack some details
- 0.4 = answer is partial, vague, or missing key information
- 0.1 = answer is mostly "I don't know" or irrelevant

Respond with ONLY a JSON object: {"confidence": <number>, "reason": "<brief reason in Chinese>"}`;

  const userMsg = `问题: ${question}\n\n回答:\n${wikiAnswer.slice(0, 3000)}`;

  return { systemPrompt, userMsg };
}

/**
 * Build the prompt for synthesizing wiki answer + raw file extractions.
 */
export function buildMergePrompt(
  question: string,
  wikiAnswer: string,
  rawExtractions: string[],
  queryPrompt: string,
): { systemPrompt: string; userMsg: string } {
  const combined = rawExtractions
    .map((ext, i) => `=== 原始资料提取 ${i + 1} ===\n${ext}`)
    .join('\n\n');

  const systemPrompt = `${queryPrompt}

你现在有两个信息来源：
1. Wiki 知识库的初步回答（可能不完整）
2. 从原始资料文件中提取的补充数据

请将两个来源合并为完整、准确的回答。原始资料的具体数字和细节优先。

⛔ 最高优先级规则：如果两个来源都没有用户查询的数据，直接说明"未找到该数据"。严禁用其他年份或维度的数据推测、推断、虚构目标数据。不要生成任何"推断依据"或"合理推测"内容。`;

  const userMsg = `Wiki知识库回答:\n${wikiAnswer}\n\n---\n\n原始资料补充:\n${combined}\n\n---\n\n原始问题: ${question}`;

  return { systemPrompt, userMsg };
}

/**
 * Build a prompt to generate wiki page content from raw file extractions,
 * so the knowledge is saved for future queries.
 */
export function buildAutoLearnPrompt(
  question: string,
  rawExtractions: string[],
): { systemPrompt: string; userMsg: string } {
  const combined = rawExtractions.join('\n\n---\n\n');

  const systemPrompt = `You are a wiki knowledge organizer. Given data extracted from raw source files during a Q&A session, create structured wiki page(s) to preserve this knowledge.

Rules:
- Create 1-3 focused wiki pages from the extracted data
- Each page must have frontmatter with title, type, tags, source_file
- Organize by topic, not by source file
- Include ALL specific data (numbers, dates, names) — do not summarize away details
- Write in Chinese if source is Chinese
- Output a JSON array: [{"path": "wiki/...", "content": "---\ntitle: ...\n---\n\n..."}]
- Paths should be under wiki/entities/ or wiki/summaries/ or wiki/concepts/
- Respond ONLY with valid JSON`;

  const userMsg = `触发问题: ${question}\n\n原始资料提取:\n${combined}`;

  return { systemPrompt, userMsg };
}
