// Shares the authenticated transport and inspector with the workspace.
function field(box, label, tag = "input", value = "", hint = "") {
  const input = element(element(box, "label", label), tag, "");
  input.value = value;
  input.placeholder = hint;
  input.setAttribute("aria-label", label);
  return input;
}
function openAttempt(row) {
  const s = scopes.get(row.project + "/" + row.workflowId) ?? {
    project: row.project,
    code: row.workflowId,
  };
  return inspect(-1, row.runId, s, { id: row.taskId, title: row.runId });
}
function showChecks(box, row) {
  for (const c of row.checks ?? []) {
    const p = element(box, "p", c.file + ":" + c.line + " · " + c.evidence);
    p.className = c.verdict === "pass" ? "passText" : "notice";
  }
  if (row.counterexample)
    element(box, "p", "Challenge · " + row.counterexample);
}
function showExcerpt(box, excerpt) {
  for (const row of excerpt) {
    const item = element(box, "article", "");
    element(item, "b", [row.project, row.workflowId, row.taskId, row.runId].join(" / "));
    element(item, "p", [row.kind, row.outcome, "attempt " + row.attempt, row.headSha].join(" · "));
    element(item, "p", row.summary);
    if (row.failures?.length) element(item, "p", row.failures.join(" · "));
    showChecks(item, row);
  }
}
function findEvidence(initial = "") {
  $("auditRefresh").onclick = () => findEvidence(initial);
  return readAudit(
    "Search evidence",
    () => null,
    () => {
      const panel = element(body, "div", "", "planWork");
      element(
        panel,
        "p",
        "Search sealed QC findings and failed checks in this workspace. This search runs locally.",
      );
      const line = element(panel, "div", "", "fields");
      const query = field(
        line,
        "Search terms",
        "input",
        initial,
        "Project, file, failure, task or run ID",
      );
      query.oninput = () => {
        results.replaceChildren();
        const over = query.value.trim().length > 120;
        query.setAttribute("aria-invalid", String(over));
        if (over) results.textContent = ui("Use at most 120 characters.", "120文字以内で入力してください。");
      };
      const results = element(panel, "div", "");
      const search = action(
        line,
        "Search",
        async () => {
          const q = query.value.trim();
          if (!q || q.length > 120) return;
          const { rows, more, excerpt, evidenceDigest } = await api("evidence.search", { query: q });
          if (!results.isConnected || q !== query.value.trim()) return;
          results.replaceChildren();
          $("auditRefresh").onclick = () => findEvidence(q);
          element(
            results,
            "h3",
            rows.length
              ? more
                ? "Latest 30 matches"
                : rows.length === 1
                  ? "1 match"
                  : rows.length + " matches"
              : "No matching sealed evidence",
          );
          if (rows.length) {
            const attach = element(results, "div", "");
            const route = snapshot && composerRoute();
            const profile = snapshot && homeProfile();
            const home = profile?.home?.label ?? modelLabel(profile?.home);
            const planner = snapshot?.homePlanner ?? modelLabel(profile?.models.planner);
            element(attach, "p", ui(
              `Send up to six summaries and citations to Home (${home}) with your next request.` +
                (profile?.separateHome ? ` If Home delegates work, Planner (${planner}) also receives them.` : ""),
              `次の依頼で要約と出典を最大6件、Home（${home}）に送ります。` +
                (profile?.separateHome ? `作業を委任すると Planner（${planner}）にも送ります。` : ""),
            ));
            const details = element(attach, "details", "");
            element(details, "summary", ui("Review the attachment", "送信する抜粋を確認"));
            showExcerpt(details, excerpt);
            const notice = element(attach, "p", "", "notice");
            notice.setAttribute("role", "status");
            action(attach, "Attach search to Home", () => {
              if (hubInput.readOnly) {
                notice.textContent = ui(
                  "Wait for Home to finish, then attach these results.",
                  "Home の回答後に、もう一度添付してください。",
                );
                return;
              }
              if (!route || route !== composerRoute()) {
                notice.textContent = ui(
                  "The conversation or model changed. Search again before attaching.",
                  "会話またはモデルが変わりました。添付する前にもう一度検索してください。",
                );
                return;
              }
              attachEvidence(route, q, evidenceDigest);
              audit.close();
              hubInput.focus();
            });
          }
          for (const r of rows) {
            const card = element(results, "article", "");
            element(
              card,
              "b",
              r.project + " / " + r.workflowId + " / " + r.taskId,
            );
            element(
              card,
              "p",
              r.kind +
                " · " +
                r.outcome +
                " · attempt " +
                r.attempt +
                " · " +
                r.headSha.slice(0, 12),
            );
            element(card, "div", r.summary);
            if (r.failures?.length) element(card, "p", r.failures.join(" · "));
            showChecks(card, r);
            action(card, "Open attempt", () => openAttempt(r));
          }
        },
        true,
      );
      bindChatEnter(query, () => search.click());
      query.focus();
      if (initial) search.click();
    },
  );
}
$("findEvidence").onclick = () => findEvidence($("attachedQuery").value);
$("manageDag").onclick = () =>
  manageDag(scopes.get(current + "/" + $("task").value));
