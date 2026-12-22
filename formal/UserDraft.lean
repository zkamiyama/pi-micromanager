import Std

/- A single saved revision is shared by tabs, each free to generate its own
   request and batch IDs. A fork is an independently saved edit, even when
   its text equals the original. We assume durable batch admission, unique
   revision IDs and one live workspace owner. -/
namespace UserDraft

inductive Phase where
  | fresh | planning | admitted | interrupted
  deriving DecidableEq

inductive Decision where
  | call | share | replay | block
  deriving DecidableEq, Repr

def next : Phase → Bool → Phase × Decision
  | .fresh, _ => (.planning, .call)
  | .planning, sameRequest => (.planning, if sameRequest then .share else .block)
  | .admitted, sameRequest => (.admitted, if sameRequest then .replay else .block)
  | .interrupted, _ => (.interrupted, .block)

-- Admission is a separate boundary from planning. These traces cover
-- concurrent sends, lost process state and durable approval. A confirmed
-- rejection or answer with no launch ends this attempt outside the model.
inductive Event where
  | submit (sameRequest : Bool)
  | admit | restart

def dispatches (s : Phase) : List Event → Nat
  | [] => 0
  | .admit :: more => dispatches (if s = .planning then .admitted else s) more
  | .restart :: more => dispatches (if s = .planning then .interrupted else s) more
  | .submit same :: more => (if (next s same).2 = .call then 1 else 0) +
                               dispatches (next s same).1 more

theorem single_dispatch (s : Phase) (xs : List Event) :
    dispatches s xs ≤ if s = .fresh then 1 else 0 := by
  induction xs generalizing s with
  | nil => exact Nat.zero_le _
  | cons x more ih =>
    have p : dispatches .planning more = 0 := Nat.eq_zero_of_le_zero (ih .planning)
    have a : dispatches .admitted more = 0 := Nat.eq_zero_of_le_zero (ih .admitted)
    have i : dispatches .interrupted more = 0 := Nat.eq_zero_of_le_zero (ih .interrupted)
    cases x with
    | submit same => cases s <;> cases same <;> simp [dispatches, next, p, a, i]
    | admit =>
      have f : dispatches .fresh more ≤ 1 := ih .fresh
      cases s <;> simp [dispatches, f, p, a, i]
    | restart =>
      have f : dispatches .fresh more ≤ 1 := ih .fresh
      cases s <;> simp [dispatches, f, p, a, i]

-- Acknowledging an older revision must never clear a later edit.
def afterClaim (saved sent : Nat) : Option Nat :=
  if saved = sent then none else some saved

theorem no_resurrection (a : Nat) : afterClaim a a = none := by simp [afterClaim]
theorem edits_survive (a b : Nat) (h : a ≠ b) :
    afterClaim a b = some a := by simp [afterClaim, h]

end UserDraft

open UserDraft

def main : IO Unit := do
  for same in [true,false] do
    IO.println s!"interrupted {same} {repr (next .interrupted same).2}"
    for newer in [true,false] do
      for dropCleanup in [true,false] do
        for restart in [true,false] do
          let pending := (next .planning same).2
          let settled := (next .admitted same).2
          let keep := (afterClaim (if newer then 2 else 1) 1).isSome
          IO.println s!"{same} {newer} {dropCleanup} {restart} {repr pending} {repr settled} {keep}"
