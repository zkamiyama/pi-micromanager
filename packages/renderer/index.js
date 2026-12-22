import { renderWorkspaceMarkdown } from "./markdown.js";

const styles = `
.mm-message {min-width:0; max-width:100%; overflow-wrap:anywhere; white-space:normal; line-height:1.55; text-align:start}
.mm-message > :first-child {margin-top:0}
.mm-message :is(h1,h2,h3,h4,h5,h6) {font-size:1.08em;font-weight:bold;margin:.8em 0 .3em}
.mm-message :is(p,ol,ul,blockquote) {margin:.35em 0}
.mm-message ul {list-style:disc;padding-inline-start:1.5em}
.mm-message ol {list-style:decimal;padding-inline-start:1.5em}
.mm-message a {color:inherit;text-decoration:underline;text-underline-offset:.16em}
.mm-message blockquote {border-inline-start:3px solid #8992bd;padding-inline-start:.8em}
.mm-message .table-scroll,.mm-message pre {display:block;overflow:auto;max-width:100%;margin:.55em 0}
.mm-message table {border-collapse:collapse;font:inherit;width:max-content;max-width:none}
.mm-message :is(td,th) {padding:.35em .75em;border:1px solid #8b95ac66;max-width:32em}
.mm-message :is(pre,code,th) {background:#8699c41c}
.mm-message pre[hidden] {display:none}
.mm-message pre {padding:.7em;border-radius:6px}
.mm-message code {font: .93em/1.5 monospace; padding:.08em .2em}
.mm-message pre code {background:transparent;white-space:pre;padding:0}
.mm-message iframe {border:0;width:100%;background:white;border-radius:6px;display:block;margin-block:.5em}
.mm-message button {font:inherit;font-size:.85em;cursor:pointer}
`;
export { styles };

// No file lookup or model-supplied URL is involved in diagram rendering.
function diagram(source, ja) {
  const code = source.firstElementChild.textContent;
  if (code.length > 16000) return;
  const toggle = document.createElement("button");
  toggle.type = "button";
  const label = ja ? "図を表示" : "Show diagram";
  toggle.textContent = label;
  source.before(toggle);
  let frame, cancel;
  toggle.onclick = () => {
    if (frame) {
      cancel?.();
      frame.remove();
      frame = undefined;
      toggle.textContent = label;
      source.hidden = false;
      return;
    }
    frame = document.createElement("iframe");
    frame.title = ja ? "Mermaid 図" : "Mermaid diagram";
    frame.sandbox = "allow-scripts";
    frame.referrerPolicy = "no-referrer";
    frame.src = "/diagram.html";
    toggle.textContent = ja ? "コードを表示" : "Show source";
    const current = frame;
    const end = () => {
      window.removeEventListener("message", receive);
      clearTimeout(timer);
    };
    const fail = () => {
      end();
      if (frame !== current) return;
      frame.remove();
      frame = undefined;
      source.hidden = false;
      toggle.textContent = ja
        ? "図の描画に失敗しました。再試行"
        : "Diagram failed. Retry";
    };
    const receive = (event) => {
      if (frame !== current || !current.isConnected) return end();
      if (event.source !== current.contentWindow || event.origin !== "null")
        return;
      if (event.data?.type === "mermaid-ready") {
        current.contentWindow.postMessage(
          { type: "mermaid-render", text: code },
          "*",
        );
      } else if (
        event.data?.type === "mermaid-rendered" &&
        Number.isFinite(event.data.height)
      ) {
        current.height = String(
          Math.min(720, Math.max(96, event.data.height + 24)),
        );
        source.hidden = true;
        end();
      } else if (event.data?.type === "mermaid-error") fail();
    };
    cancel = end;
    const timer = setTimeout(fail, 15000);
    window.addEventListener("message", receive);
    source.before(frame);
  };
}

/** Only the Studio host supplies the isolated /diagram.html resource. */
export function renderMessage(
  text,
  { diagrams = false, lang = "en", mediaControl } = {},
) {
  const root = document.createElement("div");
  root.className = "mm-message";
  const raw = String(text ?? "");
  try {
    if (raw.length > 100000) return literal(root, raw);
    const media = new Set();
    root.append(renderWorkspaceMarkdown(raw, media));
    if (mediaControl) for (const path of media) root.append(mediaControl(path));
    if (diagrams) {
      for (const block of root.querySelectorAll("pre > code.language-mermaid"))
        diagram(block.parentElement, lang === "ja");
    }
    return root;
  } catch {
    return literal(root, raw);
  }
}

function literal(root, text) {
  root.textContent = text;
  root.style.whiteSpace = "pre-wrap";
  return root;
}

export { commandOutcome } from "./workspace-state.js";
