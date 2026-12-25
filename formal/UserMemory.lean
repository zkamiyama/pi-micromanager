import Std

/- Observable promises for an owner asking a question, attaching a matching QC
   citation and reviewing which project notes will go to Home. Model row IDs
   abstract the public/redacted ledger projection. Provider delivery and hash
   collision resistance are outside the model. -/
namespace UserMemory

inductive Purpose where
  | diagnostic | intake | report | plan | unknown

def history : Purpose → Bool → Bool
  | .report, _ => true
  | .plan, separate => !separate
  | _, _ => false

theorem retired (externalChat : Bool) : history .intake externalChat = false := rfl

theorem singleChat : history .plan false = true ∧ history .report false = true ∧
    history .plan true = false := by decide

theorem isolated (separate : Bool) :
    history .diagnostic separate = false ∧ history .unknown separate = false :=
  ⟨rfl, rfl⟩

def permit (preview : Option (List Nat)) (actual : List Nat) : Bool :=
  match preview with
  | none => true
  | some notes => decide (notes = actual)

theorem preview_binds (notes actual : List Nat)
    (ok : permit (some notes) actual = true) : notes = actual := by
  simpa [permit] using ok

-- Stable matching-first excerpt. Preserve the complete original order within
-- hits and misses. Any positive budget includes the first public match.
def excerpt (budget : Nat) (hits others : List Nat) := (hits ++ others).take budget

theorem preserves_hit (budget row : Nat) (otherHits rest : List Nat) :
    row ∈ excerpt (budget+1) (row :: otherHits) rest := by
  simp [excerpt]

theorem bounded (budget : Nat) (hits rest : List Nat) :
    (excerpt budget hits rest).length ≤ budget := by
  simp [excerpt, Nat.min_le_left]

def encode (xs : List Nat) : String := String.intercalate "," (xs.map toString)

def selected (n mask : Nat) := (List.range n).filter (fun i => mask.testBit i)
end UserMemory

open UserMemory
def main : IO Unit := do
  for separate in [true,false] do
    for (name, role) in [("diagnose_workspace",Purpose.diagnostic),
        ("home_intake",.intake), ("home_update",.report),
        ("propose_workspace_plan",.plan), ("other",.unknown)] do
      IO.println s!"purpose {name} {separate} {history role separate}"
  -- Each possible combination of matches in eight public fields.
  for mask in [:256] do
    let hits := selected 8 mask
    let rest := (List.range 8).filter (fun i => !mask.testBit i)
    IO.println s!"excerpt {mask} {encode (excerpt 2 hits rest)} {encode (excerpt 3 hits rest)}"
  -- Distinguish an unbound preview from a preview that selected zero notes.
  for requested in [:9] do
    let before := if requested = 8 then none else some (selected 3 requested)
    for actual in [:8] do
      IO.println s!"notes {requested} {actual} {permit before (selected 3 actual)}"
