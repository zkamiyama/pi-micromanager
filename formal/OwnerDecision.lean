import Std

/- The owner has inspected an intervention during a two-way comparison.
   Closing the diagnosis spends no attempt. The sibling still needs its own
   proof and a separate selection before ordinary work can use the result. -/
namespace OwnerDecision

inductive Budget where
  | ordinary | remaining | exhausted
  deriving Repr, DecidableEq

inductive Verdict where
  | pass | fail | inconclusive
  deriving Repr, DecidableEq

structure Review where
  budget : Budget
  verdict : Verdict
  currentAttempt : Bool
  sameRun : Bool
  synthesisDone : Bool
  deriving Repr

def mayClose (r : Review) : Bool :=
  r.budget == .exhausted && r.verdict != .pass &&
  r.currentAttempt && r.sameRun && r.synthesisDone

def offer (r : Review) (sealedReport : Bool) : Bool :=
  sealedReport && mayClose r

theorem close_requires_evidence (r : Review) (proof : Bool) (h : offer r proof = true) :
    proof = true ∧ r.budget = .exhausted ∧ r.verdict ≠ .pass ∧
    r.currentAttempt = true ∧ r.sameRun = true ∧ r.synthesisDone = true := by
  simpa [offer, mayClose, and_assoc] using h

theorem final_failure_has_exit (v : Verdict) (failed : v ≠ .pass) :
    offer ⟨.exhausted, v, true, true, true⟩ true = true := by
  cases v <;> simp_all [offer, mayClose]

inductive Parent where
  | failed | held | passed | integrated | undecided
  deriving Repr, DecidableEq

inductive Gate where
  | completed | qc_finalized | qc_passed | integrated
  deriving Repr, DecidableEq

-- Ordinary consumers include read-only tasks. An intervention's own
-- investigators have a distinct gate on the held parent.
def ready (parent : Parent) (gate : Gate) (current : Bool) : Bool :=
  current && match parent with
    | .held | .undecided => false
    | .failed => gate == .qc_finalized
    | .passed => gate != .integrated
    | .integrated => true

theorem no_early_release (p : Parent) (d : Gate) (current : Bool)
    (h : ready p d current = true) :
    current = true ∧ p ≠ .held ∧ p ≠ .undecided := by
  cases p <;> simp_all [ready]

end OwnerDecision
open OwnerDecision

def main : IO Unit := do
  for b in [Budget.ordinary, .remaining, .exhausted] do
    for v in [Verdict.pass, .fail, .inconclusive] do
      for n in [:16] do
        let r : Review := ⟨b, v, n.testBit 0, n.testBit 1, n.testBit 2⟩
        IO.println s!"review {repr b} {repr v} {n} {mayClose r} {offer r (n.testBit 3)}"
  for p in [Parent.failed, .held, .passed, .integrated, .undecided] do
    for d in [Gate.completed, .qc_finalized, .qc_passed, .integrated] do
      for current in [false, true] do
        IO.println s!"gate {repr p} {repr d} {current} {ready p d current}"
