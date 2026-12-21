// User-selected local files only. Markdown and model messages cannot supply a
// URL, a filesystem path, an active document, or a media element name.
function mediaKind(type) {
  if (/^image\/(png|jpeg|gif|webp|avif)$/.test(type)) return "img";
  if (/^audio\/(mpeg|mp4|ogg|wav|x-wav|webm|flac|aac|opus|x-m4a)$/.test(type))
    return "audio";
  if (/^video\/(mp4|webm|ogg|quicktime)$/.test(type)) return "video";
}

export function previewFile(file, lang = document.documentElement.lang) {
  const ja = /^ja\b/i.test(lang);
  const name = "mm-local-preview";
  // Delay registration so the module can also be imported in Node.
  if (!customElements.get(name)) {
    customElements.define(
      name,
      class extends HTMLElement {
        connectedCallback() {
          this.mount?.();
        }
        disconnectedCallback() {
          this.unmount?.();
        }
      },
    );
  }
  const host = document.createElement(name);
  const frame = document.createElement("figure");
  frame.style.cssText =
    "margin:6px 0;max-width:100%;width:36rem;overflow-wrap:anywhere";
  const caption = document.createElement("figcaption");
  caption.style.cssText =
    "display:flex;align-items:center;gap:8px;margin-bottom:5px";
  const label = document.createElement("bdi");
  label.style.cssText = "flex:1;min-width:0";
  label.textContent = file instanceof File ? file.name : "";
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = ja ? "閉じる" : "Close";
  close.onclick = () => {
    host.dispatchEvent(new CustomEvent("preview-close", { bubbles: true }));
    host.remove();
  };
  caption.append(label, close);
  frame.append(caption);
  host.append(frame);

  function error(message) {
    const alert = document.createElement("div");
    alert.setAttribute("role", "alert");
    alert.textContent = message;
    frame.append(alert);
  }
  const kind = file instanceof File && mediaKind(file.type);
  if (!kind) {
    error(
      ja
        ? "このファイル形式はプレビューできません。"
        : "Unsupported preview format.",
    );
    return host;
  }
  const media = document.createElement(kind);
  media.style.cssText =
    "display:block;max-width:100%;max-height:55vh;object-fit:contain;border-radius:6px";
  if (kind === "img") {
    media.alt = file.name;
    media.decoding = "async";
  } else {
    media.controls = true;
    media.preload = "metadata";
    if (kind === "video") {
      media.playsInline = true;
      media.style.width = "100%";
    }
    media.setAttribute("aria-label", file.name);
  }
  frame.append(media);

  // Home may remain in the DOM while a graph is open. Drop the object URL
  // even then and never restart playback automatically when Home returns.
  let url;
  function release() {
    if (!url) return;
    media.onerror = null;
    if (kind !== "img") media.pause();
    media.removeAttribute("src");
    if (kind !== "img") media.load();
    URL.revokeObjectURL(url);
    url = undefined;
  }
  function failed() {
    host.unmount();
    host.mount = undefined;
    media.remove();
    error(
      ja
        ? "このブラウザでファイルを開けませんでした。"
        : "This browser could not open the file.",
    );
  }
  function refresh() {
    if (!frame.getClientRects().length) return release();
    if (url) return;
    try {
      url = URL.createObjectURL(file);
      media.onerror = failed;
      media.src = url;
    } catch {
      failed();
    }
  }
  const observer = new ResizeObserver(refresh);
  host.mount = () => {
    observer.observe(frame);
    refresh();
  };
  host.unmount = () => {
    observer.disconnect();
    release();
  };
  return host;
}
