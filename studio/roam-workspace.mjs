// Only the trusted account's owner facet can reach this socket. Project the
// specific owner operations here, never hand a browser the Studio control plane.
import { dagOperation } from "./roam-dag.mjs";
import { knowledgeOperation } from "./roam-knowledge.mjs";
import { rolesOperation } from "./roam-roles.mjs";
import { goalOperations } from "./roam-goals.mjs";

export function ownerOperations(engine, instance, notify) {
  const goals = goalOperations(engine, notify);
  async function request(command) {
    const denied = { ok: false, error: "Workspace unavailable or request out of date." };
    if (!command || Object.keys(command).length !== 3 || command.instance !== instance ||
        typeof command.op !== "string" || typeof command.payload !== "string" ||
        command.payload.length > 131072) return denied;
    const { op } = command;
    try {
      const input = JSON.parse(command.payload, (key, value) => {
        if (["__proto__", "constructor", "prototype"].includes(key)) throw Error("Invalid property");
        return value;
      });
      if (!input || typeof input !== "object" || Array.isArray(input)) return denied;
      let result;
      switch (op) {
        case "goal.submit": case "goal.context": case "goal.status": case "goal.start":
          result = await goals.invoke(op, input); break;
        case "node.info": case "node.act":
          result = await engine.node(op, input); break;
        case "dag.info": case "dag.preview": case "dag.apply":
          result = await dagOperation(engine, op, input); break;
        case "roles.list": case "roles.check": case "roles.save":
          result = await rolesOperation(engine, op, input); break;
        case "knowledge.list": case "knowledge.save": case "knowledge.forget":
        case "knowledge.preview": case "knowledge.search":
          result = await knowledgeOperation(engine, op, input); break;
        default: return denied;
      }
      const value = JSON.stringify(result);
      if (!value || Buffer.byteLength(value) > 393216) return denied;
      return { ok: true, value };
    } catch (error) {
      return error?.publicMessage === true ? { ok: false, error: error.message.slice(0, 400) } : denied;
    }
  }
  return { request, drain: goals.drain };
}
