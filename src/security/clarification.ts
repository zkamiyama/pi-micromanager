import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { hostReply, type HostFact } from "./host-facts.js";
import { publicText } from "../automation/public-evidence.js";
import { digest } from "../automation/quality.js";

export interface Request {
  category: "missing" | "ambiguous" | "conflict" | "access";
  question: string;
  impact: string;
  alternative: string;
  criterion: number;
}
export type Question = Request & {
  id: string;
  evidence: string;
  review?: string;
  /** Host-added; absent on old, already outstanding requests. */
  technical?: true;
  /** Stamped at admission; never copied from a tool request or backfilled. */
  localGeneration?: number;
  localRevision?: number;
};
export function boundedInput(raw: unknown, size = 700) {
  if (
    typeof raw !== "string" ||
    !raw.trim() ||
    raw.length > size ||
    publicText(raw, size) === "[withheld]"
  )
    throw Error(
      "Provide short non-sensitive text. Use the authentication settings for credentials.",
    );
  return raw.trim();
}

// Owner answers are private run input, not public evidence. Only enforce the
// envelope: a real answer that survives UTF-8 storage and digest comparison.
export function reviewOwnerReply(raw: unknown) {
  if (typeof raw !== "string" || raw.length > 700 || !raw.trim())
    return { ok: false, reason: "length" } as const;
  const answer = raw.trim();
  if (answer === "[withheld]" || answer.includes("\0") || Buffer.from(answer).toString() !== answer)
    return { ok: false, reason: "format" } as const;
  return { ok: true, answer } as const;
}

export function boundedOwnerReply(raw: unknown) {
  const result = reviewOwnerReply(raw);
  if (!result.ok)
    throw Error(result.reason === "length"
      ? "Answer not sent. Enter 1 to 700 characters."
      : "Answer not sent. Enter valid text, not a redaction placeholder.");
  return result.answer;
}

export function validatedInput(
  raw: Request,
  observations: Set<string>,
  criteria: number,
): Question {
  if (
    !observations.size ||
    !Number.isSafeInteger(raw.criterion) ||
    raw.criterion < 1 ||
    raw.criterion > criteria ||
    !["missing", "ambiguous", "conflict", "access"].includes(raw.category)
  )
    throw Error(
      "Inspect the repository first and identify one blocked criterion",
    );
  return {
    id: randomUUID(),
    category: raw.category,
    criterion: raw.criterion,
    question: boundedInput(raw.question, 350),
    impact: boundedInput(raw.impact, 300),
    alternative: boundedInput(raw.alternative, 300),
    evidence: [...observations].slice(-4).join(", "),
  };
}

