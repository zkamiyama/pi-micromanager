/** Deterministic workflow action permissions. */
export const PERMISSION_ACTIONS=[
  "git.commit","git.integrate","git.push","github.pr.create","github.pr.merge","deploy.production",
] as const;
export type PermissionAction=typeof PERMISSION_ACTIONS[number];
export type PermissionDecision="allow"|"ask"|"deny";
export interface WorkflowPermissions {
  default?:PermissionDecision;
  actions?:Partial<Record<PermissionAction,PermissionDecision>>;
}
export function permissionDecision(permissions:WorkflowPermissions|undefined,
  action:PermissionAction):PermissionDecision {
  const specified:unknown=permissions?.actions?.[action];
  if(specified!==undefined){
    if(specified!=="allow"&&specified!=="ask"&&specified!=="deny")
      throw new Error("Invalid permission decision for "+action);
    return specified;
  }
  // A fully QC-gated finalization pipeline can merge in YOLO mode.
  // Production deployment remains an independent, human-first capability.
  if(action==="deploy.production")
    return permissions?.default==="deny"?"deny":"ask";
  const fallback:unknown=permissions?.default??"allow";
  if(fallback!=="allow"&&fallback!=="ask"&&fallback!=="deny")
    throw new Error("Invalid default permission decision");
  return fallback;
}
export function validatePermissions(value:unknown):asserts value is WorkflowPermissions {
  if(value===undefined)return;
  if(!value||typeof value!=="object"||Array.isArray(value))
    throw new Error("Permissions must be an object");
  const policy=value as Record<string,unknown>;
  if(Object.keys(policy).some(k=>k!=="default"&&k!=="actions"))
    throw new Error("Unknown permission policy field");
  if(policy.default!==undefined&&
    (typeof policy.default!=="string"||!["allow","ask","deny"].includes(policy.default)))
    throw new Error("Invalid default permission");
  if(policy.actions===undefined)return;
  if(!policy.actions||typeof policy.actions!=="object"||Array.isArray(policy.actions))
    throw new Error("Invalid permission action map");
  for(const [action,decision] of Object.entries(policy.actions)){
    if(!(PERMISSION_ACTIONS as readonly string[]).includes(action))
      throw new Error("Unknown permission action "+action);
    if(decision!=="allow"&&decision!=="ask"&&decision!=="deny")
      throw new Error("Invalid permission decision for "+action);
  }
}

/** Only the two local Git actions can be delegated by a project owner. */
export function localPermissions(enabled = false): WorkflowPermissions {
  if (typeof enabled !== "boolean") throw Error("Invalid local YOLO mode");
  const decision = enabled ? "allow" : "ask";
  return { default: "deny", actions: { "git.commit": decision, "git.integrate": decision } };
}
