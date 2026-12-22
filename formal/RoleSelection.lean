import Std

/- A model identifies a provider and model pair. Menu position, label and
   effort do not establish independence. A workspace edit also affects the
   projects that inherit only some of its roles. -/
namespace RoleSelection

structure Roles where
  worker : Nat
  reviewer : Nat
  architect : Nat
  supervised : Bool

structure Policy where
  separate : Bool
  cascade : Bool

def valid (p : Policy) (r : Roles) : Bool :=
  (!p.separate || r.worker != r.reviewer) &&
  (!p.cascade || r.supervised) &&
  (!r.supervised || r.architect != r.reviewer)

theorem separate_review (r : Roles) (cascade : Bool)
    (h : valid ⟨true, cascade⟩ r = true) : r.worker ≠ r.reviewer := by
  simp [valid] at h
  exact h.1.1

theorem cascade_admission (r : Roles) (separate : Bool)
    (h : valid ⟨separate, true⟩ r = true) :
    r.supervised = true ∧ r.architect ≠ r.reviewer := by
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
  | 3 => {r with architect := 2}
  | 4 => {r with supervised := true}
  | 5 => {r with supervised := false}
  | _ => r

end RoleSelection
open RoleSelection

def main : IO Unit := do
  for k in [:4] do
    let p : Policy := ⟨k.testBit 0, k.testBit 1⟩
    for scope in [:7] do
      -- The initial profile must be valid. Explicitly disabling a mandatory
      -- supervisor is impossible. 0 is a project, 1..6 are workspace edits.
      if scope = 6 && p.cascade then continue
      for n in [:128] do
        let r : Roles := ⟨identity (n % 4), identity (n / 4 % 4),
                          identity (n / 16 % 4), n.testBit 6⟩
        let edits := if scope = 0 then [(p, r)]
          else [(⟨false, false⟩, r), (p, inherited r (scope - 1))]
        IO.println s!"{k} {scope} {n} {canSave edits}"
