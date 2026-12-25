// Native DOM adapter for the display-only OpenUI catalog. No model content
// supplies HTML, CSS, commands, project IDs or numeric dashboard values.
import { renderMessage } from "./index.js";
import { parseHomeUI, overviewProgram } from "./openui.js";
import { overviewRows } from "./overview.js";

function node(tag, text, cls) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
function button(text, click) {
  const el = node("button", text);
  el.type = "button";
  el.onclick = click;
  return el;
}

function table(label, columns, rows, t) {
  const region = node("div", null, "mm-grid");
  region.setAttribute("role", "region");
  region.setAttribute("aria-label", label);
  region.tabIndex = 0;
  const grid = node("table");
  const head = grid.createTHead().insertRow();
  for (const title of columns) {
    const th = node("th", title);
    th.scope = "col";
    head.append(th);
  }
  const body = grid.createTBody();
  const pageSize = 8;
  let page = 0;
  const count = node("span");
  count.setAttribute("aria-live", "polite");
  const prev = button(t("前へ", "Previous"), () => draw(page - 1));
  const next = button(t("次へ", "Next"), () => draw(page + 1));
  function draw(index) {
    page = index;
    const start = page * pageSize;
    const end = Math.min(start + pageSize, rows.length);
    body.replaceChildren();
    for (let i = start; i < end; i++) {
      const line = body.insertRow();
      for (const value of rows[i]()) line.insertCell().append(value ?? "—");
    }
    count.textContent = start + 1 + "–" + end + " / " + rows.length;
    prev.disabled = start === 0;
    next.disabled = end >= rows.length;
  }
  draw(0);
  region.append(grid);
  if (rows.length <= pageSize) return region;
  const wrapper = node("div");
  const pager = node("div", null, "mm-paging");
  pager.append(prev, count, next);
  wrapper.append(region, pager);
  return wrapper;
}

function nameCell(title, detail) {
  const el = node("div", title, "mm-name");
  if (detail) el.append(node("small", detail));
  return el;
}
function progress({ done, total }) {
  if (!total) return "—";
  const el = node("span", done + "/" + total, "mm-ratio");
  const bar = node("progress");
  bar.max = total;
  bar.value = done;
  bar.setAttribute("aria-label", el.textContent);
  el.append(bar);
  return el;
}

function dataPanel(label, type, data, t) {
  const empty = (text) => node("div", text, "mm-note");
  if (type === "AgentActivity") {
    if (!data.agents.length)
      return empty(t("稼働中の実行はありません", "No running sessions"));
    return table(
      label,
      [t("役割", "Role"), "DAG", t("ステップ", "Step")],
      data.agents.map((r) => () => [
        node("span", r.seat, "mm-running"),
        r.workflowId,
        r.taskId,
      ]),
      t,
    );
  }
  if (type === "QCComparison") {
    if (!data.qc.length)
      return empty(t("比較する実装がありません", "No implementation steps"));
    const verdicts = {
      pass: t("合格", "Pass"),
      fail: t("不合格", "Fail"),
      inconclusive: t("判定保留", "Inconclusive"),
    };
    return table(
      label,
      [
        t("実装ステップ", "Implementation"),
        t("試行", "Attempts"),
        t("今回の判定", "Current QC"),
      ],
      data.qc.map((r) => () => [
        nameCell(r.title, r.workflowId + " · " + r.taskId),
        r.attempt,
        node(
          "span",
          verdicts[r.verdict] ?? t("判定なし", "No result"),
          "mm-verdict mm-" + r.verdict,
        ),
      ]),
      t,
    );
  }
  const all = type === "ProjectOverview";
  const entries = all ? data.projects : data.workflows;
  if (!entries.length)
    return empty(
      all
        ? t("登録された案件はありません", "No mounted projects")
        : t("対象のDAGはありません", "No matching workflows"),
    );
  const group = node("div");
  const pendingStates = [
    ["queued", t("回答済み・再開待ち", "Answer queued")],
    ["stopping", t("停止処理中", "Stopping")],
  ].filter(([key]) => entries.some((entry) => entry[key]));
  if (all) {
    const strip = node("div", null, "mm-strip");
    for (const [key, title] of [
      ["workflows", "DAG"],
      ["running", t("稼働中", "Running")],
      ["waiting", t("回答待ち", "Awaiting answer")],
      ...pendingStates,
      ["pending", t("承認待ち", "Approvals")],
      ["blocked", t("待機・保留", "Blocked")],
    ]) {
      const sum = entries.reduce((n, entry) => n + entry[key], 0);
      const cell = node("div");
      cell.append(
        node("span", title),
        node("strong", sum, sum ? "mm-" + key : ""),
      );
      strip.append(cell);
    }
    group.append(strip);
  }
  const headers = [
    all ? t("案件", "Project") : "DAG",
    t("完了", "Done"),
    t("稼働", "Active"),
    t("回答待ち", "Questions"),
    ...pendingStates.map(([, title]) => title),
    t("承認待ち", "Pending"),
    t("待機・保留", "Blocked"),
  ];
  group.append(
    table(
      label,
      headers,
      entries.map((r) => () => [
        all
          ? nameCell(r.project)
          : nameCell(
              r.title,
              r.workflowId + (r.status ? " · " + r.status : ""),
            ),
        progress(r),
        node("span", r.running, r.running ? "mm-running" : ""),
        node("span", r.waiting, r.waiting ? "mm-pending" : ""),
        ...pendingStates.map(([key]) => r[key]),
        node("span", r.pending, r.pending ? "mm-pending" : ""),
        r.blocked,
      ]),
      t,
    ),
  );
  return group;
}