interface Row {
  id: string;
  body: string;
  parked: number | null;
  answer: string | null;
  source: string;
  screened: number;
}
export class Clarifications {
  constructor(private db: DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS owner_questions(
      id TEXT PRIMARY KEY,run_key TEXT NOT NULL,body TEXT NOT NULL,parked INTEGER,answer TEXT,source TEXT DEFAULT 'owner',
      screened INTEGER DEFAULT 0,spent INTEGER DEFAULT 0);
      CREATE UNIQUE INDEX IF NOT EXISTS one_open_question ON owner_questions(run_key) WHERE spent=0;`);
  }
  current(key: string) {
    return this.db
      .prepare("SELECT * FROM owner_questions WHERE run_key=? AND spent=0")
      .get(key) as Row | undefined;
  }
  draft(key: string, q: Question) {
    const row = this.db
      .prepare("SELECT COUNT(*) AS n FROM owner_questions WHERE run_key=?")
      .get(key) as { n: number };
    if (row.n >= 3 || this.current(key))
      throw Error("Question limit reached. Stop and report uncertainty.");
    this.db
      .prepare("INSERT INTO owner_questions(id,run_key,body) VALUES(?,?,?)")
      .run(q.id, key, JSON.stringify(q));
  }
  park(key: string) {
    const now = Date.now();
    if (
      !this.db
        .prepare(
          "UPDATE owner_questions SET parked=? WHERE run_key=? AND spent=0 AND parked IS NULL AND EXISTS(SELECT 1 FROM current_runs WHERE key=? AND outcome IS NULL AND deadline>?)",
        )
        .run(now, key, key, now).changes
    )
      throw Error("No verified question to park");
  }
  decisions(keys: string[]) {
    return this.db
      .prepare(
        `SELECT json_extract(body,'$.question') AS question,
      json_extract(body,'$.criterion') AS criterion, answer FROM owner_questions
      JOIN current_runs ON current_runs.key=run_key WHERE spent=1 AND source='owner'
      AND outcome='completed' AND run_key IN (SELECT value FROM json_each(?))
      ORDER BY owner_questions.rowid DESC LIMIT 3`,
      )
      .all(JSON.stringify(keys));
  }
  // Pre-upgrade incident posts did not carry the immutable input ID.
  // A run can ask up to three questions. Only a singleton proves identity.
  soleParkedId(key: string) {
    const rows=this.db.prepare("SELECT id FROM owner_questions WHERE run_key=? AND parked IS NOT NULL LIMIT 2").all(key);
    return rows.length===1 ? String(rows[0]!.id) : undefined;
  }
  // Index public question topics, not private owner answers, for the advisor.
  // The worker already has the answers in its task context. The same-run
  // branch is limited to consumed inputs; historical runs must be completed.
  answeredTopics(key: string, sealed: string[], criterion: number) {
    return this.db.prepare(`SELECT json_extract(q.body,'$.question') AS topic
      FROM owner_questions q JOIN current_runs r ON r.key=q.run_key
      JOIN safety_inputs i ON i.run_key=q.run_key AND i.request_id='mm:answer:'||q.id
      WHERE q.spent=1 AND q.source='owner' AND json_extract(q.body,'$.category')='missing'
      AND json_extract(q.body,'$.criterion')=? AND
      ((r.key=? AND r.outcome IS NULL) OR
       (r.outcome='completed' AND r.key IN (SELECT value FROM json_each(?))))
      ORDER BY q.rowid DESC LIMIT 3`).all(criterion,key,JSON.stringify(sealed))
      .flatMap(({topic})=>typeof topic==="string" && topic.length<=350 && publicText(topic,350)!=="[withheld]"?[topic]:[]);
  }
  distinct(key: string, q: Question) {
    return !this.db.prepare(
      "SELECT 1 FROM owner_questions WHERE run_key=? AND spent=1 AND json_extract(body,'$.question')=?",
    ).get(key,q.question);
  }
  first(key: string) {
    return !this.db
      .prepare("SELECT 1 FROM owner_questions WHERE run_key=? AND spent=1")
      .get(key);
  }
  screen(key: string) {
    return !!this.db
      .prepare(
        "UPDATE owner_questions SET screened=1 WHERE run_key=? AND parked IS NOT NULL AND spent=0 AND screened=0 AND answer IS NULL",
      )
      .run(key).changes;
  }
  advise(key: string, id: string, review: string) {
    this.db
      .prepare(
        "UPDATE owner_questions SET body=json_set(body,'$.review',?) WHERE id=? AND run_key=? AND answer IS NULL AND spent=0",
      )
      .run(boundedInput(review), id, key);
  }
  // A conflict alone never conveys approval. Bind both sides of an already
  // consumed owner exchange for a separate, operator-reviewed comparison.
  consumedConflict(key: string, id: string, file: string) {
    const row = this.db.prepare(`SELECT q.body,q.answer FROM owner_questions q
      JOIN current_runs r ON r.key=q.run_key JOIN safety_inputs i ON i.run_key=r.key
      WHERE q.id=? AND q.run_key=? AND i.request_id='mm:answer:'||q.id
        AND q.spent=1 AND q.parked IS NOT NULL AND q.source='owner' AND r.outcome='completed'`)
      .get(id,key);
    if(typeof row?.body!=="string" || typeof row.answer!=="string" || !row.answer.trim())return;
    const q=JSON.parse(row.body);
    if(q.id!==id || q.category!=="conflict" || q.evidence!=="read "+file || q.technical)return;
    return digest(JSON.stringify([row.body,row.answer]));
  }
  // A consumed answer still proves delivery after an interrupted Home receipt.
  ownerAnswerMatches(key: string, id: string, answerDigest: string) {
    const row = this.db
      .prepare("SELECT answer FROM owner_questions WHERE run_key=? AND id=? AND source='owner'")
      .get(key, id);
    return typeof row?.answer === "string" && digest(row.answer) === answerDigest;
  }
  answer(key: string, id: string, text: string, source = "owner") {
    if (
      !this.db
        .prepare(
          "UPDATE owner_questions SET answer=?,source=? WHERE id=? AND run_key=? AND spent=0 AND parked IS NOT NULL AND answer IS NULL",
        )
        .run(source === "owner" ? boundedOwnerReply(text) : boundedInput(text), source, id, key).changes
    )
      throw Error("Stale question");
  }
  // No raw string goes through this channel. Only a freshly minted, bounded
  // observation may include a full executable digest. Never add to owner history.
  observe(key: string, id: string, generation: number, revision: number, fact: HostFact, architect: boolean) {
    const text=hostReply(fact,id);
    const source=(architect?"Architect":"Supervisor")+" host fact: "+fact.topic;
    if (!this.db.prepare(`UPDATE owner_questions SET answer=?,source=? WHERE run_key=? AND id=?
      AND spent=0 AND parked IS NOT NULL AND answer IS NULL AND screened=1
      AND json_extract(body,'$.localGeneration')=? AND json_extract(body,'$.localRevision')=?
      AND json_extract(body,'$.category')='missing' AND json_extract(body,'$.technical')=1`)
      .run(text,source,key,id,generation,revision).changes)
      throw Error("Stale host observation");
  }
  // Restore only time spent waiting, never requests, tool calls or attempts.
  take(key: string, id: string) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.current(key);
      if (row?.id !== id || !row.parked || !row.answer)
        throw Error("Missing scoped answer");
      if (
        !this.db
          .prepare(
            this.db.prepare("SELECT 1 FROM generation_segments WHERE key=?").get(key)
              ? "UPDATE generation_segments SET deadline=deadline+? WHERE key=? AND outcome IS NULL AND deadline>?"
              : "UPDATE safety_runs SET deadline=deadline+? WHERE key=? AND outcome IS NULL AND deadline>?",
          )
          .run(Math.max(0, Date.now() - row.parked), key, row.parked).changes
      )
        throw Error("Expired question");
      const count = this.db
        .prepare("SELECT COUNT(*) AS n FROM safety_inputs WHERE run_key=?")
        .get(key) as { n: number };
      if (count.n >= 256) throw Error("Run input budget exhausted");
      this.db
        .prepare("INSERT INTO safety_inputs(run_key,request_id) VALUES(?,?)")
        .run(key, "mm:answer:" + id);
      this.db.prepare("UPDATE owner_questions SET spent=1 WHERE id=?").run(id);
      this.db.exec("COMMIT");
      return row;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
}
