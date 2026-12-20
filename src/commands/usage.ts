/** Operator-only, read-only projection. No profile, model or network access. */
import {lstatSync,realpathSync} from "node:fs";
import {resolve} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {usageSummary} from "../security/model-usage.js";

const args=process.argv.slice(2);
const planner=args[0]==="--planner";
const [state,...extra]=planner?args.slice(1):args;
if(!state||extra.length||state==="--help"){
  console.error("Usage: node dist/commands/usage.js [--planner] /absolute/path/to/state");
  process.exitCode=state==="--help"?0:2;
}else{
  try{
    const path=resolve(state,planner?"planner-usage.sqlite":"run-safety.sqlite");
    const stat=lstatSync(path);
    if(resolve(state)!==state||realpathSync(path)!==path||!stat.isFile()||stat.nlink!==1)
      throw Error("Invalid database path");
    const db=new DatabaseSync(path,{readOnly:true});
    try{console.log(JSON.stringify(usageSummary(db,planner?"studio-routing":"durable"),null,2));}finally{db.close();}
  }catch{
    console.error(planner?"Planning usage unavailable. Check the workspace state path and whether the planner has run.":
      "Usage unavailable. Check the host state path and start the updated host once.");
    process.exitCode=1;
  }
}