function costPanel(label, host, t) {
  const el = node("div");
  const message = node("div", null, "mm-note");
  message.setAttribute("role", "status");
  const results = node("div");
  const money = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 6,
  });
  const load = button(t("使用量を確認", "Load usage"), async () => {
    load.disabled = true;
    results.replaceChildren();
    message.textContent = t("集計中…", "Loading…");
    try {
      const { rows, routing } = await host.usage();
      message.textContent = rows.length
        ? t(
            "全期間の記録済み実行。Home・Plannerは除外。未計測分がある項目は —",
            "All recorded runs, excluding Home and Planner. A dash indicates missing data.",
          )
        : t(
            "作業者の実行に該当する記録はありません。Home・Planner は別集計です。",
            "No recorded calls for workers. Home and Planner are counted separately.",
          );
      if (routing === null)
        results.append(node("p", t("全案件の計画用の集計を取得できません。", "Workspace routing usage unavailable.")));
      else if (routing) {
        const price = routing.estimatedUsd == null ? t("不明", "unknown")
          : routing.estimatedUsd > 0 && routing.estimatedUsd < 0.000001
            ? "< $0.000001" : money.format(routing.estimatedUsd);
        results.append(node("p", t(
          `ワークスペース全体・全期間の呼び出し（応答待ちを含む）　報告 ${routing.home} 回、Planner ${routing.planner} 回。推定額 ${price}`,
          `Workspace calls, all time (including pending) · Reports ${routing.home} · Planner ${routing.planner} · Est. ${price}`,
        )));
      }
      if (rows.length)
        results.append(
          table(
            label,
            [
              t("モデル", "Model"),
              t("回数", "Calls"),
              t("入力", "In"),
              t("出力", "Out"),
              t("キャッシュ読込 / 書込", "Cache read / write"),
              t("推定額", "Est. USD"),
            ],
            rows.map((r) => () => [
              nameCell(r.model, r.provider),
              r.requests,
              r.input,
              r.output,
              r.cacheRead == null ? null : r.cacheRead + " / " + r.cacheWrite,
              r.estimatedUsd == null
                ? null
                : r.estimatedUsd > 0 && r.estimatedUsd < 0.000001
                  ? "< $0.000001"
                  : money.format(r.estimatedUsd),
            ]),
            t,
          ),
        );
      load.textContent = t("再集計", "Reload usage");
    } catch {
      message.textContent = t(
        "使用量を取得できませんでした",
        "Usage unavailable",
      );
    } finally {
      load.disabled = false;
    }
  });
  load.dataset.usage = "";
  el.append(load, message, results);
  return el;
}

