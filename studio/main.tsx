import { exampleText } from "../roam/demo-text";
import { setLanguage, ui, useCopy } from "./language";
import { commandOutcome, renderMessage, styles as messageStyles } from "@pi-micromanager/renderer";
import React, { useState, useEffect, useMemo } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { create } from "zustand";
import { ReactFlow, Background, Controls, Position } from "@xyflow/react";
import { DockviewReact } from "dockview-react";
import {
  AudioLines,
  GitFork,
  NotebookText,
  ShieldCheck,
  Settings2,
  Plus,
  ChevronRight,
  Check,
  Clock,
  RefreshCw,
  Maximize2,
  Minimize2,
  Send,
  PanelRight,
  Play,
  Pause,
  ArrowUpRight,
  CheckCircle2,
  SquareTerminal,
  FolderGit2,
  X,
} from "lucide-react";
import type { WorkflowAction, TaskState, WorkflowInstance } from "../src/core/workflow";
import { createHash } from "./hash";
import { canCloseFailedAlternative, diagnosisDecisionReady } from "../src/core/diagnosis";
import { canStartRole, contestFor } from "../src/core/future-plan";
import type { QuickProfile, QuickGoal } from "../src/automation/quick-launch";
import type { WorkflowJournal } from "../src/automation/journal";
import type { AgentBinding } from "../src/runtime/registry";
import type { ApprovalRequest } from "../src/automation/permissions";
import type { PublishedOperation } from "../src/automation/publication-service";
import { available, canDecide, editTest, permissionSummary } from "../src/core/ui-admission";
import "@xyflow/react/dist/style.css";
import "dockview-react/dist/styles/dockview.css";
import "./style.css";
import {
  commit,
  editRecord,
  planSlot,
  quickSlot,
  readQuick,
  recover,
  retire,
  saveInstruction,
  slot,
  useDraft,
  useRecord,
  useRecovery,
  useUnassigned,
  type Creation,
  type InstructionAttempt,
  type PlanAttempt,
  type QuickAttempt,
  type SettingsDraft,
} from "./recovery";

type Run = AgentBinding & { connected: boolean };
type Snapshot = {
  demo: boolean;
  project: string;
  models: { provider: string; model: string }[];
  destinations: { repository: string; baseBranch: string }[];
  quick: {
    goals: QuickGoal[];
    profile: QuickProfile | null;
    profileVersion: string | null;
  };
  workflows: { id: string; title: string }[];
  workflow?: WorkflowInstance;
  auto?: { enabled: boolean; generation: number; status: string; config: any };
  permissions?: {
    declinedStep?: string;
    approvals: ApprovalRequest[];
    publication: PublishedOperation[];
  };
  runs?: Run[];
  journal?: WorkflowJournal;
};
const preview = import.meta.env.MODE === "preview";
const token = preview ? "" : location.hash.slice(1) || sessionStorage.getItem("key") || "";
if (!preview && location.hash) {
  sessionStorage.setItem("key", token);
  history.replaceState(null, "", "/");
}
const cache = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});
const uuid = () => crypto.randomUUID();
// Fetch limits the combined body size of in-flight keepalive requests.
// Use a normal POST for overflow instead of losing a newer autosave.
let keepaliveBytes = 0;
async function api(op: string, input: unknown) {
  if (import.meta.env.MODE === "preview") return (await import("./offline")).offline(op, input);
  const body = JSON.stringify(input);
  const bytes = op === "recovery.write" ? new TextEncoder().encode(body).length : 0;
  const keepalive = bytes > 0 && keepaliveBytes + bytes <= 60000;
  if (keepalive) keepaliveBytes += bytes;
  try {
    const r = await fetch("/api/" + op, {
      keepalive,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      body,
    });
    if (r.status === 403)
      throw Error(
        ui(
          "Your session expired. Reopen the URL printed when Studio started.",
          "接続期限が切れました。起動時のURLを開き直してください。",
        ),
      );
    const result = await r.json();
    if (!r.ok) throw Error(result.error || ui("The action failed.", "操作できませんでした"));
    return result;
  } finally {
    if (keepalive) keepaliveBytes -= bytes;
  }
}
function matchesAttempt(receipt: QuickGoal | undefined, request: QuickAttempt) {
  return (
    receipt?.requestId === request.requestId &&
    receipt.goal === request.goal.trim() &&
    (!receipt.profile ||
      request.expectedProfileVersion ===
        createHash("sha256").update(JSON.stringify(receipt.profile)).digest()) &&
    typeof receipt.workflowId === "string" &&
    !!receipt.workflowId &&
    (["reserved", "planning", "starting", "running", "paused"].includes(receipt.phase) ||
      available(receipt.phase))
  );
}
const useUI = create(() => ({
  visit: 0,
  blank: false,
  page: "Orchestra",
  task: "",
  selection: preview ? "" : sessionStorage.getItem("workflow") || "",
  notice: "" as string | ((translate: typeof ui) => string),
  busy: false,
  online: false,
  expanded: false,
}));
const set = useUI.setState;
function TextLimit({ value, limit }: { value: string; limit: number }) {
  const ui = useCopy();
  return value.length > limit ? (
    <p role="alert">
      {ui("Your input is intact. Limit it to ", "入力内容はすべて残っています。")}
      {limit.toLocaleString(ui("en-US", "ja-JP"))}
      {ui(" characters (currently ", "文字以内にしてください（現在")}
      {value.length}
      {ui(").", "文字）。")}
    </p>
  ) : null;
}

// A later visit to the same page is a new navigation decision.
function navigate(page: string, changes: Partial<ReturnType<typeof useUI.getState>> = {}) {
  set((state) => ({ ...changes, page, visit: state.visit + 1 }));
}
function select(selection: string, page = "Orchestra") {
  if (!preview) sessionStorage.setItem("workflow", selection);
  navigate(page, { selection, blank: !selection, task: "", notice: "", expanded: false });
}
function invalidate() {
  return cache.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "recovery" });
}
const tabs = [
  ["Orchestra", "作業", AudioLines],
  ["Workflow", "DAG", GitFork],
  ["Review", "レビュー", ShieldCheck],
  ["Journal", "履歴", NotebookText],
] as const;
const status = {
  running: ["Running", "実行中"],
  held: ["On hold", "保留中"],
  ready: ["Ready", "開始可能"],
  awaiting_qc: ["Awaiting QC", "QC 待ち"],
  passed: ["QC passed", "QC 合格"],
  integrated: ["Integrated", "統合済み"],
  done: ["Complete", "完了"],
  needs_human: ["Needs attention", "判断待ち"],
  blocked: ["Waiting", "依存待ち"],
} satisfies Record<TaskState["status"], [string, string]>;
const done = (t: TaskState) => ["done", "integrated", "passed"].includes(t.status);
const roles = {
  planner: ["Planner", "計画"],
  implementer: ["Implementer", "実装"],
  reviewer: ["Reviewer", "品質確認"],
  architect: ["Architect", "設計"],
  qc: ["QC", "品質確認"],
} satisfies Record<string, [string, string]>;
const stamp = (t: string | number, locale: string) =>
  new Date(t).toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
function Badge({ t }: { t: TaskState }) {
  const ui = useCopy();
  return (
    <span className={"badge " + t.status}>
      {done(t) ? <Check size={13} /> : <i />}
      {ui(...status[t.status])}
    </span>
  );
}
const C = React.createContext<any>(null);
const useStudio = () =>
  React.useContext(C) as {
    s: Snapshot;
    w: WorkflowInstance;
    t: TaskState;
    act: (action: WorkflowAction) => Promise<boolean>;
    send: (
      op: string,
      input: any,
      after?: (res: any) => void,
      before?: () => Promise<void>,
    ) => Promise<boolean>;
    inspect: (id: string) => void;
  };
