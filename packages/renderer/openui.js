import { parse } from "@openuidev/lang-core";
import { mediaType } from "./paths.js";

// The OpenUI Lang parser maps positional arguments to these named properties.
// There are no tools, bindings, data queries, custom actions or expression runtime.
const catalog = new Map([
  ["Home", { params: [{ name: "views", required: true }] }],
  ["ProjectOverview", { params: [] }],
  ["DAGProgress", { params: [] }],
  ["QCComparison", { params: [] }],
  ["AgentActivity", { params: [] }],
  ["CostSummary", { params: [] }],
  ["ArtifactGallery", { params: [{ name: "paths", required: true }] }],
]);

export const overviewProgram =
  "root = Home([ProjectOverview(), DAGProgress(), QCComparison(), AgentActivity(), CostSummary()])";

// One complete, static expression. Bound depth and reject references before
// parsing. Only a media path may be a string. All other values belong to Studio.
export function parseHomeUI(source) {
  if (typeof source !== "string" || source.length > 2400) return;
  const shape = source.replace(/"[^"\r\n]*"/g, '""');
  if (
    !/^\s*root\s*=\s*Home\s*\(\s*\[[A-Za-z\s(),[\]"]+\]\s*\)\s*$/.test(shape) ||
    shape.split("(").length > catalog.size + 1 ||
    shape.split("[").length > 3 ||
    shape.split('"').length > 17
  )
    return;
  try {
    const { root, meta } = parse(source, catalog, "Home");
    if (
      !root ||
      root.partial ||
      root.hasDynamicProps ||
      root.typeName !== "Home" ||
      meta.statementCount !== 1 ||
      meta.incomplete ||
      meta.errors.length ||
      meta.unresolved.length ||
      meta.orphaned.length
    )
      return;
    const views = root.props.views;
    if (!Array.isArray(views) || !views.length || views.length >= catalog.size)
      return;
    const seen = new Set();
    const calls = [];
    for (const view of views) {
      const name = view?.typeName;
      if (
        view?.type !== "element" ||
        view.partial ||
        view.hasDynamicProps ||
        !catalog.has(name) ||
        name === "Home" ||
        seen.has(name)
      )
        return;
      seen.add(name);
      if (name === "ArtifactGallery") {
        const paths = view.props.paths;
        if (
          !Array.isArray(paths) ||
          !paths.length ||
          paths.length > 8 ||
          paths.some((path) => !mediaType(path)) ||
          new Set(paths).size !== paths.length
        )
          return;
        calls.push(name + "(" + JSON.stringify(paths) + ")");
      } else calls.push(name + "()");
    }
    // OpenUI recovers from some syntax errors for streaming. Never accept a
    // recovered prefix, trailing input or an implicit argument in a final reply.
    const compact = source.replace(/"[^"]*"|\s+/g, (part) =>
      part[0] === '"' ? part : "",
    );
    if (compact !== "root=Home([" + calls.join(",") + "])") return;
    return views;
  } catch {
    return;
  }
}
