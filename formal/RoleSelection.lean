import Std

/- A model identifies a provider and model pair. Menu position, label and
   effort do not establish independence. A workspace edit also affects the
   projects that inherit only some of its roles. -/
namespace RoleSelection

structure Roles where
  worker : Nat
  reviewer : Nat
  architect : Option Nat
  supervised : Bool

structure Policy where
  separate : Bool
  cascade : Bool

def valid (p : Policy) (r : Roles) : Bool :=
  (!p.separate || r.worker != r.reviewer) &&
  (!p.cascade || r.supervised) &&
  (!r.supervised || (r.architect.isSome && r.architect != some r.reviewer))

theorem separate_review (r : Roles) (cascade : Bool)
    (h : valid ⟨true, cascade⟩ r = true) : r.worker ≠ r.reviewer := by
  simp [valid] at h
  exact h.1.1

theorem cascade_admission (r : Roles) (separate : Bool)
    (h : valid ⟨separate, true⟩ r = true) :
    r.supervised = true ∧ r.architect.isSome = true ∧ r.architect ≠ some r.reviewer := by
  simp [valid] at h
  exact ⟨h.1.2, by simpa [h.1.2] using h.2⟩

def canSave (edits : List (Policy × Roles)) : Bool :=
  edits.all fun (p, r) => valid p r

theorem every_affected_scope (edits : List (Policy × Roles)) (p : Policy) (r : Roles)
    (h : canSave edits = true) (e : (p, r) ∈ edits) : valid p r = true := by
  exact List.all_eq_true.mp h (p, r) e

-- Entry 3 is a second listing of model 1. The project may fix a single
-- role in the workspace configuration. Editing it directly pins all roles.
def identity (i : Nat) := if i = 3 then 1 else i

def inherited (r : Roles) : Nat → Roles
  | 1 => {r with worker := 0}
  | 2 => {r with reviewer := 1}
  | 3 => {r with architect := some 2}
  | 4 => {r with supervised := true}
  | 5 => {r with supervised := false}
  | 6 => {r with architect := none}
  | _ => r

end RoleSelection
open RoleSelection

def main : IO Unit := do
  for k in [:4] do
    let p : Policy := ⟨k.testBit 0, k.testBit 1⟩
    for scope in [:8] do
      -- 0 edits the project, 1..7 edit defaults. A required supervisor
      -- cannot start disabled or with an effort-only Architect override.
      if scope >= 6 && p.cascade then continue
      for n in [:128] do
        let r : Roles := ⟨identity (n % 4), identity (n / 4 % 4),
                          some (identity (n / 16 % 4)), n.testBit 6⟩
        let edits := if scope = 0 then [(p, r)]
          else [(⟨false, false⟩, r), (p, inherited r (scope - 1))]
        IO.println s!"{k} {scope} {n} {canSave edits}"
