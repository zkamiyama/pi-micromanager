const icons = {
    layers:
      '<path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z"/><path d="M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12"/><path d="M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17"/>',
    "list-checks":
      '<path d="M13 5h8"/><path d="M13 12h8"/><path d="M13 19h8"/><path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/>',
    "messages-square":
      '<path d="M16 10a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 14.286V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/><path d="M20 9a2 2 0 0 1 2 2v10.286a.71.71 0 0 1-1.212.502l-2.202-2.202A2 2 0 0 0 17.172 19H10a2 2 0 0 1-2-2v-1"/>',
    workflow:
      '<rect width="8" height="8" x="3" y="3" rx="2"/><path d="M7 11v4a2 2 0 0 0 2 2h4"/><rect width="8" height="8" x="13" y="13" rx="2"/>',
    "shield-check":
      '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
    activity:
      '<path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2"/>',
    "panel-right":
      '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M15 3v18"/>',
    "settings-2":
      '<path d="M14 17H5"/><path d="M19 7h-9"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>',
    "chevron-down": '<path d="m6 9 6 6 6-6"/>',
    "chevron-right": '<path d="m9 18 6-6-6-6"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    "circle-check":
      '<circle cx="12" cy="12" r="10"/><path d="m16 9-5.5 5.5L8 12"/>',
    "circle-dashed":
      '<path d="M10.1 2.182a10 10 0 0 1 3.8 0"/><path d="M13.9 21.818a10 10 0 0 1-3.8 0"/><path d="M17.609 3.721a10 10 0 0 1 2.69 2.7"/><path d="M2.182 13.9a10 10 0 0 1 0-3.8"/><path d="M20.279 17.609a10 10 0 0 1-2.7 2.69"/><path d="M21.818 10.1a10 10 0 0 1 0 3.8"/><path d="M3.721 6.391a10 10 0 0 1 2.7-2.69"/><path d="M6.391 20.279a10 10 0 0 1-2.69-2.7"/>',
    "circle-x":
      '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>',
    pause:
      '<rect x="14" y="3" width="5" height="18" rx="1"/><rect x="5" y="3" width="5" height="18" rx="1"/>',
    "circle-pause":
      '<circle cx="12" cy="12" r="10"/><line x1="10" x2="10" y1="15" y2="9"/><line x1="14" x2="14" y1="15" y2="9"/>',
    "circle-dot":
      '<circle cx="12" cy="12" r="1"/><circle cx="12" cy="12" r="10"/>',
    "clock-3": '<circle cx="12" cy="12" r="10"/><path d="M12 6v6h4"/>',
    "git-branch":
      '<path d="M15 6a9 9 0 0 0-9 9V3"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/>',
    "git-commit-horizontal":
      '<circle cx="12" cy="12" r="3"/><line x1="3" x2="9" y1="12" y2="12"/><line x1="15" x2="21" y1="12" y2="12"/>',
    "git-pull-request":
      '<circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M13 6h3a2 2 0 0 1 2 2v7"/><line x1="6" x2="6" y1="9" y2="21"/>',
    search: '<path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/>',
    "file-code":
      '<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M10 12.5 8 15l2 2.5"/><path d="m14 12.5 2 2.5-2 2.5"/>',
    files:
      '<path d="M15 2h-4a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V8"/><path d="M16.706 2.706A2.4 2.4 0 0 0 15 2v5a1 1 0 0 0 1 1h5a2.4 2.4 0 0 0-.706-1.706z"/><path d="M5 7a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h8a2 2 0 0 0 1.732-1"/>',
    terminal: '<path d="M12 19h8"/><path d="m4 17 6-6-6-6"/>',
    "code-xml":
      '<path d="m18 16 4-4-4-4"/><path d="m6 8-4 4 4 4"/><path d="m14.5 4-5 16"/>',
    "arrow-up": '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
    "arrow-right": '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
    "move-up-right": '<path d="M13 5h6v6"/><path d="M19 5 5 19"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    minus: '<path d="M5 12h14"/>',
    "maximize-2":
      '<path d="M15 3h6v6"/><path d="m21 3-7 7"/><path d="m3 21 7-7"/><path d="M9 21H3v-6"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    "rotate-ccw":
      '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
    "send-horizontal":
      '<path d="M22 12H6"/><path d="M3.1 5.43a1 1 0 0 1 1.28-1.35l17 7a1 1 0 0 1 0 1.84l-17 7a1 1 0 0 1-1.28-1.35l2.5-5.28a3 3 0 0 0 0-2.58z"/>',
    "message-square":
      '<path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z"/>',
    "user-round":
      '<circle cx="12" cy="8" r="5"/><path d="M20 21a8 8 0 0 0-16 0"/>',
    "bell-dot":
      '<path d="M10.268 21a2 2 0 0 0 3.464 0"/><path d="M11.68 2.009A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673c-.824-.85-1.678-1.731-2.21-3.348"/><circle cx="18" cy="5" r="3"/>',
    diff: '<path d="M12 3v14"/><path d="M5 10h14"/><path d="M5 21h14"/>',
    "arrow-left": '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
    "corner-down-right":
      '<path d="m15 10 5 5-5 5"/><path d="M4 4v7a4 4 0 0 0 4 4h12"/>',
    play: '<path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"/>',
    box: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
    "scan-eye":
      '<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><circle cx="12" cy="12" r="1"/><path d="M18.944 12.33a1 1 0 0 0 0-.66 7.5 7.5 0 0 0-13.888 0 1 1 0 0 0 0 .66 7.5 7.5 0 0 0 13.888 0"/>',
    "clipboard-check":
      '<rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="m9 14 2 2 4-4"/>',
    "list-filter": '<path d="M2 5h20"/><path d="M6 12h12"/><path d="M9 19h6"/>',
    "sliders-horizontal":
      '<path d="M10 5H3"/><path d="M12 19H3"/><path d="M14 3v4"/><path d="M16 17v4"/><path d="M21 12h-9"/><path d="M21 19h-5"/><path d="M21 5h-7"/><path d="M8 10v4"/><path d="M8 12H3"/>',
    "folder-git-2":
      '<path d="M18 19a5 5 0 0 1-5-5v8"/><path d="M9 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v5"/><circle cx="13" cy="12" r="2"/><circle cx="20" cy="19" r="2"/>',
    hash: '<line x1="4" x2="20" y1="9" y2="9"/><line x1="4" x2="20" y1="15" y2="15"/><line x1="10" x2="8" y1="3" y2="21"/><line x1="16" x2="14" y1="3" y2="21"/>',
    timer:
      '<line x1="10" x2="14" y1="2" y2="2"/><line x1="12" x2="15" y1="14" y2="11"/><circle cx="12" cy="14" r="8"/>',
    "git-merge":
      '<circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M6 21V9a9 9 0 0 0 9 9"/>',
  },
  $ = (id) => document.getElementById(id),
  main = document.querySelector("main"),
  dlg = document.querySelector("dialog");
const icon = (n, s = 14) =>
  '<svg aria-hidden="true" width="' +
  s +
  '" height="' +
  s +
  '" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
  icons[n] +
  "</svg>";
icons.house = '<path d="M3 10 12 3 21 10V21H15V14H9V21H3Z"/>';
document
  .querySelectorAll("[data-i]")
  .forEach((e) => (e.innerHTML = icon(e.dataset.i)));
const names = [],
  roles = [],
  colors = [
    "ffd68e e09b63",
    "bdc3ff 9282ed",
    "a7e3ff 629de5",
    "ffbbd9 e382ab",
    "b4f0d1 5ac8a4",
    "e4bcff a379d3",
    "9de7f6 5bb9c6",
    "ffeab1 e6b479",
  ],
  states = ["ok", "run", "err", "wait", "idle", "idle", "run", "wait", "wait", "wait"],
  labels = [
    "Done",
    "Running",
    "Attention",
    "Approval",
    "Blocked",
    "Ready",
    "QC",
    "Awaiting answer",
    "Answer queued",
    "Stopping",
  ],
  glyph = [
    "circle-check",
    "circle-dot",
    "circle-x",
    "circle-pause",
    "clock-3",
    "clock-3",
    "shield-check",
    "circle-pause",
    "clock-3",
    "circle-pause",
  ];
const agent = (i) =>
    '<span class="avatar" style="--a:#' +
    colors[i % colors.length].split(" ")[0] +
    ";--b:#" +
    colors[i % colors.length].split(" ")[1] +
    '">' +
    names[i][0] +
    "</span>",
  person = (i) => '<span class="person">' + agent(i) + names[i] + "</span>",
  status = (s) =>
    '<span class="status ' +
    states[s] +
    '">' +
    icon(glyph[s], 13) +
    statusLabel(s) +
    "</span>",
  id = (i) => "#" + String(i + 1).padStart(2, "0"),
  stamp = (i) => new Date((52320 - i * 11) * 1000).toISOString().slice(11, 19),
  esc = (s) =>
    s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const tabs = [
  ["list-checks", "Nodes"],
  ["workflow", "DAG"],
  ["shield-check", "Review"],
  ["activity", "Activity"],
];
$("tabs").innerHTML = tabs
  .map(
    ([n, t], i) =>
      '<button class="nav" ' +
      (i === 3 ? 'id="mobile"' : "") +
      ' aria-label="' +
      t +
      '" data-action="go(' +
      [0, 2, 3, 4][i] +
      ')">' +
      icon(n, 16) +
      "</button>",
  )
  .join("");
function show(t, d, buttons = []) {
  hideTip();
  $("title").textContent = t;
  $("detail").textContent = d;
  $("actions").replaceChildren();
  for (const [txt, fn] of buttons) {
    let b = document.createElement("button");
    b.textContent = txt;
    b.className = "outline";
    b.onclick = () => {
      dlg.close();
      fn();
    };
    $("actions").append(b);
  }
  dlg.showModal();
}
function links(j) {
  return [
    [
      ui("Node list", "ノード一覧"),
      () => {
        go(0, j);
        $("tasks")
          .querySelector(".chosen")
          ?.scrollIntoView({ block: "nearest" });
      },
    ],
    [ui("Open node", "ノードを開く"), () => go(1, j)],
    ...(j === 0 ? [[ui("Review", "レビュー"), () => go(3)]] : []),
  ];
}
function detail(j) {
  selected = j;
  highlight();
  show(
    id(j) + "　" + jobs[j],
    names[j] +
      "　" +
      roles[j] +
      "　" +
      statusLabel(state(j)) +
      "　" +
      logs[j].at(-1).at +
      "\n\n" +
      reason(j),
    links(j),
  );
}
function highlight() {
  document
    .querySelectorAll("[data-job]")
    .forEach((b) => b.classList.toggle("chosen", +b.dataset.job === selected));
}
function rows() {
  $("workspace").className = "task";
  $("workspace").innerHTML =
    '<div class="cols"><span>ID</span><span>Agent</span><span class="role">Role</span><span>Node</span><span>State</span><span>Updated</span><span class="num">Try</span></div><div class="list" id="tasks">' +
    jobs
      .map((job, j) => {
        if (!slots.some(([k]) => k === j)) return "";
        const a = j,
          s = state(j);
        return actor !== -1 && a !== actor
          ? ""
          : '<button class="row" data-job="' +
              j +
              '" data-s="' +
              s +
              '" data-action="detail(' +
              j +
              ')"><small>' +
              id(j) +
              "</small>" +
              person(a) +
              '<span class="role">' +
              roles[a] +
              "</span><span>" +
              esc(job) +
              "</span>" +
              status(s) +
              "<time>" +
              logs[j].at(-1).at +
              '</time><span class="num">' +
              active.data.runs.filter((r) => r.taskId === specs[j].id).length +
              "</span></button>";
      })
      .join("") +
    "</div>";
  const headers = ["ID", "担当", "役割", "ノード", "状態", "更新", "試行"];
  $("workspace").querySelectorAll(".cols span").forEach((el, i) => localize(el, headers[i]));
}
function feed(keep = false) {
  const el = $("events"),
    old = el.scrollTop,
    hold = keep && el.scrollHeight - el.clientHeight - old > 2;
  $("events").innerHTML =
    events
      .map(([j, s, g, t, d, a = j, at], i) =>
        (actor !== -1 && actor !== a) ||
        ($("filter").selectedIndex && !events[i][7])
          ? ""
          : '<button class="row" data-s="' +
            s +
            '" data-job="' +
            j +
            '" data-action="eventDetail(' +
            i +
            ')"><time>' +
            at +
            '</time><span class="mark ' +
            (s ? states[s] : g === "check" ? "ok" : "muted") +
            '">' +
            icon(g, 13) +
            '</span><span class="eventname">' +
            names[a] +
            '</span><span class="' +
            (s ? states[s] : "eventtext") +
            '">' +
            esc(t) +
            '</span><span class="duration"><span class="track">' +
            (d
              ? '<i style="width:' + Math.min((d / 26) * 100, 100) + '%"></i>'
              : "") +
            "</span><small>" +
            (d ? d + "s" : "—") +
            "</small></span></button>",
      )
      .join("") || '<div class="empty">' + ui("No matching events", "該当する履歴はありません") + '</div>';
  el.scrollTop = hold ? old : el.scrollHeight;
  highlight();
}
function eventDetail(i) {
  let [j, s, g, t, d, a = j, at] = events[i];
  show(
    t,
    at +
      "　" +
      names[a] +
      "　" +
      (d ? d + "s" : "") +
      "\n" +
      id(j) +
      "　" +
      jobs[j] +
      "\n\nCurrent status · " +
      reason(j),
    links(j),
  );
}
let active,
  jobs,
  stack,
  logs,
  anchors,
  unseen,
  events,
  edges,
  slots,
  summary,
  coords,
  decision,
  grid,
  playing,
  tick,
  clock,
  fit = true,
  drawn = [],
  viewKey;
let page = 2,
  selected = 1,
  actor = -1,
  expanded = false,
  zoom = 1;
function pinned(e) {
  return e.scrollHeight - e.clientHeight - e.scrollTop < 4;
}
function miniLine(j, m) {
  return (
    '<div class="entry"><time>' +
    m.at.slice(3) +
    "</time><span>" +
    (m.tool ? '<span class="tool">' + icon(m.tool, 12) + "</span>" : "") +
    (m.who !== j
      ? "<strong>" + (m.who < 0 ? ui("You", "あなた") : names[m.who]) + "</strong>"
      : "") +
    esc(m.text) +
    "</span></div>"
  );
}
function message(m) {
  let i = m.who;
  return (
    '<div class="msg ' +
    (i < 0 ? "you" : "") +
    '">' +
    (i < 0 ? icon("user-round", 19) : agent(i)) +
    '<div><div class="flex"><b>' +
    (i < 0 ? ui("You", "あなた") : names[i]) +
    '</b><span class="muted">' +
    (i < 0 ? ui("Owner", "オーナー") : roles[i]) +
    "</span><time>" +
    m.at +
    "</time></div><p>" +
    esc(m.text) +
    "</p>" +
    (m.html || "") +
    "</div></div>"
  );
}
function notifyMini(j) {
  const b = $("unread" + j);
  if (b) {
    b.hidden = !unseen[j];
    b.textContent = ui("↓ new ", "↓ 新着 ") + (unseen[j] || 0);
  }
}
function follow(j) {
  const e = $("mini" + j);
  e.scrollTop = e.scrollHeight;
  unseen[j] = 0;
  notifyMini(j);
}
function motion() {
  document.body.classList.toggle("paused", !playing);
  if ($("motion")) {
    $("motion").innerHTML = icon(playing ? "pause" : "play", 13);
    $("motion").classList.toggle("off", !playing);
    $("motion").hidden = !!active.data.declinedStep;
    $("editDag").textContent = active.data.declinedStep ? reviewPlanLabel() : ui("Edit DAG", "DAG を編集");
    $("motion").setAttribute("aria-label", scheduleVerb(playing));
    const change = active.scheduling;
    $("motion").disabled = !!change || !canToggle(active.data) || !!active.data.declinedStep;
    if (active.data.starting) {
      const label = ui("Starting workflow…", "起動準備中…");
      $("motion").setAttribute("aria-label", label);
      $("scheduleStatus").textContent = label;
      return;
    }
    if (change) {
      $("scheduleStatus").textContent = change.phase === "submitting"
        ? ui("Updating scheduling…", "開始設定を変更中…")
        : change.phase === "refreshing"
          ? ui("Checking scheduling…", "開始設定を確認中…")
          : change.wasEnabled
            ? ui("Scheduling paused · waiting for refresh", "新規開始を停止しました。最新の状態を取得中です")
            : ui("Resume accepted · waiting for refresh", "再開を受け付けました。最新の状態を取得中です");
      return;
    }
    const { active: working, unanswered, queued, stopping } = MicromanagerRenderer.workflowActivity(active.data);
    const label = ($("lang").value === "ja"
      ? (playing ? "新規開始オン" : "新規開始を停止中") + " · 実行中 " + working.length + " 件" +
        (unanswered ? " · 回答待ち " + unanswered + " 件" : "")
      : (playing ? "Scheduling on" : "Scheduling paused") + " · " + working.length + " running" +
        (unanswered ? " · " + unanswered + " awaiting answer" : "")) +
      activityCounts(queued, stopping);
    if ($("scheduleStatus").textContent !== label)
      $("scheduleStatus").textContent = label;
  }
}
let tx = 0,
  ty = 0,
  big = -1,
  drag = null,
  blockClick = false,
  prior = null;
const W = 294,
  H = 222;
