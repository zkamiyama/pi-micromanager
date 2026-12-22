import Std

/- One editor belongs to a project, workflow, task and recorded run. An
   unrelated delivery result, like an unrelated refresh, cannot erase it.
   The message ID and edit generation are abstract, collision-free values. -/
namespace OwnerMessages

inductive Reply where
  | ok | failed | uncertain | unknown
  deriving DecidableEq, Repr

inductive Outcome where
  | accepted | failed | unconfirmed
  deriving DecidableEq, Repr

def classify (expected actual : Nat) (reply : Reply) : Outcome :=
  if expected ≠ actual then .unconfirmed
  else match reply with
    | .ok => .accepted
    | .failed => .failed
    | _ => .unconfirmed

def keep (expected actual sent edited : Nat) (reply : Reply) : Bool :=
  classify expected actual reply != .accepted || sent != edited

theorem clear_iff (a b s t : Nat) (r : Reply) :
    keep a b s t r = false ↔ a = b ∧ r = .ok ∧ s = t := by
  cases r <;> by_cases h : a = b <;> simp [keep, classify, h]

theorem later_edit_survives (a b s t : Nat) (r : Reply) (newer : t > s) :
    keep a b s t r = true := by
  simp [keep, Nat.ne_of_lt newer]

-- Waiting includes runs for which the proper action is an answer in Home.
structure Target where
  live : Bool
  session : Bool
  waiting : Bool
  archived : Bool
  duplicate : Bool

def addressable (r : Target) : Bool :=
  r.live && r.session && !r.waiting && !r.archived && !r.duplicate

theorem no_interruption (r : Target) (h : addressable r = true) :
    r.waiting = false ∧ r.archived = false ∧ r.duplicate = false := by
  simp [addressable] at h
  exact ⟨h.1.1.2, h.1.2, h.2⟩

-- A reviewed empty excerpt is distinct from the absence of a preview.
-- Equality denotes equality of the shared excerpt under the digest assumption.
def share (seen : Option (List Nat)) (now : List Nat) : Bool :=
  seen == some now

theorem only_reviewed (seen : Option (List Nat)) (now : List Nat)
    (ok : share seen now = true) : seen = some now := by
  simpa [share] using ok

theorem reviewed_empty (now : List Nat) :
    share (some []) now = true ↔ now = [] := by cases now <;> simp [share]

end OwnerMessages
open OwnerMessages

def main : IO Unit := do
  for reply in [Reply.ok, .failed, .uncertain, .unknown] do
    for received in [:2] do
      IO.println s!"reply {repr reply} {received} {repr (classify 1 received reply)}"
  for n in [:32] do
    let t : Target := ⟨n.testBit 0, n.testBit 1, n.testBit 2, n.testBit 3, n.testBit 4⟩
    IO.println s!"target {n} {addressable t}"
  let contents := fun (n : Nat) => (List.range 3).filter (fun i => n.testBit i)
  for before in [:9] do
    for after in [:8] do
      let seen := if before = 8 then none else some (contents before)
      IO.println s!"share {before} {after} {share seen (contents after)}"
