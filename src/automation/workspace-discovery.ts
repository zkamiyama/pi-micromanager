import {createHash} from "node:crypto";
import {isAbsolute,resolve} from "node:path";
import type {WorkspaceResolver} from "../host/contract.js";

/** Keep IDs stable for existing Studio state. A short ID is only a lookup
 * key. Resolve it against the current checkout before admitting a Run. */
export function managedWorkspaceId(projectId:string,path:string):string{
  if(!projectId||!isAbsolute(path))
    throw new Error("A managed workspace requires an absolute Worktree path");
  return createHash("sha1").update(projectId+":"+resolve(path)).digest("hex").slice(0,12);
}

export async function resolveManagedGitWorkspace(
  api:WorkspaceResolver,projectId:string,path:string):Promise<string>{
  const candidate=managedWorkspaceId(projectId,path);
  const expectedPath=resolve(path);
  let authority;
  try{authority=await api.resolve({projectId,workspaceId:candidate});}
  catch{
    throw new Error("Studio did not discover the created Git Worktree. "+
      "Check the managed path and the Git worktree list before retrying.");
  }
  if(authority.project.id!==projectId||authority.workspace.id!==candidate||
    authority.workspace.projectId!==projectId||
    resolve(authority.workspace.path)!==expectedPath||
    authority.workspace.isMain||
    authority.workspace.provider?.metadata?.isGitWorktree!==true)
    throw new Error("Workspace authority does not match the created Git Worktree");
  return candidate;
}