function positionKey() {
  const rev = active.data.workflow.changes?.at(-1)?.revision;
  return "node-pos:" + active.key + (rev ? "/" + rev : "");
}
function persist() {
  try {
    localStorage.setItem(positionKey(), JSON.stringify(coords));
  } catch {}
}
const at = (j) => {
  let q = slots.find((s) => s[0] === j);
  return grid
    ? q
      ? [q[1] * 354, q[2] * 270]
      : [354, 810]
    : coords[j] || [0, 510];
};
function content(j, m) {
  return j === big ? message(m) : miniLine(j, m);
}
function node(j) {
  const a = j,
    s = state(j),
    [x, y] = at(j);
  return (
    '<article id="cell' +
    j +
    '" class="cell" data-job="' +
    j +
    '" data-s="' +
    s +
    '" style="left:' +
    x +
    "px;top:" +
    y +
    "px;width:" +
    W +
    "px;height:" +
    H +
    'px"><button class="cap" aria-label="Select or move node"><div class="flex">' +
    person(a) +
    '<span class="role">' +
    roles[a] +
    '</span><span class="status ' +
    states[s] +
    '">' +
    icon(glyph[s], 13) +
    statusLabel(s) +
    '</span></div><div class="title"><small>' +
    id(j) +
    '</small><b class="clip">' +
    esc(jobs[j]) +
    '</b></div></button><div class="meta">' +
    neighbors(j) +
    '<span class="grow"></span><button type="button" aria-label="Quality" data-action="inspect(' +
    j +
    ')">' +
    icon("shield-check", 14) +
    '</button><button type="button" class="fullButton" aria-label="Maximize node" data-action="full(' +
    j +
    ')">' +
    icon("maximize-2", 15) +
    '</button><button type="button" data-action="openChat(' +
    j +
    ')" aria-label="Expand ' +
    names[a] +
    '">' +
    icon("messages-square", 13) +
    '</button></div><div class="mini" id="mini' +
    j +
    '" tabindex="0" aria-label="' +
    names[a] +
    " " +
    id(j) +
    ' log"></div><button hidden class="newest" id="unread' +
    j +
    '" data-action="follow(' +
    j +
    ')"></button><button class="now" aria-label="Expand conversation" data-action="openChat(' +
    j +
    ')">' +
    (s === 1 ? '<i class="beacon"></i>' : icon(glyph[s], 13)) +
    '<span class="clip" id="summary' +
    j +
    '">' +
    esc(footer(j)) +
    '</span><span class="more">' +
    icon("messages-square", 14) +
    '</span></button><form class="edit"><textarea rows="1" aria-label="Message ' +
    names[a] +
    '" placeholder="Message ' +
    names[a] +
    '"></textarea><select aria-label="Timing"><option value="Now">Now</option><option value="Next">Next</option></select><button type="submit" aria-label="Send to ' +
    names[a] +
    '">' +
    icon("arrow-up") +
    "</button></form></article>"
  );
}
function neighbors(j) {
  const prev = edges.filter((e) => e[1] === j).map((e) => e[0]),
    next = edges.filter((e) => e[0] === j).map((e) => e[1]);
  const link = (n, k) =>
    '<button class="' +
    k +
    '" data-action="focusNode(' +
    n +
    ')">' +
    id(n) +
    "</button>";
  return (
    (prev.length ? "← " + prev.map((n) => link(n, "prev")).join("") : "") +
      (next.length ? " → " + next.map((n) => link(n, "next")).join("") : "") ||
    ui("No dependencies", "依存関係なし")
  );
}
function saveScroll() {
  for (const j of drawn) {
    const e = $("mini" + j);
    if (e && e.clientHeight) anchors[j] = pinned(e) ? null : e.scrollTop;
  }
}
function graph() {
  big = -1;
  prior = null;
  drawn = slots.map((p) => p[0]);
  if (!drawn.includes(selected)) drawn.push(selected);
  $("workspace").innerHTML =
    '<div class="head"><button id="motion" data-action="toggleRun()" aria-describedby="scheduleStatus"></button><small id="scheduleStatus" role="status"></small><button id="free" aria-label="Free layout" data-action="layout(false)">' +
    icon("move-up-right") +
    '</button><button id="grid" aria-label="Grid layout" data-action="layout(true)">' +
    icon("layers") +
    '</button><button id="reset" aria-label="Reset layout" data-action="resetLayout()">' +
    icon("rotate-ccw", 13) +
    '</button><span class="sep"></span><span id="chain"></span><span class="grow"></span><span id="help"></span><button class="icon" aria-label="Zoom out" data-action="zoomBy(-.12)">' +
    icon("minus") +
    '</button><small id="percent"></small><button class="icon" aria-label="Zoom in" data-action="zoomBy(.12)">' +
    icon("plus") +
    '</button><button id="fit" aria-label="Fit graph" data-action="fitGraph()">' +
    icon("maximize-2") +
    '</button><button id="read" data-action="readable()">1:1</button><button aria-label="Activity" data-action="toggleSide()">' +
    icon("activity") +
    '</button></div><div id="graph" class="graph" tabindex="0"><div id="board" class="board"><svg id="paths" width="1" height="1"></svg>' +
    drawn.map(node).join("") +
    "</div></div>";
  const g = $("graph");
  graphLabels($("workspace"));
  const manage = action(g.previousElementSibling, "Edit DAG", () =>
    manageDag(active),
  );
  manage.id = "editDag";
  $("scheduleStatus").after(manage);
  for (const j of drawn) {
    const box = $("cell" + j),
      mini = $("mini" + j),
      form = box.querySelector("form"),
      input = form.querySelector("textarea"),
      timing = form.querySelector("select");
    mini.innerHTML = logs[j].map((m) => content(j, m)).join("");
    mini.scrollTop = anchors[j] ?? mini.scrollHeight;
    notifyMini(j);
    mini.onscroll = () => {
      if (pinned(mini)) {
        unseen[j] = 0;
        notifyMini(j);
      }
    };
    box.ondblclick = (e) => {
      if (e.target.closest("form,.meta button,.newest,.now") || drag) return;
      e.preventDefault();
      window.getSelection()?.removeAllRanges();
      full(j);
    };
    box.querySelector(".cap").onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        full(j);
      }
    };
    box.querySelector(".cap").onclick = () => {
      if (!blockClick) {
        if (big >= 0 && big !== j) collapse();
        selected = j;
        mark();
      }
    };
    box.addEventListener("focusin", () => {
      if (!drag && big < 0 && selected !== j) {
        selected = j;
        mark();
      }
    });
    const taskId = specs[j].id,
      key = stepKey(active, taskId);
    const saved = drafts.get(key)?.value;
    input.value = saved?.text || "";
    timing.selectedIndex = (saved?.next ?? nextTurn.has(key)) ? 1 : 0;
    input.oninput = () => {
      const prior = drafts.get(key)?.value;
      const next = timing.selectedIndex === 1;
      if ((prior?.text || "") !== input.value || (prior && !!prior.next !== next))
        editDraft(
          key,
          input.value
            ? {
                text: input.value,
                next,
                revision: prior?.revision ?? active.data.workflow.revision,
                runId: prior
                  ? prior.runId
                  : (running(active, taskId)?.runId ?? null),
              }
            : null,
        );
      updateComposer(form, key);
    };
    timing.onchange = () => {
      if (timing.selectedIndex) nextTurn.add(key);
      else nextTurn.delete(key);
      input.oninput();
    };
    updateComposer(form, key);
    bindChatEnter(input, () => form.requestSubmit());
    form.onsubmit = (e) => {
      e.preventDefault();
      if (key !== stepKey(active, specs[j]?.id))
        return show(
          "Task changed",
          "Reopen this DAG before sending a message.",
        );
      sendNode(j, input, timing);
    };
  }
  g.addEventListener(
    "wheel",
    (e) => {
      const local = e.target.closest(".mini,textarea");
      if (
        local &&
        !e.ctrlKey &&
        !e.metaKey &&
        local.scrollHeight > local.clientHeight + 1
      )
        return;
      e.preventDefault();
      const r = g.getBoundingClientRect();
      zoomAt(
        zoom *
          Math.exp(
            -Math.max(
              -350,
              Math.min(
                350,
                e.deltaY *
                  (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 500 : 1),
              ),
            ) * 0.0018,
          ),
        e.clientX - r.left,
        e.clientY - r.top,
      );
    },
    { passive: false },
  );
  g.onpointerdown = begin;
  g.onpointermove = move;
  g.onpointerup = end;
  g.onpointercancel = end;
  g.onpointerleave = (e) => {
    if (drag && !drag.moved) drag = null;
  };
  g.addEventListener(
    "click",
    (e) => {
      if (blockClick) {
        e.preventDefault();
        e.stopImmediatePropagation();
        blockClick = false;
      }
    },
    true,
  );
  g.onscroll = () => {
    if (g.scrollTop || g.scrollLeft) g.scrollTo(0, 0);
  };
  g.onkeydown = (e) => {
    if (e.target.closest("input,select,textarea,.mini")) return;
    if (e.key === "+" || e.key === "=") zoomBy(0.12);
    if (e.key === "-") zoomBy(-0.12);
    if (e.key === "0") fitGraph();
    if (e.key.startsWith("Arrow")) {
      e.preventDefault();
      let dx = (e.key === "ArrowRight") - (e.key === "ArrowLeft"),
        dy = (e.key === "ArrowDown") - (e.key === "ArrowUp");
      if (!grid && e.target.closest(".cap")) {
        let [x, y] = at(selected);
        place(selected, x + dx * 12, y + dy * 12);
        persist();
      } else {
        tx -= dx * 45;
        ty -= dy * 45;
        fit = false;
        scale();
      }
    }
  };
  motion();
  updateMode();
  mark();
  if (innerWidth < 900) readable();
  else fitGraph();
}
function updateMode() {
  for (const k of ["free", "grid"]) {
    const on = grid === (k === "grid");
    $(k).classList.toggle("active", on);
    $(k).setAttribute("aria-pressed", on);
  }
  $("graph").classList.toggle("locked", grid);
  $("reset").disabled = grid;
}
function layout(on) {
  collapse();
  grid = on;
  for (const j of drawn) place(j, ...at(j), false);
  updateMode();
  fitGraph();
}
function resetLayout() {
  coords = structuredClone(initial);
  persist();
  layout(false);
}
function begin(e) {
  if (!e.isPrimary || e.button !== 0) return;
  blockClick = false;
  const box = e.target.closest(".cell");
  if (box && (!e.target.closest(".cap") || grid)) return;
  const j = box ? +box.dataset.job : -1;
  if (big >= 0 && j >= 0 && big !== j) {
    collapse();
    return;
  }
  if (j >= 0) {
    selected = j;
    mark();
  }
  const [x, y] = box ? at(j) : [tx, ty];
  drag = { j, x, y, X: e.clientX, Y: e.clientY, id: e.pointerId, moved: false };
}
function move(e) {
  if (!drag || drag.id !== e.pointerId) return;
  const dx = e.clientX - drag.X,
    dy = e.clientY - drag.Y;
  if (!drag.moved && Math.hypot(dx, dy) < 4) return;
  if (!drag.moved) {
    $("graph").setPointerCapture(e.pointerId);
    $("graph").classList.add("dragging");
    drag.moved = true;
  }
  fit = false;
  if (drag.j === -1) {
    tx = drag.x + dx;
    ty = drag.y + dy;
    scale();
  } else place(drag.j, drag.x + dx / zoom, drag.y + dy / zoom);
}
function end(e) {
  if (!drag || drag.id !== e.pointerId) return;
  if (drag.moved) {
    blockClick = true;
    setTimeout(() => (blockClick = false), 30);
    if (drag.j >= 0) persist();
  }
  $("graph").classList.remove("dragging");
  drag = null;
}
function place(j, x, y, redraw = true) {
  if (!grid) coords[j] = [x, y];
  const el = $("cell" + j);
  el.style.left = x + "px";
  el.style.top = y + "px";
  if (redraw) paths();
}
function rect(j) {
  const [x, y] = at(j),
    el = $("cell" + j),
    w = el.offsetWidth,
    h = el.offsetHeight;
  return { x, y, w, h, cx: x + w / 2, cy: y + h / 2 };
}
function paths() {
  const colors = ["#7888a5", "#bbacff", "#73ccff"];
  const defs = colors
    .map(
      (c, i) =>
        '<marker id="tip' +
        i +
        '" markerWidth="9" markerHeight="9" refX="8" refY="4.5" markerUnits="userSpaceOnUse" orient="auto"><path fill="' +
        c +
        '" d="M0,0 L9,4.5 L0,9 Z"/></marker>',
    )
    .join("");
  $("paths").innerHTML =
    "<defs>" +
    defs +
    "</defs>" +
    edges
      .map(([i, j]) => {
        const a = rect(i),
          b = rect(j),
          k = j === selected ? 1 : i === selected ? 2 : 0;
        let dx = b.cx - a.cx,
          dy = b.cy - a.cy,
          horiz =
            Math.abs(dx) >= (a.w + b.w) / 2 + 6 ||
            (Math.abs(dy) < (a.h + b.h) / 2 && Math.abs(dx) > Math.abs(dy));
        let sx = horiz ? Math.sign(dx) || 1 : 0,
          sy = horiz ? 0 : Math.sign(dy) || 1;
        let ox = sx && Math.abs(dy) > 90 ? Math.sign(dy) * 46 : 0;
        let x = a.cx + sx * (a.w / 2 + 2),
          y = a.cy + sy * (a.h / 2 + 2) + ox,
          u = b.cx - sx * (b.w / 2 + 4),
          v = b.cy - sy * (b.h / 2 + 4) - ox;
        let t = Math.max(22, Math.abs(horiz ? u - x : v - y) * 0.55);
        const d =
          "M" +
          x +
          " " +
          y +
          " C" +
          [x + t * sx, y + t * sy, u - t * sx, v - t * sy, u, v].join(" ");
        return (
          '<g><circle cx="' +
          x +
          '" cy="' +
          y +
          '" r="3.5" fill="' +
          colors[k] +
          '"/><path d="' +
          d +
          '" fill="none" stroke="' +
          colors[k] +
          '" stroke-width="' +
          (k ? 2.6 : 2) +
          '" marker-end="url(#tip' +
          k +
          ')"/>' +
          (k
            ? '<path class="flow" fill="none" d="' +
              d +
              '" stroke="#ffffff99" stroke-width="1.5"/>'
            : "") +
          "</g>"
        );
      })
      .join("");
}
function mark() {
  highlight();
  $("chain").innerHTML =
    '<button class="focus" data-action="focusNode(selected)">' +
    id(selected) +
    " " +
    names[selected] +
    "</button>" +
    neighbors(selected);
  for (const j of drawn) {
    const el = $("cell" + j);
    el.classList.toggle(
      "near",
      edges.some(([a, b]) => a === j && b === selected),
    );
    el.classList.toggle(
      "after",
      edges.some(([a, b]) => a === selected && b === j),
    );
  }
  paths();
}
function scale() {
  const g = $("graph");
  $("board").style.transform =
    "translate(" + tx + "px," + ty + "px) scale(" + zoom + ")";
  g.style.backgroundPosition = "center," + tx + "px " + ty + "px";
  $("percent").textContent = Math.round(100 * zoom) + "%";
}
function zoomAt(z, x, y) {
  fit = false;
  const n = Math.min(2.6, Math.max(0.08, z));
  tx = x - ((x - tx) * n) / zoom;
  ty = y - ((y - ty) * n) / zoom;
  zoom = n;
  scale();
}
function zoomBy(d) {
  zoomAt(
    zoom * (1 + d),
    $("graph").clientWidth / 2,
    $("graph").clientHeight / 2,
  );
}
function fitGraph() {
  if (!$("graph")?.clientWidth) return;
  collapse();
  const rs = drawn.map(rect),
    g = $("graph");
  const x = Math.min(...rs.map((r) => r.x)),
    y = Math.min(...rs.map((r) => r.y)),
    w = Math.max(...rs.map((r) => r.x + r.w)) - x,
    h = Math.max(...rs.map((r) => r.y + r.h)) - y;
  zoom = Math.min(1.3, (g.clientWidth - 26) / w, (g.clientHeight - 26) / h);
  tx = (g.clientWidth - w * zoom) / 2 - x * zoom;
  ty = (g.clientHeight - h * zoom) / 2 - y * zoom;
  fit = true;
  scale();
}
function center(j) {
  const r = rect(j),
    g = $("graph");
  tx = g.clientWidth / 2 - r.cx * zoom;
  ty = g.clientHeight / 2 - r.cy * zoom;
  fit = false;
  scale();
}
function focusNode(j) {
  collapse();
  selected = j;
  mark();
  zoom = Math.max(0.94, zoom);
  center(j);
}
function readable() {
  zoom = 1;
  focusNode(selected);
}
function collapse() {
  if (big < 0) return;
  const j = big,
    el = $("cell" + j),
    mini = $("mini" + j);
  big = -1;
  el.classList.remove("big");
  el.querySelector(".meta button:last-child").innerHTML = icon(
    "messages-square",
    13,
  );
  el.querySelector(".now .more").innerHTML = icon("messages-square");
  el.style.width = W + "px";
  el.style.height = H + "px";
  mini.innerHTML = logs[j].map((m) => miniLine(j, m)).join("");
  mini.scrollTop = prior.scroll ?? mini.scrollHeight;
  ({ zoom, tx, ty, fit } = prior);
  prior = null;
  scale();
  mark();
}
function openChat(j) {
  if (big === j) {
    collapse();
    return;
  }
  collapse();
  selected = j;
  const el = $("cell" + j),
    mini = $("mini" + j),
    g = $("graph");
  prior = { zoom, tx, ty, fit, scroll: pinned(mini) ? null : mini.scrollTop };
  big = j;
  el.classList.add("big");
  el.querySelector(".meta button:last-child").innerHTML = icon("x");
  el.querySelector(".now .more").innerHTML = icon("x");
  el.style.width = Math.min(478, g.clientWidth - 16) + "px";
  el.style.height = Math.min(550, g.clientHeight - 18) + "px";
  mini.innerHTML = logs[j].map(message).join("");
  follow(j);
  zoom = 1;
  mark();
  center(j);
}
function toggleSide() {
  expanded = !expanded;
  main.classList.toggle("full", !expanded);
  if (expanded) feed();
  if (fit) fitGraph();
  else center(selected);
}
function hideSide() {
  if (expanded) toggleSide();
}
states.push("ok", "err");
labels.push("Approved", "Rejected");
glyph.push("shield-check", "circle-x");
function go(n, j = selected) {
  if (big >= 0) collapse();
  saveScroll();
  const forced = n === 1;
  if (forced) n = 2;
  if (n === 2) {
    expanded = false;
  } else if (page === 2) expanded = true;
  main.classList.toggle("live", n === 2);
  main.classList.remove("talking");

  if (forced && actor !== -1 && actor !== j) actor = -1;
  $("pick").value = String(actor);
  if (n === 4 && innerWidth >= 960) {
    expanded = true;
    n = 0;
  }
  selected = j;
  page = n;
  if ((n === 0 || n === 1) && actor >= 0 && j !== actor) {
    actor = -1;
    $("pick").selectedIndex = 0;
  }
  document.querySelectorAll(".nav").forEach((e, i) => {
    e.classList.toggle("active", [0, 2, 3, 4][i] === page);
    e.setAttribute("aria-pressed", [0, 2, 3, 4][i] === page);
  });
  $("pending").innerHTML = icon("bell-dot") + pending(active.data).length;
  $("pending").style.opacity = decision ? ".75" : "1";
  main.classList.toggle("history", page === 4);
  main.classList.toggle("full", !expanded && (page === 2 || innerWidth >= 960));
  $("workspace").className = "";
  if (n === 0) rows();
  if (n === 2) {
    graph();
    if (forced) openChat(j);
  }
  if (n === 3) review();
  feed(true);
  if (n === 0 && selected > 28)
    $("tasks").querySelector(".chosen")?.scrollIntoView({ block: "nearest" });
}
$("pick").onchange = () => {
  actor = Number($("pick").value);
  const j = actor < 0 ? selected : slots.find(([j]) => j === actor)[0];
  if (page === 2) {
    if (actor >= 0) focusNode(j);
    else fitGraph();
  } else go(page, j);
  feed();
};
$("filter").onchange = () => {
  if (page === 2) {
    if (!expanded) toggleSide();
    feed();
  } else if (innerWidth < 960) go(4);
  else {
    expanded = true;
    main.classList.remove("full");
    feed();
  }
};
$("size").onchange = () => {
  document.body.classList.toggle("standard", !!$("size").selectedIndex);
  feed();
};
$("pending").onclick = () => go(3);
$("panel").onclick = () => {
  if (page === 2) {
    if (expanded) hideSide();
    else toggleSide();
    return;
  }
  expanded = !expanded;
  main.classList.toggle("full", !expanded);
  feed();
};
window.onresize = () => {
  if (overlay.open || document.body.classList.contains("home")) return;
  if (page === 2) {
    if (big >= 0) {
      const j = big;
      collapse();
      openChat(j);
    } else if (fit) fitGraph();
    else center(selected);
    return;
  }
  if (innerWidth >= 960 && page === 4) go(0);
  else {
    main.classList.toggle(
      "full",
      !expanded && (page === 2 || innerWidth >= 960),
    );
    $("events").scrollTop = $("events").scrollHeight;
  }
};
document.addEventListener("mouseover", (e) => {
  let el = e.target.closest("[data-job]");
  document
    .querySelectorAll(".linked")
    .forEach((x) => x.classList.remove("linked"));
  if (el)
    document
      .querySelectorAll('[data-job="' + el.dataset.job + '"]:not(.chosen)')
      .forEach((x) => {
        if (x !== el) x.classList.add("linked");
      });
});
document
  .querySelector(".feed")
  .insertAdjacentHTML(
    "afterbegin",
    '<button id="closeFeed" aria-label="Close activity" data-action="hideSide()">' +
      icon("x") +
      "</button>",
  );
document.addEventListener("keydown", (e) => {
  if (
    e.key === "Escape" &&
    !$("audit").open &&
    !$("piSetup").open &&
    !dlg.open &&
    !overlay.open &&
    page === 2
  ) {
    if (big >= 0) collapse();
    else hideSide();
  }
});
const overlay = $("focusView");
let focusJob = -1,
  focusReturn = null,
  morph = null,
  restoring = false;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
function morphNode(opening) {
  const cell = focusReturn?.closest(".cell");
  if (!cell || reduced.matches || !overlay.animate) return null;
  const r = cell.getBoundingClientRect();
  const start = {
    transform:
      "translate(" +
      r.left +
      "px," +
      r.top +
      "px) scale(" +
      r.width / overlay.offsetWidth +
      "," +
      r.height / overlay.offsetHeight +
      ")",
    borderRadius: "26px",
    boxShadow: "inset 0 0 0 3px #b7abff,0 12px 36px #0006",
  };
  const end = {
    transform: "translate(0px,0px) scale(1,1)",
    borderRadius: "0px",
    boxShadow: "inset 0 0 0 1px #34394a,0 0 0 #0000",
  };
  return overlay.animate(opening ? [start, end] : [end, start], {
    duration: opening ? 205 : 165,
    easing: opening ? "cubic-bezier(.2,.72,.25,1)" : "cubic-bezier(.4,0,.35,1)",
    fill: "both",
  });
}
function clearMorph() {
  restoring = false;
  if (!morph) return;
  // Its last frame can precede the finish event. A retired animation must
  // never cancel its successor or close a later visit to the same node.
  morph.onfinish = morph.oncancel = null;
  morph.cancel();
  morph = null;
}
function restoreNode() {
  if (restoring || !overlay.open) return;
  hideTip();
  const reverse = morph?.playState === "running" && !reduced.matches;
  if (!reverse) {
    clearMorph();
    morph = morphNode(false);
  }
  if (!morph) return overlay.close();
  restoring = true;
  const closing = morph;
  closing.onfinish = closing.oncancel = () => {
    if (closing !== morph) return;
    clearMorph();
    overlay.close();
  };
  if (reverse) closing.reverse();
}
overlay.oncancel = (e) => {
  e.preventDefault();
  restoreNode();
};
overlay.addEventListener("keydown", (e) => {
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    if (!$("focusSearchBar").hidden) searchOpen(false);
    else restoreNode();
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
    e.preventDefault();
    searchOpen(true);
  }
});
function full(j) {
  if (!drawn.includes(j)) return;
  hideTip();
  if (!overlay.open) {
    clearMorph();
    const cell = $("cell" + j);
    focusReturn = cell.contains(document.activeElement)
      ? document.activeElement
      : cell.querySelector(".cap");
  }
  focusJob = j;
  const a = j;
  const opening = !overlay.open;
  overlay.innerHTML =
    '<div id="focusBar">' +
    person(a) +
    '<span class="clip muted">' +
    esc(active.project) +
    " / " +
    esc(active.code) +
    '</span><span class="jumpArrow">' +
    icon("chevron-right") +
    '</span><select id="focusPick" aria-label="Node"></select>' +
    status(state(j)) +
    '<span id="focusOp" class="clip num"></span><button class="icon" aria-label="Quality" data-action="inspect(' +
    j +
    ')">' +
    icon("shield-check", 16) +
    '</button><button class="icon" id="findChat" aria-label="Find">' +
    icon("search", 16) +
    '</button><button class="icon" id="focusLatest" aria-label="Latest">' +
    icon("arrow-up").replace(
      "<svg ",
      '<svg style="transform:rotate(180deg)" ',
    ) +
    '</button><button class="icon" id="focusExit" aria-label="Restore node"><svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M6 7V3H17V14H13"/><rect x="3" y="7" width="10" height="10" rx="1"/></svg></button></div>' +
    '<section id="focusChat"><div id="focusSearchBar" hidden><input type="search" id="focusSearch" placeholder="Find in conversation" aria-label="Search"><small id="focusCount" role="status"></small><button class="icon" id="previousResult" aria-label="Previous">' +
    icon("arrow-up") +
    '</button><button class="icon" id="nextResult" aria-label="Next">' +
    icon("arrow-up").replace(
      "<svg ",
      '<svg style="transform:rotate(180deg)" ',
    ) +
    '</button><button class="icon" id="clearFind" aria-label="Close search">' +
    icon("x") +
    '</button></div><div class="list" id="focusLog"></div><button class="purple" id="focusMore" hidden>↓ New messages</button>' +
    '<form id="focusCompose"><textarea id="focusInput" rows="3" placeholder="Message ' +
    names[a] +
    '…" aria-label="Message"></textarea><div class="flex"><select id="focusTiming" aria-label="Timing"><option value="Now">Now</option><option value="Next">Next</option></select><small id="focusDraft" role="status"></small><span class="grow"></span><small class="key">Shift + Enter ↵</small><button class="primary" id="focusSend">' +
    icon("send-horizontal") +
    ' <span>Send</span></button></div></form></section>';
  graphLabels(overlay);
  localize($("focusSearch"), "会話内を検索", "placeholder");
  localize($("focusMore"), "↓ 新着メッセージ");
  localize($("focusSend").querySelector("span"), "送信");
  $("focusPick").replaceChildren(
    ...drawn.map(
      (k) => new Option(id(k) + " · " + names[k] + " / " + jobs[k], k),
    ),
  );
  $("focusPick").value = String(j);
  $("focusPick").onchange = () => full(+$("focusPick").value);
  $("focusExit").onclick = restoreNode;
  $("focusBar").ondblclick = (e) => {
    if (!e.target.closest("button,select")) restoreNode();
  };
  $("findChat").onclick = () => searchOpen($("focusSearchBar").hidden);
  $("clearFind").onclick = () => searchOpen(false);
  $("previousResult").onclick = () => findMessage(-1);
  $("nextResult").onclick = () => findMessage(1);
  $("focusSearch").oninput = () => findMessage(0);
  $("focusSearch").onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      findMessage(e.shiftKey ? -1 : 1);
    }
  };
  const input = $("focusInput"),
    timing = $("focusTiming"),
    form = $("cell" + j).querySelector("form");
  input.value = form.querySelector("textarea").value;
  draftStatus();
  const key = stepKey(active, specs[j].id);
  timing.selectedIndex = form.querySelector("select").selectedIndex;
  input.oninput = () => {
    const source = form.querySelector("textarea");
    source.value = input.value;
    source.oninput();
    updateComposer($("focusCompose"), key);
  };
  updateComposer($("focusCompose"), key);
  timing.onchange = () => {
    const source = form.querySelector("select");
    source.selectedIndex = timing.selectedIndex;
    source.onchange();
  };
  $("focusCompose").onsubmit = (e) => {
    e.preventDefault();
    if (!input.value.trim()) return;
    form.requestSubmit();
  };
  bindChatEnter(input, () => $("focusCompose").requestSubmit());
  $("focusMore").onclick = $("focusLatest").onclick = focusEnd;
  $("focusLog").onscroll = () => {
    if (pinned($("focusLog"))) $("focusMore").hidden = true;
  };
  $("focusLog").innerHTML = logs[j].map(message).join("");
  $("focusOp").textContent = footer(j);
  if (!overlay.open) overlay.showModal();
  focusEnd();
  if (opening) {
    morph = morphNode(true);
    const entrance = morph;
    if (entrance)
      entrance.onfinish = entrance.oncancel = () => {
        if (entrance === morph) clearMorph();
      };
  }
  if (innerWidth > 760) input.focus({ preventScroll: true });
}
function focusEnd() {
  const el = $("focusLog");
  el.scrollTop = el.scrollHeight;
  $("focusMore").hidden = true;
}
function searchOpen(on) {
  $("focusSearchBar").hidden = !on;
  if (on) {
    $("focusSearch").focus();
    $("focusSearch").select();
  } else {
    $("focusSearch").value = "";
    findMessage(0);
    $("focusInput").focus({ preventScroll: true });
  }
}
function findMessage(delta, quiet = false) {
  const q = $("focusSearch").value.trim().toLowerCase(),
    items = [...$("focusLog").children],
    hits = [];
  const previous = $("focusLog").querySelector(".marked");
  for (const item of items) {
    const hit = !!q && item.textContent.toLowerCase().includes(q);
    item.classList.toggle("found", hit);
    item.classList.remove("marked");
    if (hit) hits.push(item);
  }
  const idx = hits.indexOf(previous),
    n = hits.length;
  const k = n
    ? idx < 0 || (!delta && !quiet)
      ? 0
      : (idx + delta + n) % n
    : -1;
  $("focusCount").textContent = q ? k + 1 + " / " + n : "";
  $("previousResult").disabled = $("nextResult").disabled = !n;
  if (n) {
    hits[k].classList.add("marked");
    if (!quiet) hits[k].scrollIntoView({ block: "center" });
  }
}
function updateFocus(j, m) {
  if (!overlay.open || focusJob !== j) return;
  const log = $("focusLog"),
    atEnd = pinned(log) && !$("focusSearch").value;
  log.insertAdjacentHTML("beforeend", message(m));
  if (log.children.length > 150) {
    const first = log.firstChild,
      h = first.offsetHeight;
    first.remove();
    log.scrollTop = Math.max(0, log.scrollTop - h);
  }
  $("focusOp").textContent = footer(j);
  if ($("focusSearch").value) findMessage(0, true);
  if (atEnd || m.who < 0) focusEnd();
  else $("focusMore").hidden = false;
}
overlay.onclose = () => {
  if (overlay.open) return;
  clearMorph();
  hideTip();
  document.body.append(tip);
  focusJob = -1;
  if (focusReturn?.isConnected) focusReturn.focus({ preventScroll: true });
  focusReturn = null;
  hideTip();
};

const tipMap = {
  "#homeOverview": ["案件の概況を開閉（モデル呼び出しなし）", "Toggle project overview without a model call"],
  "#home": ["全プロジェクトのチャットと通知", "Workspace chat and inbox"],
  "#editDag, #manageDag": [
    "未着手の手順を変更、並行案を比較・採用",
    "Edit future steps or compare and adopt alternatives",
  ],
  "#findEvidence": [
    "全案件で過去の失敗と QC の根拠を検索",
    "Search sealed evidence across projects",
  ],
  "#backDAG": ["現在のタスクへ戻る", "Return to current task"],
  "#toggleInbox": ["全体の通知を開く", "All notifications"],
  "#closeInbox": ["チャットに戻る", "Back to chat"],
  "#localPreview": [
    "画像・動画・音声を選択するか、入力欄に貼り付けて端末内で確認します。モデルには送信しません。",
    "Choose or paste images, video or audio in the message box for local preview only.",
  ],
  "#hubForm .primary": ["依頼を送る", "Send request"],
  "#hubInput": [
    "プロジェクト名を指定。改行で複数の依頼を分けます",
    "Name a project. Use one line per request.",
  ],
  ".lineItem": ["対象のタスクを開く", "Open task"],
  ".route button": ["依頼から外す", "Remove task"],
  ".primary[type=submit]": ["作業を開始", "Start task"],
  "#focusExit": ["元のノードに戻す（Esc）", "Restore node (Esc)"],
  "#findChat": [
    "会話内を検索（Ctrl / ⌘ + F）",
    "Find in conversation (Ctrl / ⌘ + F)",
  ],
  "#previousResult": ["前の一致へ", "Previous match"],
  "#nextResult": ["次の一致へ", "Next match"],
  "#clearFind": ["検索を閉じる", "Close search"],
  "#focusPick": ["表示するノードを切り替え", "Switch node"],
  "#focusTiming": ["指示を送るタイミング", "Message timing"],
  "#focusSend": ["実行中のエージェントに送信", "Send to active agent"],
  "#focusInput": [
    "Enter で送信、Shift + Enter で改行",
    "Enter to send · Shift + Enter for a new line",
  ],
  "#focusLatest,#focusMore": ["最新のメッセージへ移動", "Jump to latest"],
  ".fullButton": ["ノードを最大化", "Maximize node"],

  "#piSettings": [
    "役割別モデルとPi認証を設定",
    "Choose models and sign in to Pi providers",
  ],
  "#memory": ["このプロジェクトの記憶を管理", "Manage project memory"],
  "#project": ["プロジェクトを切り替え", "Switch project"],
  "#task": ["監視するタスクを選択", "Select a task to monitor"],
  "#pick": ["担当エージェントを選択", "Select agent"],
  "#lang": ["表示言語", "Interface language"],
  "#filter": ["操作履歴を絞り込む", "Filter activity"],
  "#size": ["一覧の行の高さ", "Row height"],
  "#panel": ["操作履歴の表示を切り替え", "Toggle activity panel"],
  "#pending": ["このタスクの承認待ちを確認", "Pending approvals for this task"],
  "#motion": ["新しい作業の開始を一時停止／再開", "Pause or resume scheduling"],
  "#free": [
    "自由配置 · 見出しをドラッグして移動",
    "Free layout · drag a node header",
  ],
  "#grid": ["グリッドに整列して固定", "Lock nodes to grid"],
  "#reset": [
    "このタスクのノード配置をリセット",
    "Reset positions for this task",
  ],
  "#fit": ["全体を表示", "Fit graph"],
  "#read": ["選択中のノードを等倍で表示", "Actual size at selection"],
  "#closeFeed": ["履歴を閉じる", "Close activity"],
  ".prev": ["前提ノードへ移動", "Go to prerequisite"],
  ".next": ["後続ノードへ移動", "Go to successor"],
  ".focus": ["選択中のノードに移動", "Center selection"],
  ".cap": [
    "ダブルクリックで最大化 · ドラッグで移動",
    "Double-click to maximize · drag to move",
  ],
  ".meta button:last-child,.now": [
    "ノード内で会話と差分を拡大／縮小",
    "Expand or collapse node conversation",
  ],
  ".newest": ["最新のログへ移動", "Jump to latest"],
  ".edit select": ["指示を送るタイミング", "Message timing"],
  ".edit textarea": [
    "Enter で送信、Shift + Enter で改行",
    "Enter to send · Shift + Enter for a new line",
  ],
  ".edit button": ["実行中のエージェントに送信", "Send to active agent"],
  ".row": ["詳細を開く", "Open details"],

  ".cell .status": ["ノードの実行状態", "Node status"],
  "#percent": [
    "ホイールで拡大・縮小、背景をドラッグして移動",
    "Wheel to zoom · drag background to pan",
  ],
};
const words = {
  Quality: "指示・受入条件・検証の根拠を確認",
  "Quality history": "プロンプトと設定の版ごとの合格率",
  Run: "実行履歴",
  Refresh: "最新の状態を取得",
  Requirements: "要件",
  Constraints: "制約",
  "Out of scope": "対象外",
  "Criteria · one per line": "受入条件を1行ずつ入力（2〜6件）",
  Step: "ステップ名",
  "Two projects": "複数のプロジェクトへの指示例",
  "New project": "新規作成の例",
  "Test alert": "テスト失敗の通知例",
  Status: "状況を確認",

  Task: "タスクを追加",
  History: "履歴を見る",
  Chat: "会話を見る",
  Nodes: "ノード一覧",
  DAG: "作業の依存関係を表示",
  Review: "変更と承認を確認",
  Activity: "操作履歴",
  Close: "閉じる",
  "Zoom in": "拡大",
  "Zoom out": "縮小",
  Approve: "承認する",
  Reject: "拒否する",
  Cancel: "キャンセル",
  "Reset task": "この承認のタスクをリセット",
  "Open node": "ノードの会話を開く",
  "Node list": "ノード一覧へ移動",
  "Close activity": "履歴を閉じる",
};
let timer, hovered;
const tip = $("tooltip");
function hideTip() {
  clearTimeout(timer);
  tip.hidden = true;
  hovered = null;
}
function hint(e) {
  const el = e.target.closest(
    "button,select,textarea,.task,.cell .status,#percent",
  );
  if (!el) return hideTip();
  if (hovered === el) return;
  hideTip();
  const key = Object.keys(tipMap).find((k) => el.matches(k)),
    english = el.getAttribute("aria-label") || el.textContent.trim();
  const pair = el.id === "manageDag" && el.disabled
    ? ["選択中の案件には作業計画がありません", "No DAG in the selected project"]
    : key ? tipMap[key] : [words[english] || english, english];
  if (!pair[0]) return;
  hovered = el;
  timer = setTimeout(() => {
    if (!el.isConnected || drag) return;
    const r = el.getBoundingClientRect(),
      ja = $("lang").value === "ja";
    if ($("piSetup").open) $("piSetup").append(tip);
    else if ($("audit").open) $("audit").append(tip);
    else if (overlay.open) overlay.append(tip);
    else if (dlg.open) dlg.append(tip);
    else document.body.append(tip);
    tip.lang = ja ? "ja" : "en";
    tip.textContent =
      pair[ja ? 0 : 1] +
      (el.id === "task"
        ? " · " + active?.title
        : el.id === "project"
          ? " · " + current
          : "") +
      (el.matches(".prev,.next")
        ? " · " + jobs[Number(el.textContent.slice(1)) - 1]
        : "");
    tip.hidden = false;
    tip.style.left =
      Math.max(
        5,
        Math.min(
          innerWidth - tip.offsetWidth - 5,
          r.x + (r.width - tip.offsetWidth) / 2,
        ),
      ) + "px";
    tip.style.top =
      (r.bottom + tip.offsetHeight + 10 < innerHeight
        ? r.bottom + 5
        : Math.max(4, r.y - tip.offsetHeight - 5)) + "px";
  }, 260);
}
document.addEventListener("pointerover", hint);
document.addEventListener("pointerout", (e) => {
  if (hovered && !hovered.contains(e.relatedTarget)) hideTip();
});
document.addEventListener("focusin", hint);
dlg.addEventListener("close", () => {
  hideTip();
  document.body.append(tip);
});
for (const ev of ["pointerdown", "wheel", "keydown", "focusout", "change"])
  document.addEventListener(ev, hideTip, true);
