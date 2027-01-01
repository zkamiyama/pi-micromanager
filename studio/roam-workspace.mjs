// Only the trusted account's owner facet can reach this socket. Project the
// specific owner operations here, never hand a browser the Studio control plane.
import { archiveOperation } from "./roam-archive.mjs";
import { dagOperation } from "./roam-dag.mjs";
import { knowledgeOperation } from "./roam-knowledge.mjs";
import { rolesOperation } from "./roam-roles.mjs";
import { goalOperations } from "./roam-goals.mjs";
import { homeOperations } from "./roam-home.mjs";

export function ownerOperations(engine, instance, notify, projectFlow) {
  const goals = goalOperations(engine, notify);
  const home = homeOperations(engine, instance, notify, projectFlow);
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
        case "archive.page": case "archive.save":
          result = await archiveOperation(engine, goals, home, op, input); break;
        case "goal.yolo": result = engine.setLocalMode(input); break;
        case "attempts.get":
          if (Object.keys(input).length !== 1 || typeof input.project !== "string") return denied;
          result = engine.attemptLimit(input.project); break;
        case "attempts.set":
          if (Object.keys(input).length !== 3 || typeof input.project !== "string" ||
              typeof input.version !== "string" || !(input.limit === null || Number.isSafeInteger(input.limit))) return denied;
          result = await engine.setAttemptLimit(input); break;
        case "repository.get":
          if (Object.keys(input).length !== 1 || typeof input.project !== "string") return denied;
          result = engine.repository(input.project); break;
        case "repository.set":
          if (Object.keys(input).length !== 3 || typeof input.project !== "string" ||
              typeof input.version !== "string" || !(input.source === null || typeof input.source === "string")) return denied;
          result = await engine.setRepository(input); break;
        case "goal.create":
          if (Object.keys(input).length !== 1 || typeof input.project !== "string") return denied;
          result = await engine.createProject(input.project); break;
        case "goal.match": result = { project: engine.projectAt(input.folder) }; break;
        case "goal.diagnostics": // owner socket only, not in the browser command schema
        case "goal.submit": case "goal.context": case "goal.status": case "goal.start":
          result = await goals.invoke(op, input); break;
        case "home.lesson":
          if(Object.keys(input).length!==5 || !["project","workflowId","id","taskId","text"].every(k=>typeof input[k]==="string"))return denied;
          result=await engine.execute(op,input); break;
        case "home.cards": case "home.reply": case "home.ask": case "home.advice":
          result = await home.invoke(op, input); break;
        case "node.timeline": case "node.errors": case "node.rebuild": case "node.attempt": case "node.info": case "node.act":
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
  return { request, drain: () => Promise.all([goals.drain(), home.drain()]) };
}
