import Std

namespace RoamIntervention

inductive Step where
  | writing | reviewing | held
  deriving Repr, DecidableEq

inductive Run where
  | writer | reviewer | replacement
  deriving Repr, DecidableEq

structure Match where
  workflow : Bool
  running : Bool
  automatic : Bool
  stopped : Bool
  currentAttempt : Bool
  approvedBranch : Bool
  investigationActive : Bool
  session : Bool

def controls (s : Step) (r : Run) (m : Match) : Bool :=
  m.workflow && m.running && m.automatic && !m.stopped && m.currentAttempt &&
  m.approvedBranch && !m.investigationActive &&
  match r with
    | .writer => s == .writing
    | .reviewer => s == .reviewing
    | .replacement => s == .reviewing && m.session

def answer (s : Step) (r : Run) (m : Match) : Bool :=
  controls s r m && r != .replacement

theorem no_redirect (s : Step) (r : Run) (m : Match)
    (h : controls s r m = true) :
    m.workflow = true ∧ m.currentAttempt = true ∧ m.stopped = false := by
  simp only [controls, Bool.and_eq_true, Bool.not_eq_true'] at h
  exact ⟨h.1.1.1.1.1.1.1, h.1.1.1.2, h.1.1.1.1.2⟩

theorem no_inherited_question (s : Step) (m : Match) :
    answer s .replacement m = false := by
  simp [answer]

theorem replacement_control :
    controls .reviewing .replacement ⟨true, true, true, false, true, true, false, true⟩ = true := by
  decide

/- The planner can finish either side of a host check. A failed check
   never consumes the pending investigation or approves a retry. -/
inductive Attempt where
  | writing | waitingForQC | ready | stopped
  deriving Repr, DecidableEq

structure Pending where
  task : Attempt
  armed : Bool
  deriving DecidableEq

def plan (x : Pending) : Pending := { x with armed := true }

def check (x : Pending) (passed limit : Bool) : Pending :=
  { x with task := if passed then .waitingForQC else if limit then .stopped else .ready }

theorem same_reservation (x : Pending) (passed limit : Bool) :
    plan (check x passed limit) = check (plan x) passed limit := by rfl

theorem no_retry (x : Pending) :
    plan (check x false true) = ⟨.stopped, true⟩ := by rfl

end RoamIntervention
open RoamIntervention

def main : IO Unit := do
  for s in [Step.writing, .reviewing, .held] do
    for r in [Run.writer, .reviewer, .replacement] do
      for i in [:256] do
        let b := i.testBit
        let m := Match.mk (b 0) (b 1) (b 2) (b 3) (b 4) (b 5) (b 6) (b 7)
        IO.println s!"live {repr s} {repr r} {i} {controls s r m} {answer s r m}"
  let x : Pending := ⟨.writing, false⟩
  for passed in [false, true] do
    for limit in [false, true] do
      for first in [false, true] do
        let y := if first then check (plan x) passed limit else plan (check x passed limit)
        IO.println s!"plan {passed} {limit} {first} {repr y.task} {y.armed}"