// Requests can outlive the inspector. Opening another editor does not
// cancel a paid request or transfer its result to the new workflow.
const dagRequests = new Map();
const proposalPending = () => ui(
  "Waiting for a proposal for this DAG. Check Home for the result.",
  "この DAG の変更案を待っています。結果は Home に届きます。",
);
async function requestDagChange(s, op, input, panel) {
  if (dagRequests.has(s.key)) throw Error(proposalPending());
  const flight = api(op, input);
  dagRequests.set(s.key, flight);
  try {
    const result = await flight;
    const here = panel?.isConnected && audit.open;
    if (here) {
      audit.close();
      showHome();
    }
    homeProposal(s, result, here || (!panel && current === s.project && !audit.open));
  } catch (error) {
    if (!panel || (panel.isConnected && audit.open)) throw error;
    const top = hubChat.scrollTop;
    hubMessage(s.key + " · " + error.message);
    hubChat.scrollTop = top;
  } finally {
    dagRequests.delete(s.key);
  }
}
function manageDag(s) {
  if (!s) return;
  $("auditRefresh").onclick = () => manageDag(s);
  return readAudit(
    "Manage DAG",
    () => api("dag.info", target(s)),
    (info) => {
      const panel = element(body, "div", "", "planWork");
      const { revision, generation } = info;
      const scope = { ...target(s), revision, generation };
      const select = field(panel, "Workflow", "select");
      for (const entry of MicromanagerRenderer.availableWorkflows(scopes, snapshot.projects))
        select.add(new Option(entry.key + " · " + entry.title, entry.key));
      select.value = s.key;
      select.onchange = () => {
        const next = scopes.get(select.value);
        select.value = s.key;
        if (next && canLeave()) return manageDag(next);
      };
      element(
        panel,
        "p",
        "Revision " +
          revision +
          " · " +
          (info.enabled ? "Scheduling on" : "Scheduling paused") +
          " · " +
          info.remaining +
          " free worktrees",
      );
      const controls = element(panel, "div", "");
      // All editing paths share this dialog. Only the fields belonging to
      // the submitted action are consumed. Protect the rest before leaving.
      const fields = () => Array.from(controls.querySelectorAll("input, textarea, select"));
      const initial = new Map();
      const canDiscard = (submitted) =>
        !fields().some(f => !submitted?.contains(f) && f.value !== (initial.get(f) ?? "")) ||
        confirm(submitted ? ui(
          "Discard other unsaved edits to " + s.key + " if this succeeds?",
          "成功した場合、" + s.key + " のほかの未保存の編集内容を破棄しますか？",
        ) : ui(
          "Discard unsaved edits to " + s.key + "?",
          s.key + " の未保存の編集内容を破棄しますか？",
        ));
      const editor = { phase: "editing" };
      const canLeave = () => ["submitting", "submitted"].includes(editor.phase) || canDiscard();
      audit.oncancel = e => { if (!canLeave()) e.preventDefault(); };
      $("auditRefresh").onclick = () => { if (canLeave()) return manageDag(s); };
      const preview = async (op, args, source) => {
        if (editor.phase !== "editing") return;
        const paid = op === "dag.home" || op === "dag.supervisor";
        if (paid && !canDiscard(source)) return;
        const opener = document.activeElement;
        editor.phase = paid ? "submitting" : "previewing";
        controls.inert = true;
        let result;
        try {
          if (paid) return await requestDagChange(s, op, { ...scope, ...args }, panel);
          result = await api(op, { ...scope, ...args });
        } finally {
          editor.phase = "editing";
          controls.inert = false;
        }
        if (!panel.isConnected || !audit.open) return;
        editor.phase = "reviewing";
        editor.beforeApply = () => canDiscard(source);
        controls.hidden = true;
        select.disabled = true;
        const view = element(panel, "div", "");
        renderChange(view, result, s, () => {
          editor.phase = "editing";
          view.remove();
          controls.hidden = false;
          select.disabled = false;
          opener?.focus();
        }, s.data.declinedStep ? info.tasks : [], editor);
        audit.scrollTop = 0;
        view.firstElementChild.tabIndex = -1;
        view.firstElementChild.focus({ preventScroll: true });
      };
      const manual = (change, source) => preview("dag.preview", { change }, source);
      if (info.barrier) element(controls, "p", info.barrier, "notice");
      for (const group of info.comparisons) {
        const decision = group.winner;
        element(
          controls,
          "h3",
          "Alternatives · " +
            group.target +
            (decision ? " · " + decision.id + " selected" : ""),
        );
        if (decision)
          element(controls, "p", decision.source + " · " + decision.reason);
        if (group.cancellable) {
          const ja = $("lang").value === "ja";
          const reason = ja
            ? "比較を取り消し、元の工程に戻します。作業は停止したままです。再開後に改めて編集許可を確認してください。"
            : "Cancel the comparison and restore the original step. Scheduling stays paused. Review the new permission request after resuming.";
          element(controls, "p", reason);
          action(controls, ja ? group.target + " の比較取り消しを確認" : "Preview cancellation of " + group.target,
            () => manual({kind: "cancel_comparison", target: group.target, reason}));
        }
        const grid = element(controls, "div", "", "variants");
        const reason = decision ? null : field(controls, "Selection reason", "textarea");
        if (reason) watchLength(reason, 750);
        for (const candidate of group.candidates) {
          const card = element(grid, "article", "");
          const { id, status, attempts, qc, blocked, approach, summary } =
            candidate;
          element(card, "b", id + " · " + status);
          element(card, "div", approach);
          element(
            card,
            "p",
            attempts +
              (attempts === 1 ? " attempt" : " attempts") +
              (qc
                ? " · QC " + qc.verdict + " · " + qc.headSha.slice(0, 12)
                : ""),
          );
          if (candidate.verified)
            element(card, "div", "Verified tests and QC", "passText");
          const { requests, estimatedUsd } = candidate.usage;
          element(
            card,
            "p",
            (requests === null
              ? "Unknown usage"
              : requests +
                (requests === 1 ? " model request" : " model requests")) +
              " · " +
              (estimatedUsd === null
                ? "Price unavailable"
                : "Est. $" + estimatedUsd.toFixed(4)),
          );
          if (summary) element(card, "div", summary);
          showChecks(card, candidate);
          if (qc)
            action(card, "Open QC", () => {
              if (canLeave()) return openAttempt({ ...target(s), taskId: id, runId: qc.runId });
            });
          if (decision) continue;
          if (blocked) element(card, "p", blocked, "notice");
          else {
            const choose = action(
              card,
              "Select " + id,
              () =>
                manual({
                  kind: "adopt",
                  target: group.target,
                  winner: id,
                  reason: reason.value,
                }, reason),
              true,
            );
            const check = () => {
              choose.disabled = !reason.value.trim() || reason.value.length > 750;
            };
            reason.addEventListener("input", check);
            check();
          }
        }
      }
      const editable = info.tasks.filter((t) => !t.blocked);
      const declined = s.data.declinedStep;
      if (declined && !info.enabled && generation === s.data.generation &&
          revision === s.data.workflow.revision && !info.barrier) {
        const ja = $("lang").value === "ja";
        element(
          controls,
          "p",
          ja
            ? declined + " は拒否済みです。依存関係を確認し、手動で編集するか計画の変更を依頼してください。変更を適用しても再開するまで作業は始まりません。"
            : declined + " was declined. Check dependencies, edit manually or request a new plan. Applying changes keeps scheduling paused until you resume.",
          "notice",
        );
        if (info.tasks.length > 1 && editable.some((t) => t.id === declined) &&
            !info.tasks.some((t) => t.after.includes(declined)))
          action(
            controls,
            ja ? declined + " を除く変更を確認" : "Preview removal of " + declined,
            () => manual({
              kind: "revise",
              reason: "Remove the declined step and keep independent work.",
              add: [],
              remove: [declined],
              rewire: [],
            }),
            true,
          );
      }
      const steps = section(
        controls,
        "Current steps · " + info.tasks.length,
        true,
      );
      for (const t of info.tasks)
        fact(
          steps,
          t.id,
          t.title +
            " · " +
            t.status +
            (t.after.length ? "\nAfter " + t.after.join(", ") : "") +
            "\n" +
            (t.blocked || "Editable"),
          t.blocked ? "" : "pass",
        );
      if (!info.barrier) {
        const ask = section(controls, "Ask for a change", true);
        const text = field(
          ask,
          "Request",
          "textarea",
          "",
          "Split a step, adjust dependencies or compare approaches…",
        );
        const query = field(
          ask,
          "Search across projects (optional)",
          "input",
          "",
          "Include up to six matching evidence summaries",
        );
        element(
          ask,
          "p",
          "The selected provider receives this request, DAG details and requested evidence. Calls may incur charges. Review the result before applying it.",
        );
        const review = action(ask, ui("Preview evidence", "根拠をプレビュー"), async () => {
          const q = query.value.trim();
          clearPreview();
          const result = await api("evidence.search", { query: q });
          if (!panel.isConnected || !audit.open || query.value.trim() !== q) return;
          reviewed = { query: q, evidenceDigest: result.evidenceDigest };
          showExcerpt(excerpts, result.excerpt);
          update();
        });
        const status = element(ask, "p", "", "notice");
        status.setAttribute("role", "status");
        const excerpts = element(ask, "div", "");
        watchLength(text, 2000);
        let reviewed;
        const send = (op) => {
          const request = preview(op, { text: text.value, ...reviewed }, ask);
          update();
          return request.finally(update);
        };
        const home = action(ask, "Ask Home", () => send("dag.home"), true);
        const supervisor = action(ask, "Ask Supervisor", () => send("dag.supervisor"));
        const update = () => {
          const q = query.value.trim();
          const longQuery = q.length > 120;
          query.setAttribute("aria-invalid", String(longQuery));
          review.hidden = !q || longQuery;
          const waiting = dagRequests.has(s.key);
          home.disabled = waiting || !text.value.trim() || text.value.length > 2000 || (!!q && reviewed?.query !== q);
          supervisor.disabled = !info.supervisor || home.disabled;
          if (waiting) status.textContent = proposalPending();
          else if (!q) status.textContent = "";
          else if (longQuery)
            status.textContent = ui("Use at most 120 characters for the search.", "検索語は120文字以内で入力してください。");
          else if (!reviewed)
            status.textContent = ui("Preview the evidence before sending.", "送信前に根拠を確認してください。");
          else
            status.textContent = excerpts.childElementCount
              ? ui("Only these excerpts will be shared.", "次の抜粋を送信します。")
              : ui("No matches. No evidence will be sent.", "該当する根拠がないため、添付せずに送信します。");
        };
        function clearPreview() {
          reviewed = undefined;
          excerpts.replaceChildren();
          update();
        }
        text.oninput = update;
        query.oninput = clearPreview;
        bindChatEnter(query, () => { if (!review.hidden) review.click(); });
        dagRequests.get(s.key)?.then(() => {
          update();
          if (!status.textContent) status.textContent = ui(
            "Review the proposal in Home.", "Home に届いた変更案を確認してください。",
          );
        }, update);
        update();
        element(
          ask,
          "p",
          "Home · " +
            (info.homePlanner ||
              snapshot.homePlanner ||
              modelLabel(info.planner)) +
            "   /   Supervisor · " +
            (info.supervisor
              ? modelLabel(info.supervisor)
              : "Off for this workflow"),
        );
        if (editable.length && info.remaining > 0) {
          const compare = section(controls, "Start parallel alternatives");
          const task = field(compare, "Unstarted step", "select");
          for (const t of editable)
            task.add(new Option(t.id + " · " + t.title, t.id));
          const approaches = field(
            compare,
            "Approaches · one per line",
            "textarea",
            "",
            "First approach\nSecond approach",
          );
          const reason = field(compare, "Comparison reason", "textarea");
          watchLength(reason, 750);
          const explanation = element(compare, "p", "", "notice");
          explanation.setAttribute("role", "status");
          const compareButton = action(compare, "Preview alternatives", () =>
            manual({
              kind: "compare",
              target: task.value,
              approaches: lines(approaches.value),
              reason: reason.value,
            }, compare),
          );
          function validateComparison() {
            const values = lines(approaches.value);
            const issue = values.length < 2 || values.length > 3 ||
              new Set(values).size !== values.length
              ? ui("Enter two or three distinct approaches.", "異なる案を2～3件入力してください。")
              : values.length > info.remaining + 1
                ? ui("Only one extra worktree is available. Enter two approaches.", "追加できる作業用ツリーは1件です。案を2件入力してください。")
                : values.some(v => v.length > 500)
                  ? ui("Limit each approach to 500 characters.", "各案は500文字以内で入力してください。")
                  : "";
            approaches.setAttribute("aria-invalid", String(!!issue && !!approaches.value));
            explanation.textContent = issue || (!reason.value.trim() ?
              ui("Give a comparison reason.", "比較の理由を入力してください。") : "");
            compareButton.disabled = !!explanation.textContent || reason.value.length > 750;
          }
          compare.addEventListener("input", validateComparison);
          validateComparison();
        }
        manualEditor(
          section(controls, "Edit steps manually"),
          editable,
          manual,
          info,
        );
      }
      for (const f of fields()) initial.set(f, f.value);
      if (info.changes.length) {
        const history = section(
          controls,
          "Change history · " + info.changes.length,
        );
        for (const c of [...info.changes].reverse()) {
          const entry = section(
            history,
            "Revision " + c.revision + " · " + c.source + " · " + c.reason,
          );
          for (const side of ["before", "after"])
            for (const t of c[side])
              fact(
                entry,
                side,
                t.id +
                  " · " +
                  t.title +
                  "\nAfter " +
                  (t.dependsOn.map((d) => d.taskId).join(", ") || "none"),
              );
        }
      }
    },
  );
}
const lines = (text) =>
  text
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);
function manualEditor(box, editable, preview, info) {
  element(
    box,
    "p",
    "List prerequisite IDs separated by commas. To split a step, remove it, add its replacements and update the affected dependencies together.",
  );
  const ids = (input) =>
    input.value
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
  const existing = editable.map((t) => {
    const line = element(box, "div", "", "fields");
    const after = field(line, t.id + " · after", "input", t.after.join(", "));
    const keep = field(line, t.id + " · action", "select");
    keep.add(new Option("Keep", "keep"));
    keep.add(new Option("Remove", "remove"));
    keep.onchange = () => {
      after.disabled = keep.value === "remove";
    };
    return { t, after, keep };
  });
  const additions = element(box, "div", "");
  const tasks = new Map();
  const unavailable = new Set([...info.tasks.map(t => t.id), ...info.retired]);
  const add = action(box, "Add step", () => {
    const card = element(additions, "article", "");
    const row = element(card, "div", "", "fields");
    const id = field(row, "New ID", "input", "", "lowercase-id"),
      title = field(row, "Title", "textarea"),
      after = field(row, "After IDs");
    const requirements = field(card, "Requirements", "textarea"),
      constraints = field(card, "Constraints", "textarea"),
      nonGoals = field(card, "Out of scope", "textarea"),
      criteria = field(card, "Criteria · 2–6 lines", "textarea");
    const warning = element(row, "small", "");
    warning.id = "id-warning-" + ++serial;
    warning.setAttribute("role", "status");
    id.setAttribute("aria-describedby", warning.id);
    watchLength(title, 150, false, true);
    watchLength(requirements, 750, false, true);
    watchLength(constraints, 350, false, true);
    watchLength(nonGoals, 350, false, true);
    watchLength(criteria, 2105, true);
    tasks.set(card, { id, warning, read: () => ({
      id: id.value,
      title: title.value,
      after: ids(after),
      requirements: requirements.value,
      constraints: constraints.value,
      nonGoals: nonGoals.value,
      criteria: lines(criteria.value),
    }) });
    action(card, "Discard step", () => {
      if ([...card.querySelectorAll("input, textarea")].some(f => f.value) &&
          !confirm(ui("Discard this step and all its fields?", "この工程と入力内容をすべて破棄しますか？"))) return;
      tasks.delete(card);
      card.remove();
      updatePreview();
      add.focus();
    });
    updatePreview();
    id.focus();
  });
  const reason = field(box, "Reason for change", "textarea");
  watchLength(reason, 750, false, true);
  const status = element(box, "p", "", "notice");
  status.setAttribute("role", "status");
  const submit = action(
    box,
    "Preview edits",
    () => {
      const change = {
        kind: "revise",
        reason: reason.value,
        add: [...tasks.values()].map(({ read }) => read()),
        remove: [],
        rewire: [],
      };
      for (const { t, after, keep } of existing) {
        if (keep.value === "remove") change.remove.push(t.id);
        else if (ids(after).join(",") !== t.after.join(","))
          change.rewire.push({ id: t.id, after: ids(after) });
      }
      return preview(change, box);
    },
    true,
  );
  function updatePreview() {
    const names = [...tasks.values()].map(({ id }) => id.value);
    for (const { id, warning } of tasks.values()) {
      const value = id.value;
      warning.textContent = !/^[a-z][a-z0-9-]{0,63}$/.test(value)
        ? ui("Start with a lowercase letter. Use up to 64 lowercase letters, digits or hyphens.",
             "先頭は英小文字で、英小文字・数字・ハイフンの64文字以内で入力してください。")
        : value.startsWith("mm-") || ["constructor", "prototype"].includes(value) ||
            unavailable.has(value) || names.indexOf(value) !== names.lastIndexOf(value)
          ? ui("Choose an unused, unreserved step ID.", "未使用で予約されていない工程 ID を入力してください。")
          : "";
      id.setAttribute("aria-invalid", String(!!warning.textContent));
      warning.toggleAttribute("data-warning", !!warning.textContent);
    }
    add.disabled = tasks.size >= info.remaining;
    const changed = tasks.size > 0 || existing.some(({ t, after, keep }) =>
      keep.value === "remove" || ids(after).join(",") !== t.after.join(","));
    status.textContent = changed ? "" : ui(
      "Add or remove a step, or change its dependencies.",
      "工程を追加・削除するか、依存関係を変更してください。",
    );
    if (add.disabled) status.textContent += ui(
      " No free worktrees remain for another step.", " 追加の工程に使える作業用ツリーがありません。",
    );
    submit.disabled = !changed || !!box.querySelector('[aria-invalid="true"]');
  }
  box.addEventListener("input", updatePreview);
  updatePreview();
}

