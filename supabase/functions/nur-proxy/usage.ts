// usage.ts — per-request token accounting for model calls (Groq). Pure, dependency-free, unit-tested offline.
// One tracker per request (never module-level: edge isolates serve concurrent requests). Holds counts only, no text.

export interface RawUsage { prompt_tokens?: unknown; completion_tokens?: unknown; total_tokens?: unknown }

interface RoleTotals { model: string; calls: number; prompt: number; completion: number }

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : 0);

export class UsageTracker {
  private roles = new Map<string, RoleTotals>();
  private missing = 0;

  /** role: "generate" | "grade" | "verify". Call once per successful model response. */
  add(role: string, model: string, u?: RawUsage | null): void {
    const r = this.roles.get(role) ?? { model, calls: 0, prompt: 0, completion: 0 };
    r.model = model;
    r.calls += 1;
    if (u && typeof u === "object") {
      r.prompt += num(u.prompt_tokens);
      r.completion += num(u.completion_tokens);
    } else {
      this.missing += 1;
    }
    this.roles.set(role, r);
  }

  summary() {
    let calls = 0, prompt = 0, completion = 0;
    const by_role: Record<string, RoleTotals> = {};
    for (const [k, v] of this.roles) {
      calls += v.calls; prompt += v.prompt; completion += v.completion;
      by_role[k] = { ...v };
    }
    return { calls, prompt, completion, total: prompt + completion, missing_usage: this.missing, by_role };
  }
}
