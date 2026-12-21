// One queue per Home project. File bytes stay in this tab until Submit.
function homeFiles() {
  const queues = new Map();
  const consent = new Map();
  const form = $("hubForm"),
    picker = $("filePicker"),
    tray = $("fileTray");
  const t = (ja, en) => ($("lang").value === "ja" ? ja : en);
  const selection = () => queues.get(current) ?? [];
  function remove(project, item) {
    item.row?.remove();
    queues.set(
      project,
      (queues.get(project) ?? []).filter((x) => x !== item),
    );
    render();
  }
  function render() {
    $("attachFiles").textContent = t("＋ 添付", "+ Attach");
    $("recentFiles").textContent = t("履歴", "Recent");
    tray.replaceChildren();
    for (const [project, items] of queues)
      for (const item of items)
        if (item.row) item.row.hidden = project !== current;
    if (!selection().length) return;
    element(
      tray,
      "span",
      t(
        "送信時にStudioに保存し、内容をHome・Plannerに共有。DAGは開始前に確認します。",
        "Send saves files in Studio and shares content with Home and Planner. Review before starting.",
      ),
    );
    if (
      homeProfile().nativeMedia &&
      selection().some(
        (item) =>
          /^(audio|video)\//.test(item.type) ||
          /\.(mp3|wav|aac|webm|mov|mp4|flac|m4a|ogg)$/i.test(item.name),
      )
    ) {
      const label = element(tray, "label", "");
      const check = element(label, "input", "");
      check.id = "originalMedia";
      check.type = "checkbox";
      check.style.width = "auto";
      check.checked = consent.get(current) ?? true;
      check.disabled = hubInput.readOnly;
      check.onchange = () => consent.set(current, check.checked);
      label.append(
        t(
          " 音声・動画をモデルで解析（Astraは音声と要求した映像区間、Geminiは原本を送信。料金に影響）",
          " Share audio and requested video segments with Astra or original media with Gemini (affects cost)",
        ),
      );
    }
    for (const item of selection()) {
      const row = element(
        tray,
        "div",
        item.name + " · " + Math.ceil(item.size / 1024) + " KB",
      );
      const b = element(row, "button", t("外す", "Remove"));
      b.type = "button";
      b.disabled = hubInput.readOnly;
      b.onclick = () => remove(current, item);
    }
  }
  function add(items) {
    if (hubInput.readOnly) return;
    const next = selection().slice(),
      project = current;
    const added = [];
    for (const f of items) {
      if (next.some((x) => (f.id ? x.id === f.id : x.file === f))) continue;
      if (
        !f.size ||
        next.length >= 4 ||
        next.reduce((n, x) => n + x.size, f.size) > 16 * 1024 ** 2
      ) {
        show(
          t("添付できません", "Cannot attach"),
          t(
            "空でないファイルを4件、合計16 MiBまで選べます。",
            "Choose up to four non-empty files, 16 MiB total.",
          ),
        );
        return;
      }
      const item = {
        name: f.name,
        type: f.type,
        size: f.size,
        id: f.id,
        file: f instanceof File ? f : null,
      };
      next.push(item);
      added.push(item);
    }
    queues.set(project, next);
    for (const item of added) {
      if (!item.file || !/^(image|audio|video)\//.test(item.file.type))
        continue;
      const view = MicromanagerRenderer.previewFile(item.file, $("lang").value);
      const box = hubMessage(t("送信予定の添付", "Pending attachment"), true);
      item.row = box.parentElement;
      view.addEventListener(
        "preview-close",
        () => {
          if (!hubInput.readOnly) remove(project, item);
        },
        { once: true },
      );
      box.append(view);
    }
    render();
    hubInput.focus();
  }
  $("attachFiles").onclick = () => picker.click();
  picker.onchange = () => {
    add(Array.from(picker.files));
    picker.value = "";
  };
  $("recentFiles").onclick = async () => {
    const project = current;
    try {
      const { files } = await api("files.list", { project });
      if (current !== project) return;
      show(
        t("添付履歴", "Recent attachments"),
        files.length
          ? t(
              "再利用するファイルを選択。削除しても会話や作成済みのDAGには残ります。",
              "Select to reuse. Removing a file does not erase conversations or tasks.",
            )
          : t("履歴はありません", "No saved files"),
      );
      for (const file of files) {
        const row = element($("detail"), "div", "");
        action(
          row,
          file.name + " · " + new Date(file.at).toLocaleDateString(),
          () => {
            dlg.close();
            if (current === project) add([file]);
          },
        );
        action(row, t("削除", "Delete"), async () => {
          if (
            !confirm(
              t("履歴から削除しますか？", "Delete stored attachment?") +
                " " +
                file.name,
            )
          )
            return;
          await api("files.remove", { project, id: file.id });
          for (const item of queues.get(project) ?? [])
            if (item.id === file.id) remove(project, item);
          row.remove();
        });
      }
    } catch (e) {
      show("Attachments", e.message);
    }
  };
  hubInput.addEventListener("paste", (e) => {
    if (!e.clipboardData?.files.length) return;
    e.preventDefault();
    add([...e.clipboardData.files]);
  });
  for (const event of ["dragover", "drop"])
    form.addEventListener(event, (e) => {
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      form.classList.toggle("dragging", event === "dragover");
      if (event === "drop") add([...e.dataTransfer.files]);
    });
  form.addEventListener("dragleave", () => form.classList.remove("dragging"));
  async function upload(project, items) {
    const ids = [];
    for (const item of items) {
      if (!item.id) {
        const data = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result.split(",")[1]);
          reader.onerror = () => reject(Error("Could not read file"));
          reader.readAsDataURL(item.file);
        });
        item.id = (
          await api("files.put", {
            project,
            name: item.name,
            mime: item.file.type,
            data,
          })
        ).id;
      }
      if (!ids.includes(item.id)) ids.push(item.id);
    }
    return ids;
  }
  return {
    selection,
    render,
    upload,
    clear(project, items) {
      for (const item of items) remove(project, item);
    },
  };
}