function renderChange(view, result, s, back, original = [], editor) {
  const { change, contest, ticket } = result;
  element(view, "h3", "Review changes · " + change.source);
  element(view, "p", change.reason);
  if (contest) {
    if (contest.winner) {
      const w = contest.winner;
      fact(view, "Adopt", w.id + " · " + w.runId + "\n" + w.headSha, "pass");
      element(
        view,
        "p",
        "Only the selected commit can reach dependent steps. Git integration retains its own approval.",
      );
    } else {
      element(
        view,
        "p",
        "Each approach uses a separate worktree with the same requirements and independent QC. Two writers can run at once. Extra calls may incur charges.",
        "notice",
      );
      for (const c of contest.candidates) fact(view, c.id, c.approach);
    }
  }
  for (const old of change.before.filter(
    (x) => !change.after.some((y) => y.id === x.id),
  )) {
    const card = element(view, "article", "", "removed");
    element(card, "b", "Remove · " + old.id + " · " + old.title);
    element(card, "p", old.description);
  }
  for (const spec of change.after) {
    const old = change.before.find((x) => x.id === spec.id);
    const deps = (t) =>
      t.dependsOn.map((d) => d.taskId + " (" + d.gate + ")").join(", ") ||
      "none";
    const card = element(view, "article", "", "edited");
    element(
      card,
      "b",
      (old ? "Keep" : "Add") + " · " + spec.id + " · " + spec.title,
    );
    element(
      card,
      "p",
      "Depends on · " +
        (old && deps(old) !== deps(spec) ? deps(old) + " → " : "") +
        deps(spec),
    );
    if (!old) {
      element(card, "pre", spec.description);
      for (const c of spec.acceptanceCriteria) element(card, "div", "• " + c);
    }
  }
  // The host diff only lists changed steps. Show the untouched steps too
  // when the owner is deciding what to keep after a declined attempt.
  const changed = new Set([...change.before, ...change.after].map((t) => t.id));
  for (const t of original) {
    if (changed.has(t.id)) continue;
    const keep = $("lang").value === "ja" ? "維持" : "Keep";
    element(view, "p", keep + " · " + t.id + " · " + t.title);
  }
  const bar = element(view, "div", "", "reviewBar");
  element(
    bar,
    "p",
    result.enabled
      ? "Scheduling will continue under the current profile. Check new approval requests."
      : "Scheduling will remain paused. You can resume from Home.",
  );
  const leave = action(bar, back ? "Back to edit" : "Discard preview", () => {
    if (back) back();
    else view.closest(".msg").remove();
  });
  const status = element(bar, "span", "");
  status.setAttribute("role", "status");
  action(
    bar,
    "Apply changes",
    async () => {
      if (editor) {
        if (!editor.beforeApply()) return;
        editor.phase = "submitting";
      }
      leave.disabled = true;
      status.textContent = ui("Saving…", "保存中…");
      let saved;
      try {
        saved = await api("dag.apply", { ...target(s), ticket });
        if (!Number.isSafeInteger(saved?.revision) || saved.revision !== change.revision ||
            typeof saved.enabled !== "boolean")
          throw Error(ui("Check the DAG revision before retrying.", "再試行する前に DAG の版を確認してください。"));
      } catch (error) {
        if (editor) editor.phase = "reviewing";
        leave.disabled = false;
        status.textContent = ui("Save not confirmed. Check the DAG.", "保存を確認できません。DAGを確認してください。");
        throw error;
      }
      if (editor) editor.phase = "submitted";
      // A confirmed edit remains saved even if the next overview read fails.
      view.replaceChildren();
      const receipt = fact(
        view,
        "Saved",
        "Revision " +
          saved.revision +
          " · " +
          (saved.enabled ? "Scheduling on" : "Scheduling paused"),
        "pass",
      );
      receipt.setAttribute("role", "status");
      if (saved.warning) element(view, "p", saved.warning, "notice");
      let stale = false;
      try {
        await refresh();
      } catch {
        stale = true;
        element(view, "p", ui(
          "Could not refresh the DAG. Open it to try again.",
          "DAGを更新できませんでした。もう一度開いてください。",
        ), "notice");
      }
      if (back && (!view.isConnected || !audit.open)) {
        // A new inspector may own the dialog now. Keep its contents and focus.
        const top = hubChat.scrollTop;
        view.classList.add("packet", "planWork");
        hubMessage(s.key + " · " + s.title).append(view);
        hubChat.scrollTop = top;
      }
      action(
        view,
        "Open DAG",
        async () => {
          if (stale) await refresh();
          audit.close();
          openScope(s);
        },
        true,
      );
      action(view, "Review DAG", () => manageDag(s));
    },
    true,
  );
}
