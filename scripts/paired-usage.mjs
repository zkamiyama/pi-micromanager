// Older snapshots have no price ledger. Use only rows for the exact admitted
// workflow and run. Never infer missing costs from the other trial's model.
const fields = ["input", "output", "cacheRead", "cacheWrite"];
export function trialUsage(db, project, workspace, workflow) {
  const available = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='model_usage'").get();
  const query = available && db.prepare(`
    SELECT ordinal, input, output, cache_read AS cacheRead, cache_write AS cacheWrite, usd
    FROM model_usage WHERE run_key=? AND project=? AND workspace=? AND workflow=?
      AND seat=? AND kind=? AND provider=? AND model=?
  `);
  let measured = 0, priced = 0, usd = 0;
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  return {
    add(key, requests, seat, job) {
      if (!query) return;
      const ordinals = new Set();
      for (const row of query.iterate(key, project, workspace, workflow, seat, job.kind, job.model.provider, job.model.model)) {
        if (!Number.isSafeInteger(row.ordinal) || row.ordinal < 1 || row.ordinal > requests || ordinals.has(row.ordinal))
          throw Error("Invalid usage ordinal in trial");
        ordinals.add(row.ordinal);
        if (!fields.every((k) => Number.isSafeInteger(row[k]) && row[k] >= 0) ||
            !fields.some((k) => row[k] > 0)) continue;
        measured++;
        for (const k of fields) tokens[k] += row[k];
        if (Number.isFinite(row.usd) && row.usd > 0) {
          priced++;
          usd += row.usd;
        }
      }
    },
    summary(requests) {
      const complete = requests > 0 && measured === requests;
      return {
        measured, priced,
        tokens: complete && fields.every((k) => Number.isSafeInteger(tokens[k])) ? tokens : null,
        estimatedUsd: complete && priced === requests && Number.isFinite(usd) ? usd : null,
      };
    },
  };
}

// Use the same population on both sides of each comparison. Always show its
// size, even when no terminal pair has a usable price.
export function pairedUsage(rows) {
  const terminal = rows.filter((r) => r.comparable && [r.control, r.candidate]
    .every((trial) => ["verified", "failed"].includes(trial.status)));
  const measured = terminal.filter((r) => r.control.usage.tokens && r.candidate.usage.tokens);
  const priced = measured.filter((r) => r.control.usage.estimatedUsd !== null && r.candidate.usage.estimatedUsd !== null);
  function totals(arm) {
    return {
      tokens: measured.length ? Object.fromEntries(fields.map((k) =>
        [k, measured.reduce((n, r) => n + r[arm].usage.tokens[k], 0)])) : null,
      estimatedUsd: priced.length ? priced.reduce((n, r) => n + r[arm].usage.estimatedUsd, 0) : null,
    };
  }
  return {
    measuredPairs: measured.length, pricedPairs: priced.length,
    control: totals("control"), candidate: totals("candidate"),
  };
}
