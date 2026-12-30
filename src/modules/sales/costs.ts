/**
 * What calls and messages cost (G12-A). Rates and budgets come from the environment, in AUD. A missing rate gives an
 * unknown cost (null), never zero, so a total is not quietly too low.
 */
type Env = Readonly<Record<string, string | undefined>>;

export type CostSettings = {
  voicePerMinute: number | null; phonePerMinute: number | null; inputPerMillionTokens: number | null; outputPerMillionTokens: number | null; sms: number | null;
  dailyBudget: number | null; costPerContactBudget: number | null;
};

export type CostRow = {
  tenantId: string; actionId: string; talkSeconds: number | null; inputTokens: number | null; outputTokens: number | null;
  modelCost: number | null; voiceCost: number | null; phoneCost: number | null; recordedAt: string;
};

export interface CostStore {
  /** A second save for the same action replaces the first. */
  save(row: CostRow): Promise<void>;
  list(tenantId: string, from: string): Promise<CostRow[]>;
}

export function costSettings(env: Env = process.env): CostSettings {
  const amount = (name: string) => {
    const raw = env[name]?.trim();
    const value = raw ? Number(raw) : NaN;
    return Number.isFinite(value) && value >= 0 ? value : null;
  };
  return {
    voicePerMinute: amount("AI_SALES_RATE_VOICE_PER_MINUTE"), phonePerMinute: amount("AI_SALES_RATE_PHONE_PER_MINUTE"),
    inputPerMillionTokens: amount("AI_SALES_RATE_INPUT_PER_MTOKEN"), outputPerMillionTokens: amount("AI_SALES_RATE_OUTPUT_PER_MTOKEN"),
    sms: amount("AI_SALES_RATE_SMS"), dailyBudget: amount("AI_SALES_DAILY_BUDGET"), costPerContactBudget: amount("AI_SALES_COST_PER_CONTACT_BUDGET"),
  };
}

const rounded = (value: number) => Math.round(value * 1_000_000) / 1_000_000;

export function callCost(settings: CostSettings, usage: { talkSeconds: number; inputTokens: number | null; outputTokens: number | null }) {
  const perMinute = (rate: number | null) => rate === null ? null : rounded(rate * usage.talkSeconds / 60);
  const { inputPerMillionTokens: input, outputPerMillionTokens: output } = settings;
  const modelCost = input === null || output === null || usage.inputTokens === null || usage.outputTokens === null
    ? null : rounded((input * usage.inputTokens + output * usage.outputTokens) / 1_000_000);
  return { modelCost, voiceCost: perMinute(settings.voicePerMinute), phoneCost: perMinute(settings.phonePerMinute) };
}
