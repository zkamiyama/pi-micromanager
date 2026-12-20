/** Operator-only, read-only projection. No profile, model or network access. */
import {lstatSync,realpathSync} from "node:fs";
import {resolve} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {usageSummary} from "../security/model-usage.js";

const [state,...extra]=process.argv.slice(2);
if(!state||extra.length||state==="--help"){
  console.error("Usage: node dist/commands/usage.js /absolute/path/to/host-state");
  process.exitCode=state==="--help"?0:2;
}else{
  try{
    const path=resolve(state,"run-safety.sqlite");
    const stat=lstatSync(path);
    if(resolve(state)!==state||realpathSync(path)!==path||!stat.isFile()||stat.nlink!==1)
      throw Error("Invalid database path");
    const db=new DatabaseSync(path,{readOnly:true});
    try{console.log(JSON.stringify(usageSummary(db),null,2));}finally{db.close();}
  }catch{
    console.error("Usage unavailable. Check the host state path and start the updated host once.");
    process.exitCode=1;
  }
}