function board(views, host, tabs) {
  const t = (ja, en) => (host.lang === "ja" ? ja : en);
  const labels = {
    ProjectOverview: t("概況", "Overview"),
    DAGProgress: t("DAG進捗", "Progress"),
    QCComparison: t("QC比較", "QC"),
    AgentActivity: t("稼働状況", "Agents"),
    CostSummary: t("実行費用", "Costs"),
    ArtifactGallery: t("成果物", "Media"),
  };
  const root = node("div", null, "mm-board");
  const head = node("div", null, "mm-top");
  const stamp = node("span");
  const limit = node("div", null, "mm-note");
  stamp.setAttribute("role", "status");
  const controls = node("div", null, "mm-switch");
  const scope = [host.project, host.workflowId].filter(Boolean).join(" / ");
  root.append(head, limit);
  if (tabs) root.append(controls);
  const dynamic = [];
  const sections = [];
  const picks = [];
  function select(index) {
    sections.forEach((section, i) => {
      section.hidden = index !== i;
      picks[i].setAttribute("aria-pressed", String(index === i));
    });
  }
  for (const { typeName: type, props } of views) {
    const section = node("section");
    const title = labels[type];
    section.dataset.openui = type;
    const workspace = type === "ProjectOverview" && !host.workflowId;
    const heading = node("div", null, "mm-heading");
    heading.append(
      node("strong", title),
      node("span", workspace ? t("全案件", "All projects") : scope),
    );
    section.append(heading);
    if (!workspace && !host.project) {
      section.append(
        node(
          "div",
          t("案件を選んでください", "Select a project first"),
          "mm-note",
        ),
      );
    } else if (type === "CostSummary") {
      section.append(costPanel(title, host, t));
    } else if (type === "ArtifactGallery") {
      const gallery = node("div", null, "mm-gallery");
      for (const path of props.paths) gallery.append(host.mediaControl(path));
      section.append(gallery);
    } else {
      const body = node("div");
      section.append(body);
      dynamic.push((data) =>
        body.replaceChildren(dataPanel(title, type, data, t)),
      );
    }
    if (tabs) {
      const index = sections.length;
      const pick = button(title, () => select(index));
      picks.push(pick);
      controls.append(pick);
    }
    sections.push(section);
    root.append(section);
  }
  if (tabs) select(0);
  function paint() {
    const { projects, at } = host.snapshot();
    const data = overviewRows(projects, host);
    // Studio prioritizes active runs but bounds the snapshot per project.
    const all = views.some((v) => v.typeName === "ProjectOverview") && !host.workflowId;
    const capped = projects.some(({ id, tasks }) =>
      (all || id === host.project) &&
      ((!host.workflowId && tasks.length >= 100) ||
        tasks.reduce((n, task) => n + (task.runs?.length ?? 0), 0) >= 200),
    );
    limit.textContent = capped ? t(
      "進捗は各案件の直近100件のDAGとHomeで保留中の分、稼働状況は最大200件の実行が対象です。",
      "Status covers the latest 100 DAGs plus pending Home items and up to 200 runs per project.",
    ) : "";
    for (const draw of dynamic) draw(data);
    stamp.textContent =
      t("集計時刻 ", "As of ") + new Date(at).toLocaleTimeString();
  }
  if (dynamic.length) {
    const refresh = button(t("進捗を更新", "Refresh status"), async () => {
      refresh.disabled = true;
      try {
        await host.refresh();
        paint();
      } catch {
        stamp.textContent = t("更新できませんでした", "Refresh failed");
      } finally {
        refresh.disabled = false;
      }
    });
    head.append(stamp, refresh);
    paint();
  } else head.remove();
  return root;
}

export function renderOverview(host) {
  return board(parseHomeUI(overviewProgram), host, true);
}

export function renderHomeMessage(text, host) {
  const root = renderMessage(text, host);
  const blocks = root.querySelectorAll("pre > code.language-openui");
  if (blocks.length !== 1) return root;
  const views = parseHomeUI(blocks[0].textContent);
  if (!views) return root;
  try {
    blocks[0].parentElement.replaceWith(board(views, host, views.length > 2));
  } catch {
    // A missing project or unsupported snapshot never hides the plain answer.
  }
  return root;
}
