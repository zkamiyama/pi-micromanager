import Std

/- One independent branch sits next to a comparison with or without a
   selectable result. An unanswered question and a queued reply have
   different effects even though both sessions still have an open lease. -/
namespace RecoveryChoices

inductive Branch where
  | stopped | authorized | waiting | queued | stale
  deriving Repr, DecidableEq

inductive Control where
  | active | paused | settling | declined
  deriving Repr, DecidableEq

structure Offers where
  answer : Bool
  retry : Bool
  resume : Bool
  selectWinner : Bool
  retryCandidate : Bool

def offers (b : Branch) (c : Control) (selectable : Bool) : Offers :=
  let paused := c == .paused
  let leasesClosed := b == .stopped || b == .authorized
  { answer := b == .waiting
    retry := paused && b == .stopped
    resume := paused && (b == .authorized || b == .queued)
    selectWinner := selectable && b != .waiting && c != .active && c != .declined
    retryCandidate := !selectable && paused && leasesClosed }

theorem independent (b : Branch) (c : Control) :
    (offers b c true).retry = (offers b c false).retry ∧
    (offers b c true).resume = (offers b c false).resume := by
  exact ⟨rfl, rfl⟩

theorem restart_requires_pause (b : Branch) (c : Control) (s : Bool)
    (h : (offers b c s).resume = true) :
    c = .paused ∧ (b = .authorized ∨ b = .queued) := by
  simpa [offers] using h

theorem queued_reply (s : Bool) :
    (offers .queued .paused s).resume = true ∧
    (offers .queued .paused s).answer = false ∧
    (offers .queued .paused s).retryCandidate = false := by
  simp [offers]

theorem choose_or_retry (b : Branch) (c : Control) (s : Bool) :
    ((offers b c s).selectWinner && (offers b c s).retryCandidate) = false := by
  cases s <;> simp [offers]

end RecoveryChoices

open RecoveryChoices

def main : IO Unit := do
  for b in [Branch.stopped, .authorized, .waiting, .queued, .stale] do
    for c in [Control.active, .paused, .settling, .declined] do
      for s in [false, true] do
        let o := offers b c s
        IO.println s!"{repr b} {repr c} {s} {o.answer} {o.retry} {o.resume} {o.selectWinner} {o.retryCandidate}"