try {
  $("lang").value =
    localStorage.getItem("studio-tip-language") === "ja" ? "ja" : "en";
} catch {}
$("lang").onchange = () => {
  if ($("motion")) motion();
  if (snapshot) {
    updateEditLabel();
    if (active && !activeHome()) syncGraph(false);
  }
  try {
    localStorage.setItem("studio-tip-language", $("lang").value);
  } catch {}
};
const hub = $("hub"),
  hubChat = $("hubChat"),
  hubInput = $("hubInput");
let serial = 100,
  toastTimer,
  lastAlert = new Set(),
  returnToInbox,
  planForm = null;
const ui = (en, ja) => $("lang").value === "ja" ? ja : en;
const pausedStatus = { waiting: 7, queued: 8, stopping: 9 };
function statusLabel(code) {
  const ja = [
    "完了", "実行中", "要対応", "承認待ち", "依存待ち", "開始可能", "QC",
    "回答待ち", "回答済み・再開待ち", "停止処理中",
  ];
  return ui(labels[code], ja[code] ?? labels[code]);
}
function activityCounts(answers, stops) {
  return (answers ? ui(" · " + answers + (answers === 1 ? " answer queued" : " answers queued"),
    " · 回答済み・再開待ち " + answers + "件") : "") +
    (stops ? ui(" · " + stops + " stopping", " · 停止処理中 " + stops + "件") : "");
}
// Bind only Studio-owned labels. Leave project data, model output and editable
// values untouched, including during a language change on a live question.
const translatedNodes = new WeakMap();
function localize(el, ja, property = "textContent") {
  const en = el[property];
  const update = () => { el[property] = ui(en, ja); };
  const updates = translatedNodes.get(el) ?? [];
  updates.push(update);
  translatedNodes.set(el, updates);
  el.dataset.studioLabel = "";
  update();
  return el;
}
// Bind labels when the graph is drawn so a language change never rebuilds
// a live composer or changes the value of its delivery timing.
const graphControlLabels = new Map(Object.entries({
  "Free layout": "自由配置", "Grid layout": "整列", "Reset layout": "配置をリセット",
  "Zoom in": "拡大", "Zoom out": "縮小", "Fit graph": "全体を表示", Activity: "操作履歴",
  "Select or move node": "ノードを選択または移動", Quality: "検証結果", "Maximize node": "ノードを最大化",
  "Expand conversation": "会話を広げる", Timing: "送信タイミング", "Restore node": "元の大きさに戻す",
  Node: "ノード", Find: "検索", Latest: "最新のメッセージ", Search: "検索語",
  Previous: "前の結果", Next: "次の結果", "Close search": "検索を閉じる", Message: "メッセージ",
}));
function graphLabels(root) {
  for (const el of root.querySelectorAll("[aria-label]")) {
    const label = el.getAttribute("aria-label");
    const ja = graphControlLabels.get(label);
    if (ja) localize(el, ja, "ariaLabel");
    else if (label.startsWith("Message Agent ")) localize(el, label.slice(8) + " に指示", "ariaLabel");
    else if (label.startsWith("Send to Agent ")) localize(el, label.slice(8) + " に送信", "ariaLabel");
    else if (label.startsWith("Expand Agent ")) localize(el, label.slice(7) + " の会話を広げる", "ariaLabel");
    else if (label.endsWith(" log")) localize(el, label.slice(0, -4) + " の履歴", "ariaLabel");
  }
  for (const el of root.querySelectorAll("textarea[placeholder]"))
    localize(el, el.placeholder.replace(/^Message /, "").replace(/…$/, "") + " に指示", "placeholder");
  for (const select of root.querySelectorAll(".edit select, #focusTiming")) {
    localize(select.options[0], "今すぐ");
    localize(select.options[1], "次回");
  }
}
const workspaceTitle = () => ui("Workspace · Micromanager Studio", "ワークスペース · Micromanager Studio");
function applyLanguage() {
  if (activeHome()) document.title = workspaceTitle();
  if (!current) $("hubContext").textContent = ui("All projects", "すべての案件");
  document.documentElement.lang = $("lang").value;
  for (const el of document.querySelectorAll("[data-studio-label]"))
    for (const update of translatedNodes.get(el) ?? []) update();
  renderInbox();
}
for (const [selector, ja] of Object.entries({
  "#filter option:first-child": "全イベント", "#filter option:last-child": "重要のみ",
  ".feed .cols span:first-child": "時刻", ".feed .cols span:nth-child(3)": "担当",
  ".feed .cols span.num": "所要時間",
  "#draftLabel": "下書き", "#draftTitle": "ワークスペースの下書き",
  "#draftDialog > p:first-of-type": "Home への依頼、ノードへのメッセージ、実行前の計画をこの端末に保存できます。オーナー権限のある人は誰でも読めるため、機密情報は入力しないでください。",
  "#draftDialog > p.muted": "メッセージは元の案件やノードに復元されます。送信や実行は自動で行われません。開始前に現在の設定を確認してください。",
  "#draftDays option[value='0']": "オフ（下書きを削除）",
  "#draftDays option[value='1']": "1日", "#draftDays option[value='7']": "7日",
  "#draftDays option[value='30']": "30日",
  "#manual": "手動作成", "#hubForm .type": "送信先の案件", "#inbox .head b": "受信箱（全案件）",
  "#piTitle": "モデルとアカウント", "#piModels": "役割別モデル", "#piAccounts": "Pi アカウント",
  "#piReset": "設定をリセット", "#piSave": "モデルを保存", "#piOAuth": "プロバイダーにログイン",
  "#piStoreKey": "キーを保存", "#piCancel": "ログインを中止", "#piContinue": "続ける",
  "#piBrowse summary": "利用可能な Pi モデルを探す", "#piUse": "アカウントを表示",
  "#piBrowse > p": "端末内の一覧です。利用できるモデルはアカウントによって異なります。",
  ".piFoot span": "許可済みのモデルのみ選べます。進行中の作業の設定は変わりません。",
})) localize(document.querySelector(selector), ja);
for (const [id, ja] of Object.entries({
  draftDays: "保存期間（編集後）",
  piScope: "適用先", piProvider: "プロバイダー", piSource: "プロバイダー", piFind: "絞り込み", piCandidate: "モデル",
})) {
  const text = $(id).previousSibling;
  const label = document.createElement("span");
  label.textContent = text.textContent;
  text.replaceWith(localize(label, ja));
}
localize(document.querySelector(".feed .cols .flex span"), "操作履歴");
localize($("diagnostics"), "診断", "title");
localize(hubInput, "相談や依頼を入力。改行は Shift + Enter", "placeholder");
localize($("piFind"), "モデル名", "placeholder");
for (const [selector, label] of Object.entries({
  "#hubChat": "Home の会話", "#diagnostics": "診断", "#manageDag": "DAG を管理",
  "#drafts": "下書き", "#draftClose": "下書きを閉じる", "#revisions": "品質履歴",
  "#home": "ワークスペース", "#task": "タスク", "#focusView": "ノードの詳細",
  "#pick": "エージェント", "#filter": "履歴の絞り込み", "#size": "表示密度",
  "#panel": "操作履歴", "#closeFeed": "履歴を閉じる", "#pending": "承認待ち",
  "#tabs button:first-child": "ノード一覧", "#tabs button:nth-child(3)": "レビュー",
  "#mobile": "操作履歴", 'button[data-action="closeDialog()"]': "閉じる",
  "#piEntry": "workspace.json に追加するモデル設定",
  "#lang": "表示言語", "#project": "案件", "#hubInput": "相談・依頼", "#hubForm .primary": "送信",
  "#piSettings": "モデルとアカウント", "#piClose": "設定を閉じる", "#manual": "手動作成",
  "#toggleInbox": "受信箱（全案件）", "#closeInbox": "会話に戻る",
})) localize(document.querySelector(selector), label, "ariaLabel");
document.documentElement.lang = $("lang").value;
$("lang").addEventListener("change", applyLanguage);
const actionLabels = {
  "Edit DAG": "DAG を編集", "Review plan": "計画を確認", "Retry save": "保存を再試行", "Delete": "削除",
  "Start": "作業を開始", "Cancel": "キャンセル", "Reply to Home": "Home に質問",
  "Inspect step": "工程を確認", "View graph": "作業グラフを見る", "Open DAG": "作業グラフを開く",
  "Close reply": "返信を閉じる", "Read QC": "QC を確認", "Search across projects": "案件を横断検索",
  "Send reply": "返信を送る", "Ask Home to revise DAG": "Home に計画の修正を依頼",
  "Ask Supervisor to revise DAG": "監督役に計画の修正を依頼",
};
const activeHome = () => document.body.classList.contains("home");
function showHome(open = true) {
  document.body.classList.toggle("home", open);
  hideTip();
  if (open) {
    $("hubToast").hidden = true;
    hub.classList.remove("incoming");
    renderInbox();
    document.title = workspaceTitle();
    hubChat.scrollTop = hubChat.scrollHeight;
    if (returnToInbox) {
      hub.classList.add("incoming");
      (returnToInbox.isConnected ? returnToInbox : $("inboxStats")).focus();
      returnToInbox = null;
    } else if (innerWidth > 850) hubInput.focus({ preventScroll: true });
  } else {
    document.title = active.key + " · " + active.title;
    if (page === 2 && fit) fitGraph();
  }
}
function artifactControl(project, path, lang) {
  const container = document.createElement("div");
  const button = document.createElement("button");
  button.type = "button";
  const ja = lang === "ja";
  button.textContent = (ja ? "プレビュー" : "Preview") + " · " + project + " @ HEAD · " + path;
  button.style.whiteSpace = "normal";
  const status = document.createElement("small");
  status.setAttribute("role", "status");
  container.append(button, status);
  button.onclick = async () => {
    button.disabled = true;
    status.textContent = ja ? "読み込み中…" : "Loading…";
    try {
      const res = await fetch("/api/project-media", {
        method: "POST",
        headers: {Authorization: "Bearer " + token, "Content-Type": "application/json"},
        body: JSON.stringify({ project, path }),
      });
      if (!res.ok) throw Error();
      const commit = res.headers.get("x-artifact-commit");
      const file = new File([await res.blob()], path, {type: MicromanagerRenderer.mediaType(path)});
      const node = MicromanagerRenderer.previewFile(file, lang);
      status.textContent = project + " @ " + commit.slice(0,12);
      node.addEventListener("preview-close", () => {
        status.textContent = "";
        button.disabled = false;
      }, {once:true});
      container.append(node);
    } catch {
      status.textContent = ja ? "HEAD にある16 MiB以下の対応ファイルのみ表示できます。" :
        "Preview unavailable. Check HEAD, file type and the 16 MiB limit.";
      button.disabled = false;
    }
  };
  return container;
}
function rendererHost(project, workflowId) {
  const lang = $("lang").value;
  return {
    diagrams: true, lang, project, workflowId,
    snapshot: () => ({ projects: snapshot.projects, at: snapshotAt }),
    refresh,
    usage: () => api("home.usage", {project, workflowId}),
    mediaControl: project ? path => artifactControl(project, path, lang) : undefined,
  };
}
function richMessage(text, project) {
  // Raw worker reports keep the existing markdown and media controls.
  return MicromanagerRenderer.renderMessage(text, rendererHost(project));
}
function homeMessage(text, project, workflowId) {
  return MicromanagerRenderer.renderHomeMessage(text, rendererHost(project, workflowId));
}
function appendToChat(row) {
  hubChat.append(row);
  if (row.hidden) return;
  hubChat.scrollTop = hubChat.scrollHeight;
  // Leave the takeaway and view selector visible for tall status replies.
  if (row.offsetHeight > hubChat.clientHeight && row.querySelector(".mm-board")) {
    hubChat.scrollTop += row.getBoundingClientRect().top - hubChat.getBoundingClientRect().top;
  }
}
// Workflow questions, receipts and global notices are shared. Ordinary chat
// follows the same project and model route as the context submitted to Home.
const conversationalReply = (text) => /^(?:yes|no|はい|いいえ)[.!。！?？]*$/iu.test(text.trim());
function showConversation(row) {
  row.hidden = row.dataset.project !== current ||
    (row.dataset.route !== undefined && row.dataset.route !== homeProfile().routing);
}
function hubMessage(text, user = false, rich = false, project, route) {
  const row = document.createElement("div");
  row.className = "msg" + (user ? " you" : "");
  row.innerHTML =
    (user
      ? icon("user-round", 21)
      : '<span class="avatar" style="--a:#d2c8ff;--b:#9682ed">' +
        icon("house", 16) +
        "</span>") +
    '<div><div class="flex"><b>' +
    (user ? "You" : "Home") +
    "</b><time>" +
    new Date().toLocaleTimeString("en-GB") +
    "</time></div><p></p></div>";
  if (project !== undefined) {
    row.dataset.project = project;
    if (route !== undefined) row.dataset.route = route;
    element(row.querySelector(".flex"), "small", project || "All projects", "context clip");
    showConversation(row);
  }
  if (rich) row.querySelector("p").replaceWith(homeMessage(text, project));
  else row.querySelector("p").textContent = text;
  appendToChat(row);
  return row.lastElementChild;
}

const token = location.hash.slice(1) || sessionStorage.getItem("owner");
history.replaceState(null, "", "/");
sessionStorage.setItem("owner", token);
const scopes = new Map(),
  conversations = new Map(),
  pending = (t) => t.approvals.filter((a) => a.state === "pending");
let snapshot,
  snapshotAt,
  initial,
  specs,
  current = "",
  previous = "",
  refreshing,
  queued;
const state = (j) => stack[j],
  footer = (j) => summary[j],
  reason = footer;
