import type { WorkflowInstance } from "../core/workflow.js";
import { archivePage, decision, recordedArchive, recordArchive } from "./workflow-archive.js";
import { questionKey } from "../core/incident-policy.js";
import { DatabaseSync } from "node:sqlite";
import {
  mayAnswer,
  mayReplace,
  type ReportVersion,
} from "../core/report-routing.js";
import { automationScope } from "./ledger.js";
import { boundedOwnerReply } from "../security/clarification.js";
import { digest } from "./quality.js";
import {
  questions,
  type ReportPost,
  type ReportSnapshot,
} from "./report-projection.js";

interface Origin {
  requestedBy: "home" | "studio";
  requestId: string;
  conversationId: string;
}
interface Receipt {
  id: string;
  at: number;
  label: string;
  subject: string;
}
type Offered = ReportPost & ReportVersion & { id: string };
export interface Delivery extends Origin, ReportVersion {
  reportTo: "home";
  workflowId: string;
  sequence: number;
  posts: Offered[];
  history: Receipt[];
}
export interface ReportPort {
  projectId: string;
  workspaceId: string;
  /** Called only on first admission or when adopting a pre-routing workflow. */
  origin(workflowId: string): Origin & { legacyHistory?: Receipt[] };
  /** Redacted owner scope for new Roam jobs only; context is never authority. */
  ownerScope?(workflowId:string):{owner:string;reference:string}|undefined;
  /** Acknowledge synchronously after committing to the destination inbox. */
  deliver(report: Delivery): boolean;
}
interface Route extends ReportVersion {
  requested_by: Origin["requestedBy"];
  request_id: string;
  conversation_id: string;
  report_to: "home";
  sequence: number;
  pending: number;
  payload: string | null;
}
interface Reply extends ReportVersion {
  workflowId: string;
  conversationId: string;
  id: string;
  choice: string;
  answer?: unknown;
}
type Apply = (post: Offered, choice: string) => Promise<void>;

/** One current, replaceable report per workflow. A newer snapshot retires old
 * questions even while disconnected. A staged snapshot is retried until the
 * receiver acknowledges its exact sequence. Owner receipts survive replacement. */
