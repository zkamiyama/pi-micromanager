// Same Home transcript as the initial proposal. Reconcile by host question
// identity so unrelated updates cannot move focus or retarget a reply.
const homeRows = new Map();
const suspendedEditors = new Map();
const homeSeen = new Set();
function focusClarification(key) {
  // The Inbox row may outlive the revision that created it.
  for (const row of homeRows.values()) {
    if (!row.input || clarificationKey(row.s, row.post) !== key) continue;
    hub.classList.remove("incoming");
    row.input.scrollIntoView({ block: "center" });
    row.input.focus({ preventScroll: true });
    return;
  }
}
// Keep the editor (including IME composition and selection) only while the
// question and its target are unchanged. A confirmation still pins a post ID.
function editorKey(s, post) {
  if (!["clarification", "permission"].includes(post.kind)) return;
  const { goal, request } = s.data.home;
  const {
    id,
    revision,
    generation,
    automatic,
    brief,
    unavailable,
    adviceId,
    approval,
    ...question
  } = post;
  return JSON.stringify([
    s.key,
    goal,
    request,
    question,
    approval && { ...approval, id: undefined },
  ]);
}
function homeProposal(s, result, follow = true) {
  const previousTop = hubChat.scrollTop;
  const row = hubMessage(s.key + " · " + s.title);
  const view = element(row, "div", "", "packet planWork homeQuestion");
  renderChange(view, result, s);
  hubChat.scrollTop = follow ? hubChat.scrollHeight : previousTop;
}
const renderedAdvice = new WeakMap();
function updateAdvice(view, advice, options, { project, code }) {
  if (!advice) return;
  const offer = options.find((o) => o.id === advice.recommend);
  // Other projects can refresh while a diagram is open or a clip is playing.
  const key = JSON.stringify([project, code, advice.message, offer?.label]);
  if (view.firstElementChild && renderedAdvice.get(view) === key) return;
  view.replaceChildren(homeMessage(advice.message, project, code));
  renderedAdvice.set(view, key);
  if (offer) element(view, "b", "Home recommends · " + offer.label);
}
function homeChoice(post, text) {
  const value = text
    .trim()
    .toLowerCase()
    .replace(/[.!。！]$/, "");
  const answers = {
    approved: [
      "yes",
      "はい",
      "approve",
      "allow",
      "承認",
      "許可",
      "承認する",
      "許可する",
    ],
    rejected: [
      "no",
      "いいえ",
      "reject",
      "decline",
      "却下",
      "拒否",
      "却下する",
      "拒否する",
    ],
    resume: ["resume", "resume scheduling", "再開", "再開する"],
    rework: ["rework", "手直し", "修正を依頼"],
    accept_pass: ["accept pass", "合格を採用"],
    close_failed: ["close this diagnosis without retrying", "再試行せずにこの案の診断を終了"],
    extend: ["extend qc", "qcを1回追加"],
  };
  return post.options.find(
    (o) =>
      answers[o.id]?.includes(value) ||
      o.label.toLowerCase() === value ||
      (o.id.startsWith("select/") && value === o.id.slice(7)),
  );
}
function permissionCopy(s, p) {
  if (p.options?.some(o => o.id === "close_failed"))
    return {
      question: "この案の診断を終了しますか？",
      advice: "この案は試行回数の上限に達しました。診断を終了しても結果は残ります。続けるには、検証に合格した別の案を選んでください。",
    };
  if (p.kind === "complete" && p.question === "All selected steps passed verification and independent QC.")
    return {
      question: "すべての対象工程が検証と独立した QC に合格しました。",
      advice: p.advice === "These are local results. Review the commits before publishing."
        ? "結果はローカルに保存されています。公開前にコミットを確認してください。" : p.advice,
    };
  if (p.approval) {
    const commit = p.approval.action === "git.commit";
    const question = commit
      ? "この試行に限り、作業用ツリーでの編集とコミットを許可しますか？"
      : p.question.includes("clean merge")
        ? "確認済みのコミットを、早送りまたは承認済みの依存先との競合のないマージで統合しますか？"
        : "統合先を確認済みのコミットまで早送りしますか？";
    const advice = (commit
      ? "作業範囲と合格条件を確認してください。モデルの呼び出しには料金がかかる場合があります。"
      : "対象のコミットと統合先の基準を確認してください。") +
      (s.data.enabled ? "許可すると次の作業を開始できます。" : "許可しても新しい作業の開始は停止したままです。");
    return { question, advice };
  }
  if (p.kind === "recovery" && p.taskId && s.data.declinedStep === p.taskId)
    return {
      question: "試行を拒否しました。この DAG の新しい作業の開始は停止中です。",
      advice: "再開前に計画を確認してください。独立した工程を続けるには、拒否した工程を編集可能なら削除するか、修正案を作成してください。",
    };
}
function choiceJa(post, choice) {
  if (choice.id === "close_failed") return "再試行せずにこの案の診断を終了";
  if (post.approval && choice.id === "approved") return post.approval.action === "git.commit"
    ? "今回の編集とコミットを許可" : "このコミットの統合を許可";
  return { rejected: "今回は拒否", resume: "新しい作業の開始を再開", clarify: "回答を確認", rework: "手直しを依頼", extend: "QC を1回追加", accept_pass: "合格を採用" }[choice.id];
}
function subjectOf(s, p) {
  const a = p.approval;
  const copy = $("lang").value === "ja" && permissionCopy(s, p);
  return [
    s.key,
    s.data.home.goal,
    p.taskId && p.taskId + " · " + p.title,
    copy?.question ?? p.question,
    p.status,
    p.report?.summary,
    a && a.action + " · " + a.runId,
    a && approvalDetails(a),
    p.headSha,
    p.approach && ui("Approach · ", "実装方法 · ") + p.approach,
    p.requirements,
    ...(p.criteria ?? []),
    copy?.advice ?? p.advice,
    a && declineWarning(),
  ]
    .filter(Boolean)
    .join("\n");
}
// Home, Inbox and typed answers refer to the same immutable question.
// An editor may be reused for its successor while a response is in flight.
function syncApproval(box) {
  const row = homeRows.get(box.dataset.question);
  for (const button of box.querySelectorAll("[data-answer]"))
    button.disabled = !!row?.phase;
  box.querySelector('[role="status"]')?.remove();
  if (row?.phase) {
    const status = element(box, "div", "");
    status.setAttribute("role", "status");
    showDecisionStatus(status, row.phase);
  }
}
function showDecisionStatus(status, phase) {
  if (phase === "stale") {
    status.textContent = ui(
      "Decision recorded. Could not refresh the status. ",
      "判断を記録しました。表示を更新できませんでした。",
    );
    action(status, ui("Refresh status", "表示を更新"), refresh);
  } else if (phase === "recorded")
    status.textContent = ui("Decision recorded.", "判断を記録しました。");
  else if (phase === "reserved")
    status.textContent = ui("Waiting to send this answer…", "この工程への回答は送信待ちです。");
  else if (phase === "sending")
    status.textContent = ui("Sending decision…", "判断を送信中…");
  else status.textContent = "";
}
function decisionStatus(row, phase) {
  row.phase = phase;
  showDecisionStatus(row.status, phase);
  if (row.input) row.input.readOnly = !!phase;
  for (const button of row.choices) button.disabled = !!phase;
  for (const box of document.querySelectorAll("[data-question]"))
    if (box.dataset.question === row.post.id) syncApproval(box);
}
async function recordDecision(row, { id, choice, answer }, expectedPhase) {
  if (!row.body.isConnected || homeRows.get(id) !== row)
    throw Error(ui("The Home question changed. Review again.", "質問が変わりました。最新の内容を確認してください。"));
  if (row.phase !== expectedPhase) throw Error(row.status.textContent || "Review the question again.");
  decisionStatus(row, "sending");
  try {
    const receipt = await api("home.decide", { ...target(row.s), id, choice, answer });
    if (receipt?.recorded !== true || (receipt.choice !== undefined && receipt.choice !== choice))
      throw Error(ui("Check the decision history before trying again.", "再送前に判断履歴を確認してください。"));
  } catch (error) {
    if (row.post.id === id) decisionStatus(row, undefined);
    throw error;
  }
  if (row.post.id === id) {
    // The card can outlive its acknowledgement. Show what was recorded
    // even when a shared answer replaced a different draft on this step.
    if (choice === "clarify") {
      row.input.value = answer;
      row.fitsAnswer();
    }
    decisionStatus(row, "recorded");
  }
}
async function refreshDecisions(targets) {
  try {
    await refresh();
  } catch {
    for (const { row, id } of targets) {
      if (row.post.id !== id || row.phase !== "recorded") continue;
      decisionStatus(row, "stale");
    }
  }
}
function deliver(row, choice, reason = "", clear) {
  const { s, post } = row;
  if (row.phase) return show(s.key, row.status.textContent);
  if (choice.id === "clarify") return clarifySteps(row, [row]);
  const targetRef = { ...target(s), id: post.id, choice: choice.id };
  if (choice.id.startsWith("select/")) {
    if (!row.validReason()) return row.reason.focus();
    if (!reason.trim()) {
      row.reason.focus();
      throw Error("Give a selection reason before reviewing this commit.");
    }
    return api("home.preview", { ...targetRef, reason }).then((result) =>
      homeProposal(s, result),
    );
  }
  const fee =
    choice.id === "resume"
      ? ui("\nEligible steps may use paid models. Any held step stays held.", "\n再開した工程で有料モデルを使う場合があります。保留中の工程は保留を維持します。")
      : "";
  const label = ui(choice.label, choiceJa(post, choice) ?? choice.label);
  show(label + " · " + s.project, subjectOf(s, post) + fee, [
    [
      label,
      async () => {
        try {
          await recordDecision(row, targetRef);
        } catch (e) {
          show(ui("Decision not confirmed", "判断を確定できませんでした"), e.message);
          void refresh().catch(() => {});
          return;
        }
        clear?.();
        await refreshDecisions([{ row, id: post.id }]);
      },
    ],
  ]);
}
// Only explicit commands may open a confirmation from the main composer.
// A conversational yes/no never selects a pending operation.
function routeHomeChoice(text, hasAttachment = false) {
  if (conversationalReply(text)) return false;
  const rows = [...homeRows.values()].filter((row) =>
    row.s?.project === current && row.post.options.length);
  const matched = rows.filter((row) => homeChoice(row.post, text));
  if (!matched.length) {
    if (
      !homeChoice(
        {
          options: [
            "approved",
            "rejected",
            "resume",
            "rework",
            "extend",
            "accept_pass",
            "close_failed",
          ].map((id) => ({ id, label: id })),
        },
        text,
      )
    )
      return false;
    show(
      "No matching decision",
      "Review the current Home messages before replying.",
    );
    return true;
  }
  if (hasAttachment) {
    show(ui("Decision", "判断"), ui(
      "Detach images and evidence before sending a decision.",
      "判断を送る前に画像や根拠の添付を外してください。",
    ));
    return true;
  }
  if (rows.length !== 1) {
    show(
      "Choose a request",
      "Several workflows need your input. Reply on the matching Home message.",
    );
    return true;
  }
  const row = matched[0],
    choice = homeChoice(row.post, text);
  if (choice.id.startsWith("select/")) {
    row.reason.focus();
    return true;
  }
  const key = homeKey, source = drafts.get(key)?.value;
  deliver(row, choice, "", () => {
    if (!source || drafts.get(key)?.value !== source) return;
    if (key === homeKey) {
      hubInput.value = "";
      requestLength();
    }
    void editDraft(key, null);
  });
  return true;
}
// Keep the label separate from the editor so changing language preserves typed replies.
function homeField(body, en, ja) {
  const input = field(body, en, "textarea");
  const label = document.createElement("span");
  label.textContent = en;
  input.parentElement.firstChild.replaceWith(localize(label, ja));
  return localize(input, ja, "ariaLabel");
}
function homeReply(row) {
  const { s, post, body } = row;
  const sectionBox = element(body, "div", "", "reply");
  sectionBox.hidden = true;
  const prompt = element(sectionBox, "textarea", "");
  prompt.setAttribute("aria-label", "Reply to Home for " + s.key);
  const fitsReply = watchLength(prompt, 1000);
  prompt.placeholder = "Ask about the tradeoffs or type a decision…";
  localize(prompt, "リスクや選択肢について質問するか、判断を入力…", "placeholder");
  localize(prompt, s.key + " の Home に返信", "ariaLabel");
  localize(element(
    sectionBox,
    "small",
    "Questions go to " +
      post.planner +
      " and may incur charges. Exact choices open a confirmation.",
    "muted",
  ), "質問は " + post.planner + " に送られ、料金がかかる場合があります。選択肢を入力すると確認画面が開きます。");
  const response = element(sectionBox, "div", "");
  response.setAttribute("aria-live", "polite");
  let edits = 0;
  prompt.addEventListener("input", () => edits++);
  let discussion = [];
  const controls = element(sectionBox, "div", "", "homeActions");
  const send = action(
    controls,
    "Send reply",
    async () => {
      if (!fitsReply()) return prompt.focus();
      const text = prompt.value.trim();
      if (!text) return;
      const option = homeChoice(post, text);
      if (option) return deliver(row, option, row.reason?.value);
      const sent = edits;
      const answer = await api("home.ask", {
        ...target(s),
        id: row.post.id,
        text,
        discussion,
      });
      // The same editor can briefly leave the DOM while the host reconciles
      // its report. Keep a paid response with that editor, never a new one.
      if (!body.isConnected && suspendedEditors.get(row.editor) !== row) return;
      discussion = [
        ...discussion,
        "Owner: " + text,
        "Home: " + answer.message,
      ].slice(-4);
      element(response, "p", "You · " + text);
      updateAdvice(
        element(response, "div", "", "homeBrief"),
        answer,
        post.options,
        s,
      );
      if (edits === sent) prompt.value = "";
    },
    true,
  );
  bindChatEnter(prompt, () => send.click());
  if (!["complete", "intervention"].includes(post.kind)) {
    for (const source of ["home", "supervisor"]) {
      if (source === "supervisor" && !post.supervisor) continue;
      action(
        controls,
        source === "home"
          ? "Ask Home to revise DAG"
          : "Ask Supervisor to revise DAG",
        async () => {
          if (!fitsReply()) return prompt.focus();
          return requestDagChange(s, "home.change", {
            ...target(s), id: row.post.id, source, text: prompt.value.trim(),
          });
        },
      );
    }
  }
  let opener;
  action(controls, "Close reply", () => {
    sectionBox.hidden = true;
    opener?.focus();
  });
  return (button) => {
    opener = button;
    sectionBox.hidden = false;
    prompt.focus();
  };
}
function clarifySteps(row, recipients) {
  const answer = row.input.value.trim();
  if (!answer || !row.fitsAnswer()) return row.input.focus();
  const busy = recipients.find(r => r.phase);
  if (busy) return show(busy.s.key, busy.status.textContent);

  const targets = recipients.map(row => ({
    row, id: row.post.id, draft: row.input.value,
    scope: row.s.key + " · " + row.post.taskId + " · " + row.post.title,
  }));
  const conflicts = targets.filter(t => t.draft.trim() && t.draft.trim() !== answer);
  const count = targets.length;
  const label = conflicts.length
    ? ui("Replace drafts and send to " + count + " steps", "下書きを置き換えて" + count + "工程に送信")
    : ui("Send to " + count + " step(s)", count + "工程に送信");
  const detail = [
    ...targets.map(t => t.scope),
    row.post.question,
    ui("Answer · ", "回答 · ") + answer,
    conflicts.length && ui("This will replace the following unsent answers:", "次の未送信の回答を置き換えます。"),
    ...conflicts.map(t => t.scope + "\n" + t.draft),
    ui("This can resume paid work. No permissions will change.", "有料の処理が再開する場合があります。権限は変わりません。"),
  ].filter(Boolean).join("\n");

  show(ui("Send clarification?", "回答を送信しますか？"), detail, [[label, async () => {
    // Check the whole selection before the first write. Reserve later rows
    // synchronously, then verify each identity again when its turn arrives.
    if (targets.some(t => homeRows.get(t.id) !== t.row || t.row.phase ||
        t.row.input.value !== t.draft))
      return show(ui("Question changed", "質問が変わりました"),
        ui("Review the current questions before sending.", "最新の質問を確認してから送信してください。"));
    for (const { row } of targets) decisionStatus(row, "reserved");
    let sent = 0;
    try {
      for (const { row, id } of targets) {
        await recordDecision(row, { id, choice: "clarify", answer }, "reserved");
        sent++;
      }
    } catch (e) {
      const message = [
        e.message,
        ui("Check before retrying · ", "再送前に確認してください · ") + targets[sent].scope,
        ...targets.slice(sent + 1).map(t => ui("Not sent · ", "未送信 · ") + t.scope),
      ];
      show(
        ui("Confirmed " + sent + " of " + count + " answers", count + "工程のうち" + sent + "工程への回答を確認済み"),
        message.join("\n"),
      );
    } finally {
      for (const { row, id } of targets.slice(sent))
        if (row.post.id === id && row.phase === "reserved") decisionStatus(row, undefined);
      await refreshDecisions(targets.slice(0, sent));
    }
  }]]);
}
function homeCard(s, post) {
  const host = hubMessage(s.data.home.goal);
  const body = element(host, "article", "", "packet homeQuestion");
  body.dataset.kind = post.kind;
  body.dataset.workflow = s.key;
  const row = { s, post, body };
  element(
    body,
    "div",
    s.key + " · " + (post.report?.role || post.approval?.action || "Workflow"),
    "scope",
  );
  if (s.data.home.request && s.data.home.request !== s.data.home.goal)
    localize(element(body, "p", "Original request · " + s.data.home.request, "muted"), "元の依頼 · " + s.data.home.request);
  if (post.taskId) element(body, "p", post.taskId + " · " + post.title);
  const copy = permissionCopy(s, post);
  const question = element(body, "b", post.question);
  if (copy) localize(question, copy.question);
  if (post.report) {
    element(body, "small", post.report.role);
    body.append(richMessage(post.report.summary, s.project));
  }
  if (post.status) element(body, "p", post.status);
  if (post.approval) {
    const a = post.approval;
    localize(element(body, "p", declineWarning("en"), "notice"), declineWarning("ja"));
    const details = section(
      body,
      "Scope and checks · " + a.runId,
      a.action === "git.integrate",
    );
    localize(details.firstElementChild, "作業範囲と合格条件 · " + a.runId);
    const destination = element(details, "p", approvalDetails(a, "en"));
    destination.style.whiteSpace = "pre-wrap";
    localize(destination, approvalDetails(a, "ja"));
    if (post.approach)
      localize(element(details, "p", "Approach · " + post.approach), "実装方法 · " + post.approach);
    element(details, "p", post.requirements).style.whiteSpace = "pre-wrap";
    for (const c of post.criteria ?? []) element(details, "div", "• " + c);
  }
  if (post.verdict)
    element(body, "p", "QC · " + post.verdict + " · " + post.headSha);
  if (post.candidates) {
    const grid = element(
      element(body, "div", "", "planWork"),
      "div",
      "",
      "variants",
    );
    for (const c of post.candidates) {
      const card = element(grid, "article", "", "packet");
      element(card, "b", c.id + " · " + c.status);
      element(card, "p", c.approach);
      if (c.headSha)
        element(
          card,
          "div",
          c.headSha.slice(0, 12) + " · " + ui(
            c.attempts + (c.attempts === 1 ? " attempt" : " attempts"),
            "試行 " + c.attempts + " 回",
          ),
        );
      if (c.summary) card.append(richMessage(c.summary, s.project));
      showChecks(card, c);
      if (c.blocked) element(card, "p", c.blocked, "warn");
      if (c.runId)
        action(card, "Read QC", () =>
          openAttempt({ ...target(s), taskId: c.id, runId: c.runId }),
        );
    }
    if (post.options.length) {
      row.reason = homeField(body, "Why choose this implementation?", "この実装を選ぶ理由");
      row.validReason = watchLength(row.reason, 750);
    }
  }
  for (const r of post.results ?? []) {
    const result = element(body, "div", "", "result");
    element(result, "p", r.taskId + " · " + r.headSha.slice(0, 12));
    result.append(richMessage(r.summary, s.project));
    action(result, "Review " + r.runId, () =>
      openAttempt({ ...target(s), ...r }),
    );
  }
  const guidance = element(body, "p", post.advice, "muted");
  if (copy) localize(guidance, copy.advice);
  row.advice = element(body, "div", "", "homeBrief");
  row.advice.setAttribute("aria-live", "polite");
  row.status = element(body, "div", "");
  row.status.setAttribute("role", "status");
  row.choices = [];
  const buttons = element(body, "div", "", "homeActions");
  if(post.kind==="clarification"){
    for(const criterion of post.criteria??[])if(criterion)element(body,"p",criterion);
    localize(element(body,"small","The answer goes to this step and its subsequent implementation and QC runs. Do not enter credentials. Use model settings for sign-in."), "回答はこの工程と、その後の実装と QC に送られます。認証情報は入力せず、モデル設定からログインしてください。");
    const address = s.key + " · " + post.taskId;
    row.input = homeField(body, "Clarify " + address, "質問に回答 · " + address);
    row.fitsAnswer=watchLength(row.input, 700);
    if (post.previousAnswer) {
      const review = action(buttons, "Review previous answer", () => {
        const draft = row.input.value;
        const replace = () => {
          if (!body.isConnected || row.input.value !== draft) return;
          row.input.value = post.previousAnswer;
          row.fitsAnswer();
          row.input.focus();
        };
        if (!draft || draft === post.previousAnswer) return replace();
        show(
          ui("Review previous answer", "前回の回答を確認"),
          s.key + " · " + post.title + "\n" + post.previousAnswer,
          [[ui("Replace my draft", "下書きを置き換える"), replace]],
        );
      });
      row.choices.push(review);
      localize(review, "前回の回答を確認");
    }
    action(buttons,"Search across projects",()=>findEvidence(post.question.slice(0,120)));
    row.group=action(buttons,"Answer matching steps",()=>clarifySteps(row,row.matches));
    row.group.hidden=true;
    row.choices.push(row.group);
  }
  if (post.kind === "recovery" && s.data.declinedStep === post.taskId && post.taskId)
    action(buttons, reviewPlanLabel(), () => manageDag(s), true);
  for (const o of post.options) {
    const button = action(buttons, o.label, () => deliver(row, o, row.reason?.value));
    row.choices.push(button);
    const ja = choiceJa(post, o);
    if (ja) localize(button, ja);
  }
  action(buttons, "Reply to Home", homeReply(row), true);
  if (post.taskId)
    action(buttons, "Inspect step", () =>
      inspect(-1, undefined, s, s.data.workflow.tasks[post.taskId].spec),
    );
  action(buttons, "View graph", () => openScope(s));
  return row;
}
function renderHomeUpdates() {
  const atEnd =
    hubChat.scrollHeight - hubChat.scrollTop - hubChat.clientHeight < 70;
  const oldTop = hubChat.scrollTop;
  const live = new Set();
  const focused = document.activeElement;
  const reconciling = new Set();
  const editors = new Map(suspendedEditors);
  suspendedEditors.clear();
  for (const row of homeRows.values())
    if (row.editor) editors.set(row.editor, row);
  const batches = new Map();
  for (const p of snapshot.projects)
    for (const t of p.tasks) {
      const s = scopes.get(p.id + "/" + t.workflow.definition.id),
        home = t.home;
      if (!home) continue;
      if (home.reconciling) reconciling.add(s.key);
      if (home.total > 1 && home.posts.some((x) => x.kind === "complete")) {
        const group = batches.get(home.batch) ?? [];
        group.push(s);
        batches.set(home.batch, group);
      }
      for (const winner of home.winners ?? []) {
        if (homeSeen.has(winner.id)) continue;
        homeSeen.add(winner.id);
        const ack = hubMessage(s.key + " · " + home.goal);
        element(
          ack,
          "p",
          "Selected " +
            winner.taskId +
            " for " +
            winner.target +
            " · " +
            winner.headSha.slice(0, 12),
        );
        ack.classList.add("homeReceipt");
      }
      for (const receipt of home.history) {
        if (homeSeen.has(receipt.id)) continue;
        homeSeen.add(receipt.id);
        const ack = hubMessage(s.key + " · " + home.goal);
        element(ack, "p", receipt.subject);
        ack.classList.add("homeReceipt");
        element(
          ack,
          "small",
          "Decision delivered · " + new Date(receipt.at).toLocaleString(),
          "muted",
        );
      }
      for (const post of home.posts) {
        live.add(post.id);
        const key = editorKey(s, post);
        const row =
          homeRows.get(post.id) ?? editors.get(key) ?? homeCard(s, post);
        editors.delete(key);
        if (!row.body.isConnected) {
          hubChat.append(row.body.closest(".msg"));
          if (document.activeElement === document.body)
            row.savedFocus?.focus({ preventScroll: true });
          row.savedFocus = null;
        }
        if (row.post.id !== post.id) {
          homeRows.delete(row.post.id);
          decisionStatus(row, undefined);
        }
        if (row.post.adviceId !== post.adviceId)
          row.advice.replaceChildren();
        row.post = post;
        row.editor = key;
        homeRows.set(post.id, row);
        if (post.brief) updateAdvice(row.advice, post.brief, post.options, s);
        else if (post.unavailable)
          row.advice.textContent =
            ui("Home advice unavailable. The verified choices remain available.", "Home の助言を取得できません。確認済みの選択肢は引き続き使えます。");
        const review = post.id + "/" + post.adviceId;
        if (post.automatic && !homeSeen.has(review)) {
          homeSeen.add(review);
          row.advice.textContent = ui("Home is reviewing this update…", "Home が変更内容を確認中…");
          api("home.brief", { ...target(s), id: post.id })
            .then((r) => {
              if (row.post.adviceId === post.adviceId && r.message)
                updateAdvice(row.advice, r, post.options, s);
            })
            .catch(() => {
              if (row.post.adviceId !== post.adviceId || row.post.brief) return;
              row.advice.textContent =
                ui("Home advice unavailable. Review the local choices.", "Home の助言を取得できません。画面の選択肢を確認してください。");
            });
        }
      }
    }
  const pending = [...homeRows.values()]
    .filter(r => r.input && live.has(r.post.id) && r.phase !== "recorded" && r.phase !== "stale")
    .sort((a, b) => b.post.blockedCount - a.post.blockedCount);
  for (const row of pending) {
    row.matches = pending.filter(r => r.post.question === row.post.question);
    row.group.hidden = row.matches.length < 2;
    row.group.textContent = ui("Review shared answer (" + row.matches.length + " steps)",
      row.matches.length + " 工程への一括回答を確認");
  }
  for (const [batch, group] of batches) {
    const home = group[0].data.home;
    if (group.length !== home.total) continue;
    const id = "batch/" + batch;
    live.add(id);
    if (!homeRows.has(id)) {
      const body = hubMessage(home.request || "Batch " + batch);
      localize(element(body, "b", "All " + home.total + " assignments passed verification and independent QC."),
        "全 " + home.total + " 件が検証と独立した QC に合格しました。");
      element(
        body,
        "p",
        group.map((s) => s.key + " · " + s.data.home.goal).join("\n"),
      );
      localize(element(body, "small", "Local results only. Review the selected commits before publishing.", "muted"),
        "結果はローカルに保存されています。公開前に対象コミットを確認してください。");
      homeRows.set(id, { body, post: { options: [] } });
    }
  }
  for (const [id, row] of homeRows)
    if (!live.has(id)) {
      row.body.closest(".msg").remove();
      homeRows.delete(id);
    }
  // A graph read can precede acknowledgement of its report. Keep those
  // editors detached and outside the set of actionable owner requests.
  for (const [key, row] of editors) {
    if (!reconciling.has(row.s.key)) continue;
    if (row.body.contains(focused)) row.savedFocus = focused;
    suspendedEditors.set(key, row);
  }
  hubChat.scrollTop = atEnd ? hubChat.scrollHeight : oldTop;
}
if (snapshot) renderHomeUpdates();