function App() {
  const ui = useCopy();
  const { page, task, selection, notice, busy, online, expanded, blank } = useUI();
  // A translator can return an empty string while a request is pending.
  const statusMessage = typeof notice === "function" ? notice(ui) : notice;
  const unassignedDraft = useUnassigned();
  const recovery = useRecovery();
  const outstanding = useRecord<QuickAttempt>(quickSlot);
  const profileDraft = useRecord<SettingsDraft>(slot("settings", "project"));
  const autoDraft = useRecord<SettingsDraft>(slot("settings", "workflow:" + selection));
  const q = useQuery<Snapshot>({
    queryKey: ["studio", selection],
    queryFn: () => api("snapshot", { workflowId: selection, requestId: readQuick()?.requestId }),
    refetchInterval: 3500,
  });
  useEffect(() => {
    if (preview) return;
    let socket: WebSocket,
      stopped = false,
      timer: number,
      pending = 0;
    function connect() {
      socket = new WebSocket("ws://" + location.host + "/events");
      socket.onopen = () => socket.send(token);
      socket.onmessage = () => {
        set({ online: true });
        if (!pending)
          pending = window.setTimeout(() => {
            pending = 0;
            void invalidate();
          }, 180);
      };
      socket.onclose = () => {
        set({ online: false });
        if (!stopped) timer = window.setTimeout(connect, 3000);
      };
    }
    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(pending);
      socket.close();
    };
  }, []);
  // An idle page follows the first arriving workflow. Pin only an editor
  // the owner actually opened or changed, or an explicit unassigned selection.
  const snapshot = useMemo(() => {
    const data = q.data;
    const workflow = data?.workflow;
    if (!data?.demo || workflow?.definition.id !== "billing" || ui("en", "ja") !== "ja")
      return data;
    const tasks = Object.fromEntries(
      Object.entries(workflow.tasks).map(([id, t]) => [
        id,
        {
          ...t,
          spec: {
            ...t.spec,
            title: exampleText(t.spec.title),
            description: t.spec.description && exampleText(t.spec.description),
          },
        },
      ]),
    );
    return {
      ...data,
      workflow: {
        ...workflow,
        tasks,
        definition: {
          ...workflow.definition,
          title: exampleText(workflow.definition.title),
        },
      },
    };
  }, [q.data, ui]);
  const s =
      blank && snapshot
        ? {
            ...snapshot,
            workflow: undefined,
            auto: undefined,
            permissions: undefined,
            runs: [],
            journal: undefined,
          }
        : snapshot,
    w = s?.workflow,
    workflowId = w?.definition.id;
  useEffect(() => {
    if (preview || blank || !s) return;
    if (!workflowId) {
      if (unassignedDraft || page === "settings" || page === "new") set({ blank: true });
    } else if (!selection) {
      sessionStorage.setItem("workflow", workflowId);
      set({ selection: workflowId });
    }
  }, [workflowId, selection, blank, s, unassignedDraft, page]);
  const current = s?.quick.goals.find((g) => !available(g.phase)) || s?.quick.goals[0];
  if (!s)
    return (
      <div className="waiting">
        {q.error?.message || ui("Loading workflows…", "ワークフローを読み込んでいます…")}{" "}
        {q.error && <button onClick={() => q.refetch()}>{ui("Reconnect", "再接続")}</button>}
      </div>
    );
  const tasks = Object.values(w?.tasks || {});
  const needs = tasks.filter((t) => ["held", "needs_human"].includes(t.status));
  const approvals = s.permissions?.approvals.filter((a) => canDecide(workflowId || "", a)) || [];
  const count = needs.length + approvals.length;
  const t =
    (w && Object.hasOwn(w.tasks, task) ? w.tasks[task] : undefined) ||
    needs[0] ||
    tasks.find((t) => t.status === "ready") ||
    tasks.find((t) => !done(t)) ||
    tasks[0];
  const inspect = (task: string) => {
    navigate("Orchestra", { task, expanded: false });
    const { visit } = useUI.getState();
    const from = document.activeElement;
    requestAnimationFrame(() => {
      if (
        useUI.getState().visit !== visit ||
        (document.activeElement !== from && document.activeElement !== document.body)
      )
        return;
      const panel = document.querySelector<HTMLElement>(".inspector");
      panel?.focus({ preventScroll: true });
      panel?.scrollIntoView({ block: innerWidth <= 760 ? "start" : "nearest" });
    });
  };
  async function send(
    op: string,
    input: any,
    after?: (result: any) => void,
    before?: () => Promise<void>,
  ) {
    if (useUI.getState().busy || q.error || selection !== useUI.getState().selection) return false;
    set({
      busy: true,
      notice: (ui) =>
        op === "agents.command"
          ? input.runId +
            (input.action === "abort"
              ? ui(" · Requesting stop…", " · 中断を依頼しています…")
              : ui(" · Sending instruction…", " · 指示を送信しています…"))
          : "",
    });
    try {
      await before?.();
      const result = await api(op, input);
      if (op === "agents.command") {
        const outcome = commandOutcome(input.requestId, result);
        if (outcome !== "accepted") {
          set({
            notice: (ui) =>
              input.runId +
              " · " +
              (outcome === "failed"
                ? ui("The action failed. ", "操作に失敗しました。") + (result.message || "")
                : ui(
                    "Delivery is unconfirmed. Check the run before retrying.",
                    "受付を確認できませんでした。再送する前に実行状況を確認してください。",
                  )),
          });
          return false;
        }
      }
      set({
        notice: (ui) =>
          op === "agents.command"
            ? input.runId +
              (input.action === "abort"
                ? ui(" · Stop requested", " · 中断依頼を受け付けました（ok）")
                : ui(" · Instruction received", " · 指示を受け付けました（ok）"))
            : result.status
              ? String(result.status)
              : ui("Action recorded", "操作を記録しました"),
      });
      await after?.(result);
      return true;
    } catch (e) {
      const message = String(e);
      set({
        notice: (ui) =>
          message.includes("Settings changed.")
            ? ui(
                "Settings changed elsewhere. Review the latest version before saving.",
                "別の操作で設定が変わったため、保存しませんでした。最新の設定を確認してください。",
              )
            : message.includes("Project settings changed")
              ? ui(
                  "Settings changed. Review the destination, permissions and auto-merge setting before starting again.",
                  "設定が変更されたため開始しませんでした。公開先、権限、自動マージなどの最新の設定を確認してから、もう一度開始してください。",
                )
              : /generation changed|Workflow changed/.test(message)
                ? ui(
                    "The workflow changed. Review its current state before trying again.",
                    "作業の状態が変更されたため操作しませんでした。現在の状態を確認してください。",
                  )
                : ui("Check the result. ", "操作結果を確認してください　") + message,
      });
      return false;
    } finally {
      await invalidate();
      set({ busy: false });
    }
  }
  const act = (action: WorkflowAction) =>
    send("act", {
      workflowId,
      expectedRevision: w!.revision,
      commandId: uuid(),
      action,
    });
  const finished = tasks.filter(done).length;
  const locked = busy || !!q.error;
  return (
    <C.Provider value={{ s, w, t, act, send, inspect }}>
      <header>
        <div className="brand">
          <b>
            <AudioLines size={22} />
          </b>
          micromanager
        </div>
        <nav>
          {tabs.map(([name, label, Icon]) => (
            <button
              key={name}
              aria-label={ui(name, label)}
              disabled={!w}
              aria-current={w && page === name ? "page" : undefined}
              className={w && page === name ? "selected" : ""}
              onClick={() => navigate(name)}
            >
              <Icon size={17} />
              {ui(name, label)}
              {name === "Review" && count > 0 && <em>{count}</em>}
            </button>
          ))}
        </nav>
        <div className="tools">
          <small className={"link " + (q.error ? "bad" : "")}>
            <i />
            {preview
              ? ui("Offline", "オフライン")
              : q.error
                ? ui("Out of sync", "未同期")
                : online
                  ? ui("Connected", "接続中")
                  : ui("Polling", "定期更新")}
          </small>
          <select
            id="lang"
            aria-label={ui("Interface language", "表示言語")}
            value={ui("en", "ja")}
            onChange={(event) => setLanguage(event.target.value)}
          >
            <option value="en" lang="en">
              EN
            </option>
            <option value="ja" lang="ja">
              JA
            </option>
          </select>
          <button title={ui("Refresh", "更新")} onClick={() => invalidate()}>
            <RefreshCw size={16} />
          </button>
          <button title={ui("Settings", "設定")} onClick={() => navigate("settings")}>
            <Settings2 size={18} />
            {!s.demo && (profileDraft || autoDraft) && (
              <small>{ui("Unsaved settings", "設定の下書き")}</small>
            )}
          </button>
        </div>
      </header>
      <main>
        <div className="sub">
          <FolderGit2 size={16} />
          {s.project}
          <ChevronRight size={14} />
          <select
            aria-label={ui("Select workflow", "ワークフロー")}
            disabled={busy}
            value={workflowId || ""}
            onChange={(e) => select(e.target.value)}
          >
            {(!w || unassignedDraft) && (
              <option value="">
                {unassignedDraft
                  ? ui("None (draft)", "未選択（下書きあり）")
                  : ui("None", "未選択")}
              </option>
            )}
            {s.workflows.map((x) => (
              <option key={x.id} value={x.id}>
                {x.id}
              </option>
            ))}
          </select>
          <span className="mode">
            {s.demo
              ? ui("Demo · Simulation only", "デモ · 外部操作なし")
              : ui("Local · Saved on disk", "ローカル保存")}
          </span>
          <button className="right" onClick={() => navigate("new")}>
            <Plus size={16} />
            {ui("New", "新規作成")}
          </button>
        </div>
        {!s.demo && recovery.state === "failed" && (
          <aside role="alert">
            {ui("Could not save the draft. ", "下書きを保存できません。")}
            {recovery.reason}
          </aside>
        )}
        {q.error && (
          <aside role="alert">
            {ui(
              "Updates failed. Actions are disabled. ",
              "最新の状態を取得できません。操作を停止しました。",
            )}
            {q.error.message}
          </aside>
        )}
        {statusMessage && (
          <aside role="status">
            {statusMessage}
            <button
              className="right"
              title={ui("Close", "閉じる")}
              onClick={() => set({ notice: "" })}
            >
              <X size={16} />
            </button>
          </aside>
        )}
        <fieldset disabled={locked} key={workflowId || "empty"}>
          {outstanding && (page === "settings" || (w && page !== "new")) && (
            <aside>
              {ui(
                "Check the status of your previous goal. ",
                "前回の目標の受付状況を確認できます。",
              )}
              {outstanding.goal}
              <button onClick={() => select(outstanding.origin ?? "", "new")}>
                {ui("Return to request", "元の依頼に戻る")}
              </button>
            </aside>
          )}
          {current && (
            <aside>
              {current.phase} · {current.goal}　{current.message}
              {["reserved", "planning", "starting"].includes(current.phase) && (
                <button onClick={() => send("auto.quick.cancel", { requestId: current.requestId })}>
                  {ui("Cancel plan", "計画を取消")}
                </button>
              )}
              {current.workflowId !== workflowId &&
                s.workflows.some((x) => x.id === current.workflowId) && (
                  <button onClick={() => select(current.workflowId)}>
                    {ui("Open workflow", "対象を開く")}
                  </button>
                )}
            </aside>
          )}
          {page === "settings" || page === "new" || !w ? (
            <Setup settings={page === "settings"} />
          ) : (
            <>
              <div className="heading">
                <div>
                  <h1>{w.definition.title}</h1>
                  <p>
                    {s.auto?.status ||
                      (s.demo
                        ? ui(
                            "Try the controls here. The demo never contacts a model or GitHub.",
                            "操作を試せます。モデルや GitHub には接続しません。",
                          )
                        : ui(
                            "Open Settings to configure automatic execution.",
                            "自動実行は未設定です。設定から実行条件を登録してください。",
                          ))}
                  </p>
                </div>
                {s.auto && !s.auto.enabled && s.permissions?.declinedStep ? (
                  <p role="status">
                    {s.permissions.declinedStep}
                    {ui(
                      " was declined. This plan cannot resume. Once running tasks finish, choose New to start another task.",
                      "の実装を拒否したため、この計画は再開できません。 進行中の作業が終了したら、「新規作成」から別の作業を開始できます。",
                    )}
                  </p>
                ) : (
                  s.auto && (
                    <button
                      className="primary"
                      onClick={() => {
                        if (
                          s.auto?.enabled ||
                          confirm(
                            [
                              workflowId,
                              ui("Start automatic execution?", "自動実行を開始しますか？"),
                              s.auto?.config.publication
                                ? JSON.stringify(s.auto.config.publication)
                                : ui("No publishing destination", "公開先なし"),
                              permissionSummary(w.definition.permissions),
                              s.auto?.config.finalization?.autoMerge
                                ? ui("Auto-merge on", "自動マージ有効")
                                : ui("Auto-merge off", "自動マージ無効"),
                            ].join("\n"),
                          )
                        )
                          send(s.auto?.enabled ? "auto.pause" : "auto.start", {
                            workflowId,
                            expectedGeneration: s.auto!.generation,
                            ...(!s.auto?.enabled ? { expectedRevision: w.revision } : {}),
                          });
                      }}
                    >
                      {s.auto.enabled ? (
                        <>
                          <Pause size={15} />
                          {ui("Pause new work", "新規着手を停止")}
                        </>
                      ) : (
                        <>
                          <Play size={15} />
                          {ui("Start or resume", "自動実行を開始・再開")}
                        </>
                      )}
                    </button>
                  )
                )}
              </div>
              {count > 0 && (
                <aside className="attention">
                  <ShieldCheck size={18} />
                  {ui("Needs attention · ", "判断が必要な項目 ")}
                  {count}
                  {ui("", "件")}
                  <button
                    className="right"
                    onClick={() =>
                      approvals.length ? navigate("Review") : inspect(needs[0].spec.id)
                    }
                  >
                    {approvals.length
                      ? ui("Review requests", "承認依頼を確認")
                      : ui("Review holds", "保留中の作業を見る")}{" "}
                    →
                  </button>
                </aside>
              )}
              <div className="progress">
                <strong>
                  {ui("Progress ", "進捗 ")}
                  {finished} / {tasks.length}
                </strong>
                <div className="track">
                  {tasks.map((item) => (
                    <span key={item.spec.id} className={item.status} />
                  ))}
                </div>
                <span>
                  {tasks.filter((x) => x.status === "running").length}{" "}
                  {ui("running · ", "実行中 · ")}
                  {tasks.filter((x) => x.status === "blocked").length}
                  {ui(" waiting", " 依存待ち")}
                </span>
                <small>
                  {ui("Updated ", "更新 ")}
                  {stamp(q.dataUpdatedAt, ui("en-US", "ja-JP"))}
                </small>
              </div>
              {page === "Orchestra" && (
                <div className={"board " + (expanded ? "expanded" : "")}>
                  <div className="work">
                    <Desk tasks={tasks} />
                  </div>
                  <Inspector key={t.spec.id} />
                </div>
              )}
              {page === "Workflow" && <Graph tasks={tasks} />}
              {page === "Review" && <Review />}
              {page === "Journal" && <Journal />}
            </>
          )}
        </fieldset>
      </main>
    </C.Provider>
  );
}
function TaskCard({ item }: { item: TaskState }) {
  const ui = useCopy();
  const { s, w, t, inspect } = useStudio();
  const run = s.runs?.find((r) => r.taskId === item.spec.id);
  const deps = item.spec.dependsOn.map((d) => w.tasks[d.taskId].spec.title);
  return (
    <button
      className={"taskcard " + (item === t ? "current" : "")}
      onClick={() => inspect(item.spec.id)}
    >
      <div className="line">
        <span className={"avatar " + item.status}>
          {done(item) ? (
            <CheckCircle2 />
          ) : item.status === "blocked" ? (
            <Clock />
          ) : (
            <SquareTerminal />
          )}
        </span>
        <small>
          {ui(...roles[item.spec.role])} / {item.spec.id}
        </small>
        <Badge t={item} />
      </div>
      <h3>{item.spec.title}</h3>
      <p>
        {run?.latestText ||
          item.spec.description ||
          (item.status === "blocked"
            ? ui("Waiting for ", "待機中　") + deps.join(ui(", ", "、"))
            : done(item)
              ? ui("Quality checks passed.", "品質確認を通過しました。")
              : item.status === "running"
                ? ui("Work in progress.", "担当が作業中です。")
                : ui("All dependencies are satisfied.", "依存条件を満たしています。"))}
      </p>
      <footer>
        <span>
          {ui("Attempts ", "試行 ")}
          {item.attempts}
        </span>
        <span>
          QC {item.qcRounds} / {item.qcBudget ?? w.definition.maxQcRounds}
        </span>
        <ArrowUpRight size={16} />
      </footer>
    </button>
  );
}
const panels = {
  run: ({ params }: { params: { id: string } }) => {
    const { s } = useStudio();
    const r = s.runs?.find((x) => x.runId === params.id);
    return r ? <RunView run={r} /> : <p>{ui("Run ended", "実行終了")}</p>;
  },
};
function runState(run: Run) {
  if (["failed", "sealed", "settled"].includes(run.phase)) return "ended";
  if (run.abortRequested) return "stopping";
  return run.phase === "running" && run.sessionId ? "live" : "pending";
}

