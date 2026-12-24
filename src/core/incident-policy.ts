// A question belongs to one scoped run. Revisions authorize writes but
// never name history. See formal/QuestionHistory.lean.
export function questionKey(scope:string, workflow:string, task:string, run:string, input:string) {
  return JSON.stringify(["clarification",scope,workflow,task,run,input]);
}

export function mayLearn(automatic:boolean, complete:boolean, verified:boolean,
  samePost:boolean, validChoice:boolean) {
  return automatic && complete && verified && samePost && validChoice;
}

// The store checks these facts while holding the project writer lock.
export function mayAppendLesson(safe:boolean, current:boolean, sameProject:boolean,
  room:boolean, duplicate:boolean) {
  return safe && current && sameProject && room && !duplicate;
}