// Fetch shares 64 KiB of keepalive request bodies across the page. Count
// encoded bytes including the envelope and leave room for diagnostic events.
// Overflow still submits once, as an ordinary request while the tab is open.
let pendingKeepaliveBytes = 0;
async function api(op, input = {}, keepalive = false) {
  const body = JSON.stringify(input);
  const bytes = keepalive ? new TextEncoder().encode(body).byteLength : 0;
  keepalive = keepalive && pendingKeepaliveBytes + bytes <= 60 * 1024;
  if (keepalive) pendingKeepaliveBytes += bytes;
  const res = await fetch("/api/" + op, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + token,
      ...(window.studioClick ? { "x-studio-action": window.studioClick } : {}),
      "Content-Type": "application/json",
    },
    body,
    keepalive,
  }).catch((error) => {
    window.reportStudioFailure?.(op);
    throw error;
  }).finally(() => {
    if (keepalive) pendingKeepaliveBytes -= bytes;
  });
  if (res.status === 403)
    throw Object.assign(Error("Reopen the private Studio URL."), { status: 403 });
  const data = await res.json();
  if (!res.ok) throw Object.assign(Error(data.error), { status: res.status });
  return data;
}
function action(el, label, fn, primary = false) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  if (Object.hasOwn(actionLabels, label)) localize(b, actionLabels[label]);
  if (primary) b.className = "primary";
  b.onclick = async () => {
    // showModal records the focused opener. Disabling it first makes Escape
    // return to the page body. The dialog itself blocks repeat activation.
    let lock = false;
    try {
      const result = fn(b);
      const dialog = document.activeElement?.closest("dialog[open]");
      lock = !!result?.then && (!dialog || dialog.contains(b));
      if (lock) b.disabled = true;
      await result;
    } catch (e) {
      show("Action failed", e.message);
    } finally {
      if (lock) b.disabled = false;
    }
  };
  el.append(b);
  return b;
}
function packet(el, title, body) {
  const box = document.createElement("div"),
    heading = document.createElement("b");
  box.className = "packet";
  heading.textContent = title;
  box.append(heading, "\n" + body + "\n");
  el.append(box);
  return box;
}
const target = (s) => ({ project: s.project, workflowId: s.code });
function reviewPlanLabel() {
  return $("lang").value === "ja" ? "計画を見直す" : "Review plan";
}
function declineWarning(lang = $("lang").value) {
  return lang === "ja"
    ? "拒否すると、独立した工程も含め、この DAG 全体で新しい作業の開始が止まります。実行中の作業は続きます。"
    : "Declining pauses scheduling for this entire DAG, including independent steps. Running agents will continue.";
}
function approvalDetails(a, lang = $("lang").value) {
  if (a.action === "git.integrate") {
    let tuple;
    try { tuple = JSON.parse(a.target); } catch {}
    if (Array.isArray(tuple) && tuple.length === 4 && tuple.every(v => typeof v === "string")) {
      const [step, workspace, baseline, branch] = tuple;
      const fields = lang === "ja"
        ? ["統合先の工程", "統合先のブランチ", "作業領域", "統合前のコミット", "確認済みのコミット"]
        : ["Destination step", "Destination branch", "Workspace", "Current commit", "Reviewed commit"];
      return [step, branch, workspace, baseline, a.headSha]
        .map((value, i) => fields[i] + " · " + value).join("\n");
    }
  }
  return [a.target, a.headSha !== "pre-commit" && a.headSha].filter(Boolean).join("\n");
}
function approval(el, s, a) {
  const info = [
    s.title,
    a.taskId,
    a.action,
    approvalDetails(a),
    ["git.commit", "git.integrate"].includes(a.action) && declineWarning(),
    a.action === "git.commit"
      ? ui("Allow this attempt to edit and commit in its worktree.", "今回の試行で作業用ツリーの編集とコミットを許可します。モデルの利用には料金がかかる場合があります。")
      : ui("Review the exact Git operation before approving.", "許可する前に対象のコミットと Git 操作を確認してください。"),
  ]
    .filter(Boolean)
    .join("\n");
  const box = packet(el, s.project + " / " + s.code, info);
  action(box, "Open DAG", (b) => inspectInbox(s, a.taskId, b));
  if (["git.commit", "git.integrate"].includes(a.action)) {
    const post = s.data.home?.posts.find((p) => p.approval?.id === a.id);
    if (!post) {
      element(box, "p", $("lang").value === "ja"
        ? "最新の承認依頼を待っています。"
        : "Waiting for the current approval request.");
      return box;
    }
    // Inbox reconciliation must replace a stale click target even when
    // the same approval is reissued under a new scheduling generation.
    box.dataset.question = post.id;
    for (const [id, label] of [["approved", "Approve"], ["rejected", "Reject"]]) {
      const choice = post.options.find((o) => o.id === id);
      if (!choice) continue;
      action(box, ui(label, choiceJa(post, choice)), () => {
        const row = homeRows.get(post.id);
        if (!row || row.s !== s) throw Error(ui("The Home question changed. Review again.", "質問が変わりました。最新の内容を確認してください。"));
        return deliver(row, { ...choice, label });
      }).dataset.answer = "";
    }
    window.syncApproval?.(box);
    return box;
  }
  // Publication operations are outside the Home permission protocol.
  for (const v of ["Approve", "Reject"])
    action(box, v, () =>
      show(v + " · " + s.project, info, [
        [
          v,
          async () => {
            try {
              await api("auto.permission.decide", {
                ...target(s),
                approvalId: a.id,
                decision: v === "Approve" ? "approved" : "rejected",
              });
            } catch (e) {
              show(ui("Decision unconfirmed", "判断を確認できませんでした"), e.message);
              return;
            }
            await refresh().catch(() => {
              hubMessage(s.key + " · " + ui(
                "Decision recorded. Could not refresh the inbox. Do not resubmit.",
                "判断を記録しました。受信箱の更新に失敗しましたが、再送は不要です。",
              )).setAttribute("role", "status");
            });
          },
        ],
      ]),
    );
  return box;
}
function review() {
  const el = $("workspace");
  el.className = "review";
  el.replaceChildren();
  for (const a of pending(active.data)) approval(el, active, a);
  if (!el.children.length) packet(el, active.project, ui("No pending approvals", "承認待ちはありません"));
}
function displayStatus(t) {
  if (t.starting) return ui("Starting workflow…", "起動準備中…");
  const { active: running, pausedTasks } = MicromanagerRenderer.workflowActivity(t);
  return [
    ...running.map((r) => r.taskId + " · " + r.seat),
    ...Array.from(pausedTasks, ([id, reason]) => id + " · " + statusLabel(pausedStatus[reason])),
  ].join(", ") || t.status || "Ready";
}
function inspectInbox(s, taskId, button) {
  if ($("inboxList").contains(button)) returnToInbox = button;
  openScope(s);
  const j = specs.findIndex((x) => x.id === taskId);
  if (j < 0) return;
  focusNode(j);
  $("cell" + j)
    .querySelector(".cap")
    .focus({ preventScroll: true });
}
function clarificationKey(s, post) {
  return JSON.stringify([
    s.key,
    "clarification",
    post.taskId,
    post.runId,
    post.inputId,
    post.question,
  ]);
}
function renderInbox() {
  if (!snapshot) return;
  const ja = $("lang").value === "ja",
    el = $("inboxList"),
    next = document.createDocumentFragment(),
    notifications = new Set(),
    regular = [];
  let running = 0,
    answers = 0,
    stopping = 0,
    questions = 0,
    approvals = 0;
  function attention(box, key) {
    box.dataset.key = key;
    box.classList.add("attention");
    notifications.add(key);
  }
  for (const batch of snapshot.batches) {
    const items = batch.items
      .map(({ project, workflowId, title }) => {
        const entry = scopes.get(project + "/" + workflowId);
        return (
          project +
          " · " +
          title +
          "\n" +
          (entry?.data.status || "Launch unconfirmed")
        );
      })
      .join("\n");
    const row = packet(next, "Incomplete batch · " + batch.id, items);
    action(row, "Retry remaining", async () => {
      if (
        confirm(
          items +
            "\n\nStart unconfigured tasks from this approved batch? Existing workflows will stay unchanged.",
        )
      ) {
        await submitBatch({ batch: batch.id }, { tasks: batch.items });
      }
    });
    attention(row, "batch/" + batch.id);
  }
  const listed = snapshot.projects.flatMap((p) =>
    p.tasks.map((t) => scopes.get(p.id + "/" + t.workflow.definition.id)),
  );
  for (const s of listed) {
    const before = notifications.size;
    const activity = MicromanagerRenderer.workflowActivity(s.data);
    for (const post of activity.questions) {
      const key = clarificationKey(s, post);
      if (notifications.has(key)) continue;
      const box = packet(
        next,
        s.key + " · " + post.taskId + (ja ? " · 回答待ち" : " · Awaiting answer"),
        post.question,
      );
      action(
        box,
        ja ? "質問に回答" : "Answer question",
        () => focusClarification(key),
        true,
      );
      attention(box, key);
    }
    questions += activity.unanswered;
    running += activity.active.length;
    answers += activity.queued;
    stopping += activity.stopping;
    const permissions = pending(s.data);
    approvals += permissions.length;
    for (const a of permissions)
      attention(
        approval(next, s, a),
        JSON.stringify([s.key, "approval", a.id]),
      );
    for (const contest of s.data.workflow.contests ?? []) {
      if (
        contest.winner ||
        !contest.candidates.every((x) => {
          const t = s.data.workflow.tasks[x.id];
          return (
            t &&
            (["passed", "needs_human"].includes(t.status) ||
              (t.status === "ready" && t.attempts >= contest.attemptLimit))
          );
        })
      )
        continue;
      const box = packet(
        next,
        s.project + " · Review alternatives",
        s.title + " · " + contest.target,
      );
      action(box, "Compare results", () => manageDag(s), true);
      attention(box, JSON.stringify([s.key, "compare", contest.target]));
    }
    const latest = new Map();
    for (const entry of s.data.recoveryHistory ?? []) {
      const prev = latest.get(entry.taskId);
      // The event log supplies the most recent receipt first on time ties.
      if (!prev || entry.at > prev.at) latest.set(entry.taskId, entry);
    }
    const interrupted =
      s.data.enabled === false &&
      s.data.status?.startsWith("Paused after interrupted recovery review");
    for (const t of Object.values(s.data.workflow.tasks)) {
      if (
        s.data.workflow.contests?.some(
          (c) =>
            c.winner &&
            c.winner.id !== t.spec.id &&
            c.candidates.some((x) => x.id === t.spec.id),
        )
      )
        continue;
      const last = latest.get(t.spec.id);
      const unfinished =
        interrupted && ["review", "wait"].includes(last?.event);
      if (
        s.data.enabled === false &&
        (unfinished || ["failed", "pause"].includes(last?.event)) &&
        !["passed", "done", "integrated"].includes(t.status)
      ) {
        const box = packet(
          next,
          s.project +
            " · " +
            t.spec.id +
            (unfinished ? " · Recovery interrupted" : " · Recovery paused"),
          t.spec.title + "\n" + last.summary.slice(0, 220),
        );
        action(box, "Review recovery", (b) => {
          inspectInbox(s, t.spec.id, b);
          const j = specs.findIndex((item) => item.id === t.spec.id);
          if (j >= 0) return inspect(j);
        });
        attention(box, JSON.stringify([s.key, "recovery", t.spec.id, last.at]));
        continue;
      }
      if (!["failed", "held", "needs_human", "rejected"].includes(t.status))
        continue;
      const label =
        t.status === "needs_human"
          ? "Needs review"
          : t.status[0].toUpperCase() + t.status.slice(1);
      const box = packet(
        next,
        s.project + " · " + t.spec.id + " · " + label,
        s.title + "\n" + t.spec.title,
      );
      action(box, "Open step", (b) =>
        inspectInbox(s, t.spec.id, b),
      ).setAttribute(
        "aria-label",
        "Open step " + t.spec.id + " · " + t.spec.title + " · " + s.key,
      );
      attention(box, JSON.stringify([s.key, "step", t.spec.id, t.status]));
    }
    // A workflow summary can repeat a step or approval already shown above.
    if (before !== notifications.size) continue;
    if (
      interrupted ||
      s.data.declinedStep ||
      /paused safely|failed|inconclusive|needs_human|exhausted|rejected|awaiting human|denied|needs integration/i.test(
        s.data.status,
      )
    ) {
      const box = packet(next, s.project + " · " + s.data.status, s.title);
      if (s.data.declinedStep)
        action(box, reviewPlanLabel(), () => manageDag(s));
      action(box, "Open DAG", (b) => inspectInbox(s, null, b));
      attention(box, JSON.stringify([s.key, "status", s.data.status]));
    } else regular.push(s);
  }
  for (const s of regular) {
    const box = packet(
      next,
      s.project + " · " + displayStatus(s.data),
      s.title,
    );
    box.dataset.key = s.key;
    action(box, "Open DAG", (b) => inspectInbox(s, null, b));
  }
  if (!next.children.length)
    packet(next, ui("No tasks", "タスクはありません"), ui("Send a request to start.", "Home に依頼すると、ここにタスクが表示されます。"));
  // Preserve focus and click targets while unrelated workers update.
  const rows = new Map(Array.from(el.children, (b) => [b.dataset.key, b]));
  const ordered = Array.from(next.children, (box) => {
    const prev = rows.get(box.dataset.key);
    return prev?.isEqualNode(box) ? prev : box;
  });
  const focus = document.activeElement,
    hadFocus = el.contains(focus);
  const keep = new Set(ordered);
  for (const row of rows.values()) if (!keep.has(row)) row.remove();
  ordered.forEach((box, i) => {
    if (el.children[i] !== box) el.insertBefore(box, el.children[i] || null);
  });
  if (hadFocus && document.activeElement !== focus)
    (focus.isConnected ? focus : $("inboxStats")).focus({
      preventScroll: true,
    });
  const count = notifications.size,
    summary = (ja
      ? "実行中 " + running + "件 · 要対応 " + count + "件" +
        (questions ? " · 回答待ち " + questions + "件" : "") +
        (approvals ? " · 承認待ち " + approvals + "件" : "")
      : running +
        " running · " +
        count +
        (count === 1 ? " needs you" : " need you") +
        (questions ? " · " + questions + " awaiting answer" : "") +
        (approvals ? " · " + approvals + " awaiting approval" : "")) +
      activityCounts(answers, stopping);
  if ($("inboxStats").textContent !== summary)
    $("inboxStats").textContent = summary;
  const projects = snapshot.projects.length;
  $("hubStats").textContent = ui(
    projects + (projects === 1 ? " project · " : " projects · ") +
      listed.length + (listed.length === 1 ? " task" : " tasks"),
    "案件 " + projects + "件 · タスク " + listed.length + "件",
  );
  $("allCount").textContent = count || "";
  $("toggleInbox").innerHTML = icon("bell-dot") + " " + count;
  const toast = $("hubToast");
  if (!count) toast.hidden = true;
  if (!activeHome() && [...notifications].some((k) => !lastAlert.has(k))) {
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toast.hidden = true), 8000);
  }
  const notice = summary + (ja ? " · 受信箱を開く" : " · Open inbox");
  if (!toast.hidden && toast.textContent !== notice) toast.textContent = notice;
  lastAlert = notifications;
}
function syncGraph(fresh) {
  const t = active.data,
    w = t.workflow;
  const revision = w.changes?.at(-1)?.revision ?? 0;
  if (
    !fresh &&
    (active.layoutRevision !== revision ||
      JSON.stringify(specs) !== JSON.stringify(w.definition.tasks))
  ) {
    // An index can now refer to a different step. Never move chat or a
    // pending input to the new occupant. Drafts are keyed by stable IDs.
    if (overlay.open) overlay.close();
    drawn = [];
    big = -1;
    actor = -1;
    anchors = [];
    unseen = [];
    fresh = true;
  }
  active.layoutRevision = revision;
  specs = w.definition.tasks;
  jobs = specs.map((x) => {
    const c = w.contests?.find((c) => c.candidates.some((a) => a.id === x.id));
    if (!c) return x.title;
    const outcome = c.winner
      ? c.winner.id === x.id
        ? "Selected"
        : "Archived"
      : x.id;
    return outcome + " · " + x.title;
  });
  const indices = new Map(specs.map((x, j) => [x.id, j]));
  const index = (id) => indices.get(id) ?? -1;
  const awaiting = new Set(pending(t).map((a) => a.taskId));
  const { pausedTasks, paused: byRun, active: working } = MicromanagerRenderer.workflowActivity(t);
  composerPauses.clear();
  for (const [id, reason] of pausedTasks)
    composerPauses.set(stepKey(active, id), reason);
  const latest = new Map();
  for (const run of t.runs)
    if (!latest.has(run.taskId) || (run.phase === "running" && latest.get(run.taskId).phase !== "running"))
      latest.set(run.taskId, run);
  const level = [],
    levels = {};
  // A newly appended prerequisite can precede an earlier task.
  const depth = (j) =>
    (level[j] ??= Math.max(
      0,
      ...specs[j].dependsOn.map((d) => 1 + depth(index(d.taskId))),
    ));
  edges = [];
  slots = [];
  initial = {};
  events = [];
  stack = [];
  summary = [];
  playing = t.enabled;
  const old = logs;
  logs = [];
  for (const [j, x] of specs.entries()) {
    names[j] = "Agent " + (j + 1);
    roles[j] = x.role.replace(/[^a-zA-Z]/g, "");
    const deps = (x.dependsOn || []).map((a) => index(a.taskId));
    for (const a of deps) edges.push([a, j]);
    const col = depth(j),
      row = levels[col] || 0;
    levels[col] = row + 1;
    slots.push([j, col, row]);
    initial[j] = [354 * col, 270 * row];
    const run = latest.get(x.id);
    const st = w.tasks[x.id].status;
    const paused = run ? byRun.get(run.runId) : pausedTasks.get(x.id);
    stack[j] = paused
      ? pausedStatus[paused]
      : awaiting.has(x.id)
      ? 3
      : st === "awaiting_qc"
        ? 6
        : working.includes(run)
          ? 1
          : ["passed", "done", "integrated"].includes(st)
            ? 0
            : ["held", "failed", "needs_human"].includes(st)
              ? 2
              : st === "ready"
                ? 5
                : 4;
    // Diagnosis and synthesis nodes have no implementation criteria.
    const criteria = x.acceptanceCriteria ?? [];
    summary[j] = (paused ? statusLabel(stack[j]) : st) + " · " + (run?.latestText || criteria[0] || x.title);
    logs[j] = [
      {
        who: j,
        at: "—",
        text:
          (x.description || x.title) +
          (criteria.length ? "\nCriteria · " + criteria.join(" · ") : ""),
      },
    ];
  }
  for (const r of t.history) {
    const j = index(r.taskId);
    if (j < 0) continue;
    const badge = MicromanagerRenderer.activityBadge(r.kind);
    const failed = badge === "error";
    const at = new Date(r.at).toLocaleTimeString("en-GB"),
      text = (failed ? ui("Failed · ", "失敗 · ") : "") +
        (r.seat === "qc" ? "QC · " : "") + String(r.text || r.kind);
    logs[j].push({
      eventId: r.id,
      who: /user|steer|followUp/i.test(r.kind) ? -1 : j,
      at,
      text,
    });
    events.push([j, failed ? 2 : 0, failed ? "circle-x" : "activity", text, 0, j, at, badge !== "routine"]);
  }
  if (fresh) {
    coords = structuredClone(initial);
    try {
      const c = JSON.parse(localStorage.getItem(positionKey()));
      for (const [j] of slots)
        if (
          c?.[j]?.length === 2 &&
          Array.isArray(c[j]) &&
          c[j].every(Number.isFinite)
        )
          coords[j] = c[j];
    } catch {}
    $("pick").replaceChildren(
      localize(new Option("All agents", -1), "すべての担当"),
      ...jobs.map((_, j) => new Option(names[j], j)),
    );
    go(2, 0);
    return;
  }
  $("pending").innerHTML = icon("bell-dot") + pending(t).length;
  if (page === 0) rows();
  if (page === 3) review();
  feed(true);
  if (page !== 2) return;
  motion();
  for (const [j] of slots) {
    const el = $("cell" + j);
    const key = stepKey(active, specs[j].id);
    if (el.dataset.s !== String(stack[j])) {
      const marker = el.querySelector(".now").firstElementChild;
      marker.outerHTML = stack[j] === 1 ? '<i class="beacon"></i>' : icon(glyph[stack[j]], 13);
    }
    el.dataset.s = stack[j];
    el.querySelector(".status").outerHTML = status(stack[j]);
    updateComposer(el.querySelector("form"), key);
    $("summary" + j).textContent = summary[j];
    if (focusJob === j && overlay.open) {
      updateComposer($("focusCompose"), key);
      $("focusOp").textContent = summary[j];
      $("focusBar").querySelector(".status").outerHTML = status(stack[j]);
    }
    if (JSON.stringify(old[j]) === JSON.stringify(logs[j])) continue;
    for (const box of [
      $("mini" + j),
      focusJob === j && overlay.open ? $("focusLog") : null,
    ]) {
      if (!box) continue;
      const searching = box.id === "focusLog" && $("focusSearch").value.trim();
      const marked = searching ? box.querySelector(".marked") : null;
      const previousHit = marked && old[j][Array.from(box.children).indexOf(marked)];
      const end = !searching && pinned(box),
        top = box.scrollTop;
      box.innerHTML = logs[j]
        .map((m) => (box.id === "focusLog" ? message(m) : content(j, m)))
        .join("");
      box.scrollTop = end ? box.scrollHeight : top;
      if (searching) {
        if (previousHit) {
          const match = logs[j].findIndex((m) => m.eventId === previousHit.eventId);
          box.children[match]?.classList.add("marked");
        }
        findMessage(0, true);
      }
      if (!end) {
        if (box.id === "focusLog") $("focusMore").hidden = false;
        else {
          unseen[j]++;
          notifyMini(j);
        }
      }
    }
  }
}
// Keep unsent text in memory even when the host's opt-in storage is unavailable.
// Node positions can change. A message always belongs to one task ID.
const drafts = new Map(),
  composerPauses = new Map(),
  sending = new Set(),
  nextTurn = new Set(),
  planPanels = new Map();
const stepKey = (s, taskId) => "step/" + s.key + "/" + taskId;
const running = (s, taskId) => MicromanagerRenderer.messageTarget(s.data, taskId);
const messageLimit = 16000;
function updateComposer(form, key) {
  const input = form.querySelector("textarea");
  const busy = sending.has(key);
  const pause = composerPauses.get(key);
  input.readOnly = busy;
  form.querySelector("select").disabled = busy || !!pause;
  let hint = form.querySelector(".messageStatus");
  if (!hint) {
    hint = document.createElement("small");
    hint.id = "message-status-" + ++serial;
    hint.className = "messageStatus";
    hint.setAttribute("role", "status");
    input.setAttribute("aria-describedby", hint.id);
    form.prepend(hint);
  }
  const valid = lengthHint(input, hint, messageLimit);
  if (busy) hint.textContent = ui("Sending…", "送信中…");
  else if (pause && valid && input.value.trim()) hint.textContent =
    pause === "waiting" ? ui("Answer in Home", "Home で回答してください") :
    pause === "queued" ? ui("Wait for this step to resume", "工程が再開すると送信できます") :
    ui("This run is stopping", "停止処理中は送信できません");
  form.querySelector("button").disabled = busy || !!pause || !valid || !input.value.trim();
}
let homeKey,
  draftDays = 0,
  retentionVersion,
  retentionPhase = "idle",
  retentionIssue = "",
  draftError = "";
