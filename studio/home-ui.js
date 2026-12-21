// Same Home transcript as the initial proposal. Reconcile by host question
// identity so unrelated updates cannot move focus or retarget a reply.
const homeRows = new Map();
const homeSeen = new Set();
function homeProposal(s, result) {
  const row = hubMessage(s.key + " · " + s.title);
  const view = element(row, "div", "", "packet planWork homeQuestion");
  renderChange(view, result, s);
  hubChat.scrollTop = hubChat.scrollHeight;
}
const renderedAdvice = new WeakMap();
function updateAdvice(view, advice, options, project) {
  if (!advice) return;
  const offer = options.find((o) => o.id === advice.recommend);
  // Other projects can refresh while a diagram is open or a clip is playing.
  const key = JSON.stringify([project, advice.message, offer?.label]);
  if (view.firstElementChild && renderedAdvice.get(view) === key) return;
  view.replaceChildren(richMessage(advice.message, project));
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
    extend: ["extend qc", "qcを1回追加"],
  };
  return post.options.find(
    (o) =>
      answers[o.id]?.includes(value) ||
      o.label.toLowerCase() === value ||
      (o.id.startsWith("select/") && value === o.id.slice(7)),
  );
}
function subjectOf(s, p) {
  const a = p.approval;
  return [
    s.key,
    s.data.home.goal,
    p.taskId && p.taskId + " · " + p.title,
    p.question,
    p.status,
    p.report?.summary,
    a && a.action + " · " + a.runId,
    a?.target,
    a && a.headSha !== "pre-commit" ? a.headSha : "",
    p.headSha,
    p.requirements,
    ...(p.criteria ?? []),
    p.advice,
  ]
    .filter(Boolean)
    .join("\n");
}
function deliver(row, choice, reason = "", clear) {
  const { s, post, body } = row;
  if(choice.id==="clarify")return clarifySteps(row,[row]);
  const targetRef = { ...target(s), id: post.id, choice: choice.id };
  if (choice.id.startsWith("select/")) {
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
      ? "\nEligible steps may use paid models. Any held step stays held."
      : "";
  show(choice.label + " · " + s.project, subjectOf(s, post) + fee, [
    [
      choice.label,
      async () => {
        try {
          if (!body.isConnected || homeRows.get(post.id) !== row)
            throw Error("The Home question changed. Review again.");
          await api("home.decide", targetRef);
          clear?.();
          await refresh();
        } catch (e) {
          show("Decision not confirmed", e.message);
          void refresh().catch(() => {});
        }
      },
    ],
  ]);
}
// Short decisions in the main composer never become new project requests.
// Require an explicit selection for multiple simultaneous questions.
function routeHomeChoice(text) {
  const rows = [...homeRows.values()].filter((row) => row.post.options.length);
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
  const key = homeKey;
  deliver(row, choice, "", () => {
    if (key === homeKey && hubInput.value.trim() === text) {
      hubInput.value = "";
      hubInput.oninput();
    }
  });
  return true;
}
function homeReply(row) {
  const { s, post, body } = row;
  const sectionBox = element(body, "div", "", "reply");
  sectionBox.hidden = true;
  const prompt = element(sectionBox, "textarea", "");
  prompt.setAttribute("aria-label", "Reply to Home for " + s.key);
  prompt.maxLength = 1000;
  prompt.placeholder = "Ask about the tradeoffs or type a decision…";
  element(
    sectionBox,
    "small",
    "Questions go to " +
      post.planner +
      " and may incur charges. Exact choices open a confirmation.",
    "muted",
  );
  const response = element(sectionBox, "div", "");
  response.setAttribute("aria-live", "polite");
  let discussion = [];
  const controls = element(sectionBox, "div", "", "homeActions");
  const send = action(
    controls,
    "Send reply",
    async () => {
      const text = prompt.value.trim();
      if (!text) return;
      const option = homeChoice(post, text);
      if (option) return deliver(row, option, row.reason?.value);
      const answer = await api("home.ask", {
        ...target(s),
        id: post.id,
        text,
        discussion,
      });
      if (!body.isConnected) return;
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
        s.project,
      );
      if (prompt.value.trim() === text) prompt.value = "";
    },
    true,
  );
  prompt.onkeydown = (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send.click();
    }
  };
  if (!["complete", "intervention"].includes(post.kind)) {
    for (const source of ["home", "supervisor"]) {
      if (source === "supervisor" && !post.supervisor) continue;
      action(
        controls,
        source === "home"
          ? "Ask Home to revise DAG"
          : "Ask Supervisor to revise DAG",
        async () => {
          const result = await api("home.change", {
            ...target(s),
            id: post.id,
            source,
            text: prompt.value.trim(),
          });
          homeProposal(s, result);
        },
      );
    }
  }
  action(controls, "Close reply", () => {
    sectionBox.hidden = true;
  });
  return () => {
    sectionBox.hidden = false;
    prompt.focus();
  };
}
function clarifySteps(row, recipients) {
  const answer=row.input.value.trim();
  if(!answer) return row.input.focus();
  const scope=recipients.map(r=>r.s.key+" · "+r.post.taskId+" · "+r.post.title).join("\n");
  show("Send clarification?",scope+"\n"+row.post.question+"\n"+answer+
    "\nThis can resume paid work. No permissions will change.",[["Send to "+recipients.length+" step(s)",async()=>{
      let sent=0;
      try{
        for(const r of recipients){
          if(homeRows.get(r.post.id)!==r)throw Error("Question changed.");
          await api("home.decide",{...target(r.s),id:r.post.id,choice:"clarify",answer});
          sent++;
        }
      }catch(e){show("Sent to "+sent+" of "+recipients.length+" steps",e.message);}
      finally{await refresh();}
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
    element(body, "p", "Original request · " + s.data.home.request, "muted");
  if (post.taskId) element(body, "p", post.taskId + " · " + post.title);
  element(body, "b", post.question);
  if (post.report) {
    element(body, "small", post.report.role);
    body.append(richMessage(post.report.summary, s.project));
  }
  if (post.status) element(body, "p", post.status);
  if (post.approval) {
    const a = post.approval;
    const details = section(
      body,
      "Scope and checks · " + a.runId,
      a.action === "git.integrate",
    );
    element(
      details,
      "p",
      a.target + (a.headSha === "pre-commit" ? "" : "\n" + a.headSha),
    );
    element(details, "p", post.requirements);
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
          c.headSha.slice(0, 12) + " · " + c.attempts + " attempt(s)",
        );
      if (c.summary) card.append(richMessage(c.summary, s.project));
      showChecks(card, c);
      if (c.blocked) element(card, "p", c.blocked, "warn");
      if (c.runId)
        action(card, "Read QC", () =>
          openAttempt({ ...target(s), taskId: c.id, runId: c.runId }),
        );
    }
    if (post.options.length)
      row.reason = field(body, "Why choose this implementation?", "textarea");
  }
  for (const r of post.results ?? []) {
    const result = element(body, "div", "", "result");
    element(result, "p", r.taskId + " · " + r.headSha.slice(0, 12));
    result.append(richMessage(r.summary, s.project));
    action(result, "Review " + r.runId, () =>
      openAttempt({ ...target(s), ...r }),
    );
  }
  element(body, "p", post.advice, "muted");
  row.advice = element(body, "div", "", "homeBrief");
  row.advice.setAttribute("aria-live", "polite");
  const buttons = element(body, "div", "", "homeActions");
  if(post.kind==="clarification"){
    for(const criterion of post.criteria??[])if(criterion)element(body,"p",criterion);
    element(body,"small","The answer goes to this step and its subsequent implementation and QC runs. Do not enter credentials. Use model settings for sign-in.");
    row.input=field(body,"Clarify "+s.key+" · "+post.taskId,"textarea");
    row.input.maxLength=700;
    if(post.previousAnswer)action(buttons,"Review previous answer",()=>{row.input.value=post.previousAnswer;row.input.focus();});
    action(buttons,"Search across projects",()=>findEvidence(post.question.slice(0,120)));
    row.group=action(buttons,"Answer matching steps",()=>clarifySteps(row,row.matches));
    row.group.hidden=true;
  }
  for (const o of post.options)
    action(buttons, o.label, () => deliver(row, o, row.reason?.value));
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
  const batches = new Map();
  for (const p of snapshot.projects)
    for (const t of p.tasks) {
      const s = scopes.get(p.id + "/" + t.workflow.definition.id),
        home = t.home;
      if (!home) continue;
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
        const row = homeRows.get(post.id) ?? homeCard(s, post);
        homeRows.set(post.id, row);
        if (post.brief) updateAdvice(row.advice, post.brief, post.options, s.project);
        else if (post.unavailable)
          row.advice.textContent =
            "Home advice unavailable. The verified choices remain available.";
        if (post.automatic && !homeSeen.has(post.id)) {
          homeSeen.add(post.id);
          row.advice.textContent = "Home is reviewing this update…";
          api("home.brief", { ...target(s), id: post.id })
            .then((r) => {
              if (r.message) updateAdvice(row.advice, r, post.options, s.project);
            })
            .catch(() => {
              row.advice.textContent =
                "Home advice unavailable. Review the local choices.";
            });
        }
      }
    }
  const pending=[...homeRows.values()].filter(r=>r.input&&live.has(r.post.id))
    .sort((a,b)=>b.post.blockedCount-a.post.blockedCount);
  for(const row of pending){
    row.matches=pending.filter(r=>r.post.question===row.post.question);
    row.group.hidden=row.matches.length<2;
    row.group.textContent="Review shared answer ("+row.matches.length+" steps)";
  }
  for (const [batch, group] of batches) {
    const home = group[0].data.home;
    if (group.length !== home.total) continue;
    const id = "batch/" + batch;
    live.add(id);
    if (!homeRows.has(id)) {
      const body = hubMessage(home.request || "Batch " + batch);
      element(
        body,
        "b",
        "All " +
          home.total +
          " assignments passed verification and independent QC.",
      );
      element(
        body,
        "p",
        group.map((s) => s.key + " · " + s.data.home.goal).join("\n"),
      );
      element(
        body,
        "small",
        "Local results only. Review the selected commits before publishing.",
        "muted",
      );
      homeRows.set(id, { body, post: { options: [] } });
    }
  }
  for (const [id, row] of homeRows)
    if (!live.has(id)) {
      row.body.closest(".msg").remove();
      homeRows.delete(id);
    }
  hubChat.scrollTop = atEnd ? hubChat.scrollHeight : oldTop;
}
if (snapshot) renderHomeUpdates();
