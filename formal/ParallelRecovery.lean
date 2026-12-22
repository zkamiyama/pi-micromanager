import Std

/- An exhausted step and an independent sibling have both stopped.
   One owner decision may grant one attempt. Starting the workflow
   remains a separate choice and cannot release the sibling. -/
namespace ParallelRecovery

inductive Decision where
  | defer | rethink | reuse | refreshQC | refreshBoth
  deriving Repr, DecidableEq

inductive Budget where
  | available | noAttempt | noReview
  deriving Repr, DecidableEq

inductive Control where
  | paused | active | settling | denied
  deriving Repr, DecidableEq

def retry : Decision → Bool
  | .reuse | .refreshQC | .refreshBoth => true
  | _ => false

def permitted (decision : Decision) (budget : Budget) : Bool :=
  retry decision && budget == .available

def offerStart (choice : Decision) (budget : Budget) (control : Control) : Bool :=
  permitted choice budget && control == .paused

theorem no_implicit_retry (choice : Decision) (b : Budget) (c : Control)
    (offered : offerStart choice b c = true) :
    retry choice = true ∧ b = .available ∧ c = .paused := by
  simp [offerStart, permitted] at offered
  exact ⟨offered.1.1, offered.1.2, offered.2⟩

theorem stopped_peer (b : Budget) (c : Control) :
    offerStart .defer b c = false ∧ offerStart .rethink b c = false := by
  simp [offerStart, permitted, retry]

theorem reachable (choice : Decision) (consent : retry choice = true) :
    offerStart choice .available .paused = true := by
  simp [offerStart, permitted, consent]

end ParallelRecovery
open ParallelRecovery

def main : IO Unit := do
  for d in [Decision.defer, .rethink, .reuse, .refreshQC, .refreshBoth] do
    for b in [Budget.available, .noAttempt, .noReview] do
      for c in [Control.paused, .active, .settling, .denied] do
        IO.println s!"{repr d} {repr b} {repr c} {permitted d b} {offerStart d b c}"
