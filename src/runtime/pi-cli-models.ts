import {homedir} from "node:os";
import {join} from "node:path";

// Only the owner of this host can opt in, never a request or project file.
export function useCliModels(authPath?:string){
  return process.env.MM_PI_CLI_MODELS==="1" && authPath===join(homedir(),".pi","agent","auth.json");
}

export function modelOptions(authPath?:string){
  if(authPath && useCliModels(authPath))return {authPath,allowModelNetwork:false};
  return {allowModelNetwork:false,refreshOnCreate:false,...(authPath?{authPath,modelsPath:null}:{})};
}