function draftStatus() {
  const all = Array.from(drafts.values());
  const error = draftError || retentionIssue || all.find((d) => d.error)?.error;
  const busy = retentionPhase !== "idle" || all.some((d) => d.pending || d.timer);
  const state = error
    ? "error"
    : busy
      ? "saving"
      : !draftDays
        ? "off"
        : all.some((d) => d.version)
          ? "saved"
          : "on";
  const ja = $("lang").value === "ja";
  $("drafts").dataset.state = state;
  $("draftState").textContent = {
    error: ja ? "未保存" : "Unsaved",
    off: ja ? "オフ" : "Off",
    on: ja ? "オン" : "On",
    saving: ja ? "保存中…" : "Saving…",
    saved: ja ? "保存済み" : "Saved",
  }[state];
  $("drafts").title = error || ui("Manage workspace drafts", "下書きを管理");
  if ($("focusDraft"))
    $("focusDraft").textContent =
      state === "off"
        ? ui("Active runs only", "実行中のみ")
        : ui("Drafts · ", "下書き · ") + $("draftState").textContent;
  $("home").classList.toggle("danger", !!error);
}
$("lang").addEventListener("change", draftStatus);
async function loadDrafts() {
  try {
    const data = await api("drafts.list");
    draftDays = data.days;
    retentionVersion = data.retentionVersion;
    for (const d of data.items) drafts.set(d.key, d);
  } catch (e) {
    draftError = ui("Drafts unavailable. Reopen Studio. ", "下書きを読み込めません。Studio を開き直してください。") + e.message;
  }
  draftStatus();
}
function editDraft(key, value, immediate = false) {
  const d = drafts.get(key) || { key, version: null };
  d.value = value;
  d.at = Date.now();
  drafts.set(key, d);
  // The dialog can close before the policy write returns. Do not autosave
  // later input under either the old or the unconfirmed new policy.
  if (retentionPhase === "submitting" || retentionIssue) {
    d.error = ui(
      "Kept in this tab. Check draft settings before saving.",
      "このタブだけに残っています。保存する前に設定を確認してください。",
    );
    if (!value && !d.version) drafts.delete(key);
    draftStatus();
    return;
  }
  if (!draftDays) {
    if (!value) drafts.delete(key);
    return;
  }
  clearTimeout(d.timer);
  if (immediate || !value) return flushDraft(d);
  d.timer = setTimeout(() => flushDraft(d), 240);
  draftStatus();
}
// Serialize writes per key so an older response cannot overwrite newer edits.
// A version conflict leaves this tab's copy available for manual recovery.
function flushDraft(d) {
  clearTimeout(d.timer);
  d.timer = null;
  if (d.pending) return d.pending;
  d.pending = (async () => {
    while (true) {
      const { key, version, value } = d;
      const result = await api("drafts.put", { key, version, value, retentionVersion }, true);
      d.version = result.version;
      d.error = "";
      delete d.conflict;
      if (value === d.value) {
        if (!value) drafts.delete(key);
        break;
      }
      clearTimeout(d.timer);
      d.timer = null;
    }
  })()
    .catch(async (e) => {
      d.error = e.message;
      if (/^Draft settings changed/.test(d.error)) retentionIssue = d.error;
      if (/^Draft changed or expired/.test(d.error)) await compareWithHost(d);
    })
    .finally(() => {
      d.pending = null;
      draftStatus();
    });
  draftStatus();
  return d.pending;
}
async function compareWithHost(d) {
  const version = d.version;
  const data = await api("drafts.list").catch(() => null);
  if (drafts.get(d.key) !== d || d.version !== version) return;
  if (data) d.conflict = data.items.find(row => row.key === d.key) ?? null;
  d.error = ui(
    "Draft changed. Compare both copies in Drafts before closing this tab.",
    "下書きが変更されました。閉じる前に「下書き」で両方の文を比較してください。",
  );
}
function flushDrafts() {
  return Promise.all(
    Array.from(drafts.values(), (d) => (d.timer ? flushDraft(d) : d.pending)),
  );
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) flushDrafts();
});
window.addEventListener("pagehide", flushDrafts);
// Native maxlength silently discards the tail of a paste, including constraints.
function lengthHint(input, counter, limit, always = false, criteria = false) {
  const n = input.value.length;
  const excess = MicromanagerRenderer.excess(input.value, limit);
  let label = excess ? ui("Shorten by " + excess, "あと" + excess + "文字削ってください") : "";
  if (criteria && !label) {
    const issue = MicromanagerRenderer.criteriaIssue(input.value);
    if (issue?.excess) label = ui(
      "Line " + issue.line + " · shorten by " + issue.excess,
      issue.line + "行目をあと" + issue.excess + "文字削ってください",
    );
    else if (issue?.duplicate) label = ui(
      "Line " + issue.line + " repeats a criterion", issue.line + "行目の合格条件が重複しています",
    );
    else if (issue) label = ui("Enter 2–6 checks on separate lines", "合格条件を1行ずつ、2～6件入力してください");
  }
  counter.textContent = (label ? label + " · " : "") + (always || excess ? n + "/" + limit : "");
  counter.toggleAttribute("data-warning", !!label);
  input.setAttribute("aria-invalid", String(!!label));
  return !label;
}
function watchLength(input, limit, criteria = false, required = false) {
  const warning = document.createElement("small");
  warning.id = "length-" + ++serial;
  warning.setAttribute("role", "status");
  input.after(warning);
  input.setAttribute("aria-describedby", warning.id);
  const validate = () => {
    if (!required || input.value.trim()) return lengthHint(input, warning, limit, false, criteria);
    input.setAttribute("aria-invalid", "true");
    warning.setAttribute("data-warning", "");
    warning.textContent = ui("Required. Enter a value.", "必須項目です。入力してください。");
    return false;
  };
  translatedNodes.set(warning, [validate]);
  warning.dataset.studioLabel = "";
  input.addEventListener("input", validate);
  validate();
  return validate;
}
// A project can prepare a manual review, send or reset its thread.
// Closing history or changing projects does not release a pending operation.
const pendingHome = new Map();
const launchLocked = () => [...pendingHome.values()].some(job => job.phase === "sending");
const startingChat = () => ui("Starting a new chat…", "新しい会話を開始しています…");
function requestLength() {
  const n = hubInput.value.length;
  const ja = $("lang").value === "ja";
  const counter = $("requestLength");
  const warning = n > 3000
    ? (ja ? `送信するにはあと${n - 3000}文字削ってください` : `Shorten by ${n - 3000} to send`)
    : n > 2000
      ? (ja ? "手動作成は2000文字まで" : "Manual tasks are limited to 2000 characters")
      : "";
  const phase = pendingHome.get(homeKey)?.phase;
  const busy = !!phase;
  let waiting = "";
  if (phase === "resetting") waiting = startingChat();
  else if (phase === "preparing") waiting = ui("Preparing manual review…", "手動作成の準備中…");
  else if (phase === "sending") waiting = ui("Waiting for Home…", "Home の回答待ち…");
  else if (launchLocked()) waiting = ui(
    "Launch settings locked during other requests", "他の依頼が完了するまで開始設定は変更できません",
  );
  const evidenceHint = evidenceAttachment && !waiting
    ? ui("Detach evidence to use Manual", "手動作成するには根拠の添付を外してください") : "";
  counter.textContent = [waiting, warning, evidenceHint, n + "/3000"].filter(Boolean).join(" · ");
  counter.toggleAttribute("data-warning", !!warning);
  hubInput.setAttribute("aria-invalid", String(n > 3000));
  $("hubForm").querySelector(".primary").disabled = busy || n > 3000;
  $("manual").disabled = busy || n > 2000 || !!attachment || !!evidenceAttachment;
  return n;
}
$("lang").addEventListener("change", requestLength);
hubInput.oninput = () => {
  requestLength();
  return editDraft(homeKey, hubInput.value ? { text: hubInput.value } : null);
};
// A completed preview binds just this tab's next matching request. A later
// index update or a concurrent edit cannot silently change the chosen notes.
const memoryPreviews = new Map();
// Memory editing stays outside chat, drafts and the activity feed.
{
  const dialog = $("memoryDialog"),
    panel = $("memoryPanel"),
    query = $("memoryQuery"),
    check = $("memoryCheck"),
    matches = $("memoryMatches"),
    input = $("memoryText"),
    pin = $("memoryPinned"),
    status = $("memoryStatus"),
    reload = $("memoryReload");
  let generation = 0;
  const label = () => {
    $("memoryLabel").textContent = $("lang").value === "ja" ? "記憶" : "Memory";
  };
  label();
  $("lang").addEventListener("change", label);
  $("memory").onclick = () => {
    if (!current || dialog.open) return;
    const project = current;
    const session = ++generation;
    dialog.dataset.project = project;
    dialog.lang = $("lang").value;
    const t = (en, ja) => dialog.lang === "ja" ? ja : en;
    const active = () => dialog.open && current === project && session === generation;
    $("memoryTitle").textContent = t("Project memory", "プロジェクトの記憶") + " · " + project;
    $("memoryClose").ariaLabel = t("Close memory", "記憶を閉じる");
    $("memoryHelp").textContent = t(
      "Studio sends pinned and relevant notes to the Pi Home provider. Unpinned notes lose half their weight every 30 days. After 90 days they stay listed here. Edit one to use it again.",
      "Pi の Home に、このプロジェクトの固定メモと依頼に関連するメモを送ります。未固定のメモは30日ごとに重みが半減し、90日後は一覧に残りますが、編集するまで送信を休止します。",
    );
    $("memoryPrivacy").textContent = t(
      "Studio stores notes in plain text in its private folder. Keep secrets out. Replies and handoffs may quote notes and persist after deletion. Antigravity does not retrieve notes directly.",
      "Studio の非公開フォルダに平文で保存します。機密情報は入力しないでください。返信や Planner への引き継ぎにメモの内容が含まれ、削除後も残る場合があります。Antigravity はメモを直接取得しません。",
    );
    reload.textContent = t("Reload", "再読み込み");
    $("memoryPreviewLabel").textContent = t("Preview locally without sending to Pi", "Pi に送らずにメモの選択を試す");
    query.ariaLabel = query.placeholder = t("Sample request", "依頼文の例");
    check.textContent = t("Preview", "確認");
    input.placeholder = t("A project convention or lesson to remember", "覚えておく開発方針や教訓");
    $("memorySave").textContent = t("Save", "保存");
    let data, editing, operation;
    let previewVersion = 0;
    const searchModes = {
      local: t(
        "Word matching and local semantic search (EmbeddingGemma 2 Q4, 256 dimensions).",
        "単語と意味で検索します（ローカルの EmbeddingGemma 2 Q4、256次元）。",
      ),
      disabled: t(
        "Word matching only. Semantic search is disabled in settings.",
        "設定で意味検索が無効なため、単語だけで検索します。",
      ),
      unavailable: t(
        "Local semantic search is temporarily unavailable. Using word matching.",
        "意味検索を一時的に利用できないため、単語だけで検索します。",
      ),
      keyword: t(
        "Word matching only. To enable local semantic search, run npm run memory:setup and restart Studio.",
        "単語だけで検索します。ローカルで意味検索を使うには npm run memory:setup を実行し、Studio を再起動してください。",
      ),
    };
    function clearMatches() {
      previewVersion++;
      matches.replaceChildren();
      const over = query.value.length > 3000;
      check.disabled = !query.value.trim() || over;
      query.setAttribute("aria-invalid", String(over));
      if (over) matches.textContent = t("Shorten to 3,000 characters to preview.", "3,000文字以内に短くすると確認できます。");
    }
    query.oninput = clearMatches;
    query.onkeydown = (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        if (!check.disabled) check.click();
      }
    };
    $("previewHome").textContent = t("Use Home draft", "Home の入力文を使用");
    $("previewHome").disabled = !hubInput.value.trim();
    $("previewHome").onclick = () => {
      query.value = hubInput.value;
      clearMatches();
      query.focus();
    };
    $("memoryPreviewForm").onsubmit = async (e) => {
      e.preventDefault();
      if (panel.disabled || check.disabled) return;
      const version = ++previewVersion;
      check.disabled = true;
      matches.textContent = t("Searching…", "検索中…");
      try {
        const { hints, search, memoryDigest } = await api("memory.preview", {
          project, text: query.value, revision: data.revision, bind: true,
        });
        if (!active() || version !== previewVersion) return;
        memoryPreviews.set(project, { text: query.value, memoryDigest });
        $("memorySearchMode").textContent = searchModes[search];
        matches.textContent = hints.length ? "" : t("No matching notes.", "該当するメモはありません。");
        if (hints.length) {
          const list = element(matches, "ol", "");
          for (const hint of hints)
            element(list, "li", (hint.pinned ? t("Pinned · ", "固定中 · ") : "") + hint.text);
        }
      } catch (error) {
        if (!active() || version !== previewVersion) return;
        matches.textContent = t("Preview failed. ", "確認できませんでした。") + error.message;
        reload.hidden = false;
      } finally {
        if (active() && version === previewVersion) check.disabled = false;
      }
    };
    function discard() {
      if (operation === "save" || operation === "forget")
        return confirm(t(
          "The update is still in progress. Closing won't cancel it. If it fails your edits will be lost. Close anyway?",
          "更新中です。閉じても更新は続き、失敗した場合は入力内容が失われます。閉じますか？",
        ));
      return !data || (input.value === (editing?.text ?? "") && pin.checked === !!editing?.pinned) ||
        confirm(t("Discard unsaved changes?", "未保存の変更を破棄しますか？"));
    }
    const update = () => {
      const valid = lengthHint(input, $("memoryCount"), 360, true);
      $("memorySave").disabled = !valid || !input.value.trim();
    };
    function edit(note) {
      clearMatches();
      editing = note;
      const count = data.items.filter((item) => item.pinned).length;
      $("memoryPrompt").textContent = note?.id ? t("Edit note", "メモを編集") :
        note ? t("Review the QC lesson before saving", "QC の教訓を確認して保存") :
        t("New note", "メモを追加");
      $("memorySource").hidden = !note?.source;
      $("memorySource").textContent = note?.source ?? "";
      $("memoryPinLabel").textContent = t("Always include", "常に送信") + " (" + count + "/4)";
      $("memoryCancel").hidden = !note;
      input.value = note?.text ?? "";
      pin.checked = !!note?.pinned;
      pin.disabled = !pin.checked && count >= 4;
      update();
      if (note) input.focus();
    }
    function render() {
      $("memorySearchMode").textContent = searchModes[data.search];
      const list = $("memoryList"), suggestions = $("memorySuggestions");
      list.replaceChildren();
      suggestions.replaceChildren();
      if (data.suggestions.length) {
        element(suggestions, "h2", t("Recent QC failures", "最近の QC 不合格"));
        element(suggestions, "p", t("Review and save to add a lesson.", "内容を確認し、教訓として残すものだけ保存してください。"), "muted");
      }
      element(list, "h2", t("Saved notes", "保存したメモ") + " · " + data.items.length + "/128");
      for (const note of [...data.suggestions, ...data.items]) {
        const saved = !!note.id;
        const row = element(saved ? list : suggestions, "article", "");
        element(row, "p", note.text);
        if (note.source) element(row, "p", note.source, "muted");
        const actions = element(row, "div", "", "actions");
        if (saved) {
          const date = new Date(note.updatedAt);
          const state = note.pinned ? t("Pinned", "固定中") :
            Date.now() - date >= 90 * 86400000 ? t("Inactive", "休止中") : "";
          element(actions, "span", [state, date.toLocaleDateString(dialog.lang)].filter(Boolean).join(" · "), "grow muted");
        }
        action(actions, saved ? t("Edit", "編集") : t("Review", "確認"), () => {
          if (discard()) edit(note);
        }).className = saved ? "memoryEdit" : "memoryReview";
        if (saved) action(actions, t("Delete", "削除"), () => {
          if (discard() && confirm(t("Delete this note from project memory?", "このメモをプロジェクトの記憶から削除しますか？")))
            return request("forget", { id: note.id });
        }).className = "memoryForget";
      }
    }
    async function request(op, fields) {
      if (!active() || operation) return;
      operation = op;
      query.value = "";
      clearMatches();
      panel.disabled = true;
      reload.hidden = true;
      status.className = "muted grow";
      status.textContent = op === "list" ? t("Loading…", "読み込み中…") : t("Updating…", "更新中…");
      dialog.scrollTop = 0;
      try {
        const result = await api("memory." + op, op === "list" ? { project } :
          { project, revision: data.revision, ...fields });
        if (!active()) return;
        data = result;
        edit();
        render();
        panel.hidden = false;
        status.className = "ok grow";
        status.textContent = op === "list" ? "" :
          op === "forget" ? t("Note deleted.", "削除しました。") : t("Note saved.", "保存しました。");
      } catch (error) {
        if (!active()) return;
        status.className = "err grow";
        status.textContent = t("Could not update memory. ", "記憶を更新できませんでした。") + error.message;
        reload.hidden = false;
      } finally {
        operation = undefined;
        if (active()) panel.disabled = false;
      }
    }
    input.oninput = () => { clearMatches(); update(); };
    pin.onchange = clearMatches;
    reload.onclick = () => { if (discard()) void request("list"); };
    $("memoryCancel").textContent = t("Cancel", "キャンセル");
    $("memoryCancel").onclick = () => { if (discard()) edit(); };
    $("memoryForm").onsubmit = (e) => {
      e.preventDefault();
      if (!panel.disabled && !$("memorySave").disabled)
        void request("save", {
          id: editing?.id,
          runId: editing?.id ? undefined : editing?.runId,
          text: input.value.trim(),
          pinned: pin.checked,
        });
    };
    $("memoryClose").onclick = () => { if (discard()) dialog.close(); };
    dialog.oncancel = (e) => { if (!discard()) e.preventDefault(); };
    dialog.onclose = () => {
      if (dialog.open) return;
      data = editing = undefined;
      query.value = "";
      clearMatches();
      $("memoryForm").reset();
      $("memorySource").textContent = status.textContent = "";
      $("memorySuggestions").replaceChildren();
      $("memoryList").replaceChildren();
      panel.hidden = true;
      dialog.dataset.project = "";
    };
    panel.hidden = true;
    $("memoryPreview").open = false;
    dialog.showModal();
    void request("list");
  };
}
// A persisted revision is a single intent. Wait for the latest edit instead
// of accidentally associating this submission with an earlier saved revision.
async function savedRevision(key) {
  if (retentionPhase === "submitting")
    throw Error(ui("Wait for draft settings to finish.", "下書きの保存設定を変更中です。"));
  if (!draftDays) return;
  const draft = drafts.get(key);
  if (!draft) return;
  if (draft.timer || draft.pending) await flushDraft(draft);
  if (draft.error) throw Error(draft.error);
  return draft.version || undefined;
}
function forgetSubmitted(key) {
  drafts.delete(key);
  if (key === homeKey) {
    hubInput.value = "";
    requestLength();
    clearEvidence();
  }
  draftStatus();
}
// An async read may update the inspector only for the most recent action
// in the same visit, while its exact row and edit still exist.
let draftRead = 0;
async function readDraft(row, d, read, apply) {
  const visit = draftVisit, ticket = ++draftRead;
  const { key, value, version } = d;
  const currentRead = () => $("draftDialog").open && row.isConnected &&
    visit === draftVisit && ticket === draftRead && drafts.get(key) === d &&
    d.value === value && d.version === version && !d.pending;
  const status = element(row, "p", "", "muted");
  status.setAttribute("role", "status");
  status.textContent = ui("Checking…", "確認中…");
  try {
    const result = await read();
    if (currentRead()) apply(result);
  } catch (error) {
    if (currentRead()) throw error;
  } finally {
    status.remove();
  }
}
// Install a reviewed host copy without triggering autosave. A plan must
// rebuild its review against the current destinations and model choices.
function reflectDraft(key, value) {
  if (key === homeKey) {
    hubInput.value = value?.text ?? "";
    detachImage();
    clearEvidence();
    requestLength();
  } else if (key.startsWith("plan/")) {
    planPanels.get(key)?.remove();
    planPanels.delete(key);
  } else if (key.startsWith("step/")) {
    if (value?.next) nextTurn.add(key);
    else nextTurn.delete(key);
    if (!active) return;
    const j = specs.findIndex((t) => stepKey(active, t.id) === key);
    const restore = form => {
      if (!form) return;
      form.querySelector("textarea").value = value?.text ?? "";
      form.querySelector("select").selectedIndex = value?.next ? 1 : 0;
      updateComposer(form, key);
    };
    if (j < 0) return;
    restore($("cell" + j)?.querySelector("form"));
    if (overlay.open && focusJob === j) restore($("focusCompose"));
  }
}
function compareDraft(row, d) {
  const value = d.value;
  const saved = d.conflict;
  const display = (text, copy) => {
    if (copy && d.key.startsWith("step/")) {
      const timing = copy.next ? ui("Next", "次のターン") : ui("Now", "今伝える");
      text += " · " + timing + " · " + (copy.runId ?? ui("No run", "実行前")) +
        ui(" · Revision ", " · 版 ") + copy.revision;
    }
    const label = element(row, "label", text);
    const area = element(label, "textarea", "");
    area.readOnly = true;
    area.rows = 3;
    area.value = copy?.text ?? (copy ? JSON.stringify(copy, null, 2) : "");
    area.onclick = () => area.select();
    return area;
  };
  const local = display(ui("This tab", "このタブ"), value);
  if (saved) display(ui("Saved on host", "保存済み"), saved.value);
  else element(row, "p", ui("There is no saved copy.", "保存済みの文はありません。"));
  const buttons = element(row, "div", "", "actions");
  action(buttons, ui("Copy this tab", "このタブの内容をコピー"), async () => {
    local.focus();
    local.select();
    try {
      await navigator.clipboard.writeText(local.value);
      element(row, "p", ui("Copied.", "コピーしました。"));
    } catch {
      element(row, "p", ui("Copy the selected text now.", "選択中の文をコピーしてください。"));
    }
  });
  action(buttons, saved ? ui("Use saved copy", "保存済みの文を使用") :
    ui("Discard local copy", "このタブの内容を破棄"), () => {
    if (!confirm(saved
      ? ui("Replace this tab’s draft with the saved copy?", "このタブの下書きを保存済みの内容で置き換えますか？")
      : ui("Discard this tab’s draft? No saved copy remains.", "保存済みの下書きはありません。このタブの内容を破棄しますか？"))) return;
    return readDraft(row, d, () => api("drafts.list"), host => {
      const latest = host.items.find((item) => item.key === d.key);
      if (d.conflict !== saved) return renderDrafts();
      if (host.retentionVersion !== retentionVersion) {
        retentionIssue = ui("Draft settings changed. Review current settings.",
          "下書きの保存設定が変わりました。現在の設定を確認してください。");
        draftStatus();
        return renderDrafts();
      }
      if (latest?.version !== saved?.version) {
        d.conflict = latest ?? null;
        return renderDrafts();
      }
      if (latest) drafts.set(d.key, latest);
      else drafts.delete(d.key);
      reflectDraft(d.key, latest?.value);
      draftStatus();
      renderDrafts();
    });
  });
  if (value) action(buttons, ui("Save this version", "このタブの内容で保存"), async () => {
    if (!confirm(ui("Save this copy instead of the host version?", "このタブの内容で保存済みの文を置き換えますか？"))) return;
    if (d.value !== value || d.conflict !== saved) return renderDrafts();
    d.version = saved?.version ?? null;
    await flushDraft(d);
    renderDrafts();
  });
}
// Only adopt a changed storage policy after an explicit review. Preserve
// local edits and compare them with the current host revisions individually.
async function reviewRetention() {
  if (retentionPhase !== "idle") return;
  retentionPhase = "checking";
  const dialog = $("draftDialog");
  const view = draftVisit;
  renderDrafts();
  try {
    await flushDrafts();
    const data = await api("drafts.list");
    if (!dialog.open || view !== draftVisit) return;
    const { days, items } = data;
    if (!confirm(ui(
      `Use the host settings in this tab? Draft retention: ${days ? days + " day(s)" : "off"}. Saved copies: ${items.length}. Conflicting edits stay in this tab. No edits will be sent now.`,
      `このタブに現在の保存設定を反映しますか？ 保存期間は${days ? days + " 日" : "オフ"}、保存済みの下書きは ${items.length} 件です。編集中の内容は残り、今は保存しません。`,
    ))) return;
    draftDays = days;
    retentionVersion = data.retentionVersion;
    retentionIssue = "";
    const saved = new Map(items.map(d => [d.key, d]));
    for (const [key, d] of drafts) {
      const host = saved.get(key);
      saved.delete(key);
      if (!days) {
        d.version = null;
        d.error = "";
        delete d.conflict;
      } else if (d.error || d.version !== host?.version) {
        d.conflict = host ?? null;
        d.error = ui("Compare copies before saving.", "保存する前に内容を比較してください。");
      }
    }
    for (const [key, d] of saved) {
      drafts.set(key, d);
      if (key === homeKey && !hubInput.value) {
        hubInput.value = d.value.text;
        requestLength();
      }
    }
  } catch (err) {
    retentionIssue = err.message;
  } finally {
    retentionPhase = "idle";
    draftStatus();
    renderDrafts();
  }
}
function renderDrafts() {
  const list = $("draftList");
  list.replaceChildren();
  $("draftDays").value = String(draftDays);
  $("draftDays").disabled = !!draftError || retentionPhase !== "idle";
  if (retentionPhase !== "idle") {
    const progress = element(list, "p", ui("Checking draft settings…", "保存設定を確認中…"));
    progress.setAttribute("role", "status");
    return;
  }
  if (retentionIssue) {
    const warning = element(list, "div", "", "danger");
    warning.setAttribute("role", "alert");
    element(warning, "p", retentionIssue);
    action(warning, ui("Review current settings", "現在の保存設定を確認"), reviewRetention);
  }
  if (draftError) return element(list, "p", draftError, "danger");
  if (!draftDays) return;
  for (const d of Array.from(drafts.values()).sort((a, b) => b.at - a.at)) {
    if (!d.version && !d.error) continue;
    const { key, value } = d;
    const [kind, id] = key.split("/");
    const plan = kind === "plan";
    const label = plan
      ? ui("Plan", "計画")
      : kind === "home"
        ? "Home · " + (id || ui("All projects", "すべての案件"))
        : key.slice(5).replaceAll("/", " · ");
    const row = packet(list, label, new Date(d.at).toLocaleString(ui("en-US", "ja-JP")));
    if (value)
      element(
        row,
        "p",
        plan
          ? value.tasks.map((t) => t.project + " · " + t.goal).join("\n")
          : value.text,
      );
    if (d.error) element(row, "p", d.error, "danger");
    if (d.error && "conflict" in d) {
      compareDraft(row, d);
      continue;
    }
    const buttons = element(row, "div", "", "actions");
    if (plan && value)
      action(buttons, "Review plan", () => readDraft(row, d, refresh, () => {
        const target = value.project ?? value.tasks[0].project;
        if (target !== current && snapshot.projects.some((p) => p.id === target)) {
          clearEvidence();
          current = target;
          choices();
        }
        $("draftDialog").close();
        showHome();
        if (!planPanels.has(key))
          preview(
            {
              ...value,
              message:
                ui("Restored plan · review current targets, models and checks before starting.", "計画を復元しました。開始前に現在の対象、モデル、チェック項目を確認してください。"),
            },
            true,
            id,
            current,
          );
        const panel = planPanels.get(key);
        panel.querySelector("input")?.focus({ preventScroll: true });
        panel.scrollIntoView({ block: "start" });
      }));
    if (d.error)
      action(buttons, "Retry save", async () => {
        await flushDraft(d);
        renderDrafts();
      });
    action(buttons, "Delete", async () => {
      if (!confirm(ui(
        "Delete this draft and clear its editor? This cannot be undone.",
        "この下書きを削除して入力欄も空にしますか？ 元には戻せません。",
      ))) return;
      const prior = d.value;
      await editDraft(key, null, true);
      // The dialog may have closed and the owner resumed editing this draft.
      if (d.value !== null) return renderDrafts();
      if (d.error) d.value = prior;
      else if (!drafts.has(key)) reflectDraft(key);
      renderDrafts();
    });
  }
  if (!list.childNodes.length)
    element(list, "p", ui("No saved drafts yet.", "保存済みの下書きはありません。"), "muted");
}
let draftVisit = 0;
$("drafts").onclick = async () => {
  const view = ++draftVisit;
  await flushDrafts();
  if (view !== draftVisit || $("draftDialog").open) return;
  renderDrafts();
  $("draftDialog").showModal();
};
$("draftClose").onclick = () => $("draftDialog").close();
$("draftDays").onchange = async (e) => {
  const days = Number(e.target.value);
  const enabling = days && !draftDays;
  if (enabling && drafts.size && !confirm(
    $("lang").value === "ja"
      ? `このワークスペースにある入力済みの依頼、メッセージ、未開始の計画もこの端末に平文で ${days} 日間保存しますか？ キャンセルすると保存はオフのままです。`
      : `Save existing requests, messages and unstarted plans in this workspace as plain text on this host for ${days === 1 ? "1 day" : days + " days"}? Cancel to keep draft saving off.`,
  )) {
    e.target.value = "0";
    return;
  }
  if (retentionPhase !== "idle" || days === draftDays) return;
  retentionPhase = "checking";
  e.target.disabled = true;
  const dialog = $("draftDialog");
  const view = draftVisit;
  draftStatus();
  renderDrafts();
  try {
    await flushDrafts();
    if (!dialog.open || view !== draftVisit) return;
    const reviewed = [...drafts.values()].map(d =>
      "conflict" in d ? d.conflict?.version : d.version,
    ).filter(Boolean);
    if (days < draftDays && reviewed.length && !confirm(ui(
      days
        ? `Shorten retention to ${days} day(s)? Older drafts will be deleted immediately and cannot be recovered.`
        : `Turn off draft saving and permanently delete all ${reviewed.length} saved drafts? Text in this tab stays until you leave.`,
      days
        ? `保存期間を ${days} 日に短縮しますか？ 期限を過ぎた下書きはすぐに削除され、元に戻せません。`
        : `保存をオフにして下書き ${reviewed.length} 件をすべて削除しますか？ このタブの入力内容は閉じるまで残ります。`,
    ))) return;
    retentionPhase = "submitting";
    const data = await api("drafts.settings", { days, retentionVersion, reviewed });
    draftDays = data.days;
    retentionVersion = data.retentionVersion;
    retentionIssue = "";
    if (enabling) {
      retentionPhase = "saving";
      // A preview created before opt-in needs the revision acknowledged
      // for its exact source, not the Home text after subsequent editing.
      const pending = [...drafts.values()].filter(d => !d.error);
      await Promise.all(pending.filter((d) => !d.original).map(flushDraft));
      await Promise.all(pending.filter((d) => d.original).map((d) => {
        const source = drafts.get(d.original.key);
        if (!d.value || drafts.get(d.key) !== d) return;
        if (source?.version && source.value === d.original.value) {
          d.original.version = source.version;
          d.value.sourceVersion = source.version;
        }
        return flushDraft(d);
      }));
      return;
    }
    for (const d of drafts.values()) {
      if (!days || (reviewed.includes(d.version) &&
          !data.items.some(item => item.version === d.version))) {
        d.version = null;
        d.error = "";
        delete d.conflict;
      }
    }
  } catch (err) {
    retentionIssue = retentionPhase === "submitting" && !err.status
      ? ui("Could not confirm draft settings. Review them before continuing.",
           "保存設定の変更を確認できませんでした。現在の設定を確認してください。")
      : err.message;
  } finally {
    retentionPhase = "idle";
    draftStatus();
    renderDrafts();
    if (dialog.open && view === draftVisit && document.activeElement === document.body)
      $("draftDays").focus();
  }
};

