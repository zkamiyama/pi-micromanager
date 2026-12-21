// Adapted from PI WEB's workspaceMarkdown.ts and contentRendering.ts.
// See THIRD_PARTY_NOTICES.md and upstream.json.
import { mediaType } from "./paths.js";
import { marked } from "marked";

const renderer = new marked.Renderer();

// Workspace file bytes are untrusted. Raw HTML must remain visible as text,
// never become nodes that the application can execute or load resources from.
renderer.html = ({ text }) => escapeHtml(text);
renderer.image = ({ text, href }) =>
  escapeHtml(
    mediaType(href)
      ? text || href
      : text === ""
        ? "[Image omitted]"
        : `[Image omitted: ${text}]`,
  );
renderer.checkbox = ({ checked }) => (checked ? "[x] " : "[ ] ");

const native = new marked.Renderer();
const blockLanguages = new Set(["mermaid", "openui"]);
renderer.code = (token) => {
  const lang = token.lang?.trim().toLowerCase();
  return native.code({
    ...token,
    lang: blockLanguages.has(lang) && isClosedFence(token) ? lang : "",
  });
};

function isClosedFence(token) {
  const lines = token.raw.trimEnd().split("\n");
  const opening = /^ {0,3}(`{3,}|~{3,})/u.exec(lines[0] ?? "")?.[1];
  if (opening === undefined || lines.length < 2) return false;
  const closing = /^ {0,3}(`{3,}|~{3,})[ \t]*$/u.exec(lines.at(-1) ?? "")?.[1];
  return closing?.startsWith(opening) === true;
}

const NO_ATTRIBUTES = new Set();

// This is intentionally an allowlist of elements Marked may generate for the
// Markdown features we support. Resource-loading and active elements (including
// img, svg, iframe, input, audio, and video) are deliberately absent.
const GENERATED_MARKDOWN_ATTRIBUTES = {
  a: new Set(["href", "title"]),
  blockquote: NO_ATTRIBUTES,
  br: NO_ATTRIBUTES,
  code: new Set(["class"]),
  del: NO_ATTRIBUTES,
  em: NO_ATTRIBUTES,
  h1: NO_ATTRIBUTES,
  h2: NO_ATTRIBUTES,
  h3: NO_ATTRIBUTES,
  h4: NO_ATTRIBUTES,
  h5: NO_ATTRIBUTES,
  h6: NO_ATTRIBUTES,
  hr: NO_ATTRIBUTES,
  li: NO_ATTRIBUTES,
  ol: new Set(["start"]),
  p: NO_ATTRIBUTES,
  pre: NO_ATTRIBUTES,
  strong: NO_ATTRIBUTES,
  table: NO_ATTRIBUTES,
  tbody: NO_ATTRIBUTES,
  td: new Set(["align"]),
  th: new Set(["align"]),
  thead: NO_ATTRIBUTES,
  tr: NO_ATTRIBUTES,
  ul: NO_ATTRIBUTES,
};

const SAFE_LINK_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);
const SAFE_TABLE_ALIGNMENTS = new Set(["left", "center", "right"]);
const TABLE_SCROLL_CLASS = "table-scroll";

/** Render untrusted workspace Markdown through the dedicated allowlist policy. */
export function renderWorkspaceMarkdown(markdown, media) {
  const generated = marked.parse(markdown, {
    async: false,
    breaks: true,
    gfm: true,
    renderer,
    walkTokens(token) {
      if (token.type === "image" && media.size < 8 && mediaType(token.href))
        media.add(token.href);
    },
  });
  return sanitizeWorkspaceMarkdown(generated);
}

/**
 * Sanitize HTML generated from workspace Markdown. This seam is exported so
 * the element, attribute, and URL policy can be contract-tested directly.
 */
export function sanitizeWorkspaceMarkdown(generatedHtml) {
  const template = document.createElement("template");
  template.innerHTML = generatedHtml;

  for (const element of [...template.content.querySelectorAll("*")]) {
    const tag = element.tagName.toLowerCase();
    const allowedAttributes = GENERATED_MARKDOWN_ATTRIBUTES[tag];
    if (
      !Object.hasOwn(GENERATED_MARKDOWN_ATTRIBUTES, tag) ||
      element.namespaceURI !== "http://www.w3.org/1999/xhtml"
    ) {
      element.remove();
      continue;
    }

    for (const attribute of [...element.attributes]) {
      const name = attribute.name.toLowerCase();
      if (
        !allowedAttributes.has(name) ||
        !isAllowedAttributeValue(tag, name, attribute.value)
      ) {
        element.removeAttribute(attribute.name);
      }
    }

    if (tag === "a") secureWorkspaceMarkdownLink(element);
  }

  wrapTablesInScrollRegions(template.content);
  return template.content;
}

function secureWorkspaceMarkdownLink(element) {
  if (!element.hasAttribute("href")) {
    element.removeAttribute("target");
    element.removeAttribute("rel");
    element.removeAttribute("referrerpolicy");
    return;
  }
  element.setAttribute("target", "_blank");
  element.setAttribute("rel", "noopener noreferrer");
  element.setAttribute("referrerpolicy", "no-referrer");
}

function isAllowedAttributeValue(tag, name, value) {
  if (tag === "code") return value === "language-mermaid" || value === "language-openui";
  if (tag === "a" && name === "href") return isAllowedLink(value);
  if (tag === "ol" && name === "start") return /^-?\d+$/.test(value);
  if ((tag === "td" || tag === "th") && name === "align")
    return SAFE_TABLE_ALIGNMENTS.has(value.toLowerCase());
  return true;
}

function isAllowedLink(value) {
  if (value === "" || hasAsciiControlCharacter(value)) return false;
  try {
    return SAFE_LINK_PROTOCOLS.has(new URL(value).protocol);
  } catch {
    return false;
  }
}

function hasAsciiControlCharacter(value) {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 31 || code === 127) return true;
  }
  return false;
}

// Markdown tables stay readable on narrow panels without accepting any class,
// role, or tabindex values from the untrusted generated HTML.
function wrapTablesInScrollRegions(root) {
  root.querySelectorAll("table").forEach((table) => {
    const wrapper = document.createElement("div");
    wrapper.className = TABLE_SCROLL_CLASS;
    wrapper.setAttribute("role", "region");
    wrapper.setAttribute("aria-label", "Table");
    wrapper.setAttribute("tabindex", "0");
    table.before(wrapper);
    wrapper.append(table);
  });
}

function escapeHtml(text) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
