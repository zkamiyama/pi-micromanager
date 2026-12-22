import Std

/- One Start click authorizes one edition of a preview. Restoring the
   previous wording after an edit still creates a new edition. At dispatch
   the host checks must have succeeded and the panel must still exist. -/
namespace OwnerLaunch

structure Review where
  edition : Nat
  present : Bool
  verified : Bool

def dispatch (approved : Nat) (s : Review) : Option Nat :=
  if s.present && s.verified && approved == s.edition then some approved else none

theorem exact_review (approved sent : Nat) (s : Review) :
    dispatch approved s = some sent ↔
    s.present ∧ s.verified ∧ approved = s.edition ∧ approved = sent := by
  simp [dispatch, and_assoc]

theorem edits_revoke (approved edits : Nat) (s : Review)
    (h : s.edition = approved + edits + 1) : dispatch approved s = none := by
  have different : approved ≠ s.edition := by omega
  simp [dispatch, different]

theorem fresh_review (n : Nat) :
    dispatch n ⟨n, true, true⟩ = some n := by simp [dispatch]

inductive Action where
  | unchanged | retarget | revert | rewrite | reports | cancel | failedSave
  deriving Repr, DecidableEq

open Action

def after : Action → Review
  | unchanged => ⟨0, true, true⟩
  | cancel => ⟨0, false, true⟩
  | failedSave => ⟨0, true, false⟩
  | revert => ⟨2, true, true⟩
  | retarget | rewrite | reports => ⟨1, true, true⟩

end OwnerLaunch

open OwnerLaunch OwnerLaunch.Action

def main : IO Unit := do
  for a in [unchanged, retarget, revert, rewrite, reports, cancel, failedSave] do
    let s := after a
    let first := dispatch 0 s
    -- After a blocked check the owner can repair the draft and press Start again.
    let retry := if first.isNone then dispatch s.edition {s with verified := true} else none
    IO.println s!"{repr a} {first.isSome} {retry.isSome}"