const homeProfile = () => snapshot.profiles[current] ?? snapshot.defaultProfile;
const historyButton = $("homeHistory"), chatDialog = $("chatDialog");
function historyStatus() {
  if (!snapshot) return;
  const { chat, routing } = homeProfile();
  historyButton.hidden = !chat || chat === "page";
  historyButton.textContent = chat === "saved"
    ? ui("Using chat history", "会話履歴を引き継ぎ中")
    : ui("Chat history", "会話履歴");
  if (chatDialog.open && (current !== chatDialog.dataset.project || routing !== chatDialog.dataset.route))
    chatDialog.close();
}
$("lang").addEventListener("change", historyStatus);
let historyVisit = 0;
historyButton.onclick = async () => {
  const visit = ++historyVisit;
  const project = current, key = homeKey;
  const { routing, home } = homeProfile();
  const showing = () => chatDialog.open && chatDialog.dataset.project === project &&
    chatDialog.dataset.route === routing;
  const same = () => visit === historyVisit && showing();
  let changing = false;
  chatDialog.dataset.project = project;
  chatDialog.dataset.route = routing;
  $("chatTitle").textContent = [ui("Recent conversation", "最近の会話"), project || ui("All projects", "全案件"), home.model].join(" · ");
  $("chatHelp").textContent = ui(
    "Home saves this chat on the host even with drafts off. Pi may resend previous turns to this model. Up to 12 recent messages are shown. Starting a new chat keeps old records, existing workflows and project notes.",
    "下書きがオフでも会話はホストに保存されます。Pi は以前の会話をこのモデルに再送することがあります。直近のメッセージを最大12件表示します。新しい会話を始めても過去の記録、進行中の作業、案件のメモは残ります。",
  );
  const entries = $("chatTurns"), fresh = $("chatNew"), error = $("chatError");
  entries.replaceChildren();
  error.textContent = ui("Loading…", "読み込み中…");
  fresh.textContent = ui("Start a new chat", "新しい会話を始める");
  fresh.disabled = hubInput.readOnly;
  fresh.onclick = async () => {
    if (!same() || pendingHome.has(key) ||
        !confirm(ui("Start a new chat without previous turns?", "以前の会話を引き継がず、新しく始めますか？"))) return;
    changing = true;
    pendingHome.set(key, { phase: "resetting", routing });
    updateHomeAvailability();
    error.textContent = startingChat();
    try {
      const result = await api("home.new", { project, routing, confirm: true });
      if (!result?.routing || result.routing === routing)
        throw Error(ui("New chat unconfirmed. Check history.", "新しい会話の開始を確認できません。履歴をご確認ください。"));
      await acceptNewChat(result);
    } catch (e) {
      if (showing()) error.textContent = e.message;
      else hubMessage(ui("New chat unconfirmed. ", "新しい会話の開始を確認できません。") + e.message,
        false, false, project, routing).setAttribute("role", "status");
    } finally {
      pendingHome.delete(key);
      updateHomeAvailability();
    }
  };
  async function acceptNewChat(result) {
    if (conversations.get(key)?.routing === routing) conversations.delete(key);
    // Wait for any earlier read to drain. On read failure, retire the old
    // transcript using the thread identity acknowledged by the host.
    try {
      await refresh();
    } catch {
      const profile = snapshot.profiles[project] ?? snapshot.defaultProfile;
      if (profile.routing === routing) {
        profile.routing = result.routing;
        profile.chat = "new";
        previous = "";
        if (project === current) choices();
      }
      hubMessage(ui(
        "New chat started. Could not refresh the overview. You can continue here.",
        "新しい会話を開始しました。概況の更新に失敗しましたが、このまま続けられます。",
      ), false, false, project, result.routing).setAttribute("role", "status");
    }
    if (showing()) chatDialog.close();
  }
  $("chatClose").ariaLabel = ui("Close history", "会話履歴を閉じる");
  $("chatClose").onclick = () => chatDialog.close();
  chatDialog.onclose = () => { if (!chatDialog.open) entries.replaceChildren(); };
  chatDialog.showModal();
  const job = pendingHome.get(key);
  if (job?.phase === "resetting" && job.routing === routing) {
    error.textContent = startingChat();
    return;
  }
  try {
    const { turns } = await api("home.history", { project, routing });
    if (!same() || changing) return;
    error.textContent = turns.length ? "" : ui("No recent messages.", "最近のメッセージはありません。");
    for (const turn of turns) {
      const item = element(entries, "article", "");
      element(item, "b", turn.role === "user" ? ui("You", "あなた") : "Home");
      element(item, "p", turn.text);
    }
  } catch (e) {
    if (same() && !changing) error.textContent = e.message;
  }
};
const overviewToggle = $("homeOverview"), homeDisplay = $("homeDisplay");
function showOverview(show) {
  overviewToggle.setAttribute("aria-expanded", String(show));
  homeDisplay.replaceChildren();
  if (!show) return;
  homeDisplay.append(MicromanagerRenderer.renderOverview(rendererHost(current)));
  appendToChat(homeDisplay);
}
overviewToggle.onclick = () => showOverview(!homeDisplay.childElementCount);
function showHomeModel() {
  historyStatus();
  if (evidenceAttachment && evidenceAttachment.route !== composerRoute()) {
    const { project, attempted } = evidenceAttachment;
    clearEvidence();
    if (current === project && !attempted)
      hubMessage(ui(
        "The conversation or model changed. Evidence detached. Review it again to share.",
        "会話またはモデルが変わったため、根拠の添付を外しました。送信するにはもう一度確認してください。",
      ), false, false, current, homeProfile().routing).setAttribute("role", "status");
  }
  if (previewTray.childElementCount && previewRoute !== composerRoute()) {
    previewTray.replaceChildren();
    detachImage();
  }
  const { home, models } = homeProfile();
  $("model").textContent =
    home?.label ?? home?.model ?? snapshot.homePlanner ?? models.planner.model;
}
function updateEditLabel() {
  const button = $("manageDag");
  button.textContent = button.disabled ? ui("No DAG", "DAGなし") : ui("Edit DAG", "DAGを編集");
  button.ariaLabel = button.disabled
    ? ui("No DAG in the selected project", "選択中の案件には作業計画がありません")
    : ui("Manage DAG", "DAGを編集");
}
function choices() {
  showHomeModel();
  hubChat.querySelectorAll(":scope > .msg[data-project]").forEach(showConversation);
  const key = "home/" + current;
  if (homeKey !== key) {
    homeKey = key;
    hubInput.value = drafts.get(key)?.value?.text || "";
    updateHomeAvailability();
    if (homeDisplay.childElementCount) showOverview(true);
  }
  $("project").replaceChildren(
    ...snapshot.projects.map((p) => new Option(p.id, p.id)),
  );
  $("project").value = current;
  $("hubContext").textContent = current || ui("All projects", "すべての案件");
  const list = MicromanagerRenderer.availableWorkflows(scopes, snapshot.projects, current);
  $("task").replaceChildren(
    ...list.map((s) => new Option(s.title + " · " + s.code, s.code)),
  );
  $("task").disabled = !list.length;
  $("backDAG").disabled = !list.length;
  $("memory").hidden = !current;
  if ($("memoryDialog").open && $("memoryDialog").dataset.project !== current)
    $("memoryDialog").close();
  $("manageDag").disabled = !list.length;
  updateEditLabel();
  if (list.includes(active)) $("task").value = active.code;
}
function openScope(s) {
  if (!s) return;
  if (active) {
    saveScroll();
    Object.assign(active, { anchors, unseen, grid });
  }
  active = s;
  if (current !== s.project) clearEvidence();
  current = s.project;
  choices();
  drawn = [];
  big = -1;
  actor = -1;
  grid = s.grid || false;
  anchors = s.anchors || [];
  unseen = s.unseen || Array(8).fill(0);
  document.body.classList.remove("home");
  syncGraph(true);
  showHome(false);
  if (s.data.runs.some((r) => r.sessionId)) void poll();
}
// Coalesce notifications during a read into one trailing read. Each caller
// waits for its own snapshot, even if updates keep arriving faster than reads.
function refresh() {
  if (!refreshing) return readOverview();
  return (queued ??= refreshing.then(readOverview, readOverview));
}
function readOverview() {
  queued = null;
  const activity = active && !activeHome() ? target(active) : null;
  refreshing = api("overview", { activity })
    .then(applyOverview)
    .finally(() => {
      if (!queued) refreshing = null;
    });
  return refreshing;
}
function applyOverview(data) {
  const key = JSON.stringify(data);
  snapshotAt = Date.now();
  if (key === previous) return;
  snapshot = data;
  overviewToggle.disabled = false;
  current = current || data.projects[0]?.id || "";
  for (const p of data.projects)
    for (const t of p.tasks) {
      const { id: code, title } = t.workflow.definition,
        k = p.id + "/" + code;
      const s = scopes.get(k) || { key: k, project: p.id, code, title };
      s.data = t;
      if (s.scheduling?.phase === "stale" && t.generation !== s.scheduling.generation)
        delete s.scheduling;
      scopes.set(k, s);
    }
  choices();
  window.renderHomeUpdates?.();
  renderInbox();
  if (active && !activeHome()) syncGraph(false);
  previous = key;
}
function canToggle(v) {
  return !v.starting && typeof v.enabled === "boolean" && Number.isSafeInteger(v.generation);
}
function scheduleVerb(enabled) {
  if ($("lang").value === "ja")
    return enabled ? "新しい作業の開始を一時停止" : "新しい作業の開始を再開";
  return enabled ? "Pause scheduling" : "Resume scheduling";
}
function confirmScheduling(s, { enabled }) {
  if ($("lang").value === "ja") {
    const warning = enabled
      ? "実行中の作業は続きます。"
      : "開始できる工程で有料モデルが使われる可能性があります。保留中の工程は保留のままです。";
    return confirm(s.key + " の" + scheduleVerb(enabled) + "しますか？ " + warning);
  }
  const warning = enabled
    ? "Running agents will continue."
    : "Eligible steps may use paid models. Held steps stay on hold.";
  return confirm(scheduleVerb(enabled) + " for " + s.key + "? " + warning);
}
async function changeScheduling(s, { enabled, generation }) {
  // The toolbar and inspector share one operation per workflow. An old
  // overview must not invite another click after the host accepted the first.
  if (s.scheduling) return;
  const change = { phase: "submitting", wasEnabled: enabled, generation };
  const update = () => { if (active === s && !activeHome()) motion(); };
  s.scheduling = change;
  update();
  try {
    await api(enabled ? "auto.pause" : "auto.start", {
      ...target(s),
      expectedGeneration: generation,
    });
    change.phase = "refreshing";
    update();
    try {
      await refresh();
    } catch {
      if (s.data.generation === generation) change.phase = "stale";
    }
  } finally {
    if (change.phase !== "stale") delete s.scheduling;
    update();
  }
}
async function toggleRun() {
  const s = active, observed = s.data;
  if (observed.declinedStep || !canToggle(observed) || !confirmScheduling(s, observed)) return;
  try {
    await changeScheduling(s, observed);
  } catch (e) {
    show("Scheduling", e.message);
    void refresh().catch(() => {});
  }
}
async function sendNode(j, input, timing) {
  const text = input.value;
  if (!text.trim() || input.readOnly || text.length > messageLimit) return;
  const s = active,
    taskId = specs[j].id,
    key = stepKey(s, taskId),
    prior = drafts.get(key)?.value,
    run = running(s, taskId);
  // Enter and requestSubmit() can bypass a disabled submit button.
  if (composerPauses.has(key)) return;
  if (!run)
    return show(
      "No active session",
      "Send when this agent is running. Your draft is retained.",
    );
  if (
    prior &&
    (prior.revision !== s.data.workflow.revision ||
      prior.runId !== run.runId) &&
    !confirm(
      "The workflow or run changed since this draft was written. Send to the current agent for " +
        s.key +
        " · " +
        taskId +
        "?",
    )
  )
    return;
  // A graph rebuild can replace the form before the command is acknowledged.
  const currentIndex = () =>
    active === s ? specs.findIndex((spec) => spec.id === taskId) : -1;
  const update = () => {
    const index = currentIndex();
    const form = $("cell" + index)?.querySelector("form");
    if (form) updateComposer(form, key);
    if (index >= 0 && overlay.open && focusJob === index)
      updateComposer($("focusCompose"), key);
  };
  // Each edit creates a new object, even if the text is subsequently
  // restored. Unchanged retries share an identity, including across tabs
  // when draft retention is on. Capture the delivery mode before awaiting.
  const action = timing.selectedIndex ? "followUp" : "steer";
  const revision = s.data.workflow.revision;
  const destination = s.key + " · " + taskId + " · " + run.runId + "\n";
  const unconfirmed = ui(
    "Check the conversation before sending again. The message may have arrived.",
    "メッセージが届いている可能性があります。再送する前に会話を確認してください。",
  );
  sending.add(key);
  update();
  try {
    let draftVersion;
    try {
      draftVersion = await savedRevision(key);
    } catch (error) {
      return show(ui("Check drafts", "下書きを確認してください"), destination + error.message);
    }
    const latest = running(s, taskId);
    if (!prior || drafts.get(key)?.value !== prior || prior.text !== text ||
        s.data.workflow.revision !== revision || latest?.runId !== run.runId ||
        latest.sessionId !== run.sessionId || composerPauses.has(key)) {
      return show(ui("Message not sent", "送信していません"), destination + ui(
        "The draft or run changed. Review the current step before sending.",
        "下書きか実行状況が変わりました。現在の工程を確認してから送信してください。",
      ));
    }
    // Opting into storage after an uncertain send must not change its ID.
    const requestId = prior.deliveryId ??= draftVersion ?? crypto.randomUUID();
    const receipt = await api("agents.command", {
      ...target(s),
      taskId,
      runId: run.runId,
      sessionId: run.sessionId,
      requestId,
      draftVersion,
      action,
      text,
    });
    const outcome = MicromanagerRenderer.commandOutcome(requestId, receipt);
    if (outcome === "failed" && receipt.reason === "draft_changed") {
      const d = drafts.get(key);
      if (d?.value === prior) {
        await compareWithHost(d);
        draftStatus();
        if ($("draftDialog").open) renderDrafts();
      }
      return show(ui("Message not sent", "送信していません"), destination + ui(
        "The saved draft changed or expired. Compare copies in Drafts before sending.",
        "下書きが変更されたか、保存期限が切れました。「下書き」で内容を確認してください。",
      ));
    }
    if (outcome === "failed")
      return show(ui("Message failed", "送信失敗"), destination +
        (receipt.message || ui("The agent declined the message. Your draft is retained.", "送信できませんでした。下書きは残っています。")));
    if (outcome !== "accepted")
      return show(ui("Delivery unconfirmed", "送信結果が不明です"), destination + unconfirmed);
    if (drafts.get(key)?.value === prior) {
      await editDraft(key, null);
      const index = currentIndex();
      if (index >= 0 && !drafts.get(key)?.value) {
        const source = $("cell" + index)?.querySelector("textarea");
        if (source) {
          source.value = "";
          source.oninput();
        }
        if (overlay.open && focusJob === index) {
          $("focusInput").value = "";
          $("focusInput").oninput();
        }
      }
    }
    await refresh().catch(() => show(
      ui("Message accepted", "送信を受け付けました"),
      destination + ui("Could not refresh the conversation. Do not resend.", "会話の更新に失敗しました。再送は不要です。"),
    ));
  } catch (e) {
    show(ui("Delivery unconfirmed", "送信結果が不明です"), destination + unconfirmed + "\n" + e.message);
  } finally {
    sending.delete(key);
    update();
  }
}
document.addEventListener("click", (e) => {
  const cmd = e.target.closest("[data-action]")?.dataset.action;
  if (!cmd) return;
  const m = /^([a-zA-Z]+)\((selected|true|false|[-.0-9]*)\)$/.exec(cmd);
  if (!m) return;
  const actions = {
    inspect,
    detail,
    eventDetail,
    fitGraph,
    focusNode,
    follow,
    full,
    go,
    hideSide,
    layout,
    openChat,
    toggleRun,
    readable,
    resetLayout,
    closeDialog: () => dlg.close(),
    toggleSide,
    zoomBy,
  };
  if (Object.hasOwn(actions, m[1]))
    actions[m[1]](
      m[2] === "selected"
        ? selected
        : m[2] === "true"
          ? true
          : m[2] === "false"
            ? false
            : Number(m[2]),
    );
});
// A truncated response can arrive after the host admitted paid work.
function homeResult(result, requestId, lookup = false) {
  const invalid = () => Error(ui(
    "Incomplete Home response. Check the inbox before retrying.",
    "Home の応答が不完全です。再送前に受信箱を確認してください。",
  ));
  if (typeof result?.message !== "string" || !result.message.trim() || !Array.isArray(result.tasks))
    throw invalid();
  if (lookup || result.replayed) {
    if (!requestId || result.replayed !== true || result.requestId !== requestId || result.tasks.length)
      throw invalid();
  }
  if (result.launch !== undefined || result.batch !== undefined || (requestId && result.tasks.length)) {
    if (!requestId || result.batch !== "b" + requestId ||
        !MicromanagerRenderer.confirmedLaunch(result.launch, result.batch, result.replayed ? undefined : result.tasks))
      throw invalid();
  }
  return result;
}
async function submitHomePlan(input, selected, evidence, waiting) {
  let submitted = false;
  const progress = waiting.querySelector("p");
  const planning = progress.textContent;
  const submit = async (plan) => {
    progress.textContent = planning;
    if (selected) plan.images = [await imageForSend(selected)];
    // A draft save or a receipt lookup may outlive the reviewed destination.
    // Consume the grant only at dispatch, even if no reply comes back.
    if (evidence) {
      if (evidence !== evidenceAttachment || evidence.route !== composerRoute() || evidence.attempted)
        throw Error(ui("Evidence changed. Review the request.", "根拠が変更されました。依頼を確認してください。"));
      evidence.attempted = true;
    }
    if (selected) selected.attempted = true;
    submitted = true;
    return homeResult(await api("plan", plan), plan.requestId);
  };
  // Even if launch preferences or conversation history changed, check
  // the original durable receipt before constructing a replacement request.
  // Keep unresolved submissions across reloads without copying draft text,
  // attachments or model replies into session storage.
  const source = JSON.stringify([input.current, input.text]);
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
  const key = "home-request/" + Array.from(new Uint8Array(hash),
    (byte) => byte.toString(16).padStart(2, "0")).join("");
  const previous = sessionStorage.getItem(key);
  if (!previous && !input.autoStart) return submit(input);
  const requestId = previous || crypto.randomUUID();
  sessionStorage.setItem(key, requestId);
  const forget = () => {
    if (sessionStorage.getItem(key) === requestId) sessionStorage.removeItem(key);
  };
  const ja = $("lang").value === "ja";
  const lookup = async () => {
    progress.textContent = ja ? "依頼の受付状況を確認中…" : "Checking the original request…";
    const result = await api("plan.receipt", { requestId });
    return result?.received === false ? null : homeResult(result, requestId, true);
  };
  let result;
  try {
    if (previous) {
      result = await lookup();
      if (!result && !input.autoStart) {
        forget();
        return submit(input);
      }
    }
    if (!result) result = await submit({ ...input, requestId });
  } catch (error) {
    if (!submitted && !previous) {
      forget();
      throw error;
    }
    if (error.status === 403) throw error;
    if (error.status === 400) {
      if (!previous) forget();
      else show(ja ? "受信箱を確認してください" : "Check the inbox",
        ja ? "前の依頼で作業が始まっている可能性があります。新しい依頼として送ると作業が重複することがあります。"
           : "Work may have started. Sending a new request could duplicate it.",
        [[ja ? "次回は新しい依頼として送る" : "Treat the next submission as new", forget]]);
      throw error;
    }
    result = await lookup().catch(() => null);
    if (!result)
      throw Error(ja ? "受付状況を確認できません。同じ文を再送すると同じ依頼 ID で再試行します。"
                     : "Status unknown. Send the same text to retry with the same request ID.");
  }
  // A second lookup can succeed after the first one failed. It still did
  // not send this tab's text or attachment. Retain the ID until any retyped
  // saved copy is gone, even if the browser loses the draft deletion.
  if (submitted) forget();
  if (result.replayed && ja)
    result.message = result.launch
      ? "前の依頼の開始結果です。作業の追加はありません。"
      : "前の依頼は作業を開始せずに完了しました。";
  return submitted ? result : { ...result, recovered: true, acknowledge: forget };
}
async function submitBatch(input, { tasks = input.tasks, panel, original }) {
  let response;
  try {
    response = await api(input.tasks ? "launch" : "launch.retry", input);
    if (!MicromanagerRenderer.confirmedLaunch(response, input.batch, tasks))
      throw Error(ui("Missing or mismatched launch results.", "開始結果が不完全か、依頼と一致しません。"));
  } catch (error) {
    show(
      ui("Check launch status", "作業の開始状況を確認してください"),
      error.message + ui(
        "\nCheck the inbox before retrying. Some projects may have started.",
        "\nすでに作業が始まった案件があるかもしれません。再試行の前に受信箱をご確認ください。",
      ),
    );
    return;
  }
  if (panel) {
    const key = "plan/" + input.batch;
    panel.remove();
    planPanels.delete(key);
    forgetSubmitted(key);
    if (original) {
      const source = drafts.get(original.key);
      // Keep a newer local edit, even when its wording happens to match.
      if (source && source.value === original.value) forgetSubmitted(original.key);
      else if (source && original.version) {
        // If an edit arrived after the server retired this revision but
        // before its reply, retry only against an absent row. A concurrent
        // edit from another tab still triggers comparison rather than overwrite.
        await source.pending;
        if (draftDays && drafts.get(source.key) === source &&
            source.value && source.version === original.version) {
          source.version = null;
          await flushDraft(source);
        }
      }
    }
  }
  await showLaunch(response);
}
async function showLaunch(response) {
  // The launch receipt is authoritative even when the next overview fails.
  try {
    await refresh();
  } catch (error) {
    hubMessage(
      "Could not refresh the inbox. Check these launch results before retrying. " +
        error.message,
    );
  }
  for (const r of response.results) {
    const label = r.started
      ? "Started"
      : r.existing
        ? "Existing · " + r.status
        : r.error;
    const row = hubMessage(r.project + " · " + r.workflowId + " · " + label);
    const s = scopes.get(r.project + "/" + r.workflowId);
    if (s) action(row, "Open DAG", () => openScope(s));
  }
  hubChat.scrollTop = hubChat.scrollHeight;
}

function preview(result, manual = false, restoredBatch, project, route, original) {
  const sourceProject = result.project ?? project;
  if (result.sourceVersion) {
    const key = "home/" + sourceProject;
    const source = drafts.get(key);
    original = {
      key, version: result.sourceVersion,
      value: source?.version === result.sourceVersion && !source.timer && !source.pending
        ? source.value : undefined,
    };
  }
  // Keep editable plans accessible after changing models. Start revalidates
  // their own destination and policy independently of the chat route.
  const box = hubMessage(result.message, false, true, project, result.tasks.length ? undefined : route);
  if (!result.tasks.length) return;
  const batch = restoredBatch || "b" + crypto.randomUUID().slice(0, 12);
  const key = "plan/" + batch;
  const panel = document.createElement("div");
  planPanels.set(key, panel);
  box.append(panel);
  const limits = [];
  const routes = result.tasks.map((t) => {
    const row = packet(panel, "Project", "");
    const name = document.createElement("input");
    name.value = t.project;
    name.placeholder = "project-id";
    name.setAttribute("aria-label", "Target project");
    row.append(name);
    const warning = element(row, "small", "");
    warning.id = "project-warning-" + ++serial;
    warning.setAttribute("role", "status");
    name.setAttribute("aria-describedby", warning.id);
    const meta = element(row, "small", "", "policy");
    const field = (box, label, value, max, lines = 2) => {
      const fieldLabel = element(box, "label", "");
      const ja = { Goal: "目的", Step: "工程", Requirements: "要件", Constraints: "制約",
        "Out of scope": "対象外", "Criteria · one per line": "合格条件（1行に1件）" }[label];
      localize(element(fieldLabel, "span", label), ja);
      const area = element(fieldLabel, "textarea", "");
      area.rows = lines;
      area.value = value;
      limits.push(watchLength(area, max, label === "Criteria · one per line", true));
      area.setAttribute("aria-label", label);
      localize(area, ja, "ariaLabel");
      return (raw = false) => raw ? area.value : area.value.trim();
    };
    const goal = field(row, "Goal", t.goal, 2000);
    localize(element(row, "small", "QC also checks the full scope, constraints and test integrity.", "muted"),
      "品質確認（QC）では作業範囲、制約、テストの妥当性も確認します。");
    if (t.steps.length > 1) {
      const depths = [];
      const layers = [];
      t.steps.forEach((s, i) => {
        const depth = Math.max(0, ...(s.after || []).map(n => depths[n - 1] + 1));
        depths.push(depth);
        (layers[depth] ??= []).push(i + 1);
      });
      if (layers.some(layer => layer.length > 1))
        element(row, "p", ($("lang").value === "ja" ? "並列実行できるステップ " : "Independent steps ") +
          layers.filter(x => x.length > 1).map(x => x.join(" + ")).join(" · ") +
          ($("lang").value === "ja" ? "。各ステップは依存先の完了と承認後に開始します。" : ". Each starts after its own dependencies and approvals."), "muted");
    }
    const steps = t.steps.map((s, i) => {
      const heading = (name) =>
        (i + 1) + ". " + name + (s.after?.length ? "  ← " + s.after.join(", ") : "");
      const group = section(row, heading(s.title), manual || i === 0);
      const title = field(group, "Step", s.title, 150, 1);
      group.querySelector("textarea").addEventListener("input", () => {
        group.querySelector("summary").textContent = heading(title());
      });
      const requirements = field(group, "Requirements", s.requirements, 750);
      const constraints = field(group, "Constraints", s.constraints, 350, 1);
      const nonGoals = field(group, "Out of scope", s.nonGoals, 350, 1);
      const criteria = field(
        group,
        "Criteria · one per line",
        s.criteria.join("\n"),
        2105,
        3,
      );
      return (raw = false) => ({
        title: title(raw),
        requirements: requirements(raw),
        constraints: constraints(raw),
        nonGoals: nonGoals(raw),
        criteria: criteria(raw).split("\n").filter((x) => raw || x.trim()),
        after: s.after || [],
      });
    });
    const creating = () =>
      !snapshot.projects.some((p) => p.id === name.value.trim());
    const validateProject = () => {
      const id = name.value.trim();
      const issue = !/^[a-z][a-z0-9-]{0,38}$/.test(id)
        ? ui("Start with a lowercase letter. Use up to 39 lowercase letters, digits or hyphens.",
             "先頭は英小文字で、英小文字・数字・ハイフンの39文字以内で入力してください。")
        : ["constructor", "prototype", "new"].includes(id)
          ? ui("This project name is reserved.", "この案件名は予約されています。")
          : creating() && !snapshot.canCreate
            ? ui("Select an existing project. Creation is disabled.", "新規作成は無効です。既存の案件を指定してください。")
            : "";
      name.setAttribute("aria-invalid", String(!!issue));
      warning.toggleAttribute("data-warning", !!issue);
      warning.textContent = issue;
      return !issue;
    };
    translatedNodes.set(warning, [validateProject]);
    warning.dataset.studioLabel = "";
    limits.push(validateProject);
    let reviewedProfile, reviewedCreate;
    name.oninput = () => {
      validateProject();
      row.firstChild.textContent = creating() ? ui("New project", "新しい案件") : ui("Project", "案件");
      const p = Object.hasOwn(snapshot.profiles, name.value.trim())
        ? snapshot.profiles[name.value.trim()]
        : snapshot.defaultProfile;
      reviewedProfile = p.version;
      reviewedCreate = creating();
      meta.textContent = profileText(p);
    };
    name.oninput();
    return (raw = false) => ({
      reviewedProfile,
      goal: goal(raw),
      project: raw ? name.value : name.value.trim(),
      create: reviewedCreate,
      steps: steps.map((f) => f(raw)),
    });
  });
  // Only persist editable input. Restore always rebuilds the policy review.
  const savePlan = () =>
    editDraft(key, {
      project: sourceProject,
      ...(original?.version ? { sourceVersion: original.version } : {}),
      tasks: routes.map((f) => {
        const { project, goal, steps } = f(true);
        return { project, goal, steps };
      }),
    });
  let follow;
  if (result.origin) {
    const label = element(panel, "label", "", "homeFollow");
    follow = element(label, "input", "");
    follow.type = "checkbox";
    follow.checked = autoFollow.checked;
    label.append(
      $("lang").value === "ja"
        ? `この計画だけ、Home（${result.contact}）に判断の説明と結果の報告を依頼します。保存した依頼の抜粋と目標、選択した根拠をこの提供元に送ります。料金が発生する場合があります。`
        : `Let Home (${result.contact}) explain decisions and report results for this plan only. Updates share the saved request excerpt, goal and selected evidence with this provider and may incur charges.`,
    );
  }
  const valid = () => limits.every((check) => check());
  const status = element(panel, "small", "", "muted");
  status.setAttribute("role", "status");
  const start = localize(element(panel, "button", "Start", "primary"), actionLabels.Start);
  start.type = "button";
  let checking = false, discarding = false, approval = 0;
  start.onclick = async () => {
    if (checking || discarding || !valid()) return;
    // Each input, including an edit followed by a revert, creates a new
    // draft value even when saving is off. Cancel and Delete retire it.
    const reviewed = drafts.get(key)?.value, attempt = ++approval;
    const currentReview = () =>
      approval === attempt && panel.isConnected && reviewed && drafts.get(key)?.value === reviewed;
    if (!currentReview()) return;
    const tasks = routes.map((f) => f());
    const reports = follow?.checked;
    checking = start.disabled = true;
    status.textContent = ui("Checking plan…", "計画を確認しています…");
    try {
      const planVersion = await savedRevision(key);
      if (!currentReview()) return;
      await refresh();
      if (!currentReview() || !valid()) return;
      const changed = tasks.filter(
        (t) =>
          (Object.hasOwn(snapshot.profiles, t.project)
            ? snapshot.profiles[t.project]
            : snapshot.defaultProfile
          ).version !== t.reviewedProfile ||
          t.create === snapshot.projects.some((p) => p.id === t.project),
      );
      if (changed.length) {
        for (const name of panel.querySelectorAll(
          'input[aria-label="Target project"]',
        ))
          name.oninput();
        show(
          "Review changed settings",
          "Destination, models or checks changed for " +
            changed.map((t) => t.project).join(", ") +
            ". Your edits are intact. Check the updated plan before pressing Start again.",
        );
        return;
      }
      if (
        tasks.some((t) => t.create) &&
        (manual ||
          tasks.some((t, i) => t.project !== result.tasks[i].project)) &&
        !confirm(
          ui("Create local Git projects? ", "次の Git 案件を端末内に作成しますか？ ") +
            tasks
              .filter((t) => t.create)
              .map((t) => t.project)
              .join(", "),
        )
      )
        return;
      panel.inert = true;
      status.textContent = ui("Starting…", "作業を開始しています…");
      await submitBatch(
        { batch, tasks, planVersion, origin: result.origin, follow: reports,
          ...(original?.version ? { sourceProject, sourceVersion: original.version } : {}) },
        { panel, original },
      );
    } catch (error) {
      if (currentReview())
        show(ui("Could not check the plan", "計画を確認できませんでした"), error.message);
    } finally {
      checking = false;
      start.disabled = !valid();
      if (approval === attempt) {
        panel.inert = false;
        status.textContent = currentReview() ? "" : ui(
          "Plan changed. Review it and press Start again.",
          "計画が変更されました。内容を確認し、もう一度「作業を開始」を押してください。",
        );
      }
    }
  };
  start.disabled = !valid();
  panel.oninput = () => {
    start.disabled = checking || !!panel.querySelector('[aria-invalid="true"]');
    savePlan();
  };
  if (!restoredBatch) savePlan();
  if (original) drafts.get(key).original = original;
  action(panel, "Cancel", async () => {
    if (discarding || !confirm(ui(
      "Discard this plan and its saved draft? This cannot be undone.",
      "この計画と保存済みの下書きを削除しますか？ 元には戻せません。",
    ))) return;
    // Revocation is immediate, even if deleting the draft later fails.
    ++approval;
    discarding = panel.inert = true;
    const draft = drafts.get(key), prior = draft?.value;
    status.textContent = ui("Deleting plan…", "計画を削除しています…");
    await editDraft(key, null);
    discarding = panel.inert = false;
    if (draft?.error && drafts.get(key) === draft && draft.value === null) {
      draft.value = prior;
      start.disabled = checking || !valid();
      status.textContent = ui("Could not delete the plan. Check Drafts. ",
        "計画を削除できませんでした。下書きを確認してください。") + draft.error;
    } else if (!drafts.has(key)) {
      reflectDraft(key);
    }
  });
  if (!box.parentElement.hidden) hubChat.scrollTop = hubChat.scrollHeight;
  return panel;
}
$("manual").onclick = async () => {
  const goal = hubInput.value.trim();
  if (!goal || attachment || evidenceAttachment || hubInput.readOnly || requestLength() > 2000) return hubInput.focus();
  const key = homeKey, value = drafts.get(key)?.value;
  // A second activation of the same edit returns to the existing review.
  // A newly typed request gets a new identity even for identical text.
  for (const [id, panel] of planPanels) {
    if (value && drafts.get(id)?.original?.value === value) {
      panel.scrollIntoView({ block: "start" });
      panel.querySelector("input")?.focus({ preventScroll: true });
      return;
    }
  }
  const progress = $("requestLength");
  if (document.activeElement === $("manual")) progress.focus({ preventScroll: true });
  pendingHome.set(key, { phase: "preparing" });
  updateHomeAvailability();
  let version;
  try {
    version = await savedRevision(key);
  } catch (error) {
    return show(ui("Check drafts", "下書きを確認してください"), error.message);
  } finally {
    pendingHome.delete(key);
    updateHomeAvailability();
  }
  if (key !== homeKey || value !== drafts.get(key)?.value) return;
  const panel = preview(
    {
      message: ui("Review the target before starting.", "作業を始める前に対象を確認してください。"),
      tasks: [
        {
          goal,
          project: current,
          create: !current,
          steps: [
            {
              title: goal.slice(0, 100),
              requirements: goal.slice(0, 750),
              constraints:
                "Preserve existing public behavior outside the request.",
              nonGoals: "No unrelated changes.",
              criteria: [
                "The requested behavior is covered by a regression test.",
                "Existing checks pass without removing or skipping tests.",
              ],
              after: [],
            },
          ],
        },
      ],
    },
    true, undefined, current, undefined, { key, value, version },
  );
  if (document.activeElement === progress) panel.querySelector("input")?.focus();
};
const autoStart=$("autoStart"),autoFollow=$("autoFollow");
$("localPreview").onclick = () => $("previewFile").click();
$("previewFile").onchange = (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (file) showLocalPreview(file);
};
hubInput.addEventListener("paste", (event) => {
  const files = event.clipboardData?.files;
  if (!files?.length) return;
  // Clipboard file names, paths and HTML must not become draft or model text.
  event.preventDefault();
  for (const file of files) showLocalPreview(file);
});
const previewTray = $("previewTray"), imageStatus = $("imageStatus");
let attachment, previewRoute, evidenceAttachment;
const evidenceChip = $("attachedQuery");
function clearEvidence() {
  evidenceAttachment = undefined;
  evidenceChip.value = evidenceChip.textContent = "";
  evidenceChip.removeAttribute("aria-label");
  evidenceChip.hidden = true;
  requestLength();
}
evidenceChip.onclick = () => {
  clearEvidence();
  hubInput.focus({ preventScroll: true });
};
function attachEvidence(route, query, digest) {
  evidenceAttachment = { project: current, route, query, digest };
  renderEvidence();
  requestLength();
}
function renderEvidence() {
  if (!evidenceAttachment) return;
  const { query } = evidenceAttachment;
  evidenceChip.hidden = false;
  evidenceChip.value = query;
  evidenceChip.textContent = ui("Evidence · " + query + "   ×", "根拠 · " + query + "   ×");
  evidenceChip.ariaLabel = ui("Detach evidence · ", "根拠の添付を外す · ") + query;
}
$("lang").addEventListener("change", renderEvidence);

