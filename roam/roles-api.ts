export const roleNames = ["home", "planner", "implementer", "qc", "architect", "supervisor"] as const;
export type Role = (typeof roleNames)[number];
export type Selection = Record<Role, number | null>;

export type Efforts = Record<Role, string | null>;
export type RoleSettings = {
	levels?: string[][];
	efforts?: Efforts;
	revision: string;
	models: { provider: string; model: string }[];
	roles: Selection;
	overridden: boolean;
	projectRoles: Role[];
};

export type Conflict = { project: string; issue: "qc" | "unassigned" | "architect" | "supervisor" };
type Target = { efforts?: Efforts; project: string; revision: string };

export interface RolesApi {
	"roles.list": [{ project: string }, RoleSettings];
	"roles.check": [Target & { roles: Selection }, { conflict: Conflict | null }];
	"roles.save": [Target & { roles: Selection | null }, RoleSettings];
}
