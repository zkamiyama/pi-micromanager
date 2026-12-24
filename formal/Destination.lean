namespace Destination

-- IDs abstract registered projects. A global conversation has no verified roots.
def resolve (choice : Option Nat) (matchesFound : List Nat) : Option Nat :=
  choice.orElse fun _ => match matchesFound with
  | [p] => some p
  | _ => none

def admit (target : Option Nat) (tasks : List Nat) : Bool :=
  match target with
  | none => false
  | some p => !tasks.isEmpty && tasks.all (· == p)

theorem global_closed (tasks : List Nat) : admit (resolve none []) tasks = false := rfl

theorem ambiguous_closed (p q : Nat) (rest tasks : List Nat) :
    admit (resolve none (p :: q :: rest)) tasks = false := rfl

theorem exact (p : Nat) (tasks : List Nat) :
    admit (some p) tasks = true ↔ tasks ≠ [] ∧ ∀ x ∈ tasks, x = p := by
  cases tasks <;> simp [admit]

-- Both a manual pick and the successful creation receipt carry the chosen ID.
theorem explicit_scope (p : Nat) (roots tasks : List Nat)
    (h : admit (resolve (some p) roots) tasks = true) :
    ∀ x ∈ tasks, x = p := ((exact p tasks).mp h).2

theorem folder_scope (p : Nat) (tasks : List Nat)
    (h : admit (resolve none [p]) tasks = true) :
    ∀ x ∈ tasks, x = p := ((exact p tasks).mp h).2

theorem wrong_project (p x : Nat) (roots tasks : List Nat)
    (member : x ∈ tasks) (wrong : x ≠ p) :
    admit (resolve (some p) roots) tasks = false := by
  cases h : admit (resolve (some p) roots) tasks with
  | false => rfl
  | true => exact False.elim (wrong (explicit_scope p roots tasks h x member))

end Destination

def main : IO Unit := do
  for choice in [none, some 1, some 2] do
    for roots in [[], [1], [2], [1,2]] do
      for tasks in [[],[1],[2],[1,2],[2,1],[1,1]] do
        IO.println (Destination.admit (Destination.resolve choice roots) tasks)