function composerRoute() {
  return JSON.stringify([current, homeProfile().routing]);
}
function updateImageStatus() {
  const ja = $("lang").value === "ja";
  const status = $("imageSummary");
  imageStatus.hidden = !previewTray.childElementCount;
  $("detachImage").hidden = !attachment;
  $("detachImage").textContent = ja ? "添付を外す" : "Detach";
  if (attachment) {
    const { file, recipient } = attachment;
    status.textContent = ja
      ? `送信時に「${file.name}」1件をメタデータごと Home（${recipient}）に送ります。本文を入力してください。`
      : `Send will share only “${file.name}”, including metadata, with Home (${recipient}). Enter a message.`;
  } else if (previewTray.querySelector("[data-unconfirmed]")) {
    status.textContent = ja
      ? "画像の添付を外しました。前の画像はすでに Home に届いた可能性があります。もう一度送るには再度添付してください。"
      : "Image detached. Home may have received the previous image. Attach it again to resend it.";
  } else {
    status.textContent = ja
      ? "端末内のプレビューのみ。モデルには見えません。"
      : "Local previews only. The model cannot see these files.";
  }
  for (const row of previewTray.children) {
    row.toggleAttribute("data-attached", row === attachment?.row);
    const button = row.querySelector(".attachImage");
    if (button) button.disabled = !!attachment;
  }
  requestLength();
}
function detachImage() {
  attachment = undefined;
  updateImageStatus();
}
$("detachImage").onclick = () => {
  detachImage();
  hubInput.focus({ preventScroll: true });
};
$("lang").addEventListener("change", updateImageStatus);