function Desk({ tasks }: { tasks: TaskState[] }) {
  const ui = useCopy();
  const { s } = useStudio();
  const [filter, filterBy] = useState(""),
    [only, setOnly] = useState(false);
  const runs = (s.runs || []).filter((r) => runState(r) !== "ended");
  const live = runs.filter((r) => runState(r) === "live").length;
  const stopping = runs.filter((r) => runState(r) === "stopping").length;
  const pending = runs.length - live - stopping;
  const visible = tasks.filter(
    (x) =>
      (!only || !done(x)) &&
      (x.spec.id + " " + x.spec.title).toLowerCase().includes(filter.toLowerCase()),
  );
  return (
    <>
      <div className="line toolbar">
        <h2>
          {ui("Tasks ", "タスク ")}
          <small>{visible.length}</small>
        </h2>
        <input
          aria-label={ui("Search tasks", "タスクを検索")}
          placeholder={ui("Search tasks", "タスクを検索")}
          value={filter}
          onChange={(e) => filterBy(e.target.value)}
        />
        <button className={only ? "active" : ""} aria-pressed={only} onClick={() => setOnly(!only)}>
          {ui("Unfinished only", "未完了のみ")}
        </button>
      </div>
      <div className="cards">
        {visible.map((item) => (
          <TaskCard key={item.spec.id} item={item} />
        ))}
        {!visible.length && <p>{ui("No matching tasks.", "該当するタスクがありません。")}</p>}
      </div>
      {!!runs.length && (
        <>
          <h2>
            {ui("Active agents ", "実行中の担当 ")}
            {live}
            {stopping > 0 && (
              <small>
                {ui(" · Stopping ", " 中断処理中 ")}
                {stopping}
              </small>
            )}
            {pending > 0 && (
              <small>
                {ui(" · Preparing or awaiting review ", " 準備中・要確認 ")}
                {pending}
              </small>
            )}
          </h2>
          <div
            className="docks"
            key={JSON.stringify([ui("en", "ja"), ...runs.map((r) => r.runId)])}
          >
            <DockviewReact
              components={panels}
              onReady={({ api }) => {
                let last: string | undefined;
                runs.forEach((r, i) => {
                  api.addPanel({
                    id: r.runId,
                    component: "run",
                    title: ui(...roles[r.seat]) + " / " + r.taskId,
                    params: { id: r.runId },
                    ...(last
                      ? {
                          position: {
                            referencePanel: last,
                            direction: i % 2 ? "right" : "below",
                          },
                        }
                      : {}),
                  });
                  last = r.runId;
                });
              }}
            />
          </div>
        </>
      )}
      <div className="line toolbar">
        <h2>{ui("Recent activity", "最近の動き")}</h2>
        <button className="right" onClick={() => navigate("Journal")}>
          {ui("View all", "すべて見る")}
          <ChevronRight size={14} />
        </button>
      </div>
      <Timeline items={s.journal!.events.slice(-4).reverse()} />
    </>
  );
}
function RunView({ run: r }: { run: Run }) {
  const ui = useCopy();
  const { send } = useStudio();
  const target = [r.workflowId, r.taskId, r.runId, r.sessionId];
  const pending = useRecord<InstructionAttempt>(slot("instruction", ...target));
  const busy = useUI((ui) => ui.busy);
  const [message, write] = useDraft(["message", ...target]),
    [mode, change] = useDraft(["delivery", ...target], "steer"),
    [receipt, show] = useState("");
  const scope = {
    workflowId: r.workflowId,
    taskId: r.taskId,
    runId: r.runId,
    sessionId: r.sessionId,
  };
  // A Durable request ID identifies one input even when its reply is lost.
  // Bind it to the exact text and timing, separately for each run and session.
  const textHash = useMemo(
    () => createHash("sha256").update(JSON.stringify(message)).digest(),
    [message],
  );
  const retry = pending && pending.mode === mode && pending.textHash === textHash;
  const submit = () => {
    if (
      pending &&
      !retry &&
      !confirm(
        ui(
          "The previous instruction may already have arrived. Your edits or timing make this a new instruction. Send it separately?",
          "前回の指示は受付済みの可能性があります。内容またはタイミングを変更したため、別の指示として送信しますか？",
        ),
      )
    )
      return;
    show("");
    const attempt = retry ? pending : { requestId: uuid(), mode, textHash };
    void send(
      "agents.command",
      { ...scope, action: mode, text: message, requestId: attempt.requestId },
      async (result) => {
        await saveInstruction("acknowledge", target, message, attempt);
        show(result.status);
      },
      () => saveInstruction("reserve", target, message, attempt),
    );
  };
  const { data = [], error } = useQuery({
    queryKey: ["messages", scope],
    enabled: !!r.sessionId,
    queryFn: () => api("agents.history", scope),
    refetchInterval: r.phase === "running" ? 3000 : false,
  });
  return (
    <div className="conversation">
      <small>
        {r.runId} · {r.phase} · {r.model}
      </small>
      {error && <p>{error.message}</p>}
      <div className="feed">
        <style>{messageStyles}</style>
        {data.slice(0, 16).map((v: any) => (
          <div key={v.id}>
            <b>{v.kind}</b>{" "}
            {v.kind === "message_completed" ? <MessageBody text={v.text} /> : v.text}
          </div>
        ))}
      </div>
      {runState(r) === "stopping" && (
        <p role="status">
          {ui(
            "Stop requested. Waiting for the run to finish.",
            "中断を依頼しました。終了を確認しています。",
          )}
        </p>
      )}
      {pending && !busy && (
        <p role="status">
          {ui("Previous instruction (", "前回の指示（")}
          {pending.mode === "steer" ? ui("Send now", "今伝える") : ui("Next turn", "次のターン")}
          {ui(") has no confirmed receipt. ", "）の受付は未確認です。")}
          {runState(r) !== "live"
            ? ui("Check the run history.", "実行履歴を確認してください。")
            : retry
              ? ui(
                  "Sending again reuses the same request ID.",
                  "送信すると同じ受付番号で再試行します。",
                )
              : ui(
                  "Changing the text or timing sends a new instruction.",
                  "内容かタイミングを変えると別の指示になります。",
                )}
        </p>
      )}
      {runState(r) === "live" ? (
        <>
          <textarea
            aria-label={r.runId + ui(" instruction", " への指示")}
            placeholder={ui("Guide this run", "この実行に指示する")}
            aria-invalid={message.length > 16000}
            value={message}
            onChange={(e) => write(e.target.value)}
          />
          <TextLimit value={message} limit={16000} />
          <div className="line">
            <select
              aria-label={r.runId + ui(" delivery time", " に指示を伝えるタイミング")}
              value={mode}
              onChange={(e) => change(e.target.value)}
            >
              <option value="steer">{ui("Send now", "今伝える")}</option>
              <option value="followUp">{ui("Next turn", "次のターン")}</option>
            </select>
            <button
              className="primary"
              disabled={!message.trim() || message.length > 16000}
              onClick={submit}
            >
              <Send size={14} />
              {ui("Send", "送信")}
            </button>
            <button
              onClick={() =>
                confirm(ui(`Stop ${r.runId}?`, `${r.runId} を中断しますか？`)) &&
                send("agents.command", { ...scope, action: "abort", requestId: uuid() }, (x) =>
                  show(x.status),
                )
              }
            >
              {ui("Stop", "中断")}
            </button>
          </div>
        </>
      ) : message ? (
        <label>
          {retry
            ? ui("Unconfirmed instruction", "受付未確認の指示")
            : ui("Unsent instruction", "未送信の指示")}
          {ui(" (this run no longer accepts instructions)", "（この実行には送信できません）")}
          <textarea readOnly value={message} />
        </label>
      ) : null}
      {receipt && (
        <p>
          {r.runId} · {receipt}
        </p>
      )}
    </div>
  );
}
function MessageBody({ text }: { text: string }) {
  const ui = useCopy();
  const root = React.useRef<HTMLDivElement>(null);
  useEffect(() => {
    root.current?.replaceChildren(renderMessage(text, { lang: ui("en", "ja") }));
  }, [text, ui]);
  return <div ref={root} />;
}
function Inspector() {
  const ui = useCopy();
  const { s, w, t, act, inspect } = useStudio();
  const expanded = useUI((x) => x.expanded);
  const taskId = t.spec.id;
  // The suggested task should not jump to the next ready task on refresh.
  useEffect(() => {
    if (!Object.hasOwn(w.tasks, useUI.getState().task)) set({ task: taskId });
  }, [taskId, w.tasks]);
  const a = w.amendments.find(
    (a) => a.targetTaskId === taskId && !["completed", "cancelled"].includes(a.status),
  );
  const [text, write] = useDraft(["investigation", w.definition.id, taskId]);
  const exhausted = t.qcRounds >= (t.qcBudget ?? w.definition.maxQcRounds);
  const contest = contestFor(w, taskId);
  const spent = !!contest && t.attempts >= contest.attemptLimit;
  const canResolve = a && diagnosisDecisionReady(w, t, a);
  const capacity = canStartRole(w, t);
  const pending = t.pendingWork;
  return (
    <section className="inspector" tabIndex={-1} aria-label={t.spec.title}>
      <div className="line">
        <PanelRight size={17} />
        {ui("Task details", "タスク詳細")}
        <button
          className="right"
          title={expanded ? ui("Restore", "元に戻す") : ui("Expand", "拡大")}
          onClick={() => set({ expanded: !expanded })}
        >
          {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
      </div>
      <h2>{t.spec.title}</h2>
      <Badge t={t} />　
      <small>
        {w.definition.id} / {taskId}
      </small>
      <dl>
        <dt>{ui("Role", "担当")}</dt>
        <dd>{ui(...roles[t.spec.role])}</dd>
        <dt>{ui("Attempts", "実装の試行")}</dt>
        <dd>
          {t.attempts}
          {ui("", " 回")}
        </dd>
        <dt>{ui("Quality checks", "品質確認")}</dt>
        <dd>
          {t.qcRounds} / {t.qcBudget ?? w.definition.maxQcRounds}
          {ui("", " 回")}
        </dd>
      </dl>
      {t.spec.description && <p>{t.spec.description}</p>}
      {t.spec.acceptanceCriteria?.map((x, i) => (
        <p key={i}>• {x}</p>
      ))}
      {t.lastQc && (
        <p>
          {ui("Latest QC ", "直近の QC ")}
          {t.lastQc.verdict} <code>{t.lastQc.headSha}</code>
        </p>
      )}
      {t.spec.dependsOn.length > 0 && (
        <>
          <h4>{ui("Dependencies", "依存先")}</h4>
          {t.spec.dependsOn.map((d) => (
            <button key={d.taskId} className="depends" onClick={() => inspect(d.taskId)}>
              {w.tasks[d.taskId].spec.title}
              <ChevronRight size={14} />
            </button>
          ))}
        </>
      )}
      {s.demo && (
        <>
          <h4>{ui("Simulation", "シミュレーション")}</h4>
          <div className="line">
            {t.status === "ready" && (
              <>
                <button
                  className="primary"
                  disabled={!capacity || spent || exhausted}
                  onClick={() => act({ type: "start", taskId })}
                >
                  <Play size={14} />
                  {ui("Start task", "作業を開始")}
                </button>
                {!capacity && (
                  <p>
                    {ui(...roles[t.spec.role])}
                    {ui(" capacity reached.", "の同時実行数が上限に達しています。")}
                  </p>
                )}
              </>
            )}
            {t.status === "running" &&
              (t.spec.kind === "implementation" ? (
                <button
                  className="primary"
                  onClick={() =>
                    act({
                      type: "implementation_finished",
                      taskId,
                      headSha: "simulation-" + t.attempts,
                      criteriaRevision: 0,
                      testsPassed: true,
                    })
                  }
                >
                  {ui("Pass tests", "テスト合格")}
                </button>
              ) : (
                <button onClick={() => act({ type: "complete", taskId })}>
                  {ui("Finish work", "作業を完了")}
                </button>
              ))}
            {t.status === "awaiting_qc" &&
              pending &&
              (["pass", "fail"] as const).map((v) => (
                <button
                  key={v}
                  onClick={() =>
                    act({
                      type: "qc_finalized",
                      taskId,
                      runId: "qc-" + uuid(),
                      headSha: pending.headSha,
                      attempt: pending.attempt,
                      criteriaRevision: pending.criteriaRevision,
                      verdict: v,
                    })
                  }
                >
                  QC {v === "pass" ? ui("passed", "合格") : ui("failed", "不合格")}
                </button>
              ))}
            {t.status === "passed" && (
              <button onClick={() => act({ type: "integrate", taskId })}>
                {ui("Record integration", "統合を記録")}
              </button>
            )}
            {t.status === "blocked" && (
              <p>
                {ui(
                  "Waiting for dependencies to clear.",
                  "依存先の条件が満たされるまで待機します。",
                )}
              </p>
            )}
          </div>
        </>
      )}
      {a && (
        <div className="note">
          <b>
            {ui("Investigation · ", "追加調査 · ")}
            {a.status}
          </b>
          <p>{a.instruction}</p>
          <p>{a.planRationale}</p>
          {s.demo && a.status === "planning" && (
            <button
              onClick={() =>
                act({
                  type: "plan_intervention",
                  interventionId: a.id,
                  agents: [
                    {
                      id: "audit",
                      title: ui("Investigate the cause", "原因を調査"),
                      role: "architect",
                      model: "demo",
                    },
                  ],
                  rationale: ui("Review the changes independently", "変更点を独立に確認"),
                })
              }
            >
              {ui("Schedule investigation", "調査を計画")}
            </button>
          )}
          {["planning", "armed"].includes(a.status) && (
            <button onClick={() => act({ type: "cancel_amendment", amendmentId: a.id })}>
              {ui("Cancel investigation", "予約を取り消す")}
            </button>
          )}
          {a.status === "activated" &&
            a.synthesisTaskId &&
            w.tasks[a.synthesisTaskId]?.status === "done" && (
              <>
                {s.journal?.runs
                  .filter((r) => r.taskId === a.synthesisTaskId)
                  .map((r) => (
                    <p key={r.runId}>{r.evidence?.summary}</p>
                  ))}
                {!canResolve && (
                  <p role="alert">
                    {ui(
                      "Findings do not match the pending QC result. Refresh and check the run history.",
                      "調査結果と保留中の QC が一致しません。更新して実行履歴を確認してください。",
                    )}
                  </p>
                )}
                {canResolve && exhausted && !spent && <QcBudget />}
                <button
                  disabled={!canResolve || exhausted || spent}
                  onClick={() =>
                    act({
                      type: "resume_after_diagnosis",
                      amendmentId: a.id,
                      decision: "rework",
                    })
                  }
                >
                  {ui("Approve rework", "再作業を承認")}
                </button>
                {canCloseFailedAlternative(w, t, a) && (
                  <button
                    onClick={() =>
                      act({
                        type: "resume_after_diagnosis",
                        amendmentId: a.id,
                        decision: "close_failed",
                      })
                    }
                  >
                    {ui(
                      "Close this investigation without retrying",
                      "再試行せずにこの案の診断を終了",
                    )}
                  </button>
                )}
                {canResolve && t.lastQc?.verdict === "pass" && (
                  <button
                    onClick={() =>
                      act({
                        type: "resume_after_diagnosis",
                        amendmentId: a.id,
                        decision: "accept_pass",
                      })
                    }
                  >
                    {ui("Accept QC pass", "QC 合格を受理")}
                  </button>
                )}
                {!s.demo && (
                  <p>
                    {ui(
                      "After deciding, resume scheduling at the top of the page.",
                      "決定後、上部から自動実行を再開してください。",
                    )}
                  </p>
                )}
              </>
            )}
        </div>
      )}
      {!a &&
        !spent &&
        t.spec.kind === "implementation" &&
        ["ready", "running", "awaiting_qc", "needs_human"].includes(t.status) && (
          <>
            <h4>{ui("Investigate", "追加調査")}</h4>
            <textarea
              placeholder={ui("What should the agent check?", "調査したいことを入力")}
              aria-invalid={text.length > 4000}
              value={text}
              onChange={(e) => write(e.target.value)}
            />
            <TextLimit value={text} limit={4000} />
            <button
              disabled={!text.trim() || text.length > 4000}
              onClick={() =>
                act({
                  type: "request_intervention",
                  targetTaskId: taskId,
                  instruction: text,
                  afterQcRunId: "next",
                  interventionId: "human-" + uuid(),
                }).then((ok) => ok && write(""))
              }
            >
              {t.status === "needs_human"
                ? ui("Investigate this QC", "今回の QC を調査")
                : ui("Investigate after next QC", "次の QC 後に止めて調査")}
            </button>
            {t.status === "needs_human" && exhausted && <QcBudget />}
          </>
        )}
      {s.runs
        ?.filter((r) => r.taskId === taskId)
        .map((r) => (
          <details key={r.runId}>
            <summary>
              {ui(...roles[r.seat])} · {r.phase}
            </summary>
            <RunView run={r} />
          </details>
        ))}
    </section>
  );
}
function QcBudget() {
  const ui = useCopy();
  const { s, w, t, act } = useStudio();
  const current = t.qcBudget ?? w.definition.maxQcRounds;
  const taskId = t.spec.id;
  const target = [w.definition.id, taskId, t.lastQc?.runId ?? null, String(current)];
  const [reason, explain] = useDraft(["reason", ...target]);
  const [limit, budget] = useDraft(["budget", ...target], String(current + 1));
  const maxRounds = Number(limit);
  const invalid = !Number.isSafeInteger(maxRounds) || maxRounds <= current || maxRounds > 100;
  if (current >= 100)
    return (
      <p>
        {ui(
          "This task reached the limit of 100 QC rounds. No more rework is available.",
          "QC は上限の100回に達しました。このタスクでは再作業できません。",
        )}
      </p>
    );
  return (
    <>
      <h4>{ui("QC limit reached", "QC の上限に達しました")}</h4>
      <p>
        {t.status === "held"
          ? ui(
              "Increase the limit before requesting rework. This task stays on hold until you approve rework.",
              "再作業には上限の変更が必要です。変更後も「再作業を承認」を押すまで保留が続きます。",
            )
          : ui("Increase the limit to allow another attempt.", "上限を変更すると再試行できます。")}
      </p>
      {s.auto?.enabled && (
        <p>
          {ui(
            "Pause new work and wait for active runs to finish before changing the limit.",
            "新規着手を停止し、実行中の作業が終わってから変更してください。",
          )}
        </p>
      )}
      <label>
        {ui("New QC limit", "QC の新しい上限")}
        <input
          type="number"
          min={current + 1}
          max={100}
          aria-invalid={invalid}
          value={limit}
          onChange={(e) => budget(e.target.value)}
        />
      </label>
      {invalid && (
        <p role="alert">
          {ui(
            `Enter a whole number from ${current + 1} to 100.`,
            `${current + 1}から100までの整数で入力してください。`,
          )}
        </p>
      )}
      <label>
        {ui("Reason for the change", "上限を変更する理由")}
        <textarea
          aria-invalid={reason.length > 1000}
          value={reason}
          onChange={(e) => explain(e.target.value)}
        />
      </label>
      <TextLimit value={reason} limit={1000} />
      <button
        disabled={invalid || !reason.trim() || reason.length > 1000 || s.auto?.enabled}
        onClick={async () => {
          if (await act({ type: "extend_qc_budget", taskId, maxRounds, reason })) {
            explain("");
            budget(String(current + 1));
          }
        }}
      >
        {ui("Update QC limit", "入力した理由で上限を変更")}
      </button>
    </>
  );
}
function Timeline({ items }: { items: WorkflowJournal["events"] }) {
  const ui = useCopy();
  return (
    <div className="events">
      {items.map((e) => (
        <div key={e.revision}>
          <time>{stamp(e.at, ui("en-US", "ja-JP"))}</time>
          <b>{e.type}</b>
          <p>{e.message}</p>
        </div>
      ))}
    </div>
  );
}
const narrowGraph = window.matchMedia("(max-width: 760px)");
function observeGraphWidth(update: () => void) {
  narrowGraph.addEventListener("change", update);
  return () => narrowGraph.removeEventListener("change", update);
}
function Graph({ tasks }: { tasks: TaskState[] }) {
  const ui = useCopy();
  const { inspect } = useStudio();
  const [graph, list] = useState(true);
  const vertical = React.useSyncExternalStore(observeGraphWidth, () => narrowGraph.matches);
  const { nodes, edges } = useMemo(() => {
    const depths = new Map<string, number>(),
      rows: number[] = [];
    const depth = (id: string): number => {
      if (depths.has(id)) return depths.get(id)!;
      const d = Math.max(
        0,
        ...(tasks.find((t) => t.spec.id === id)?.spec.dependsOn || []).map(
          (x) => 1 + depth(x.taskId),
        ),
      );
      depths.set(id, d);
      return d;
    };
    const nodes = tasks.map((t) => {
      const x = depth(t.spec.id),
        y = rows[x] || 0;
      rows[x] = y + 1;
      return {
        id: t.spec.id,
        position: vertical ? { x: y * 238, y: x * 150 } : { x: x * 274, y: y * 155 },
        sourcePosition: vertical ? Position.Bottom : Position.Right,
        targetPosition: vertical ? Position.Top : Position.Left,
        data: {
          label: (
            <div>
              <Badge t={t} />
              <h4>{t.spec.title}</h4>
            </div>
          ),
        },
        style: { width: 215 },
      };
    });
    return {
      nodes,
      edges: tasks.flatMap((t) =>
        t.spec.dependsOn.map((d) => ({
          id: d.taskId + ">" + t.spec.id,
          source: d.taskId,
          target: t.spec.id,
          animated: t.status === "running",
          style: { stroke: "#8064dd", strokeWidth: 2 },
        })),
      ),
    };
  }, [tasks, vertical]);
  return (
    <>
      <div className="line toolbar">
        <h2>{ui("Dependencies", "依存関係")}</h2>
        <button onClick={() => list(!graph)}>
          {graph ? ui("Show list", "一覧表示") : ui("Show graph", "図を開く")}
        </button>
      </div>
      {graph ? (
        <div className="graph">
          <ReactFlow
            key={vertical ? "vertical" : "horizontal"}
            fitView
            minZoom={0.25}
            ariaLabelConfig={{
              "controls.ariaLabel": ui("Graph controls", "グラフの操作"),
              "controls.zoomIn.ariaLabel": ui("Zoom in", "拡大"),
              "controls.zoomOut.ariaLabel": ui("Zoom out", "縮小"),
              "controls.fitView.ariaLabel": ui("Fit graph", "全体を表示"),
            }}
            nodes={nodes}
            edges={edges}
            nodesConnectable={false}
            nodesDraggable={false}
            onNodeClick={(_, n) => inspect(n.id)}
          >
            <Controls showInteractive={false} />
            <Background />
          </ReactFlow>
        </div>
      ) : (
        tasks.map((t) => (
          <button className="depends" key={t.spec.id} onClick={() => inspect(t.spec.id)}>
            <Badge t={t} />
            {t.spec.title}
            <small>{t.spec.dependsOn.map((d) => d.taskId + " · " + d.gate).join(", ")}</small>
          </button>
        ))
      )}
    </>
  );
}
function Review() {
  const ui = useCopy();
  const { s, w, inspect, send } = useStudio();
  const [diff, show] = useState<{
    taskId: string;
    runId: string;
    headSha: string;
    text: string;
  } | null>(null);
  const workflowId = w.definition.id;
  return (
    <section className="paper">
      <h2>{ui("Approvals and quality checks", "承認と品質確認")}</h2>
      {w.amendments
        .filter((a) => a.status === "activated")
        .map((a) => (
          <div className="note" key={a.id}>
            {a.planRationale}
            <button onClick={() => inspect(a.targetTaskId)}>
              {ui("Review findings and decide", "調査と再開の判断")}
            </button>
          </div>
        ))}
      {!s.permissions?.approvals.some((a) => a.state === "pending") && (
        <p>
          {ui(
            "No pending commit or publication requests.",
            "公開やコミットの承認待ちはありません。",
          )}
        </p>
      )}
      {s.permissions?.approvals.map((a) => (
        <div className="note" key={a.id}>
          <b>
            {workflowId} / {a.taskId}　{a.action}
          </b>
          <p>
            {a.state} · {a.target} · {a.headSha}
          </p>
          {canDecide(workflowId, a) && a.action === "git.commit" && w.tasks[a.taskId] && (
            <details open>
              <summary>{ui("Scope and acceptance criteria", "作業範囲と合格条件")}</summary>
              <p>{w.tasks[a.taskId].spec.title}</p>
              <pre>{w.tasks[a.taskId].spec.description}</pre>
              <ul>
                {w.tasks[a.taskId].spec.acceptanceCriteria?.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </details>
          )}
          {canDecide(workflowId, a) &&
            (["approved", "rejected"] as const).map((decision) => (
              <button
                key={decision}
                onClick={() =>
                  confirm(
                    [
                      workflowId,
                      a.taskId,
                      a.action,
                      a.target,
                      a.headSha,
                      decision === "approved"
                        ? ui("Approve this request?", "承認しますか？")
                        : ui("Decline this request?", "拒否しますか？"),
                    ].join("\n"),
                  ) &&
                  send("auto.permission.decide", {
                    workflowId,
                    approvalId: a.id,
                    decision,
                  })
                }
              >
                {decision === "approved" ? ui("Approve", "承認") : ui("Decline", "拒否")}
              </button>
            ))}
        </div>
      ))}
      {Object.values(w.tasks).map((t) => (
        <div className="reviewrow" key={t.spec.id}>
          <button onClick={() => inspect(t.spec.id)}>
            <Badge t={t} />
            {t.spec.title}
          </button>
          <code>{t.lastQc?.headSha}</code>
          {!s.demo && t.lastQc && (
            <button
              onClick={() => {
                const { runId, headSha } = t.lastQc!;
                show(null);
                send("diff", { workflowId, runId }, (x) =>
                  show({ taskId: t.spec.id, runId, headSha, text: x.text }),
                );
              }}
            >
              {ui("View QC diff", "QC の差分")}
            </button>
          )}
        </div>
      ))}
      {diff && (
        <>
          <p>
            {diff.taskId} / {diff.runId} / <code>{diff.headSha}</code>
          </p>
          {w.tasks[diff.taskId]?.lastQc?.runId !== diff.runId && (
            <p role="status">
              {ui(
                "A newer QC result is available. This diff belongs to an earlier review.",
                "新しい QC があります。表示中の差分は以前のものです。",
              )}
            </p>
          )}
          <button onClick={() => show(null)}>{ui("Close diff", "差分を閉じる")}</button>
          <pre>{diff.text || ui("No changes.", "差分はありません。")}</pre>
        </>
      )}
      <h4>GitHub</h4>
      {!s.permissions?.publication.length && (
        <p>{ui("No publication history.", "公開記録はありません。")}</p>
      )}
      {s.permissions?.publication.map((x) => (
        <p key={x.id}>
          {x.action} · {x.state} · {x.sha} · {x.result}
        </p>
      ))}
    </section>
  );
}
function Journal() {
  const ui = useCopy();
  const { s, w, send } = useStudio();
  const j = s.journal!;
  const [artifact, show] = useState<{
    label: string;
    image?: string;
    text?: string;
  } | null>(null);
  return (
    <section className="paper">
      <h2>{ui("Activity log", "作業記録")}</h2>
      {j.notes?.map((n) => (
        <p key={n}>{n}</p>
      ))}
      {j.runs.map((r) => (
        <details key={r.runId}>
          <summary>
            {r.taskId} / {r.seat} · {r.phase}
          </summary>
          <p>{r.evidence?.summary || ui("No evidence", "証跡なし")}</p>
          <code>{r.evidence?.ref}</code>
        </details>
      ))}
      {j.screenshots.map((x) => (
        <button
          key={x.id}
          onClick={() => {
            show(null);
            send(
              "auto.screenshot.preview",
              { workflowId: w.definition.id, artifactId: x.id },
              (v) =>
                v.dataUrl
                  ? show({ label: x.relativePath, image: v.dataUrl })
                  : set({
                      notice: (ui) =>
                        ui("The image exceeds the size limit.", "画像サイズが上限を超えています"),
                    }),
            );
          }}
        >
          {x.relativePath}
        </button>
      ))}
      {j.local?.adrLinks.map((x, i) => (
        <p key={i}>ADR · {x.path}</p>
      ))}
      {j.local?.artifacts.map((x) => (
        <button
          key={x.id}
          disabled={x.state !== "ready"}
          onClick={() => {
            show(null);
            send("auto.journal.local.read", { artifactId: x.id }, (v) => {
              show({ label: x.label, image: v.dataUrl, text: v.text });
            });
          }}
        >
          {x.label} · {x.bytes} bytes · {x.state}
        </button>
      ))}
      {artifact && (
        <>
          <p>{artifact.label}</p>
          <button onClick={() => show(null)}>{ui("Close preview", "プレビューを閉じる")}</button>
          {artifact.image && (
            <img alt={ui("QC screenshot", "QC の確認画像")} src={artifact.image} />
          )}
          {artifact.text && <pre>{artifact.text}</pre>}
        </>
      )}
      <Timeline items={[...j.events].reverse()} />
    </section>
  );
}
type SettingsVersion = string | number | null;
// Clean editors follow snapshots. The first edit captures its base, even
// before the first save (null). A refresh must never rebase an unsaved edit.
function useSettingsEditor(key: string, version: SettingsVersion, saved: unknown) {
  const draftKey = slot("settings", key);
  const draft = useRecord<SettingsDraft>(draftKey);
  const state = !draft ? "clean" : draft.base === version ? "editing" : "conflict";
  const stored = JSON.stringify(saved, null, 2);
  const text = draft?.text ?? stored;
  const fields = useMemo(() => {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }, [text]);
  function write(value?: string) {
    editRecord(
      draftKey,
      value === undefined || (value === stored && state !== "conflict")
        ? null
        : { base: draft ? draft.base : version, text: value },
    );
  }
  return { text, stored, fields, state, write, clear: () => write() };
}

function SettingsConflict({ editor }: { editor: ReturnType<typeof useSettingsEditor> }) {
  const ui = useCopy();
  if (editor.state !== "conflict") return null;
  return (
    <div className="note" role="alert">
      {ui(
        "These settings changed elsewhere. Copy any edits you want to keep before reloading.",
        "編集中に保存済みの設定が変わりました。必要な変更をコピーしてから、最新の設定を読み直してください。",
      )}
      <details>
        <summary>{ui("View saved settings", "保存済みの設定を確認")}</summary>
        <pre>{editor.stored}</pre>
      </details>
      <button
        onClick={() => {
          if (
            confirm(
              ui(
                "Discard your edits and reload the saved settings?",
                "入力中の設定を破棄し、保存済みの設定を読み直しますか？",
              ),
            )
          )
            editor.clear();
        }}
      >
        {ui("Reload saved settings", "保存済みの設定を読み直す")}
      </button>
    </div>
  );
}

function Setup({ settings }: { settings: boolean }) {
  const ui = useCopy();
  const { s, w, send } = useStudio();
  const origin = w?.definition.id ?? null;
  const [localGoal, describe] = useDraft(["localGoal", origin]),
    [model, choose] = useDraft(["planner", origin]);
  const modelKey = (m: Snapshot["models"][number]) => JSON.stringify([m.provider, m.model]);
  const planner = model ? s.models.find((m) => modelKey(m) === model) : s.models[0];
  const visit = useUI((ui) => ui.visit);
  const sameVisit = () => useUI.getState().visit === visit;
  const pending = useRecord<PlanAttempt>(planSlot);
  const attempt = useRecord<QuickAttempt>(quickSlot);
  const creationKey = slot("creation", origin);
  const creation = useRecord<Creation>(creationKey);
  const busy = useUI((ui) => ui.busy);
  const save = useRecovery();
  const proposal = useQuery({
    queryKey: ["proposal", pending?.requestId, pending?.ref],
    enabled: !!pending && !busy,
    queryFn: async () => {
      if (!pending) throw Error(ui("No plan requested.", "計画の依頼がありません。"));
      const { requestId, ref } = pending;
      const result = await api("auto.proposal", ref ?? { requestId });
      if (
        !result?.draftWorkflowId ||
        !result?.runId ||
        (ref
          ? result.runId !== ref.runId || result.draftWorkflowId !== ref.draftWorkflowId
          : result.requestId !== requestId ||
            result.draftWorkflowId !== "draft-manual-" + requestId ||
            result.runId !== "goal-manual-" + requestId)
      )
        throw Error(
          ui(
            "This plan does not match your request. Refresh to check its status.",
            "依頼した計画と一致しません。更新して確認してください。",
          ),
        );
      return result;
    },
    refetchInterval: (q) => (q.state.data?.canAccept || q.state.error ? false : 3000),
  });
  const ref =
    pending?.ref ??
    (proposal.data && {
      draftWorkflowId: proposal.data.draftWorkflowId,
      runId: proposal.data.runId,
    });
  const [goal, write] = useDraft(["goal", origin]),
    [text, edit] = useDraft(["import", origin]);
  const profile = s.quick.profile;
  const goalLimit = s.demo ? 160 : 4000;
  const invalidLocal = !localGoal.trim() || localGoal.length > 1500;
  const active = s.quick.goals.some((g) => !available(g.phase));
  const first = s.models[0],
    destination = s.destinations[0];
  const defaults = {
    runtime: "durable",
    workspaces: {},
    managedWorktrees: true,
    convergenceMode: "linearized",
    maxConcurrentRuns: 4,
    maxManagedWorktrees: 32,
    models: Object.fromEntries(
      ["qc", "planner", "implementer", "architect"].map((r) => [r, first]),
    ),
    test: {
      file: "node",
      args: ["--test"],
      timeoutMs: 60000,
      execution: "sandbox",
    },
    maxAttempts: 3,
  };
  const initial = {
    config: {
      ...defaults,
      finalization: { workspaceId: "auto", autoMerge: false },
      publication: {
        remote: "origin",
        baseBranch: destination?.baseBranch || "main",
        draft: true,
      },
    },
    permissions: {
      default: "allow",
      actions: {
        "git.push": "ask",
        "github.pr.create": "ask",
        "github.pr.merge": "ask",
        "deploy.production": "deny",
      },
    },
  };
  const expectedProfileVersion = s.quick.profileVersion ?? null;
  const goalKey = slot("goal", origin);
  const localKey = slot("localGoal", origin);
  const otherOrigin = attempt && attempt.origin !== origin;
  const sameGoal = attempt && attempt.goal.trim() === goal.trim();
  const retry = sameGoal && attempt.expectedProfileVersion === expectedProfileVersion;
  const recorded = attempt && s.quick.goals.find((entry) => matchesAttempt(entry, attempt));
  const quickStart = () => {
    if (otherOrigin || (recorded && sameGoal)) return;
    const warning = !attempt
      ? ""
      : retry
        ? ui(
            "Resubmit the same request. Work starts if it was never received.\n",
            "前回と同じ依頼を再送します。未受付の場合は開始します。\n",
          )
        : ui(
            "This is a separate request and may incur duplicate charges.\n",
            "前回とは別の依頼です。重複して費用が発生する可能性があります。\n",
          );
    if (
      !confirm(
        warning +
          ui(
            "Implementation starts after plan validation. Continue with the displayed permissions?",
            "計画の検証後に実装を開始します。表示された権限で実行しますか？",
          ),
      )
    )
      return;
    const request = retry ? attempt : { requestId: uuid(), goal, expectedProfileVersion, origin };
    void send(
      "auto.quick.start",
      {
        requestId: request.requestId,
        goal: request.goal,
        expectedProfileVersion,
      },
      async (receipt) => {
        if (!matchesAttempt(receipt, request))
          throw Error(
            ui(
              "Request unconfirmed. Check the workflow before trying again.",
              "依頼の受付を確認できません。作業状況を確認してください。",
            ),
          );
        await retire(quickSlot, request, goalKey, goal);
        if (sameVisit()) select(receipt.workflowId);
        else
          set({
            notice: (ui) =>
              receipt.workflowId + ui(" request received.", " の依頼を受け付けました。"),
          });
      },
      () =>
        commit([
          [goalKey, goal],
          [quickSlot, request],
        ]),
    );
  };
  const requestPlan = (prior?: PlanAttempt) => {
    if (!planner && !prior) return;
    const request = prior ?? {
      requestId: uuid(),
      origin,
      provider: planner!.provider,
      model: planner!.model,
      goal: localGoal,
      ref: null,
    };
    void send(
      "auto.propose",
      {
        provider: request.provider,
        model: request.model,
        goal: request.goal,
        requestId: request.requestId,
        runtime: "durable",
      },
      async ({ draftWorkflowId, runId, requestId }) => {
        if (
          requestId !== request.requestId ||
          draftWorkflowId !== "draft-manual-" + requestId ||
          runId !== "goal-manual-" + requestId
        )
          throw Error(ui("Could not confirm the plan request.", "計画の受付を確認できません。"));
        await commit([[planSlot, { ...request, ref: { draftWorkflowId, runId } }]]);
      },
      () =>
        commit([
          [localKey, localGoal || null],
          [planSlot, request],
        ]),
    );
  };
  const expectedGeneration = s.auto?.generation ?? null;
  const project = useSettingsEditor("project", expectedProfileVersion, profile || initial);
  const workflow = useSettingsEditor(
    "workflow:" + origin,
    expectedGeneration,
    s.auto?.config || defaults,
  );
  const [showAdvanced] = useState(workflow.state !== "clean");
  const { text: manual, fields: manualFields, write: configure } = workflow;
  const args = manualFields?.test?.args;
  const validArgs = Array.isArray(args) && args.every((arg) => typeof arg === "string");
  const test = project.fields?.config?.test?.file;
  // Both controls edit one document. The shortcut is safe only if the file
  // name is the sole difference from the current, approved profile.
  const testOnly =
    profile &&
    typeof test === "string" &&
    JSON.stringify(project.fields) ===
      JSON.stringify({
        ...profile,
        config: editTest({ ...profile.config }, test, profile.config.test.args),
      });
  const leaveSettings = (page: string) => {
    if (sameVisit()) navigate(page);
  };
  const saveProfile = (value: object, openGoal: boolean) =>
    send("auto.quick.configure", { ...value, expectedProfileVersion }, () => {
      project.clear();
      if (openGoal) leaveSettings("new");
    });
  const parse = (str: string, go: (x: any) => void) => {
    try {
      go(JSON.parse(str));
    } catch {
      set({ notice: (ui) => ui("Check the JSON syntax.", "JSON の形式を確認してください") });
    }
  };
  const opened = (result: any) => {
    const id = result.definition.id;
    if (sameVisit()) select(id, s.demo ? "Orchestra" : "settings");
    else
      set({
        notice: (ui) =>
          id +
          ui(
            " created. Select it from the workflow list.",
            " を作成しました。ワークフローから開けます。",
          ),
      });
  };
  const create = (definition: any, clear: (value: string) => void) => {
    const local = !s.demo && clear === describe;
    const same = creation && creation.description.trim() === localGoal.trim();
    if (
      local &&
      creation &&
      !same &&
      !confirm(
        ui(
          "The previous request is unconfirmed. Create a separate task?",
          "前回の作成結果が未確認です。別のタスクを作成しますか？",
        ),
      )
    )
      return;
    if (local && same) definition.id = creation.id;
    const claim = { id: definition?.id, description: localGoal };
    return send(
      "create",
      definition,
      async (result) => {
        if (!definition?.id || result?.definition?.id !== definition.id)
          throw Error(
            ui(
              "The result does not match your request. Check the workflow.",
              "作成結果が一致しません。ワークフローを確認してください。",
            ),
          );
        if (local) await retire(creationKey, claim, localKey, localGoal);
        else clear("");
        opened(result);
      },
      local
        ? () =>
            commit([
              [localKey, localGoal],
              [creationKey, claim],
            ])
        : undefined,
    );
  };
  return (
    <section className="paper setup">
      <h2>{settings ? ui("Execution settings", "実行設定") : ui("New task", "新しい作業")}</h2>
      {!s.demo && (
        <p className="save-state">
          <small>
            {ui(
              "Drafts are saved locally for this project. Keep secrets out of drafts.",
              "下書きはこのプロジェクトのローカル領域に自動保存されます。秘密情報を入力しないでください。",
            )}
          </small>{" "}
          <small role="status">
            {save.state === "saved"
              ? ui("Draft saved", "下書きを保存しました")
              : save.state === "writing"
                ? ui("Saving draft…", "下書きを保存中…")
                : ""}
          </small>
        </p>
      )}
      {!s.demo && settings && (
        <>
          <p>
            {ui("Allowed models · ", "許可されたモデル · ")}
            {s.models.map((m) => m.provider + "/" + m.model).join(ui(", ", "、"))}
          </p>
          <p>
            {ui("Publish to · ", "公開先 · ")}
            {s.destinations.map((d) => d.repository + " → " + d.baseBranch).join(ui(", ", "、")) ||
              ui("None (local only)", "なし（ローカル実行のみ）")}
          </p>
          {destination && (
            <>
              <h4>{ui("Goal settings", "目標から実行する設定")}</h4>
              <SettingsConflict editor={project} />
              {profile && (
                <label>
                  {ui("Test executable", "テスト実行ファイル")}
                  <input
                    value={typeof test === "string" ? test : ""}
                    disabled={typeof test !== "string"}
                    onChange={(e) => {
                      const config = project.fields.config;
                      project.write(
                        JSON.stringify(
                          {
                            ...project.fields,
                            config: editTest(config, e.target.value, config.test.args),
                          },
                          null,
                          2,
                        ),
                      );
                    }}
                  />
                  <button
                    disabled={!testOnly || project.state === "conflict"}
                    onClick={() => saveProfile(project.fields, false)}
                  >
                    {ui("Save test change only", "テストだけ変更")}
                  </button>
                  {!testOnly && (
                    <p>
                      {ui(
                        "You also changed other settings. Review them and choose Save goal settings.",
                        "ほかの設定も編集しています。内容を確認して「目標の設定を保存」を押してください。",
                      )}
                    </p>
                  )}
                </label>
              )}
              <textarea
                aria-label={ui("Goal settings (JSON)", "目標の設定（JSON）")}
                value={project.text}
                rows={15}
                onChange={(e) => project.write(e.target.value)}
              />
              <button
                className="primary"
                disabled={project.state === "conflict"}
                onClick={() =>
                  parse(
                    project.text,
                    (x) =>
                      confirm(
                        ui(
                          "Save these settings, including publishing and merge permissions?",
                          "公開とマージの権限を含む設定を保存しますか？",
                        ),
                      ) && saveProfile(x, true),
                  )
                }
              >
                {ui("Save goal settings", "目標の設定を保存")}
              </button>
            </>
          )}
          {w && (
            <>
              <h4>
                {ui("Workflow · ", "個別ワークフロー · ")}
                {w.definition.id}
              </h4>
              <SettingsConflict editor={workflow} />
              <label>
                {ui("Test executable", "テスト実行ファイル")}
                <input
                  value={typeof manualFields?.test?.file === "string" ? manualFields.test.file : ""}
                  onChange={(e) =>
                    parse(manual, (c) =>
                      configure(
                        JSON.stringify(
                          { ...c, test: { ...c.test, file: e.target.value } },
                          null,
                          2,
                        ),
                      ),
                    )
                  }
                />
              </label>
              <label>
                {ui("Arguments (one per line)", "引数（1行に1個）")}
                <textarea
                  value={validArgs ? args.join("\n") : ""}
                  onChange={(e) =>
                    parse(manual, (c) =>
                      configure(
                        JSON.stringify(
                          {
                            ...c,
                            test: {
                              ...c.test,
                              args: e.target.value.split("\n"),
                            },
                          },
                          null,
                          2,
                        ),
                      ),
                    )
                  }
                />
              </label>
              <details open={showAdvanced}>
                <summary>
                  {ui(
                    "Advanced settings · Models by role, limits and publishing",
                    "詳細設定（役割別モデル・実行上限・公開先）",
                  )}
                </summary>
                <textarea
                  aria-label={ui("Workflow settings (JSON)", "個別ワークフローの設定（JSON）")}
                  value={manual}
                  rows={12}
                  onChange={(e) => configure(e.target.value)}
                />
              </details>
              <button
                disabled={s.auto?.enabled || workflow.state === "conflict"}
                onClick={() =>
                  parse(manual, (config) =>
                    send(
                      "auto.configure",
                      { workflowId: w.definition.id, config, expectedGeneration },
                      () => {
                        workflow.clear();
                        leaveSettings("Orchestra");
                      },
                    ),
                  )
                }
              >
                {ui("Save workflow settings", "この作業に設定を保存")}
              </button>
            </>
          )}
        </>
      )}
      {s.demo && settings && (
        <p>
          {ui(
            "The demo runs in memory. Start Studio with a local-owner configuration to change execution settings.",
            "デモはメモリ上だけで動作します。実行設定を利用するには local-owner 設定ファイルを指定して起動します。",
          )}
        </p>
      )}
      {!settings && (
        <>
          {!s.demo && (
            <>
              <h4>{ui("Work locally", "ローカルで開発")}</h4>
              <p>
                {ui(
                  "Create one task, then review the models and tests before starting. Commits need approval. Publishing is disabled.",
                  "1件のタスクを作成し、モデルとテストを確認してから開始します。コミット前に確認し、公開は許可しません。",
                )}
              </p>
              <textarea
                rows={3}
                aria-invalid={localGoal.length > 1500}
                value={localGoal}
                onChange={(e) => describe(e.target.value)}
                placeholder={ui(
                  "Describe the change and how to verify it",
                  "開発する内容と完了条件",
                )}
              />
              {localGoal.length > 1500 && (
                <p role="alert">
                  {ui(
                    "Your text is intact. The limit is 1,500 characters (currently ",
                    "内容はすべて残っています。1,500文字以内にしてください（現在",
                  )}
                  {localGoal.length}
                  {ui(").", "文字）。")}
                </p>
              )}
              {creation && (
                <p role="status">
                  {s.workflows.some((item) => item.id === creation.id)
                    ? ui(
                        "Creation unconfirmed. Retrying with the same text cannot create a duplicate.",
                        "タスクは作成済みです。同じ内容なら元のタスクを開きます。",
                      )
                    : ui(
                        "Task created. Resubmitting the same text opens the existing task.",
                        "作成結果は未確認です。同じ内容で再試行してもタスクは重複しません。",
                      )}{" "}
                  {creation.id}
                </p>
              )}
              <button
                className="primary"
                disabled={invalidLocal}
                onClick={() =>
                  create(
                    {
                      id: "local-" + uuid(),
                      title: localGoal.trim().slice(0, 76),
                      maxQcRounds: 3,
                      maxParallelByRole: {
                        planner: 1,
                        implementer: 1,
                        architect: 1,
                        reviewer: 1,
                      },
                      permissions: {
                        default: "deny",
                        actions: { "git.commit": "ask" },
                      },
                      tasks: [
                        {
                          id: "implement",
                          title: localGoal.trim().slice(0, 76),
                          description: localGoal.trim(),
                          acceptanceCriteria: [
                            localGoal.trim().length <= 500
                              ? localGoal.trim()
                              : "Meet every completion condition and constraint in the full task description.",
                          ],
                          kind: "implementation",
                          role: "implementer",
                          dependsOn: [],
                        },
                      ],
                    },
                    describe,
                  )
                }
              >
                {ui("Create local task", "公開なしでタスクを作成")}
              </button>
              <details>
                <summary>
                  {ui("Request a read-only plan", "読み取り専用の計画を依頼する")}
                  {pending && ui(" (requested)", "（依頼あり）")}
                </summary>
                <p>
                  {ui(
                    "This uses a model. You decide when to start work after accepting the plan.",
                    "モデルを呼び出します。計画の採用後も実行開始は別の操作です。",
                  )}
                </p>
                <select
                  value={planner ? modelKey(planner) : ""}
                  onChange={(e) => choose(e.target.value)}
                >
                  {!planner && (
                    <option value="">
                      {ui("Select a model again", "モデルを選び直してください")}
                    </option>
                  )}
                  {s.models.map((m, i) => (
                    <option key={i} value={modelKey(m)}>
                      {m.provider}/{m.model}
                    </option>
                  ))}
                </select>
                <button
                  disabled={!!pending || invalidLocal || !planner}
                  onClick={() => requestPlan()}
                >
                  {ui("Plan only", "計画だけ作成")}
                </button>
                {pending && (
                  <>
                    <p>
                      {ui("Requested plan · ", "依頼済みの計画 · ")}
                      {pending.goal}
                      {ui(" (", "（")}
                      {pending.provider}/{pending.model}
                      {ui(")", "）")}
                    </p>
                    <p role={proposal.error ? "alert" : "status"}>
                      {proposal.error?.message ||
                        proposal.data?.notice ||
                        proposal.data?.phase ||
                        ui("Planning…", "計画中")}
                    </p>
                    {proposal.error && !pending.ref && (
                      <button
                        onClick={() => {
                          if (
                            confirm(
                              ui(
                                "Retry the same plan request? This calls the model if the first request was never received.\n",
                                "前回と同じ計画を依頼します。未受付の場合はモデルを呼び出します。\n",
                              ) + pending.goal,
                            )
                          )
                            requestPlan(pending);
                        }}
                      >
                        {ui("Check and retry request", "同じ計画を再確認して依頼")}
                      </button>
                    )}
                    {!proposal.error && (
                      <pre>{JSON.stringify(proposal.data?.proposal, null, 2)}</pre>
                    )}
                    <button
                      disabled={
                        !!proposal.error || !proposal.data?.canAccept || !proposal.data.proposal?.id
                      }
                      onClick={() =>
                        send("auto.acceptProposal", ref, async (r) => {
                          if (r?.definition?.id !== proposal.data.proposal.id)
                            throw Error(
                              ui(
                                "The result does not match the accepted plan. Check the workflow.",
                                "採用した計画と一致しません。ワークフローを確認してください。",
                              ),
                            );
                          await retire(
                            planSlot,
                            pending,
                            slot("localGoal", pending.origin),
                            pending.goal,
                          );
                          opened(r);
                        })
                      }
                    >
                      {ui("Accept plan", "計画を採用")}
                    </button>
                    <button
                      onClick={() => {
                        void retire(planSlot, pending).catch((e) => set({ notice: String(e) }));
                      }}
                    >
                      {ui("Dismiss (work continues)", "表示を解除（実行は継続）")}
                    </button>
                  </>
                )}
              </details>
            </>
          )}
          {s.demo || profile ? (
            <>
              <label>
                {ui("Goal", "開発目標")}
                <textarea
                  aria-invalid={goal.length > goalLimit}
                  value={goal}
                  rows={4}
                  placeholder={ui(
                    "Example: Add a delivery address to invoices",
                    "例　請求書に配送先の住所を追加",
                  )}
                  onChange={(e) => write(e.target.value)}
                />
              </label>
              {goal.length > goalLimit && (
                <p role="alert">
                  {ui("Your goal is intact. The limit is ", "目標はすべて残っています。")}
                  {goalLimit}
                  {ui(" characters (currently ", "文字以内にしてください（現在")}
                  {goal.length}
                  {ui(").", "文字）。")}
                </p>
              )}
              {profile && (
                <>
                  <p>
                    {profile.config.publication?.remote} → {profile.config.publication?.baseBranch}{" "}
                    ·{" "}
                    {profile.config.convergenceMode === "linearized"
                      ? ui("Sequential work", "順次実装")
                      : ui("Parallel work", "並列実装可")}{" "}
                    {ui(" · Auto-merge", "· 自動マージ")}{" "}
                    {profile.config.finalization?.autoMerge ? ui("on", "有効") : ui("off", "無効")}
                  </p>
                  <p>{permissionSummary(profile.permissions)}</p>
                  {project.state !== "clean" && (
                    <p role="status">
                      {ui(
                        "You have unsaved changes. Starting now uses the saved settings shown above.",
                        "設定に未保存の変更があります。開始すると、上記の保存済みの設定が使われます。",
                      )}
                    </p>
                  )}
                </>
              )}
              {active && (
                <p>
                  {ui(
                    "Finish the active or paused goal first.",
                    "進行中または一時停止中の目標を先に完了してください。",
                  )}
                </p>
              )}
              {attempt &&
                !busy &&
                (otherOrigin ? (
                  <p role="status">
                    {ui("You submitted a goal elsewhere. ", "別の画面で依頼した目標があります。")}
                    {attempt.goal}
                    <button onClick={() => select(attempt.origin ?? "", "new")}>
                      {ui("Return to request", "元の依頼に戻る")}
                    </button>
                  </p>
                ) : recorded ? (
                  <div role="status">
                    {ui("Your previous request was received. ", "前回の依頼は受付済みです。")}
                    {recorded.workflowId} · {recorded.phase}
                    <button
                      onClick={() => {
                        void retire(quickSlot, attempt, sameGoal ? goalKey : undefined, goal)
                          .then(() => {
                            if (sameVisit()) select(recorded.workflowId);
                          })
                          .catch((e) => set({ notice: String(e) }));
                      }}
                    >
                      {sameGoal
                        ? ui("Clear input and open request", "入力をクリアして受付済みの依頼を開く")
                        : ui("Open request", "受付済みの依頼を開く")}
                    </button>
                  </div>
                ) : (
                  <p role="alert">
                    {ui(
                      "Request unconfirmed. Check progress before resending. ",
                      "前回の受付を確認できません。再送する前に作業状況を確認してください。",
                    )}
                    {retry
                      ? ui("You can resend the same request.", "同じ依頼として再送できます。")
                      : ui(
                          "Changing the goal or settings creates a separate request.",
                          "目標や設定を変更すると別の依頼になります。",
                        )}{" "}
                    {ui("Previous goal ", "前回の目標 · ")}
                    {attempt.goal}
                  </p>
                ))}
              <button
                className="primary"
                disabled={
                  !goal.trim() ||
                  goal.length > goalLimit ||
                  active ||
                  !!otherOrigin ||
                  !!(sameGoal && recorded)
                }
                onClick={() =>
                  s.demo
                    ? create(
                        {
                          id: "demo-" + uuid(),
                          title: goal,
                          maxQcRounds: 3,
                          maxParallelByRole: {
                            planner: 1,
                            implementer: 2,
                            architect: 1,
                            reviewer: 1,
                          },
                          tasks: [
                            {
                              id: "task",
                              title: goal,
                              kind: "implementation",
                              role: "implementer",
                              dependsOn: [],
                            },
                          ],
                        },
                        write,
                      )
                    : quickStart()
                }
              >
                {s.demo
                  ? ui("Create demo task", "デモタスクを作成")
                  : ui("Plan and run", "計画して実行")}
              </button>
            </>
          ) : (
            <p>
              {destination
                ? ui(
                    "Save goal settings before starting work.",
                    "目標を実行するには設定を保存してください。",
                  )
                : ui(
                    "Publishing is disabled for automatic runs.",
                    "公開を伴う自動実行は無効です。",
                  )}
              <button onClick={() => navigate("settings")}>
                {ui("Open settings", "設定を開く")}
              </button>
            </p>
          )}
          <h4>{ui("Import workflow", "ワークフローを取り込む")}</h4>
          <textarea
            rows={9}
            placeholder={ui("Workflow JSON", "ワークフローの JSON")}
            value={text}
            onChange={(e) => edit(e.target.value)}
          />
          <button disabled={!text.trim()} onClick={() => parse(text, (x) => create(x, edit))}>
            {ui("Validate and import", "検証して取り込む")}
          </button>
        </>
      )}
      {w && (
        <button onClick={() => navigate("Orchestra")}>{ui("Back to work", "作業に戻る")}</button>
      )}
    </section>
  );
}
function Boot() {
  const ui = useCopy();
  const bootstrap = useQuery({
    queryKey: ["recovery"],
    staleTime: Infinity,
    gcTime: Infinity,
    queryFn: async () => {
      const target = preview ? undefined : await recover(api);
      if (target) {
        const selection = target.origin ?? "";
        set({
          selection,
          blank: !selection,
          page: target.page,
          task: target.task ?? "",
          notice: (ui) =>
            ui(
              "Draft restored. Nothing was sent.",
              "前回の下書きを復元しました。自動送信はしていません。",
            ),
        });
      }
      return true;
    },
  });
  if (bootstrap.error)
    return (
      <div className="waiting" role="alert">
        {ui("Could not load drafts. ", "下書きを確認できません。")}
        {bootstrap.error.message}{" "}
        <button onClick={() => bootstrap.refetch()}>{ui("Reconnect", "再接続")}</button>
      </div>
    );
  return bootstrap.data ? (
    <App />
  ) : (
    <div className="waiting">{ui("Checking drafts…", "下書きを確認しています…")}</div>
  );
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={cache}>
    <Boot />
  </QueryClientProvider>,
);
