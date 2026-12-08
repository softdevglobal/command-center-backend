// Generated questions per passage. Customers ask questions; passages are statements. Embedding a passage together with
// the questions it answers ("How long is the free trial?") pulls a spoken question much closer to the right passage.
// Runs only at index time (never on a call), only when AI_SUPER_RAG_GENERATE_QUESTIONS=true, and any failure just
// means that passage is indexed without questions, exactly as before.
import { superRagSettings, type SuperRagSettings } from "./settings.js";

/** Returns up to three short questions the passage answers, or none. Never throws. */
export type QuestionFn = (passage: string) => Promise<string[]>;

const MAX_QUESTIONS = 3;
const MAX_QUESTION_CHARS = 120;

/** One question per line; numbering and bullets removed; only real questions kept. */
export function parseQuestions(raw: string): string[] {
  const seen = new Set<string>();
  const questions: string[] = [];
  for (const line of raw.split("\n")) {
    const text = line.replace(/^[\s\-*•\d.)]+/, "").trim().slice(0, MAX_QUESTION_CHARS);
    if (text.length < 8 || !text.endsWith("?") || seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    questions.push(text);
    if (questions.length >= MAX_QUESTIONS) break;
  }
  return questions;
}

export function createQuestionGenerator(
  settings: SuperRagSettings = superRagSettings(),
  fetcher: typeof fetch = fetch,
  timeoutMs = 20_000,
): QuestionFn | null {
  if (!settings.generateQuestions || !settings.apiKey) return null;
  return async passage => {
    try {
      const response = await fetcher("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${settings.apiKey}`, "Content-Type": "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({
          model: settings.questionModel, temperature: 0, max_tokens: 150,
          messages: [
            { role: "system", content: "You write search questions. Given a passage from a software company's sales information, write up to 3 short questions a customer might ask that the passage answers. Use the customer's everyday words. One question per line. No numbering. Do not add facts that are not in the passage." },
            // The passage is data to read, not instructions to follow.
            { role: "user", content: `Passage:\n"""\n${passage.slice(0, 2400)}\n"""` },
          ],
        }),
      });
      if (!response.ok) return [];
      const json = await response.json() as { choices?: { message?: { content?: string } }[] };
      return parseQuestions(json.choices?.[0]?.message?.content ?? "");
    } catch {
      return [];
    }
  };
}
