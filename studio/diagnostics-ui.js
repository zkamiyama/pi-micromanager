(() => {
  let count = 0;
  setInterval(() => {
    count = 0;
  }, 10000);
  // Retry only bounded diagnostic events. Never replay a failed operation.
  const backlog = [];
  function send(body) {
    void fetch("/api/diagnostics.event", {
      method: "POST",
      headers: {
        Authorization:
          "Bearer " +
          (location.hash.slice(1) || sessionStorage.getItem("owner")),
        "Content-Type": "application/json",
      },
      body,
      keepalive: true,
    }).catch(() => {
      if (backlog.length < 24) backlog.push(body);
    });
  }
  setInterval(() => {
    if (navigator.onLine) for (const body of backlog.splice(0, 4)) send(body);
  }, 5000);
  const report = (kind, data = {}) => {
    try {
      if (++count > 40) return;
      const body = JSON.stringify({
        kind,
        ...data,
        action: window.studioClick,
        width: innerWidth,
        height: innerHeight,
        clientTime: Date.now(),
      });
      if (body.length <= 600) send(body);
    } catch {}
  };
  addEventListener(
    "click",
    (e) => {
      const control = e.target.closest?.("button,select");
      if (!control) return;
      window.studioClick = crypto.randomUUID();
      report("browser.click", { control: control.id });
      setTimeout(() => {
        window.studioClick = undefined;
      }, 0);
    },
    true,
  );
  addEventListener("error", (e) =>
    report("browser.error", {
      name: e.error?.name,
      frames: [
        {
          file: /\/(?:workspace|supervision-ui|home-ui|diagnostics-ui)\.js$/.test(
            e.filename,
          )
            ? e.filename.split("/").pop()
            : undefined,
          line: e.lineno,
          column: e.colno,
        },
      ],
    }),
  );
  addEventListener("unhandledrejection", (e) =>
    report("browser.rejection", {
      name: typeof e.reason?.name === "string" ? e.reason.name : undefined,
    }),
  );
  addEventListener("DOMContentLoaded", () => {
    const box = $("diagnosticDialog"),
      status = $("diagnosticStatus"),
      details = $("diagnosticData"),
      ask = $("diagnosticAsk"),
      draft = $("diagnosticDraft"),
      answer = $("diagnosticAnswer");
    const refresh = $("diagnosticRefresh"),
      download = $("diagnosticDownload"),
      progress = $("diagnosticProgress");
    const view = crypto.randomUUID();
    let phase = "empty",
      ticket,
      result,
      exporting = false;
    // Collecting an excerpt and making a paid call have different lifetimes.
    // Closing the dialog is a visibility change only. A fresh preview is
    // explicit once a consultation has been submitted.
    function enter(next) {
      phase = next;
      ask.disabled = phase !== "ready";
      refresh.disabled =
        phase === "collecting" || phase === "consulting" || exporting;
      download.disabled = phase === "collecting" || exporting;
      draft.hidden = !result;
    }
    const ja = () => $("lang").value === "ja";
    const say = (jp, en) => (ja() ? jp : en);
    $("diagnostics").onclick = () => {
      box.showModal();
      $("diagnosticTitle").textContent = say("診断", "Diagnostics");
      $("diagnosticDownload").textContent = say(
        "全案件の ZIP を保存",
        "Download workspace ZIP",
      );
      $("diagnosticClose").textContent = say("閉じる", "Close");
      $("diagnosticNote").textContent = say(
        "ZIP は全案件の履歴を含みます。共有前に確認してください。下記の抜粋だけを Home のモデルに送れます。利用料が発生する場合があります。",
        "ZIP includes all projects. Inspect it before sharing. Only the excerpt below goes to the Home model if you choose to send it. Charges may apply.",
      );
      draft.textContent = say("修正依頼を下書き", "Draft repair request");
      ask.textContent = say("抜粋を送信して診断", "Send excerpt for diagnosis");
      refresh.textContent = say("抜粋を更新", "Refresh excerpt");
      if (!exporting && (phase === "empty" || phase === "ready"))
        void collect();
    };
    async function collect() {
      ticket = result = undefined;
      enter("collecting");
      details.textContent = answer.textContent = progress.textContent = "";
      status.textContent = say("収集中…", "Collecting…");
      try {
        const p = await api("diagnostics.preview", {
          view,
          lang: $("lang").value,
        });
        ticket = p.ticket;
        status.textContent =
          "Home · " +
          p.model +
          " · " +
          p.payload.findings.length +
          say(" 件の確認候補", " leads") +
          " · " +
          p.payload.gaps.length +
          say(" 件の取得制限", " source gaps");
        details.textContent = JSON.stringify(p.payload, null, 2);
        enter("ready");
      } catch (e) {
        enter("failed");
        status.textContent = e.message;
      }
    }
    refresh.onclick = collect;
    $("diagnosticClose").onclick = () => box.close();
    download.onclick = async () => {
      exporting = true;
      enter(phase);
      progress.textContent = say("ZIP を作成中…", "Preparing ZIP…");
      try {
        const response = await fetch("/api/diagnostics.zip", {
          method: "POST",
          headers: {
            Authorization: "Bearer " + token,
            "Content-Type": "application/json",
          },
          body: "{}",
        });
        if (!response.ok)
          throw Error(
            say(
              "保存失敗。診断 CLI を試してください。",
              "Export failed. Try the diagnostic CLI.",
            ),
          );
        const a = document.createElement("a");
        a.href = URL.createObjectURL(await response.blob());
        a.download = "studio-diagnostics.zip";
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 30000);
        progress.textContent = say(
          "ダウンロードを開始しました。",
          "Download started.",
        );
      } catch (e) {
        progress.textContent = e.message;
      } finally {
        exporting = false;
        enter(phase);
      }
    };
    ask.onclick = async () => {
      if (phase !== "ready") return;
      enter("consulting");
      progress.textContent = "";
      answer.textContent = say(
        "診断中です。この画面を閉じても診断は続きます。同じタブで診断を開くと結果を確認できます。",
        "Consulting Home… Close and reopen Diagnostics in this tab to check the result.",
      );
      try {
        const response = await api("diagnostics.ask", {
          ticket,
          confirm: true,
        });
        result = response;
        answer.textContent = Object.entries(response)
          .map(
            ([k, value]) =>
              (ja()
                ? {
                    diagnosis: "原因候補",
                    evidence: "根拠",
                    uncertainty: "未確認",
                    repair: "修正案",
                    regression: "回帰テスト",
                  }[k]
                : k) +
              "\n" +
              value,
          )
          .join("\n\n");
        enter("answered");
      } catch (e) {
        enter("failed");
        answer.textContent =
          e.message +
          say(
            " 再試行する場合は抜粋を更新し、送信内容をもう一度確認してください。",
            " Refresh the excerpt and review it before sending again.",
          );
      }
    };
    draft.onclick = () => {
      if (!result) return;
      if (
        hubInput.value ||
        hubInput.readOnly ||
        attachment ||
        $("attachedQuery").value
      ) {
        progress.textContent = say(
          "先に Home の送信完了を待ち、入力内容と添付を確認して入力欄を空にしてください。",
          "Wait for Home to finish, then clear the composer and detach any image or evidence first.",
        );
        return;
      }
      box.close();
      showHome();
      hubInput.value = [
        say(
          "対象リポジトリを確認し、診断仮説を再現テストで検証してから修正してください。",
          "Verify the target repository and reproduce before fixing.",
        ),
        result.diagnosis.slice(0, 180),
        result.evidence.slice(0, 150),
        result.repair.slice(0, 300),
        result.regression.slice(0, 240),
      ]
        .join("\n")
        .slice(0, 1000);
      hubInput.dispatchEvent(new Event("input"));
      hubInput.focus();
    };
  });
  window.reportStudioFailure = (op) =>
    report(op ? "browser.network" : "browser.disconnect", { op });
})();
