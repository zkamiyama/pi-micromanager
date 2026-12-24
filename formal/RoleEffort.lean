namespace RoleEffort

-- None is an unset override. A disabled or inherited role has no model.
def allowed (catalog : Nat → List Nat) (model effort : Option Nat) : Bool :=
  match effort, model with
  | none, _ => true
  | some _, none => false
  | some e, some m => (catalog m).contains e

def submit (catalog : Nat → List Nat) (model effort : Option Nat) : Option (Option Nat × Option Nat) :=
  if allowed catalog model effort then some (model, effort) else none

theorem unsupported (catalog : Nat → List Nat) (m e : Nat) (h : e ∉ catalog m) :
    submit catalog (some m) (some e) = none := by
  simp [submit, allowed, h]

theorem disabled (catalog : Nat → List Nat) (e : Nat) :
    submit catalog none (some e) = none := rfl

theorem exact_level (catalog : Nat → List Nat) (m e : Nat) (h : e ∈ catalog m) :
    submit catalog (some m) (some e) = some (some m, some e) := by
  simp [submit, allowed, h]

def valid (catalog : Nat → List Nat) (roles : List (Option Nat × Option Nat)) : Bool :=
  roles.all (fun r => allowed catalog r.1 r.2)

theorem all_scoped (catalog : Nat → List Nat) (roles : List (Option Nat × Option Nat))
    (ok : valid catalog roles = true) (m e : Nat) (row : (some m, some e) ∈ roles) :
    e ∈ catalog m := by
  have h := List.all_eq_true.mp ok _ row
  simpa [allowed] using h

def wire (e : Option Nat) : Option Nat :=
  if e == some 0 then none else e

theorem explicit_off : wire (some 0) = none := rfl
theorem forward (e : Nat) : wire (some (e+1)) = some (e+1) := by simp [wire]
end RoleEffort

def main : IO Unit := do
  for mask in [:128] do
    let supported := (List.range 7).filter (fun i => mask.testBit i)
    let catalog := fun m : Nat => if m == 0 then supported else []
    for model in [none, some 0, some 1] do
      for e in none :: (List.range 7).map some do
        IO.println (RoleEffort.allowed catalog model e)