export class WorkflowReports {
  private readonly db: DatabaseSync;
  private readonly scope: string;
  private readonly flights = new Map<string, Promise<unknown>>();
  private closing = false;
  constructor(
    path: string,
    private readonly port: ReportPort,
    private readonly inspect: (workflow: string) => Promise<ReportSnapshot>,
    private readonly failed: () => void,
    private readonly evidence?: {
      decided(w: string, id: string, choice: string): boolean;
      retired?(w:string,id:string):boolean;
      applied(w: string, commandId: string): boolean;
      soleQuestion?(w:string,task:string,run:string):string|undefined;
      clarified?(w: string, run: string, input: string, answerDigest: string): boolean;
    },
  ) {
    this.scope = automationScope(port.projectId, port.workspaceId);
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL;
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS report_routes(
        scope TEXT NOT NULL,workflow_id TEXT NOT NULL,requested_by TEXT NOT NULL,
        request_id TEXT NOT NULL,conversation_id TEXT NOT NULL,report_to TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 0,generation INTEGER NOT NULL DEFAULT 0,
        sequence INTEGER NOT NULL DEFAULT 0,payload TEXT,pending INTEGER NOT NULL DEFAULT 0,
        dirty INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(scope,workflow_id));
      CREATE TABLE IF NOT EXISTS report_answers(
        scope TEXT NOT NULL,workflow_id TEXT NOT NULL,id TEXT NOT NULL,at INTEGER NOT NULL,
        label TEXT NOT NULL,subject TEXT NOT NULL,PRIMARY KEY(scope,workflow_id,id));
      CREATE TABLE IF NOT EXISTS report_clarifications(
        scope TEXT NOT NULL,workflow_id TEXT NOT NULL,id TEXT NOT NULL,run_id TEXT NOT NULL,
        input_id TEXT NOT NULL,answer_digest TEXT NOT NULL,PRIMARY KEY(scope,workflow_id,id));
      CREATE TABLE IF NOT EXISTS report_intents(
        scope TEXT NOT NULL,workflow_id TEXT NOT NULL,id TEXT NOT NULL,at INTEGER NOT NULL,
        label TEXT NOT NULL,subject TEXT NOT NULL,approval_id TEXT,resumed INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY(scope,workflow_id));
      CREATE TABLE IF NOT EXISTS incident_posts(
        scope TEXT,workflow TEXT,id TEXT,at INTEGER,kind TEXT,taskId TEXT,runId TEXT,reviewId TEXT,approvalId TEXT,
        PRIMARY KEY(scope,workflow,id));
      CREATE TABLE IF NOT EXISTS incident_starts(
        scope TEXT,workflow TEXT,generation INTEGER,at INTEGER,reply TEXT,PRIMARY KEY(scope,workflow,generation));
      CREATE TRIGGER IF NOT EXISTS log_incident_start AFTER UPDATE ON autopilots
        WHEN OLD.enabled=0 AND NEW.enabled=1 BEGIN
        INSERT OR IGNORE INTO incident_starts VALUES(NEW.scope,NEW.workflow_id,NEW.generation,
          CAST(unixepoch('subsec')*1000 AS INTEGER),
          (SELECT id FROM report_intents WHERE scope=NEW.scope AND workflow_id=NEW.workflow_id AND label='resume'));
      END;
      CREATE TABLE IF NOT EXISTS incident_questions(
        scope TEXT NOT NULL,workflow TEXT NOT NULL,task TEXT NOT NULL,run TEXT NOT NULL,
        input TEXT NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(scope,workflow,task,run,input));
      CREATE INDEX IF NOT EXISTS clarification_input ON report_clarifications(scope,workflow_id,run_id,input_id);
      DROP TRIGGER IF EXISTS log_incident_post;
      CREATE TRIGGER IF NOT EXISTS log_incident_post_v2 AFTER UPDATE OF payload ON report_routes
      BEGIN
        INSERT OR IGNORE INTO incident_questions
        SELECT NEW.scope,NEW.workflow_id,value->>'taskId',value->>'runId',value->>'inputId',
          CAST(unixepoch('subsec')*1000 AS INTEGER)
        FROM json_each(NEW.payload,'$.posts') WHERE value->>'kind'='clarification'
          AND length(value->>'inputId')>0 AND length(value->>'runId')>0 AND length(value->>'taskId')>0;

        INSERT OR IGNORE INTO incident_posts
        SELECT NEW.scope,NEW.workflow_id,value->>'id',CAST(unixepoch('subsec')*1000 AS INTEGER),
          value->>'kind',value->>'taskId',coalesce(json_extract(value,'$.approval.runId'),
          json_extract(value,'$.report.runId'),value->>'runId'),value->>'reviewId',json_extract(value,'$.approval.id')
        FROM json_each(NEW.payload,'$.posts') WHERE value->>'kind' IN
          ('intervention','recovery','permission','review','compare','paused')
          OR (value->>'kind'='clarification' AND NOT (coalesce(length(value->>'inputId'),0)>0
            AND coalesce(length(value->>'runId'),0)>0 AND coalesce(length(value->>'taskId'),0)>0));
      END;
      CREATE TRIGGER IF NOT EXISTS confirm_report_resume AFTER UPDATE ON autopilots
        WHEN OLD.enabled=0 AND NEW.enabled=1 BEGIN
        UPDATE report_intents SET resumed=1 WHERE scope=NEW.scope AND workflow_id=NEW.workflow_id AND label='resume';
      END;
      CREATE INDEX IF NOT EXISTS report_recent ON report_answers(scope,workflow_id,at);
      CREATE TRIGGER IF NOT EXISTS mark_report_dirty AFTER UPDATE ON autopilots BEGIN
        UPDATE report_routes SET dirty=dirty+1 WHERE scope=NEW.scope AND workflow_id=NEW.workflow_id;
      END;
      COMMIT;`);
  }
  owns(project: string, workspace: string) {
    return (
      project === this.port.projectId && workspace === this.port.workspaceId
    );
  }
  hasOwnerIntent(w: string) {
    return !!this.db.prepare("SELECT 1 FROM report_intents WHERE scope=? AND workflow_id=?").get(this.scope,w);
  }
  /** An acknowledged, unanswered, empty cascade card following a recorded
   * Start. Read before restore() can replace the pre-upgrade projection. */
  stalledReview(w:string,revision:number,generation:number){
    const row=this.row(w);
    if(!row?.payload||row.dirty||row.pending||row.revision!==revision||row.generation!==generation||
       this.hasOwnerIntent(w)||this.flights.has(w))return;
    const packet:Delivery=JSON.parse(row.payload);
    if(packet.workflowId!==w||packet.revision!==revision||packet.generation!==generation||
       packet.sequence!==row.sequence||packet.conversationId!==row.conversation_id||
       packet.requestId!==row.request_id||packet.posts.length!==1)return;
    const {id,revision:rev,generation:gen,...post}=packet.posts[0]!;
    if(rev!==revision||gen!==generation||post.kind!=="intervention"||!post.taskId||post.amendment||
       post.options.length||id!==digest(JSON.stringify([row.conversation_id,revision,generation,post])))return;
    const incident=this.db.prepare(`SELECT 1 FROM incident_posts p
      JOIN incident_starts s USING(scope,workflow)
      WHERE p.scope=? AND p.workflow=? AND p.id=? AND p.kind='intervention' AND p.taskId=?
        AND s.generation=? AND s.at<=p.at AND NOT EXISTS(
          SELECT 1 FROM report_answers a WHERE a.scope=p.scope AND a.workflow_id=p.workflow AND a.id=p.id)`)
      .get(this.scope,w,id,post.taskId,generation-1);
    return incident?{task:post.taskId,id,sequence:row.sequence}:undefined;
  }
  private row(w: string) {
    return this.db
      .prepare("SELECT * FROM report_routes WHERE scope=? AND workflow_id=?")
      .get(this.scope, w) as unknown as (Route & { dirty: number }) | undefined;
  }
  bind(w: string) {
    if (this.row(w)) return;
    const {
      requestedBy,
      requestId,
      conversationId,
      legacyHistory = [],
    } = this.port.origin(w);
    if (
      !["home", "studio"].includes(requestedBy) ||
      ![requestId, conversationId].every(
        (s) => typeof s === "string" && s.length > 0 && s.length <= 128,
      )
    )
      throw Error("Invalid report origin");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare(
          "INSERT INTO report_routes(scope,workflow_id,requested_by,request_id,conversation_id,report_to) VALUES(?,?,?,?,?,'home')",
        )
        .run(this.scope, w, requestedBy, requestId, conversationId);
      for (const r of legacyHistory.slice(-6)) this.save(w, r);
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  retired(w:string,id:string):boolean{
    return !!this.db.prepare("SELECT 1 FROM report_answers WHERE scope=? AND workflow_id=? AND id=? AND label='retire-check'")
      .get(this.scope,w,id);
  }
  private save(w: string, r: Receipt) {
    this.db
      .prepare("INSERT OR IGNORE INTO report_answers VALUES(?,?,?,?,?,?)")
      .run(this.scope, w, r.id, r.at, r.label, r.subject);
  }
  private clarification(w: string, id: string) {
    return this.db.prepare(
      "SELECT run_id,input_id,answer_digest FROM report_clarifications WHERE scope=? AND workflow_id=? AND id=?",
    ).get(this.scope, w, id) as
      { run_id: string; input_id: string; answer_digest: string } | undefined;
  }
  /** The workflow, permissions and scheduling ledgers are separate commits.
   * Recover only a receipt with exact host evidence. Never replay the action. */
  private reconcile(w: string, applied = false) {
    const intent = this.db
      .prepare("SELECT * FROM report_intents WHERE scope=? AND workflow_id=?")
      .get(this.scope, w) as unknown as
      (Receipt & { resumed: number; approval_id: string | null }) | undefined;
    if (!intent) return;
    const q = intent.label === "clarify" && this.clarification(w, intent.id);
    if (
      applied ||
      intent.resumed ||
      (intent.label === "retire-check"
        ? this.evidence?.retired?.(w,intent.id)
        : intent.label === "clarify"
        ? q && this.evidence?.clarified?.(w, q.run_id, q.input_id, q.answer_digest)
        : intent.approval_id
        ? this.evidence?.decided(w, intent.approval_id, intent.label)
        : intent.label !== "resume" &&
          this.evidence?.applied(w, "home-" + intent.id.slice(0, 36)))
    )
      this.save(w, intent);
    this.db
      .prepare("DELETE FROM report_intents WHERE scope=? AND workflow_id=?")
      .run(this.scope, w);
  }
  private repair(w: string, restore = false) {
    this.db
      .prepare(
        "UPDATE report_routes SET dirty=dirty+1,pending=MAX(pending,?) WHERE scope=? AND workflow_id=?",
      )
      .run(Number(restore), this.scope, w);
  }
  private history(w: string) {
    const rows = this.db
      .prepare(
        "SELECT id,at,label,subject FROM report_answers WHERE scope=? AND workflow_id=? ORDER BY at DESC,rowid DESC LIMIT 6",
      )
      .all(this.scope, w);
    return (rows as unknown as Receipt[]).reverse();
  }
  // All new writes go to one row per immutable question, in the same
  // transaction as delivery. Preserve old raw records, even if ambiguous.
  private questionHistory(w:string){
    const questions=this.db.prepare(`SELECT task,run,input,at FROM incident_questions
      WHERE scope=? AND workflow=?`).all(this.scope,w);
    const bindings=this.db.prepare(`SELECT c.run_id AS run,c.input_id AS input,c.id,a.at AS answered
      FROM report_clarifications c LEFT JOIN report_answers a ON a.scope=c.scope
        AND a.workflow_id=c.workflow_id AND a.id=c.id AND a.label='clarify'
      WHERE c.scope=? AND c.workflow_id=? ORDER BY a.at`).all(this.scope,w);
    const route=this.row(w);
    const live:Offered[]=route?.payload?JSON.parse(route.payload).posts:[];
    const exact=new Map(bindings.map(b=>[b.id,b]));
    const active=new Set<string>();
    const key=(run:string,input:string)=>JSON.stringify([run,input]);
    for(const p of live){
      if(p.kind!=="clarification"||!p.inputId||!p.runId)continue;
      exact.set(p.id,{id:p.id,run:p.runId,input:p.inputId,answered:null});
      if(!route?.dirty)active.add(key(p.runId,p.inputId));
    }
    const accepted=new Map<string,number>();
    for(const b of bindings)if(b.answered!=null){
      const k=key(String(b.run),String(b.input));
      if(!accepted.has(k))accepted.set(k,Number(b.answered));
    }
    const entries=new Map<string,{id:string;taskId:string;runId:string;kind:string;at:number;
      current:number;answered:number|null;label:string|null}>();
    const include=(taskId:string,runId:string,input:string,at:number)=>{
      const id=digest(questionKey(this.scope,w,taskId,runId,input));
      const previous=entries.get(id);
      const k=key(runId,input),answered=accepted.get(k)??null;
      entries.set(id,{id,taskId,runId,kind:"clarification",at:Math.min(previous?.at??at,at),
        current:Number(answered===null&&active.has(k)),answered,label:answered===null?null:"clarify"});
    };
    for(const q of questions)include(String(q.task),String(q.run),String(q.input),Number(q.at));
    const singletons=new Map<string,string|undefined>();
    const legacy=(p:Record<string,unknown>)=>{
      if(p.kind!=="clarification"||!p.taskId||!p.runId)return false;
      const task=String(p.taskId),run=String(p.runId),ref=JSON.stringify([task,run]);
      const found=exact.get(String(p.id));
      if(!found&&!singletons.has(ref))singletons.set(ref,this.evidence?.soleQuestion?.(w,task,run));
      const input=found?(found.run===run?String(found.input):undefined):singletons.get(ref);
      if(!input)return false;
      include(task,run,input,Number(p.at));
      return true;
    };
    return {entries,legacy};
  }
  timeline(w:string){
    const rows=this.db.prepare(`SELECT p.id,p.at,p.kind,p.taskId,p.runId,p.reviewId,p.approvalId,a.at AS answered,a.label,
      EXISTS(SELECT 1 FROM report_routes r,json_each(r.payload,'$.posts') j WHERE r.scope=p.scope
        AND r.workflow_id=p.workflow AND r.dirty=0 AND j.value->>'id'=p.id) AS current
      FROM incident_posts p LEFT JOIN report_answers a ON a.scope=p.scope AND a.workflow_id=p.workflow AND a.id=p.id
      WHERE p.scope=? AND p.workflow=?
      UNION ALL SELECT a.id,a.at,'legacy',NULL,NULL,NULL,NULL,a.at,a.label,0 FROM report_answers a
      WHERE a.scope=? AND a.workflow_id=?
        AND NOT EXISTS(SELECT 1 FROM report_clarifications c JOIN incident_questions q ON q.scope=c.scope
          AND q.workflow=c.workflow_id AND q.run=c.run_id AND q.input=c.input_id
          WHERE c.scope=a.scope AND c.workflow_id=a.workflow_id AND c.id=a.id)
        AND NOT EXISTS
        (SELECT 1 FROM incident_posts p WHERE p.scope=a.scope AND p.workflow=a.workflow_id AND p.id=a.id)`)
      .all(this.scope,w,this.scope,w);
    const starts=this.db.prepare("SELECT generation,at,reply FROM incident_starts WHERE scope=? AND workflow=?")
      .all(this.scope,w);
    const {entries,legacy}=this.questionHistory(w);
    const other=rows.filter(p=>!legacy(p));
    return {rows:[...other,...entries.values()],starts};
  }
  feedback(w: string) {
    return this.history(w).map((r) => r.subject);
  }
  private send(w: string, row: Route) {
    if (!row.pending || !row.payload) return;
    try {
      if (!this.port.deliver(JSON.parse(row.payload))) return;
      this.db
        .prepare(
          "UPDATE report_routes SET pending=0 WHERE scope=? AND workflow_id=? AND sequence=?",
        )
        .run(this.scope, w, row.sequence);
    } catch {
      this.failed();
    }
  }
  private async project(w: string): Promise<Delivery> {
    this.reconcile(w);
    for (let attempt = 0; attempt < 4; attempt++) {
      const old = this.row(w);
      if (!old) throw Error("Missing report route");
      const state = await this.inspect(w);
      if (
        !("auto" in state) ||
        !state.auto ||
        state.workflow.definition.id !== w
      )
        throw Error("Missing report state");
      if (this.row(w)?.dirty !== old.dirty) continue;
      const revision = state.workflow.revision,
        generation = state.auto.generation;
      if (!mayReplace(old, { revision, generation }))
        throw Error("Report version moved backward");
      const posts = questions(state).map((m) => ({
        ...m,
        revision,
        generation,
        id: digest(
          JSON.stringify([old.conversation_id, revision, generation, m]),
        ),
      }));
      const packet: Delivery = {
        requestedBy: old.requested_by,
        reportTo: old.report_to,
        requestId: old.request_id,
        conversationId: old.conversation_id,
        workflowId: w,
        revision,
        generation,
        sequence: old.sequence,
        posts,
        history: this.history(w),
      };
      const changed = JSON.stringify(packet) !== old.payload;
      if (changed) packet.sequence++;
      if (changed || old.dirty) {
        const result = this.db
          .prepare(
            `UPDATE report_routes SET revision=?,generation=?,sequence=?,payload=?,dirty=0,pending=?
            WHERE scope=? AND workflow_id=? AND dirty=? AND sequence=?`,
          )
          .run(
            revision,
            generation,
            packet.sequence,
            JSON.stringify(packet),
            Number(changed || !!old.pending),
            this.scope,
            w,
            old.dirty,
            old.sequence,
          );
        if (!result.changes) continue;
      }
      this.send(w, this.row(w)!);
      return packet;
    }
    throw Error("Report changed during projection");
  }
  private async serial<T>(w: string, fn: () => Promise<T>): Promise<T> {
    if (this.closing) throw Error("Report delivery closed");
    const next = (this.flights.get(w) ?? Promise.resolve()).then(fn, fn);
    this.flights.set(w, next);
    try {
      return await next;
    } finally {
      if (this.flights.get(w) === next) this.flights.delete(w);
    }
  }
  refresh(w: string) {
    return this.serial(w, async () => {
      try {
        return await this.project(w);
      } catch (e) {
        this.repair(w);
        throw e;
      }
    });
  }
  changed(w: string) {
    if (this.closing) return;
    void this.refresh(w).catch(this.failed);
  }
  async settled(w: string) {
    await this.flights.get(w)?.catch(() => {});
  }
  /** Never display an old confirmation after failed refresh or delivery. */
  acknowledged(w: string) {
    const row = this.row(w);
    return row && !row.dirty && !row.pending ? row.sequence : undefined;
  }
  /** Rebuild from independent workflow, permission and evidence ledgers after a
   * crash. Restore the receiver even when the previous acknowledgement survived. */
  async restore() {
    const rows = this.db
      .prepare("SELECT workflow_id FROM autopilots WHERE scope=?")
      .all(this.scope);
    for (const row of rows) {
      const w = String(row.workflow_id);
      this.bind(w);
      this.repair(w, true);
      await this.refresh(w).catch(this.failed);
    }
  }
  async retry() {
    if (this.closing) return;
    const rows = this.db
      .prepare(
        "SELECT workflow_id,dirty FROM report_routes WHERE scope=? AND (dirty>0 OR pending=1)",
      )
      .all(this.scope);
    for (const row of rows) {
      const w = String(row.workflow_id);
      if (this.closing || this.flights.has(w)) continue;
      if (row.dirty) await this.refresh(w).catch(this.failed);
      else this.send(w, this.row(w)!);
    }
  }
  archives(channel: unknown, before: unknown) {
    return archivePage(this.db, this.scope, channel, before);
  }
  archive(input: Record<string, unknown>, inspectCurrent: () => WorkflowInstance) {
    const i = decision(input), w = i.workflowId;
    return this.serial(w, async () => {
      const prior = recordedArchive(this.db, this.scope, i);
      if (prior) return prior;
      if (!this.acknowledged(w) || this.hasOwnerIntent(w)) throw Error("Report is reconciling");
      // Recompute from the same sealed evidence as Home. Never trust a badge,
      // status string, cached UI or the absence of an actionable question.
      const packet = await this.project(w);
      if (this.acknowledged(w) !== packet.sequence || this.hasOwnerIntent(w))
        throw Error("Report delivery changed");
      return recordArchive(this.db, this.scope, i, packet, inspectCurrent());
    });
  }
  answer(i: Reply, apply: Apply) {
    const w = i.workflowId;
    return this.serial(w, async () => {
      if (this.db.prepare("SELECT 1 FROM workflow_archives WHERE scope=? AND workflow_id=?").get(this.scope,w))
        throw Error("Archived workflow is read-only");
      this.reconcile(w);
      const answerDigest = i.choice === "clarify" ? digest(boundedOwnerReply(i.answer)) : undefined;
      const previous = this.db
        .prepare(
          "SELECT label FROM report_answers WHERE scope=? AND workflow_id=? AND id=?",
        )
        .get(this.scope, w, i.id);
      if (previous) {
        if (
          previous.label !== i.choice ||
          (answerDigest !== undefined && this.clarification(w, i.id)?.answer_digest !== answerDigest) ||
          this.row(w)?.conversation_id !== i.conversationId
        )
          throw Error("This decision has already been recorded.");
        return { choice: i.choice, recorded: true };
      }
      const current = await this.project(w);
      const post = current.posts.find((p) => p.id === i.id),
        option = post?.options.find((o) => o.id === i.choice);
      if (
        !mayAnswer(
          current,
          i,
          current.conversationId === i.conversationId,
          !!post,
          !!post?.options.length,
          !!option && !option.id.startsWith("select/"),
        ) ||
        !post ||
        !option
      )
        throw Error("This request changed. Review the current Home message.");
      if (answerDigest !== undefined) {
        if (!post.runId || !post.inputId) throw Error("Missing clarification identity");
        // No reply text in the report DB. Persist the binding before the
        // intent so a crash after applying it can be reconciled exactly.
        this.db.prepare("INSERT OR REPLACE INTO report_clarifications VALUES(?,?,?,?,?,?)")
          .run(this.scope, w, i.id, post.runId, post.inputId, answerDigest);
      }
      const subject = [
        post.taskId,
        post.approval?.runId ?? post.runId,
        option.label,
      ]
        .filter(Boolean)
        .join(" · ");
      this.db
        .prepare(
          "INSERT INTO report_intents(scope,workflow_id,id,at,label,subject,approval_id) VALUES(?,?,?,?,?,?,?)",
        )
        .run(
          this.scope,
          w,
          i.id,
          Date.now(),
          option.id,
          subject,
          post.approval?.id ?? null,
        );
      this.repair(w);
      try {
        await apply(post, option.id);
        this.reconcile(w, true);
      } catch (e) {
        this.repair(w);
        throw e;
      }
      // The answer has a durable receipt. A subsequent projection failure
      // invalidates the inbox snapshot, never the owner's decision.
      try {
        await this.project(w);
      } catch {
        this.repair(w);
        this.failed();
      }
      return { choice: option.id, recorded: true };
    });
  }
  async close() {
    this.closing = true;
    await Promise.allSettled(this.flights.values());
    this.db.close();
  }
}

/** Resolve only the current host-projected choice. No client action, approval
 * subject, diagnosis id or target commit crosses this boundary. */
export function reportCommand(
  workflowId: string,
  post: Offered,
  choice: string,
) {
  const expected = {
    workflowId,
    expectedGeneration: post.generation,
    expectedRevision: post.revision,
  };
  if (post.approval && (choice === "approved" || choice === "rejected"))
    return {
      operation: "auto.permission.decide",
      input: { ...expected, approvalId: post.approval.id, decision: choice },
    };
  if (choice === "resume") return { operation: "auto.start", input: expected };
  const action =
    ["continue","reset-qc","reset-all","rethink"].includes(choice) && post.taskId && post.options.some(o=>o.id===choice)
      ? {type:"resolve_cascade",taskId:post.taskId,decision:choice}
      : choice === "extend" && post.rounds !== undefined && post.taskId
      ? {
          type: "extend_qc_budget",
          taskId: post.taskId,
          maxRounds: post.rounds + 1,
          reason: "Owner approved one additional QC round through Home",
        }
      : ["accept_pass", "rework", "close_failed"].includes(choice) && post.amendment && post.options.some(o => o.id === choice)
        ? {
            type: "resume_after_diagnosis",
            amendmentId: post.amendment,
            decision: choice,
          }
        : undefined;
  if (!action) throw Error("Unsupported report action");
  return {
    operation: "act",
    input: { ...expected, commandId: "home-" + post.id.slice(0, 36), action },
  };
}
