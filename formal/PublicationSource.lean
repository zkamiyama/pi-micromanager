import Std

namespace PublicationSource

inductive Status where
  | passed | integrated | held
  deriving DecidableEq, Repr

structure Review where
  implementation : Bool
  localComparison : Bool
  attempted : Bool
  current : Bool
  passed : Bool
  superseded : Bool

def accepted (s : Status) (r : Review) : Bool :=
  (s == .passed || s == .integrated) && r.implementation && !r.localComparison &&
  r.attempted && r.current && r.passed && !r.superseded

def finalSource (s : Status) (r : Review) (requiresPass : Bool) : Bool :=
  requiresPass && accepted s r

theorem current_attempt (s : Status) (r : Review) (h : accepted s r = true) :
    r.attempted = true ∧ r.current = true ∧ r.passed = true ∧ r.superseded = false := by
  simp [accepted, and_assoc] at h
  exact h.2.2.2

theorem held_is_blocked (r : Review) : accepted .held r = false := by
  simp [accepted]

theorem local_stays_local (s : Status) (r : Review) (localOnly : r.localComparison = true) :
    accepted s r = false := by
  simp [accepted, localOnly]

theorem final_uses_same_gate (s : Status) (r : Review) (pass : Bool)
    (h : finalSource s r pass = true) : pass = true ∧ accepted s r = true := by
  simpa [finalSource] using h

end PublicationSource

open PublicationSource

def main : IO Unit := do
  for status in [Status.passed, .integrated, .held] do
    for i in [:128] do
      let b := i.testBit
      let r := Review.mk (b 0) (b 1) (b 2) (b 3) (b 4) (b 5)
      IO.println s!"{repr status} {i} {accepted status r} {finalSource status r (b 6)}"
