import { randomUUID } from "node:crypto";
import { instructions } from "./diagnostic-export.mjs";
import { publicText } from "../dist/automation/public-evidence.js";

const fields = ["diagnosis", "evidence", "uncertainty", "repair", "regression"];
const tool = {
  name: "diagnose_workspace",
  description: "Return advice only. Use short Git references.",
  parameters: {
    type: "object",
    additionalProperties: false,
    required: fields,
    properties: Object.fromEntries(fields.map((k) => [k, { type: "string" }])),
  },
};
export function diagnosticHome(planner, consult, now = Date.now) {
  // Reviewing another excerpt in a second tab must not replace the first.
  // Limit retained excerpts even if an owner never confirms a preview.
  const pending = new Map();
  let active = false;
  return {
    preview(payload, lang, view) {
      // Older clients share a single slot. Refresh retires the prior ticket
      // in this view even if its five-minute window is still open.
      if (
        view !== undefined &&
        (typeof view !== "string" || !/^[a-f0-9-]{36}$/.test(view))
      )
        throw Error("Invalid diagnostic view.");
      const model = planner();
      const ticket = randomUUID();
      for (const [id, entry] of pending)
        if (entry.view === view || entry.expires <= now())
          pending.delete(id);
      if (pending.size >= 8) pending.delete(pending.keys().next().value);
      const entry = {
        view,
        model,
        payload: {
          language: lang === "ja" ? "Japanese" : "English",
          ...payload,
        },
        expires: now() + 300000,
      };
      pending.set(ticket, entry);
      return {
        ticket,
        model: model.label ?? model.provider + " / " + model.model,
        payload: entry.payload,
      };
    },
    async ask({ ticket, confirm }) {
      const p = pending.get(ticket);
      if (
        !p ||
        confirm !== true ||
        now() >= p.expires ||
        JSON.stringify(planner()) !== JSON.stringify(p.model)
      )
        throw Error("Review a fresh diagnostic preview first.");
      if (active)
        throw Error(
          "Another diagnosis is in progress. Try again when it finishes.",
        );
      pending.delete(ticket);
      active = true;
      try {
        const response = await consult(
          p.payload,
          tool,
          instructions +
            " Respond in the requested language. Use diagnose_workspace once. Use at most 700 characters per field. Do not include private reasoning or commands.",
          p.model,
        );
        if (
          !response ||
          Object.keys(response).length !== fields.length ||
          fields.some(
            (k) =>
              typeof response[k] !== "string" ||
              !response[k].trim() ||
              response[k].length > 700,
          )
        )
          throw Error("Invalid diagnostic response.");
        return Object.fromEntries(
          fields.map((k) => [k, publicText(response[k], 700)]),
        );
      } finally {
        active = false;
      }
    },
  };
}
