import Std

namespace ParallelBaseline

/-- Evidence for one earlier parent of a proposed integration. -/
structure Input where
  completed : Bool
  target : Bool
  workspace : Bool
  branch : Bool
  dependency : Bool
  implementation : Bool
  accepted : Bool
  eligible : Bool
  current : Bool
  passing : Bool
  reviewer : Bool
  commit : Bool

def matchesReceipt (x : Input) : Bool :=
  (x.completed && x.target && x.workspace && x.branch && x.dependency) &&
  (x.implementation && x.accepted && x.eligible && x.current && x.passing) &&
  (x.reviewer && x.commit)

inductive Evidence where
  | changed | ancestor | baseline
  deriving DecidableEq, Repr

def classify (x : Input) (sameHead : Bool) : Evidence :=
  if matchesReceipt x then (if sameHead then .baseline else .ancestor) else .changed

theorem no_transfer (x : Input) (head : Bool)
    (h : classify x head ≠ .changed) :
    x.target = true ∧ x.workspace = true ∧ x.branch = true ∧ x.dependency = true := by
  simp [classify, matchesReceipt] at h
  obtain ⟨_, t, w, b, d, _⟩ := h
  exact ⟨t, w, b, d⟩

theorem current_pass_only (x : Input) (head : Bool)
    (h : classify x head ≠ .changed) :
    x.eligible = true ∧ x.current = true ∧ x.passing = true ∧
    x.reviewer = true ∧ x.commit = true := by
  simp [classify, matchesReceipt] at h
  obtain ⟨_, _, _, _, _, _, _, e, c, p, r, s, _⟩ := h
  exact ⟨e, c, p, r, s⟩

theorem only_recorded_head (x : Input) (head : Bool) :
    classify x head = .baseline ↔ matchesReceipt x = true ∧ head = true := by
  unfold classify
  split <;> simp_all

/-- Git and the host supply these observations for each previous receipt. -/
structure Checked where
  evidence : Evidence
  sealed : Bool
  ancestor : Bool

def valid (x : Checked) : Bool := x.evidence != .changed && x.sealed && x.ancestor

def retain (prior : List Checked) : Bool := prior.all valid

theorem no_lost_parent (prior : List Checked) (x : Checked)
    (ok : retain prior = true) (mem : x ∈ prior) :
    x.evidence ≠ .changed ∧ x.sealed = true ∧ x.ancestor = true := by
  have h := List.all_eq_true.mp ok x mem
  simp [valid] at h
  exact ⟨h.1.1, h.1.2, h.2⟩

end ParallelBaseline

open ParallelBaseline

def main : IO Unit := do
  for i in [:4096] do
    let b := i.testBit
    let x := Input.mk (b 0) (b 1) (b 2) (b 3) (b 4) (b 5)
      (b 6) (b 7) (b 8) (b 9) (b 10) (b 11)
    for result in [:4] do
      let c := classify x (result == 0 || result == 1)
      IO.println s!"{i} {result} {repr c}"
