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
export function diagnosticHome(planner, consult) {
  let pending,
    active = false;
  return {
    preview(payload, lang) {
      const model = planner();
      const ticket = randomUUID();
      pending = {
        ticket,
        model,
        payload: {
          language: lang === "ja" ? "Japanese" : "English",
          ...payload,
        },
        expires: Date.now() + 300000,
      };
      return {
        ticket,
        model: model.label ?? model.provider + " / " + model.model,
        payload: pending.payload,
      };
    },
    async ask({ ticket, confirm }) {
      const p = pending;
      if (
        !p ||
        confirm !== true ||
        ticket !== p.ticket ||
        Date.now() >= p.expires ||
        JSON.stringify(planner()) !== JSON.stringify(p.model) ||
        active
      )
        throw Error("Review a fresh diagnostic preview first.");
      pending = undefined;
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
