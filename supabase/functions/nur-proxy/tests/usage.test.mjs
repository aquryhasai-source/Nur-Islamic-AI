// Run: node --experimental-strip-types --test supabase/functions/nur-proxy/tests/usage.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { UsageTracker } from "../usage.ts";

test("sums per role and overall", () => {
  const t = new UsageTracker();
  t.add("grade", "m120", { prompt_tokens: 1000, completion_tokens: 200 });
  t.add("generate", "m20", { prompt_tokens: 2000, completion_tokens: 400 });
  t.add("verify", "m20", { prompt_tokens: 500, completion_tokens: 100 });
  t.add("verify", "m20", { prompt_tokens: 500, completion_tokens: 100 });
  const s = t.summary();
  assert.equal(s.calls, 4); assert.equal(s.prompt, 4000); assert.equal(s.completion, 800); assert.equal(s.total, 4800);
  assert.deepEqual(s.by_role.verify, { model: "m20", calls: 2, prompt: 1000, completion: 200 });
});
test("missing or garbage usage is counted as a call, adds zero tokens and is flagged", () => {
  const t = new UsageTracker();
  t.add("generate", "m", undefined);
  t.add("grade", "m", { prompt_tokens: "x", completion_tokens: -5 });
  t.add("verify", "m", null);
  const s = t.summary();
  assert.equal(s.calls, 3); assert.equal(s.total, 0); assert.equal(s.missing_usage, 2);
});
test("trackers are independent (no shared state between requests)", () => {
  const a = new UsageTracker(), b = new UsageTracker();
  a.add("generate", "m", { prompt_tokens: 10, completion_tokens: 5 });
  assert.equal(b.summary().calls, 0);
});
