import { nextAttempt } from "../dist/automation/attempt.js";

const same = (a,b) => a.provider === b.provider && a.model === b.model;
const check = ok => { if (!ok) throw Error("Review the task and model settings again."); };

export function attemptSettings(ledger, project, workspace, input, task, catalog, distinct) {
  const {workflowId, taskId, generation, change} = input;
  const record = ledger.get(project,workspace,workflowId);
  check(record?.generation === generation && record.config.runtime === "durable");
  const {models} = record.config;
  const base = {implementer:models.implementer, qc:models.qc};
  if(task.spec.model){
    const raw=task.spec.model, cut=raw.indexOf("/");
    base.implementer={...base.implementer,...(cut>0 && {provider:raw.slice(0,cut)}),model:raw.slice(cut+1)};
  }
  const index = value => catalog.models.findIndex(m => same(value,m));
  const levels = catalog.levels[index(base.implementer)] ?? [];
  const failures=task.qcFailureStreak ?? (task.lastQc?.verdict==="fail"?1:0);
  const current=ledger.attemptPolicy(project,workspace,workflowId,taskId);
  const choose = value => {
    if (value === null) return null;
    check(value && Object.keys(value).length===2 && Number.isSafeInteger(value.index));
    const entry = catalog.models[value.index];
    check(entry && entry.provider!=="agy" && catalog.levels[value.index]?.includes(value.effort));
    return {...entry,effort:value.effort};
  };
  if(change!==null){
    check(change && change.version===current.version && change.catalog===catalog.revision &&
      typeof change.auto==="boolean" && Object.keys(change).length===5);
    const implementer=choose(change.implementer), qc=choose(change.qc);

    if(distinct){
      if (implementer) check(!same(implementer,base.qc));
      if (qc) check(!same(qc,base.implementer));
      if (implementer && qc) check(!same(implementer,qc));
    }
    if(change.auto)check(levels.includes(base.implementer.effort??"low"));
    ledger.saveAttempt(project,workspace,workflowId,taskId,generation,{
      version:current.version, implementer, qc,
      auto:change.auto?{...base.implementer,levels}:null,
    });
  }
  const policy=ledger.attemptPolicy(project,workspace,workflowId,taskId);
  const row = role => {
    const picked=policy[role];
    return {base:base[role], pending:picked?{index:index(picked),effort:picked.effort}:null,
      effective:nextAttempt(policy,role,base[role],failures).model};
  };
  return {version:policy.version,auto:!!policy.auto,canAuto:levels.includes(base.implementer.effort??"low"),
    failures, implementer:row("implementer"),qc:row("qc")};
}
