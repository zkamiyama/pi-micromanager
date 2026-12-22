import Std

/- A held implementation has one completed review, one investigator and one
   synthesis. Evidence belongs to a specific attempt, run and intervention.
   The host can withhold a decision until it has the sealed report, even
   when the deterministic reducer would accept it. -/
namespace HeldEvidence

inductive Verdict where
  | pass | fail | inconclusive
  deriving DecidableEq, Repr

inductive Alternatives where
  | single | unspent | spent
  deriving DecidableEq, Repr

structure Evidence where
  attempt : Bool
  run : Bool
  investigator : Bool
  investigationDone : Bool
  synthesis : Bool
  synthesisDone : Bool
  qcRoom : Bool
  report : Bool

def complete (e : Evidence) : Bool :=
  e.attempt && e.run && e.investigator && e.investigationDone && e.synthesis && e.synthesisDone

inductive Decision where
  | accept | retry | retire

def valid (e : Evidence) (a : Alternatives) (v : Verdict) (d : Decision) : Bool :=
  complete e && match d with
    | .accept => v == .pass
    | .retry => e.qcRoom && a != .spent
    | .retire => a == .spent && v != .pass

def offered (e : Evidence) (a : Alternatives) (v : Verdict) (d : Decision) :=
  e.report && valid e a v d

theorem offer_requires_all_evidence (e : Evidence) (a : Alternatives) (v : Verdict)
    (d : Decision) (h : offered e a v d = true) :
    e.report = true ∧ e.attempt = true ∧ e.run = true ∧ e.investigator = true ∧
    e.investigationDone = true ∧ e.synthesis = true ∧ e.synthesisDone = true := by
  have validEvidence := (Bool.and_eq_true _ _).mp h
  have done := ((Bool.and_eq_true _ _).mp validEvidence.2).1
  exact ⟨validEvidence.1, by simpa [complete, and_assoc] using done⟩

theorem spent_has_one_exit (e : Evidence) (v : Verdict)
    (h : complete e = true) (r : e.report = true) :
    offered e .spent v .retry = false ∧
    (offered e .spent v .accept != offered e .spent v .retire) = true := by
  cases v <;> simp [offered, valid, h, r] <;> decide

def encode (f : Decision → Bool) : Nat :=
  (if f .accept then 1 else 0) + (if f .retry then 2 else 0) + (if f .retire then 4 else 0)

end HeldEvidence
open HeldEvidence

def main : IO Unit := do
  for a in [Alternatives.single, .unspent, .spent] do
    for v in [Verdict.pass, .fail, .inconclusive] do
      for i in [:256] do
        let b := i.testBit
        let e := Evidence.mk (b 0) (b 1) (b 2) (b 3) (b 4) (b 5) (b 6) (b 7)
        IO.println s!"{repr a} {repr v} {i} {encode (valid e a v)} {encode (offered e a v)}"
