import Std

namespace CoreDiagnosis

inductive Verdict where
  | pass | fail | inconclusive
  deriving Repr, DecidableEq

structure Evidence where
  currentAttempt : Bool
  currentReview : Bool
  finished : Bool
  sealed : Bool
  spareQc : Bool

def matchesReview (e : Evidence) : Bool :=
  e.currentAttempt && e.currentReview && e.finished

def close (e : Evidence) (v : Verdict) (used ceiling : Nat) : Bool :=
  matchesReview e && v != .pass && ceiling ≤ used

def rework (e : Evidence) (used ceiling : Nat) : Bool :=
  matchesReview e && used < ceiling && e.spareQc

def accept (e : Evidence) (v : Verdict) : Bool :=
  matchesReview e && v == .pass

theorem closure_spends_nothing (e : Evidence) (v : Verdict) (used ceiling : Nat)
    (closed : close e v used ceiling = true) :
    rework e used ceiling = false ∧ accept e v = false := by
  simp [close] at closed
  simp [rework, accept, Nat.not_lt.mpr closed.2, closed.1.2]

theorem exhausted_review_has_exit (e : Evidence) (v : Verdict) (used ceiling : Nat)
    (exhausted : ceiling ≤ used) (h : matchesReview e = true) :
    (close e v used ceiling || accept e v) = true := by
  cases v <;> simp [close, accept, h, exhausted]

def decisions (e : Evidence) (v : Verdict) (used ceiling : Nat) : Nat :=
  (if accept e v then 1 else 0) + (if rework e used ceiling then 2 else 0) +
  (if close e v used ceiling then 4 else 0)

def offered (e : Evidence) (v : Verdict) (used ceiling : Nat) : Nat :=
  if e.sealed then decisions e v used ceiling else 0

theorem no_unverified_offer (e : Evidence) (v : Verdict) (used ceiling : Nat)
    (missing : e.sealed = false) : offered e v used ceiling = 0 := by
  simp [offered, missing]

end CoreDiagnosis

open CoreDiagnosis

def main : IO Unit := do
  for verdict in [Verdict.pass, .fail, .inconclusive] do
    for ceiling in [2, 3, 4] do
      for i in [:32] do
        let b := i.testBit
        let e := Evidence.mk (b 0) (b 1) (b 2) (b 3) (b 4)
        IO.println s!"{repr verdict} {ceiling} {i} {decisions e verdict 3 ceiling} {offered e verdict 3 ceiling}"