function showLocalPreview(file) {
  const lang = $("lang").value, ja = lang === "ja";
  const row = document.createElement("div");
  const node = MicromanagerRenderer.previewFile(file, lang);
  const label = element(row, "span", "");
  node.addEventListener("preview-close", () => {
    if (row.contains(document.activeElement)) hubInput.focus({ preventScroll: true });
    row.remove();
    if (attachment?.row === row) attachment = undefined;
    updateImageStatus();
  }, { once: true });
  row.append(node);
  if (snapshot && /^(image\/png|image\/jpeg|image\/webp)$/.test(file.type) &&
      file.size && file.size <= 2 * 1024 * 1024) {
    const { home, routing } = homeProfile();
    const recipient = home.label ?? home.provider + "/" + home.model;
    label.textContent = ja ? "端末内のプレビュー" : "Local preview";
    node.querySelector("img").addEventListener("load", async () => {
      // The local catalog check contains no file data, name or path.
      const result = await api("plan.images", { current, routing }).catch(() => null);
      if (!row.isConnected) return;
      if (!result?.supported) {
        label.textContent = ja ? "このモデルには画像を添付できません" : "Images unavailable for this model";
        return;
      }
      label.remove();
      const button = document.createElement("button");
      button.type = "button";
      button.className = "attachImage";
      button.textContent = ja ? `Home（${recipient}）に添付` : `Attach to Home (${recipient})`;
      button.onclick = () => {
        if (hubInput.readOnly || previewRoute !== composerRoute()) return;
        attachment = { row, file, recipient };
        updateImageStatus();
        hubInput.focus();
      };
      row.prepend(button);
      updateImageStatus();
    }, { once: true });
  } else {
    label.textContent = ja
      ? "プレビューのみ。添付は2 MiB以下のPNG・JPEG・WebPに対応"
      : "Preview only. Attachments support PNG, JPEG and WebP up to 2 MiB.";
  }
  previewRoute = snapshot && composerRoute();
  previewTray.append(row);
  previewTray.scrollLeft = previewTray.scrollWidth;
  updateImageStatus();
}
async function imageForSend(selected) {
  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = reader.onabort = () => reject(Error("Could not read the attachment."));
    reader.readAsDataURL(selected.file);
  });
  if (selected !== attachment || selected.attempted || composerRoute() !== previewRoute)
    throw Error("The destination or attachment changed. Review the request.");
  return { type: "image", mimeType: selected.file.type, data };
}
let launchVersion, launchPending;
function launchOptions(){
 const ja=$("lang").value==="ja";
 $("homeOverviewLabel").textContent=ja?"概況":"Overview";
 $("localPreview").textContent=ja?"プレビュー":"Preview";
 $("localPreview").title=ja?"画像・音声・動画を端末内で表示（送信なし）":"Preview local images, audio or video without uploading";
 $("autoLabel").textContent=ja?"新規DAGを自動承認して開始":"Approve and start new DAGs automatically";
 $("autoFollowLabel").textContent=ja?"Homeの自動報告（API料金が発生する場合あり）":"Home updates (may incur charges)";
}
function setLaunchAvailability() {
  autoStart.disabled = autoFollow.disabled = !launchVersion || !!launchPending || launchLocked();
}
function updateHomeAvailability() {
  const busy = pendingHome.has(homeKey);
  hubInput.readOnly = busy;
  if (chatDialog.open) $("chatNew").disabled = busy;
  previewTray.inert = $("detachImage").disabled = $("localPreview").disabled = evidenceChip.disabled = busy;
  requestLength();
  setLaunchAvailability();
}
async function syncLaunchPreferences(input) {
  try {
    const prefs = await api("launch.preferences", input, true);
    if (
      typeof prefs.version !== "string" || !prefs.version ||
      typeof prefs.autoStart !== "boolean" || typeof prefs.autoFollow !== "boolean"
    ) throw Error("Invalid preferences");
    launchVersion = prefs.version;
    autoStart.checked = prefs.autoStart;
    autoFollow.checked = prefs.autoFollow;
  } catch {
    launchVersion = null;
    autoStart.checked = autoFollow.checked = false;
    $("launchStatus").textContent = $("lang").value === "ja"
      ? "設定を確認できません。今回は計画の確認後に開始します。再読み込みして設定をご確認ください。"
      : "Could not confirm preferences. Review each plan before starting. Reload to check your settings.";
  } finally {
    launchPending = null;
    setLaunchAvailability();
  }
}
for (const toggle of [autoStart, autoFollow]) {
  toggle.onchange = () => {
    launchPending = syncLaunchPreferences({
      version: launchVersion,
      autoStart: autoStart.checked,
      autoFollow: autoFollow.checked,
    });
    setLaunchAvailability();
  };
}
$("lang").addEventListener("change",launchOptions);
$("lang").addEventListener("change", () => {
  if (homeDisplay.childElementCount) showOverview(true);
});
launchOptions();
$("hubForm").onsubmit = async (e) => {
  e.preventDefault();
  const text = hubInput.value,
    key = homeKey;
  if (!text.trim() || hubInput.readOnly || requestLength() > 3000) return;
  if (window.routeHomeChoice?.(text.trim(), !!(attachment || evidenceAttachment))) return;
  // Bind the reply to the project and model route selected at send time.
  const { routing } = homeProfile();
  const originProject = current;
  const evidence = evidenceAttachment;
  const memory = memoryPreviews.get(originProject);
  const conversation = conversations.get(key);
  const context = conversation && conversation.routing === routing ? conversation.turns : [];
  const selected = attachment;
  // Move focus before disabling Send. A late response must not move it.
  if (e.submitter === document.activeElement) hubInput.focus({ preventScroll: true });
  pendingHome.set(key, { phase: "sending", routing });
  updateHomeAvailability();
  await launchPending;
  const sent = hubMessage(text, true, false, originProject, routing);
  const automatic = autoStart.checked && !conversationalReply(text);
  const waiting = hubMessage(automatic ? ui("Planning and starting validated work…", "計画を作成し、確認が済んだ作業を開始しています…") : ui("Planning…", "計画を作成しています…"), false, false, originProject, routing);
  try {
    const draftVersion = await savedRevision(key);
    const source = drafts.get(key)?.value;
    const r = await submitHomePlan({
      draftVersion,
      autoStart: automatic, follow: automatic && autoFollow.checked,
      preferenceVersion: automatic ? launchVersion : undefined,
      text,
      current: originProject,
      routing,
      context,
      query: evidence?.query ?? "",
      ...(evidence ? { evidenceDigest: evidence.digest } : {}),
      ...(memory?.text === text ? { memoryDigest: memory.memoryDigest } : {}),
    }, selected, evidence, waiting);
    if (r.recovered && (selected || evidence)) {
      if (evidence && evidence === evidenceAttachment) clearEvidence();
      if (selected && selected === attachment) detachImage();
      element(sent, "small", ui("Only the previous receipt was checked. No new attachments were sent. Attach again to share.",
        "前の受付結果だけを確認しました。新しい添付は送っていません。送信する場合はもう一度添付してください。"));
    }
    if (selected && !r.recovered) {
      element(sent, "small", ($("lang").value === "ja" ? "画像1件を送信 · " : "1 image sent · ") + selected.recipient);
      selected.row.remove();
      if (selected === attachment) detachImage();
    }
    if (!r.recovered && memory?.text === text && memory === memoryPreviews.get(originProject))
      memoryPreviews.delete(originProject);
    // The host's launch receipt is a status, not an exchange with this
    // route. A fresh thread must never inherit a previous receipt as context.
    if (!r.recovered && !r.replayed) conversations.set(key, {
      routing,
      turns: [
        ...context.slice(-4),
        text,
        (r.message + " " + JSON.stringify(r.tasks)).slice(0, 1000),
      ],
    });
    if(r.launch){
      hubMessage(r.message, false, true, originProject, routing);
      await showLaunch(r.launch);
    }else preview(r, false, undefined, originProject, routing);
    if (drafts.get(key)?.value === source) {
      if (r.launch && !r.recovered) forgetSubmitted(key);
      else {
        if (key === homeKey) {
          hubInput.value = "";
          requestLength();
          clearEvidence();
        }
        await editDraft(key, null);
        const remaining = drafts.get(key);
        if (r.recovered && remaining?.error) {
          if (remaining.conflict === null && !remaining.value) forgetSubmitted(key);
          else return;
        }
      }
    }
    r.acknowledge?.();
  } catch (e) {
    const failure = hubMessage(e.message, false, false, originProject, routing);
    if (evidence?.attempted) {
      element(failure, "p", ui(
        "Evidence detached. Home may have received it. Review it again to share.",
        "根拠の添付を外しました。すでに Home に届いた可能性があります。再送するにはもう一度確認してください。",
      ));
      action(failure, ui("Review evidence", "根拠を確認"), () => findEvidence(evidence.query));
    }
  } finally {
    if (evidence?.attempted && evidence === evidenceAttachment) clearEvidence();
    // The success path removes the row. Otherwise keep only the local preview.
    if (selected?.attempted && selected === attachment) {
      selected.row.dataset.unconfirmed = "";
      detachImage();
    }
    waiting.parentElement.remove();
    pendingHome.delete(key);
    updateHomeAvailability();
  }
};
function bindChatEnter(input, send) {
  input.onkeydown = (e) => {
    // The IME's final keydown may arrive just after compositionend.
    if (e.key !== "Enter" || e.shiftKey || e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    if (!e.repeat) send();
  };
}
bindChatEnter(hubInput, () => $("hubForm").requestSubmit());
$("home").onclick = () => showHome();
$("hubToast").onclick = () => {
  showHome();
  hub.classList.add("incoming");
};
$("toggleInbox").onclick = () => hub.classList.add("incoming");
$("closeInbox").onclick = () => hub.classList.remove("incoming");
$("task").onchange = $("backDAG").onclick = () =>
  openScope(scopes.get(current + "/" + $("task").value));
$("project").onchange = () => {
  clearEvidence();
  current = $("project").value;
  choices();
  if (!activeHome() && $("task").value) $("task").onchange();
  else showHome();
};
Object.assign(words, {
  Goal: "作業の目的",
  "Target project": "対象プロジェクト",
  Manual: "手動でタスクを作成",
  Start: "作業を開始",
  Approve: "承認",
  Reject: "拒否",
  "Open DAG": "作業グラフを開く",
  Cancel: "キャンセル",
  Drafts: "下書きの保存と管理",
  "Close drafts": "下書きの管理を閉じる",
  "Review plan": "復元した計画を確認",
});
document.body.classList.add("home");
document.title = workspaceTitle();
localize(hubMessage(
  "What should we work on? Name a project or ask to create one. Turn off automatic start to review the DAG first. Model usage may incur charges.",
).querySelector("p"), "どの案件で何をしますか？ 案件名を指定するか、新規作成を依頼できます。開始前に計画を確認するには自動開始をオフにしてください。モデルの利用には料金がかかる場合があります。");
const draftReady = Promise.all([loadDrafts(), syncLaunchPreferences()]);
hubInput.readOnly = true;
async function poll() {
  try {
    await draftReady;
    await refresh();
    if ($("drafts").disabled) {
      $("drafts").disabled = false;
      updateHomeAvailability();
    }
    showHomeModel();
  } catch (e) {
    $("model").textContent = e.message;
  }
}
poll();
setInterval(poll, 3000);
const socket = new WebSocket("ws://" + location.host + "/events");
socket.addEventListener("close", () => window.reportStudioFailure?.());
socket.onopen = () => socket.send(token);
let debounce;
socket.onmessage = () => {
  if (!debounce)
    debounce = setTimeout(() => {
      debounce = null;
      poll();
    }, 300);
};

// The inspector loads only the selected task. Never reconstruct a historical prompt from current settings.
function element(parent, tag, text, cls = "") {
  const el = document.createElement(tag);
  el.textContent = text;
  el.className = cls;
  parent.append(el);
  return el;
}
function section(parent, label, open = false) {
  const el = element(parent, "details", "");
  el.open = open;
  element(el, "summary", label);
  return el;
}
function fact(parent, key, value, state = "") {
  const el = element(parent, "div", "", "fact " + state);
  element(el, "b", key);
  element(el, "span", value);
  return el;
}
function modelLabel(m) {
  return m
    ? m.provider + "/" + m.model + (m.effort ? " · " + m.effort : "")
    : "—";
}
const failures = (n) => n + (n === 1 ? " failure" : " failures");
function recoveryLimit(attempts, supervisorAfter) {
  if ($("lang").value === "ja")
    return "工程ごとに最大 " + attempts + " 回試行します。追加の呼び出しには料金がかかる場合があります。" +
      (attempts <= supervisorAfter ? "試行上限に達すると、助言を受けても再試行できません。" : "");
  return (
    "Up to " +
    attempts +
    (attempts === 1 ? " attempt" : " attempts") +
    " per step. Extra calls may incur charges." +
    (attempts <= supervisorAfter
      ? " The limit can prevent a retry after advice."
      : "")
  );
}
function recoveryText(p) {
  if (!p.recovery) return "";
  const { architectAfter = 3, supervisorAfter = 5, supervisor, cascade } = p.recovery;
  if ($("lang").value === "ja") {
    const architect = "失敗 " + architectAfter + " 回で設計役に相談 · " + modelLabel(p.models.architect);
    if (cascade) return architect + "\n独立した監査の順序 · " + cascade.map(modelLabel).join(" → ") +
      "\n" + (architectAfter + cascade.length + 1) + " 回失敗するとオーナーに確認します。試行上限は通算 " +
      p.maxAttempts + " 回です。監査には料金がかかる場合があります。\n進捗が止まった場合の DAG 監督 · " + modelLabel(supervisor);
    return architect + "\n失敗 " + supervisorAfter + " 回または引き継ぎの停滞時に DAG 監督が確認 · " +
      modelLabel(supervisor) + "\n" + recoveryLimit(p.maxAttempts, supervisorAfter);
  }
  if(cascade) return "Architect after " + failures(architectAfter) + " · " + modelLabel(p.models.architect) +
    "\nIndependent audits · " + cascade.map(modelLabel).join(" → ") +
    "\nOwner review after " + (architectAfter + cascade.length + 1) + " unsuccessful attempts. Lifetime limit " + p.maxAttempts +
    ". Audit calls may incur charges.\nDAG Supervisor for stalls · " + modelLabel(supervisor);
  return (
    "Architect after " +
    failures(architectAfter) +
    " · " +
    modelLabel(p.models.architect) +
    "\nDAG Supervisor after " +
    failures(supervisorAfter) +
    " or a stalled handoff · " +
    modelLabel(supervisor) +
    "\n" +
    recoveryLimit(p.maxAttempts, supervisorAfter)
  );
}
function profileText(p) {
  return (
    ui("Dev ", "実装 ") +
    modelLabel(p.models.implementer) +
    "    QC " +
    modelLabel(p.models.qc) +
    (p.recovery ? "\n" + recoveryText(p) : "") +
    "\nTDD " +
    p.tdd +
    "  ·  " +
    [p.test.file, ...p.test.args].join(" ") +
    (p.proof
      ? "  ·  Lean " + p.proof.theorem + " : " + p.proof.statement
      : "") +
    "  ·  " +
    p.version.slice(0, 10)
  );
}
const audit = $("audit"),
  body = $("auditBody"),
  picker = $("auditRun");
let auditEpoch = 0;
audit.onclose = () => {
  // A close event can arrive after the next inspector has already opened.
  if (audit.open) return;
  auditEpoch++;
  hideTip();
  document.body.append(tip);
};
// Close and Escape consult the same guard. Programmatic close follows a
// confirmed action and does not ask the owner a second time.
$("auditClose").onclick = () => {
  if (audit.dispatchEvent(new Event("cancel", { cancelable: true }))) audit.close();
};
async function readAudit(title, load, display) {
  const epoch = ++auditEpoch;
  audit.oncancel = null;
  hideTip();
  $("auditTitle").textContent = title;
  picker.hidden = true;
  body.textContent = ui("Loading…", "読み込み中…");
  if (!audit.open) audit.showModal();
  try {
    const value = await load();
    if (auditEpoch !== epoch || !audit.open) return;
    body.replaceChildren();
    display(value);
  } catch (e) {
    if (auditEpoch === epoch) body.textContent = e.message;
  }
}
localize(picker, "試行", "ariaLabel");
localize($("auditRefresh"), "更新", "ariaLabel");
localize($("auditClose"), "閉じる", "ariaLabel");
function recoveryPanel(s, spec, v, reload) {
  const history = v.recoveryHistory ?? [];
  if (!history.length && !v.recovery) return;
  const panel = section(
    body,
    ui("Recovery · " + history.length + " recent events", "復旧 · 直近 " + history.length + "件"),
    history.length > 0,
  );
  if (v.recovery) fact(panel, ui("Policy", "復旧方針"), recoveryText(v));
  const outcomes = v.recoveryOutcomes;
  if (outcomes?.intervened) {
    const group = section(panel, ui("Workflow outcomes after intervention", "介入後の結果"));
    fact(
      group,
      ui("Steps", "工程"),
      [
        ui(outcomes.intervened + " with intervention", "介入 " + outcomes.intervened + "件"),
        ui(outcomes.verifiedPassed + " later passed verified QC", "介入後に検証済み QC に合格 " + outcomes.verifiedPassed + "件"),
        ui(outcomes.held + " held", "保留 " + outcomes.held + "件"),
        ui(outcomes.needsHuman + " need review", "要確認 " + outcomes.needsHuman + "件"),
        ui(outcomes.pending + " pending", "待機中 " + outcomes.pending + "件"),
        ui(outcomes.unknown + " unknown", "不明 " + outcomes.unknown + "件"),
      ].join(" · "),
    );
    fact(
      group,
      ui("Handoffs", "引き継ぎ"),
      [
        ui(outcomes.qcAcknowledged + " with QC acknowledgment", "QC が受領 " + outcomes.qcAcknowledged + "件"),
        ui(outcomes.reportRecovered + " with a recovered report", "報告を復元 " + outcomes.reportRecovered + "件"),
      ].join(" · "),
    );
    element(
      group,
      "p",
      ui("Each step counts once per measure. A later pass does not establish what caused it.", "各項目で同じ工程は1回だけ数えます。介入後の合格が介入の効果とは限りません。"),
      "muted",
    );
  }
  const controls = element(panel, "div", "", "recovery");
  if (s.data.declinedStep && s.data.generation === v.generation) {
    action(controls, reviewPlanLabel(), () => manageDag(s));
  } else if (canToggle(v)) {
    action(controls, scheduleVerb(v.enabled), async () => {
      if (!confirmScheduling(s, v)) return;
      const current = await api("inspect", { ...target(s), taskId: spec.id });
      if (!controls.isConnected || !audit.open || active !== s) return;
      if (
        current.generation !== v.generation ||
        current.enabled !== v.enabled
      ) {
        controls.replaceChildren();
        element(
          controls,
          "span",
          ui("Scheduling changed. Refresh before intervening.", "自動実行の状態が変わりました。更新してから介入してください。"),
          "err",
        );
        return;
      }
      await changeScheduling(s, v);
      if (controls.isConnected && audit.open && active === s) await reload();
    });
  }
  if (v.runs.some((r) => r.phase === "running")) {
    action(controls, ui("Open live chat", "実行中のチャットを開く"), () => {
      if (active !== s) return;
      const index = specs.findIndex(x => x.id === spec.id);
      if (index < 0) throw Error(ui("This step is no longer available.", "この工程は利用できなくなりました。"));
      audit.close();
      full(index);
      $("focusInput")?.focus();
    });
  }
  const roles = {
    host: ui("Host", "ホスト"),
    architect: ui("Architect", "設計"),
    supervisor: ui("DAG Supervisor", "DAG 監督"),
  };
  const labels = {
    nudge: ui("Reminder", "リマインド"),
    review: ui("Review", "確認"),
    advise: ui("Advice", "助言"),
    pause: ui("Paused", "一時停止"),
    failed: ui("Failed", "失敗"),
    stale: ui("Discarded", "破棄"),
    wait: ui("Observation window", "経過観察中"),
    progress: ui("Activity resumed", "作業再開"),
    recovered: ui("Report recovered", "報告を復元"),
    qc_ack: ui("QC accepted handoff", "QC が引き継ぎを受領"),
    recheck: ui("Recheck", "再確認"),
  };
  for (const e of history) {
    // Report delivery and acknowledgments carry no verdict.
    const state = ["pause", "failed"].includes(e.event) ? "fail" : "";
    fact(
      panel,
      roles[e.role] ?? e.role,
      [new Date(e.at).toLocaleString(), labels[e.event] ?? e.event, e.runId]
        .filter(Boolean)
        .join(" · ") +
        "\n" +
        e.summary,
      state,
    );
  }
}
// Translate status labels only. Keep run IDs, reports and recorded inputs intact.
const auditTerms = new Map(Object.entries({
  planner: "計画", implementer: "実装", qc: "QC", architect: "設計",
  reserved: "予約済み", created: "作成済み", connected: "接続済み", configured: "設定済み",
  running: "実行中", settled: "終了", sealed: "確定済み", failed: "失敗", blocked: "保留", uncertain: "状態不明",
  pending: "待機中", pass: "合格", fail: "不合格", inconclusive: "判定不能",
}));
const auditTerm = value => ui(value, auditTerms.get(value) ?? value);
function inspect(j, runId, s = active, spec = specs[j], selectedRun = runId) {
  // A run belongs to a step identity, independent of graph and picker order.
  const reload = () => inspect(j, runId, s, spec, selectedRun);
  $("auditRefresh").onclick = reload;
  return readAudit(
    spec.id + " · " + spec.title,
    () => api("inspect", { ...target(s), taskId: spec.id }),
    (v) => {
      if (v.spec.id !== spec.id) throw Error(ui("The selected step changed. Reopen it.", "工程が変わりました。開き直してください。"));
      spec = v.spec;
      const runs = v.runs;
      if (selectedRun && !runs.some(r => r.id === selectedRun &&
          (selectedRun !== runId || r.phase === "sealed")))
        throw Error(ui("The selected attempt is no longer available.", "選んだ試行は利用できなくなりました。"));
      picker.replaceChildren(
        ...runs.map(
          (r) => new Option(auditTerm(r.seat) + " · " + r.id + " · " + auditTerm(r.phase), r.id),
        ),
      );
      if (selectedRun) picker.value = selectedRun;
      else selectedRun = picker.value || undefined;
      picker.hidden = !runs.length;
      function render() {
        body.replaceChildren();
        const r = runs.find((x) => x.id === picker.value),
          c = r?.contract,
          report = r?.report;
        fact(body, ui("Scope", "対象"), s.project + " / " + s.code + " / " + spec.id);
        if (r) fact(body, ui("Model", "モデル"), modelLabel(r.model) + "   ·   " + auditTerm(r.phase));
        else if (v.models)
          fact(
            body,
            ui("Models", "使用モデル"),
            ui("Dev ", "実装 ") +
              modelLabel(v.models.implementer) +
              "   QC " +
              modelLabel(v.models.qc),
          );
        if (v.version) fact(body, ui("Profile", "プロファイル"), profileText(v).split("\n").at(-1));
        if (!runId && j >= 0) recoveryPanel(s, spec, v, reload);
        if (r?.action?.headSha || r?.sha)
          fact(body, ui("Commit", "コミット"), r.action?.headSha || r.sha);
        const criteria = section(
          body,
          ui("Criteria · ", "合格条件 · ") + (spec.acceptanceCriteria?.length ?? 0),
          true,
        );
        spec.acceptanceCriteria?.forEach((x, i) => {
          const f = report?.checks?.find((a) => a.id === i + 1);
          fact(
            criteria,
            i + 1 + " · " + auditTerm(f?.verdict || "pending"),
            x + (f ? "\n" + f.file + ":" + f.line + "  " + f.evidence : ""),
            f?.verdict,
          );
        });
        if (report)
          fact(criteria, ui("Challenge", "反例の検討"), report.counterexample || report.summary);
        const ev = section(body, ui("Evidence", "検証記録"), true);
        if (c?.testFile)
          fact(
            ev,
            ui("Regression", "回帰テスト"),
            c.testFile + (r.red ? "\nRED · " + r.red : ""),
          );
        const evidence = r?.evidence?.text;
        if (r?.verification) {
          for (const [k, label, ok, bad] of [
            [
              "red",
              "RED",
              ui("Failure reproduced", "不具合を再現"),
              ui("Missing or changed regression test", "回帰テストが見つからないか変更されています"),
            ],
            ["green", "GREEN", ui("Same test passed", "同じテストに合格"), ui("Focused test did not pass", "対象テストに合格しませんでした")],
            ["suite", ui("Suite", "テスト一式"), ui("Passed", "合格"), ui("Failed", "不合格")],
            [
              "lean",
              "Lean 4",
              ui("Type and axioms checked", "型と公理を確認済み"),
              ui("Proof did not satisfy the obligation", "証明が要件を満たしていません"),
            ],
          ]) {
            const value = r.verification[k];
            if (typeof value === "boolean")
              fact(ev, label, value ? ok : bad, value ? "pass" : "fail");
          }
        }
        if (report)
          fact(
            ev,
            ui("Model", "モデル"),
            auditTerm(report.verdict) + " · " + report.summary,
            report.verdict,
          );
        if (r?.phase === "sealed" && r.action?.verdict)
          fact(ev, ui("Final", "最終判定"), auditTerm(r.action.verdict), r.action.verdict);
        else if (
          r?.phase === "sealed" &&
          r.action?.type === "implementation_finished"
        )
          fact(
            ev,
            ui("Next", "次の工程"),
            r.action.testsPassed ? ui("Independent QC", "独立した QC") : ui("Rework required", "修正が必要です"),
            r.action.testsPassed ? "pass" : "fail",
          );
        if (evidence)
          element(
            section(ev, ui("Host receipt", "ホストの検証記録")),
            "pre",
            evidence + "\n" + r.evidence.ref,
          );
        else fact(ev, ui("Host", "ホスト"), r ? ui("No sealed evidence", "確定済みの検証記録がありません") : ui("No run yet", "未実行"));
        const context = section(body, ui("Context", "背景と依存関係"), !r);
        element(context, "pre", spec.description || spec.title);
        for (const dep of spec.dependsOn || [])
          fact(
            context,
            dep.taskId,
            dep.gate +
              " · " +
              (s.data?.workflow.tasks[dep.taskId]?.lastQc?.headSha ||
                auditTerm("pending")),
          );
        if (r) {
          const instructions = section(
            body,
            ui("Instructions · ", "指示 · ") + (c?.version?.slice(0, 12) || ui("legacy", "旧版")),
          );
          element(
            instructions,
            "pre",
            c?.instructions ||
              ui("Fixed instructions were not archived for this run.", "この試行の固定指示は保存されていません。"),
          );
          element(
            section(body, ui("Initial input", "初回入力")),
            "pre",
            r.prompt || ui("Unavailable", "取得できません"),
          );
        }
      }
      picker.onchange = () => {
        selectedRun = picker.value;
        render();
      };
      render();
    },
  );
}
$("revisions").onclick = () => {
  $("auditRefresh").onclick = $("revisions").onclick;
  readAudit(
    ui("Quality history", "品質履歴"),
    () => api("metrics"),
    ({ rows }) => {
      element(
        body,
        "p",
        ui("All sealed implementation and QC attempts by project and profile. Each retry counts separately. QC includes inconclusive reviews. Rates are hidden when outcomes are missing.", "確定した実装と QC の試行を案件・プロファイル別に集計します。再試行は別々に数え、QC には判定不能の結果も含めます。記録に欠けがある場合は合格率を表示しません。"),
      );
      if (!rows.length)
        fact(body, ui("History", "履歴"), ui("No sealed implementation or QC attempts yet.", "確定済みの実装・QC の試行はまだありません。"));
      for (const r of rows) {
        const group = section(
          body,
          r.project +
            " · " +
            (r.version?.slice(0, 12) ?? ui("Profile unavailable", "プロファイル不明")),
          true,
        );
        if (!r.version) {
          fact(
            group,
            ui("Excluded", "集計対象外"),
            ui(
              r.attempts + " writer runs · " + r.reviews + " reviewer runs without a matching profile",
              "対応するプロファイルなし · 実装 " + r.attempts + "件 · QC " + r.reviews + "件",
            ),
            "fail",
          );
          continue;
        }
        const total = r.attempts + r.reviews;
        const missing = r.missingTests + r.missingReviews;
        fact(
          group,
          ui("Evidence", "検証記録"),
          total - missing + " / " + total + ui(" sealed outcomes matched", "件の確定結果を照合済み"),
          missing ? "fail" : "",
        );
        const rate = (passed, count, unknown) => {
          if (!count) return "—";
          const fraction = passed + " / " + count;
          return unknown
            ? ui(fraction + " confirmed passes · " + unknown + " unknown", "合格 " + fraction + " · 不明 " + unknown + "件")
            : Math.round((100 * passed) / count) + "%  ·  " + fraction;
        };
        fact(group, ui("Tests", "テスト"), rate(r.green, r.attempts, r.missingTests));
        fact(group, ui("QC pass", "QC 合格率"), rate(r.passed, r.reviews, r.missingReviews));
        fact(group, ui("Inconclusive", "判定不能"), r.inconclusive);
      }
    },
  );
};

// Keep secrets and pending authorization separate from task history and drafts.
{
  const panel = $("piSetup"),
    scope = $("piScope"),
    provider = $("piProvider");
  const labels = {
    home: "Home",
    planner: "Planner",
    implementer: "Implementer",
    qc: "Quality check",
    architect: "Architect",
    supervisor: "DAG Supervisor",
  };
  const roleLabel = (role) => ui(labels[role], {
    home: "相談窓口（Home）", planner: "計画（Planner）", implementer: "実装", qc: "品質確認（QC）",
    architect: "設計", supervisor: "DAG 監督",
  }[role]);
  const auth = (input) => api("pi.auth", input);
  let data,
    project,
    accounts,
    version = 0,
    phase = "idle",
    pendingId,
    nextPoll;
  const account = (id) => accounts?.providers.find((x) => x.provider === id);
  function notice(message = "", kind = "muted") {
    $("piNotice").className = kind;
    $("piNotice").textContent = message;
  }
  function changes() {
    return Object.fromEntries(
      Object.keys(labels).map((role) => {
        const value = $("pi-" + role).value;
        return [role, value === "off" ? null : Number(value)];
      }),
    );
  }
  function dirty() {
    return (
      data &&
      Object.entries(changes()).some(
        ([role, index]) => data.roles[role] !== index,
      )
    );
  }
  function discard() {
    if (phase === "saving" || phase === "key" || phase === "settling" || phase === "cancelling")
      return confirm(ui(
        "The update is still in progress. Closing won't cancel it. Reopen settings to check the result. Unsaved edits will be lost. Close anyway?",
        "処理中です。閉じても処理は続き、未保存の変更は失われます。結果は設定を開き直して確認できます。閉じますか？",
      ));
    return !dirty() || confirm(ui("Discard unsaved model choices?", "保存していないモデルの変更を破棄しますか？"));
  }
  function roleState(role) {
    const choice = $("pi-" + role),
      status = $("piState-" + role);
    const model = data.models[choice.value]??(role==="home"?data.models[$("pi-planner").value]:undefined);
    const user = account(model?.provider);
    const agy = model?.provider === "agy";
    status.textContent = !model
      ? "Off"
      : agy
        ? "agy CLI"
        : user?.stored === "oauth"
          ? "OAuth"
          : user?.stored === "api_key"
            ? "Key saved"
            : user?.apiKey || user?.oauth
              ? "Connect"
              : "External";
    if ($("lang").value === "ja") status.textContent =
      ({ "Off": "オフ", "Key saved": "キー保存済み", "Connect": "接続", "External": "外部設定" })[status.textContent] ?? status.textContent;
    status.className = user?.stored ? "ok" : "purple";
    status.disabled = agy || !user;
    status.setAttribute(
      "aria-label",
      labels[role] +
        (model ? " · " + model.provider : "") +
        " · " +
        status.textContent,
    );
    status.onclick = user ? () => tab(true, model.provider) : null;
    const picked = changes();
    const conflict = MicromanagerRenderer.roleConflict(data, picked);
    const hint = $("piRecovery");
    hint.hidden = false;
    hint.className = conflict ? "err" : "muted";
    $("piSave").disabled = !!conflict || !dirty();
    if (conflict) {
      const message = {
        qc: ui("Choose different models for Implementer and QC.", "実装と QC には別のモデルを選んでください。"),
        unassigned: ui("Select an Architect model for this project or turn off the DAG Supervisor.", "この案件の設計モデルを指定するか、DAG 監督をオフにしてください。"),
        architect: ui("Choose an Architect different from QC or turn off the DAG Supervisor.", "設計と QC には別のモデルを選ぶか、DAG 監督をオフにしてください。"),
        supervisor: ui("Cascade requires a DAG Supervisor.", "この設定では DAG 監督が必要です。"),
      }[conflict.issue];
      hint.textContent = (conflict.project ? conflict.project + " · " : "") + message;
      return;
    }
    if (picked.supervisor === null) {
      hint.textContent = ui(
        "Automatic advice is off. Choose an Architect stronger than QC and a DAG Supervisor to enable it. You can use the same model for both.",
        "自動相談はオフです。有効にするには QC より強い設計モデルと DAG 監督を選びます。両者は同じモデルでも構いません。",
      );
      return;
    }
    const limit = data.attempts ?? (data.cascade ? 10 : 6);
    const automatic = data.cascade === undefined && limit >= data.architectAfter + 2;
    if (data.cascade || automatic) {
      const auditors = automatic ? modelLabel(data.models[picked.supervisor]) :
        data.cascade.map(c => modelLabel({...data.models[c.model], effort:c.effort})).join(" → ");
      hint.textContent = ui(
        "Cascade on · Architect after " + failures(data.architectAfter) +
          ". Independent audits · " + auditors + ". Additional reviews may incur charges. Up to " + limit + " attempts.",
        "失敗が " + data.architectAfter + " 回続くと設計役に相談します。監査の順序は " + auditors +
          " です。追加の確認には料金がかかる場合があります。試行上限は " + limit + " 回です。",
      );
      return;
    }
    hint.textContent = ui(
      recoveryLimit(limit, data.supervisorAfter) +
        " Choose a stronger Architect than QC for advice after " + failures(data.architectAfter) +
        ". The DAG Supervisor reviews the workflow after " + failures(data.supervisorAfter) +
        " or a stalled handoff.",
      "確定した失敗が " + data.architectAfter + " 回続くと設計役に相談します。失敗が " +
        data.supervisorAfter + " 回続くか、引き継ぎが止まると DAG 監督が確認します。追加の確認には料金がかかる場合があります。試行上限は " + limit + " 回です。",
    );
  }
  function renderRoles() {
    const projectNames = data.projectRoles.map(roleLabel);
    let source = "Using the owner's workspace configuration.";
    if (project) {
      source = projectNames.length
        ? "Project configuration sets " +
          projectNames.join(", ") +
          "." +
          (projectNames.length < Object.keys(labels).length
            ? " Other roles inherit workspace defaults."
            : "")
        : "Inherits workspace defaults.";
    }
    $("piOrigin").hidden = false;
    $("piRoleSource").textContent = !data.overridden
      ? source
      : project
        ? "Pinned for this project. Role choices stay fixed when defaults change."
        : "Saved workspace defaults apply to roles that inherit them.";
    if ($("lang").value === "ja") {
      source = !project ? "ワークスペースの設定を使います。"
        : projectNames.length ? "案件で指定した担当は " + projectNames.join("、") + " です。他の担当は共通設定を引き継ぎます。"
        : "共通設定を引き継ぎます。";
      $("piRoleSource").textContent = !data.overridden ? source : project
        ? "この案件の担当を固定しています。共通設定の変更は反映されません。"
        : "保存した共通設定は、設定を引き継ぐ担当に適用されます。";
    }
    $("piReset").hidden = !data.overridden;
    $("piReset").onclick = () => {
      const target = project || "workspace defaults";
      if (
        confirm(
          $("lang").value === "ja" ? (project || "共通設定") + " のモデル選択をすべてリセットしますか？ " + source + (dirty() ? "未保存の変更は失われます。" : "") :
          "Reset all model choices for " +
            target +
            "? " +
            source +
            (dirty() ? " Unsaved changes will be discarded." : ""),
        )
      )
        void models(true, true);
    };
    $("piRows").replaceChildren();
    let suggest = data.suggestSupervisor;
    for (const role of Object.keys(labels)) {
      const row = document.createElement("div"),
        label = document.createElement("label"),
        select = document.createElement("select"),
        status = document.createElement("button");
      row.className = "piLine";
      status.id = "piState-" + role;
      select.id = label.htmlFor = "pi-" + role;
      label.textContent = roleLabel(role);
      if(role==="home")select.add(new Option(ui("Same as Planner", "Planner と同じ"),"off"));
      if (role === "supervisor") select.add(new Option(ui("Off", "オフ"), "off"));
      if (["implementer", "qc", "architect", "supervisor"].includes(role))
        select.setAttribute("aria-describedby", "piRecovery");
      data.models.forEach((m, index) => {
        if (m.provider === "agy" && !["implementer", "qc"].includes(role))
          return;
        select.add(new Option(modelLabel(m), index));
      });
      select.value = data.roles[role] ?? "off";
      select.onchange = () => {
        if(role==="planner")roleState("home");
        if (role === "supervisor") suggest = false;
        if (role === "architect" && suggest) {
          $("pi-supervisor").value =
            select.value === $("pi-qc").value ? "off" : select.value;
          roleState("supervisor");
        }
        notice(
          project && dirty() && !data.overridden
            ? ui("Saving pins every role for this project.", "保存すると、この案件のすべての担当が固定されます。")
            : "",
        );
        roleState(role);
      };
      row.append(label, select, status);
      $("piRows").append(row);
    }
    Object.keys(labels).forEach(roleState);
  }
  async function models(save = false, reset = false) {
    const id = ++version;
    phase = save ? "saving" : "loading";
    if (!data) $("piOrigin").hidden = true;
    $("piAssignments").disabled = $("piAccounts").disabled = true;
    notice(save ? ui("Saving…", "保存中…") : ui("Loading…", "読み込み中…"));
    try {
      const target = scope.value;
      if (!accounts) {
        const result = await auth({ action: "list" }).catch(() => null);
        if (id !== version) return;
        loadAccounts(result);
      }
      const result = save
        ? await api("pi.select", {
            project: target,
            roles: reset ? null : changes(),
            revision: data.revision,
          })
        : await api("pi.models", { project: target });
      if (id !== version) return;
      project = target;
      data = result;
      renderRoles();
      notice(
        reset ? ui("Reset for future work.", "今後の作業用にリセットしました。") : save ? ui("Saved for future work.", "今後の作業用に保存しました。") : "",
        "ok",
      );
      if (save)
        void refresh().catch(() => {
          if (id === version && panel.open && !$("piAssignments").hidden && !dirty())
            notice(ui("Saved. Refresh Home to see the changes.", "保存しました。反映するには Home を更新してください。"));
        });
    } catch (e) {
      if (id !== version) return;
      if (data) scope.value = project;
      notice(e.message, "err");
    } finally {
      if (id === version) {
        phase = "idle";
        $("piAssignments").disabled = !data;
        $("piAccounts").disabled = false;
      }
    }
  }
  function tab(signIn, selectProvider) {
    $("piModels").setAttribute("aria-pressed", !signIn);
    $("piAccounts").setAttribute("aria-pressed", signIn);
    $("piConnections").hidden = !signIn;
    $("piAssignments").hidden = signIn;
    notice();
    if (selectProvider) provider.value = selectProvider;
    showAccount();
  }
  function showAccount() {
    browse.hidden = false;
    $("piApiKey").value = "";
    const user = account(provider.value);
    const enabled = accounts?.enabled && user;
    $("piStored").textContent = !accounts
      ? "Account status unavailable."
      : !accounts.enabled
        ? "Set modelAuthFile in the workspace configuration to manage Pi credentials."
        : !user
          ? "No Pi providers in this workspace."
          : !user.apiKey && !user.oauth
            ? "Configure this provider outside Studio."
            : (user.stored
                ? (user.stored === "oauth" ? "OAuth login" : "API key") +
                  " saved."
                : "No credential saved in the Pi file.") +
              " This setting applies across projects. Access and billing depend on your provider.";
    if ($("lang").value === "ja")
      $("piStored").textContent = !accounts ? "アカウントの状態を取得できません。"
        : !accounts.enabled ? "認証情報を管理するにはワークスペース設定で modelAuthFile を指定します。"
        : !user ? "このワークスペースに Pi プロバイダーはありません。"
        : !user.apiKey && !user.oauth ? "このプロバイダーは Studio の外で設定してください。"
        : (user.stored ? (user.stored === "oauth" ? "OAuth ログイン" : "API キー") + "は保存済みです。" : "Pi に認証情報は保存されていません。") +
          "設定は全案件に適用されます。利用条件と料金はプロバイダーにより異なります。";
    $("piMethods").hidden = !enabled || (!user.apiKey && !user.oauth);
    $("piOAuth").hidden = !user?.oauth;
    $("piKeyForm").hidden = !user?.apiKey;
  }
  const browse = $("piBrowse"),
    source = $("piSource"),
    find = $("piFind"),
    candidate = $("piCandidate");
  let catalog;
  function describeModel() {
    const model = candidate.value;
    const allowed = data?.models.some(
      (m) => m.provider === source.value && m.model === model,
    );
    const entry = $("piEntry");
    entry.hidden = !model || !!allowed;
    entry.value = entry.hidden
      ? ""
      : JSON.stringify({ provider: source.value, model }, null, 2);
    $("piUse").hidden = !allowed || !account(source.value);
    $("piHint").textContent = !model
      ? ui("No matching models.", "一致するモデルがありません。")
      : allowed
        ? ui("Allowed in this workspace.", "このワークスペースで使用できます。")
        : ui(
          "Add this entry to models in your private workspace.json and restart Studio. Changing the list resets saved role choices.",
          "このモデルを使うには、非公開の workspace.json の models に以下の設定を追加し、Studio を再起動してください。一覧を変えると、保存した役割別モデルの設定がリセットされます。",
        );
  }
  function candidates() {
    const ids =
      catalog?.find((row) => row.provider === source.value)?.models || [];
    const query = find.value.trim().toLowerCase();
    candidate.replaceChildren(
      ...ids
        .filter((id) => id.toLowerCase().includes(query))
        .map((id) => new Option(id, id)),
    );
    candidate.disabled = !candidate.options.length;
    describeModel();
  }
  browse.ontoggle = async () => {
    if (!browse.open) return;
    try {
      $("piHint").textContent = ui("Loading local catalog…", "端末内のモデル一覧を読み込み中…");
      catalog ??= await api("pi.catalog");
      source.replaceChildren(
        ...catalog.map(
          (row) =>
            new Option(row.provider + " · " + row.models.length, row.provider),
        ),
      );
      if (catalog.some((row) => row.provider === provider.value))
        source.value = provider.value;
      find.value = "";
      candidates();
    } catch {
      $("piHint").textContent = ui("Local Pi catalog unavailable.", "端末内の Pi モデル一覧を読み込めません。");
    }
  };
  source.onchange = () => {
    find.value = "";
    candidates();
  };
  find.oninput = candidates;
  candidate.onchange = describeModel;
  $("piEntry").onfocus = (e) => e.target.select();
  $("piUse").onclick = () => {
    provider.value = source.value;
    showAccount();
    browse.open = false;
    provider.focus();
  };
  function loadAccounts(result) {
    accounts = result;
    const previous = provider.value;
    provider.replaceChildren(
      ...(accounts?.providers || []).map(
        (x) => new Option(x.provider, x.provider),
      ),
    );
    if (account(previous)) provider.value = previous;
    showAccount();
    if (data) Object.keys(labels).forEach(roleState);
  }
  function retirePrompt() {
    $("piPrompt").replaceChildren();
    $("piContinue").hidden = true;
    $("piCode").textContent = $("piLink").textContent = "";
    $("piLink").removeAttribute("href");
    $("piLink").hidden = $("piCode").hidden = true;
  }
  function clearSignIn() {
    clearTimeout(nextPoll);
    phase = "idle";
    $("piCancel").disabled = false;
    $("piApiKey").value = "";
    retirePrompt();
    $("piSignIn").hidden = true;
    provider.disabled =
      $("piModels").disabled =
      $("piAccounts").disabled =
        false;
    pendingId = null;
  }
  const cancel = (id) => auth({ action: "cancel", id }).catch(() => {});
  function stop() {
    version++;
    if (pendingId && phase === "waiting") void cancel(pendingId);
    clearSignIn();
    showAccount();
  }
  function promptFor(result) {
    if (result.url) {
      const url = new URL(result.url);
      if (url.protocol !== "https:" || url.username || url.password)
        throw Error();
      $("piLink").href = url.href;
      $("piLink").textContent = ui("Open " + url.host + " to sign in ↗", url.host + " でログイン ↗");
      $("piLink").hidden = false;
    }
    if (result.code) {
      $("piCode").textContent = result.code;
      $("piCode").hidden = false;
    }
    const prompt = result.prompt;
    $("piContinue").hidden = !prompt;
    if (!prompt) {
      $("piPrompt").replaceChildren();
      return;
    }
    // A browser callback can finish while the owner is entering a fallback code.
    if (
      $("piAnswer")?.dataset.kind === "manual_code" &&
      prompt.type === "manual_code"
    )
      return;
    const select = prompt.type === "select";
    const field = document.createElement(select ? "select" : "input");
    if (select)
      field.append(...prompt.options.map((x) => new Option(x.label, x.id)));
    else {
      field.type = prompt.type === "text" ? "text" : "password";
      field.autocomplete = "off";
      field.spellcheck = false;
    }
    field.id = "piAnswer";
    field.dataset.kind = prompt.type;
    field.required = prompt.type !== "text";
    $("piPrompt").replaceChildren(prompt.message, field);
    field.focus();
  }
  async function authorize(input) {
    if (input.action === "start" || input.action === "key") {
      input.provider = provider.value;
      if (account(input.provider)?.stored) {
        if (
          !confirm(
            ui(
              "Replace saved credentials for " + input.provider + " across projects?",
              "全案件で使用する " + input.provider + " の認証情報を置き換えますか？",
            ),
          )
        )
          return;
        input.replace = true;
      }
    }
    if (input.action === "key") {
      $("piApiKey").value = "";
      phase = "key";
    } else if (input.action === "start") phase = "starting";
    else if (input.action === "cancel") phase = "cancelling";
    const id = ++version;
    provider.disabled =
      $("piModels").disabled =
      $("piAccounts").disabled =
        true;
    browse.open = false;
    browse.hidden = true;
    $("piMethods").hidden = true;
    $("piSignIn").hidden = input.action === "key";
    clearTimeout(nextPoll);
    if (input.action !== "poll") retirePrompt();
    $("piCancel").disabled = phase === "cancelling";
    notice(phase === "key" ? ui("Saving key…", "キーを保存中…")
      : phase === "cancelling" ? ui("Cancelling sign-in…", "キャンセルを確認中…")
      : ui("Waiting for sign-in…", "ログインを待っています…"));
    try {
      const result = await auth(input);
      if (id !== version) {
        if (input.action === "start" && result.state === "pending" && result.id !== pendingId)
          void cancel(result.id);
        return;
      }
      if (result.state === "pending") {
        pendingId = result.id;
        // A cancellation can arrive before the host returns the session ID.
        if (phase === "cancelling" && input.action === "start")
          return authorize({ action: "cancel", id: pendingId });
        phase = result.cancelling ? "cancelling" : "waiting";
        $("piCancel").disabled = phase === "cancelling";
        if (phase === "cancelling") {
          retirePrompt();
          notice(ui("Cancelling sign-in…", "キャンセルを確認中…"));
        } else promptFor(result);
        if (phase === "cancelling" || !result.prompt || result.prompt.type === "manual_code")
          nextPoll = setTimeout(
            () => authorize({ action: "poll", id: pendingId }),
            1200,
          );
        return;
      }
      if (!["saved", "cancelled"].includes(result.state)) throw Error();
      phase = "settling";
      $("piCancel").disabled = true;
      retirePrompt();
      $("piSignIn").hidden = true;
      const outcome = result.state === "saved"
        ? ui("Credential saved for " + provider.value + ".", provider.value + " の認証情報を保存しました。")
        : ui("Sign-in cancelled.", "ログインをキャンセルしました。");
      // An empty account list is safer than another Replace button based on
      // the pre-save credential state. Reopening settings reads it afresh.
      const list = await auth({ action: "list" }).catch(() => null);
      if (id !== version) return;
      clearSignIn();
      loadAccounts(list);
      notice(list ? outcome : outcome + " " + ui(
        "Could not refresh accounts. Reopen settings to check the saved state.",
        "一覧を更新できませんでした。設定を開き直して保存状態をご確認ください。",
      ), list ? "ok" : "err");
    } catch {
      if (id !== version) return;
      if (phase === "cancelling") {
        clearSignIn();
        loadAccounts(null);
        notice(ui("Could not confirm cancellation. Reopen settings to check the account.",
          "キャンセルできたか確認できません。設定を開き直してアカウントを確認してください。"), "err");
      } else {
        stop();
        notice(ui("Could not complete sign-in. Check the Pi account settings and retry.",
          "ログインを完了できませんでした。Pi のアカウント設定を確認して再試行してください。"), "err");
      }
    }
  }
  $("piSettings").onclick = async () => {
    if (!snapshot || panel.open) return;
    if (phase !== "idle") stop();
    data = null;
    accounts = null;
    browse.open = false;
    $("piRows").replaceChildren();
    $("piRecovery").hidden = true;
    $("piPlannerHint").hidden=false;
    $("piPlannerHint").textContent=$("lang").value === "ja"
      ? "Home は質問への回答と結果の報告を担当し、Planner は計画を作成します。別のモデルを選ぶと依頼が両方のプロバイダーに送られ、追加料金がかかる場合があります。" + (snapshot.homePlanner ? "新しい計画には " + snapshot.homePlanner + " を使います。" : "")
      : "Home answers questions and reports results. Planner builds new DAGs. Using different models sends work requests to both providers and may add cost."+(snapshot.homePlanner?" New plans use "+snapshot.homePlanner+".":"");
    scope.replaceChildren(
      new Option(ui("Workspace defaults", "ワークスペース共通設定"), ""),
      ...snapshot.projects.map((p) => new Option(p.id, p.id)),
    );
    scope.value = current;
    tab(false);
    panel.showModal();
    await models();
  };
  scope.onchange = () => {
    if (discard()) void models();
    else scope.value = project;
  };
  $("piSave").onclick = () => models(true);
  $("piAccounts").onclick = () => tab(true);
  $("piModels").onclick = () => tab(false);
  provider.onchange = () => {
    notice();
    showAccount();
  };
  $("piOAuth").onclick = () => authorize({ action: "start" });
  $("piKeyForm").onsubmit = (e) => {
    e.preventDefault();
    const key = $("piApiKey").value;
    void authorize({ action: "key", key });
  };
  $("piResponse").onsubmit = (e) => {
    e.preventDefault();
    if ($("piAnswer"))
      void authorize({
        action: "answer",
        id: pendingId,
        value: $("piAnswer").value,
      });
  };
  $("piCancel").onclick = () => {
    if (phase === "starting") {
      phase = "cancelling";
      $("piCancel").disabled = true;
      notice(ui("Cancelling sign-in…", "キャンセルを確認中…"));
    } else if (phase === "waiting" && pendingId)
      void authorize({ action: "cancel", id: pendingId });
  };
  function closeSettings() {
    if (!discard()) return;
    // The native close event is queued. Clear transient fields before another
    // visit can see them or an outstanding request can update this dialog.
    stop();
    panel.close();
  }
  $("piClose").onclick = closeSettings;
  panel.oncancel = (e) => {
    e.preventDefault();
    closeSettings();
  };
  panel.onclose = () => {
    if (panel.open) return;
    hideTip();
    document.body.append(tip);
  };
}
