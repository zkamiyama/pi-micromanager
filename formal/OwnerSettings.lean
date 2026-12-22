import Std

/- The owner edits a copy of the settings as they were at a particular
   point in history. A later refresh does not change the base of that edit.
   For project settings compare the normalized content (under the assumption
   of distinct fingerprints). For a workflow compare control generations,
   which can change even when the configuration is restored. -/
namespace OwnerSettings

inductive Scope where
  | project | workflow
  deriving DecidableEq

abbrev History := List Nat

def base : Scope → History → Option Nat
  | .project, h => h.getLast?
  | .workflow, h => if h.isEmpty then none else some h.length

def save (scope : Scope) (seen current : History) (value : Nat) : History :=
  if base scope seen = base scope current then current ++ [value] else current

theorem conflict_preserves (s : Scope) (seen current : History) (value : Nat)
    (h : base s seen ≠ base s current) : save s seen current value = current := by
  simp [save, h]

theorem fresh_applies (s : Scope) (current : History) (value : Nat) :
    (save s current current value).getLast? = some value := by
  simp [save]

theorem first_writer (s : Scope) (a b : Nat) :
    save s [] (save s [] [] a) b = [a] := by
  cases s <;> simp [save, base]

def histories : Nat → List History
  | 0 => [[]]
  | n + 1 => (histories n).flatMap fun h => [h ++ [1], h ++ [2]]

end OwnerSettings

open OwnerSettings

-- A third distinct configuration attempts a save based on every prefix.
def main : IO Unit := do
  for n in [:4] do
    for h in histories n do
      for i in [:n+1] do
        let last := fun scope => (save scope (h.take i) h 3).getLast?.getD 0
        IO.println s!"h{String.join (h.map toString)} {i} {last .project} {last .workflow}"
