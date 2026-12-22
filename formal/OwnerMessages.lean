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

-- A clarification can outlive its Home card. A recorded answer remains
-- queued until the scheduler admits it. Stop intent takes precedence.
inductive Activity where
  | inactive | working | waiting | queued | stopping
  deriving DecidableEq, Repr

structure Target where
  live : Bool
  session : Bool
  question : Bool
  archived : Bool
  duplicate : Bool
  answered : Bool
  stopping : Bool
  parked : Bool

def activity (r : Target) : Activity :=
  if !r.live || r.archived then .inactive
  else if r.stopping then .stopping
  else if r.answered then .queued
  else if r.question || r.parked then .waiting
  else .working

def addressable (r : Target) : Bool :=
  activity r == .working && r.session && !r.duplicate

theorem no_interruption (r : Target) (h : addressable r = true) :
    r.question = false ∧ r.archived = false ∧ r.duplicate = false ∧
    r.answered = false ∧ r.stopping = false ∧ r.parked = false := by
  simp [addressable, activity] at h
  repeat' split at h
  all_goals simp_all

theorem answer_is_not_admission (r : Target)
    (live : r.live = true) (visible : r.archived = false)
    (answered : r.answered = true) (proceed : r.stopping = false) :
    activity r = .queued ∧ addressable r = false := by
  simp [activity, addressable, live, visible, answered, proceed]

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
  for n in [:256] do
    let t : Target := ⟨n.testBit 0, n.testBit 1, n.testBit 2, n.testBit 3,
      n.testBit 4, n.testBit 5, n.testBit 6, n.testBit 7⟩
    IO.println s!"target {n} {addressable t} {repr (activity t)}"
  let contents := fun (n : Nat) => (List.range 3).filter (fun i => n.testBit i)
  for before in [:9] do
    for after in [:8] do
      let seen := if before = 8 then none else some (contents before)
      IO.println s!"share {before} {after} {share seen (contents after)}"
