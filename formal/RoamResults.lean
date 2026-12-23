import Std

/- A completion badge refers to one current Home report. The host determines
   the selected steps, checks seals and supplies the latest QC identities.
   Abstract numbers stand for opaque task, run and commit identities. -/
namespace RoamResults

abbrev Stamp := Nat × Nat

structure Receipt where
  task : Nat
  run : Nat
  commit : Nat
  deriving DecidableEq

inductive Phase where
  | sealed | running | waiting | queued | stopping | unsealed
  deriving DecidableEq, Repr

structure Dashboard where
  paused : Bool
  reportReady : Bool
  reconciling : Bool
  starting : Bool
  settling : Bool
  active : Bool
  pendingApproval : Bool
  unfinishedInvestigation : Bool
  phase : Phase

def quiet (d : Dashboard) : Bool :=
  d.paused && d.reportReady && !d.reconciling && !d.starting && !d.settling &&
  !d.active && !d.pendingApproval && !d.unfinishedInvestigation && d.phase == .sealed

-- A counter of successful steps loses the association with each reviewed
-- commit. Require a permutation of the exact receipts, in any display order.
def showResult (d : Dashboard) (current report : Stamp) (valid : Bool)
    (selected delivered : List Receipt) : Bool :=
  decide (quiet d = true ∧ current = report ∧ valid = true ∧ selected ≠ [] ∧
    (selected.map Receipt.task).Nodup ∧ delivered.Perm selected)

theorem no_stale_result (d : Dashboard) (v w : Stamp) (ok : Bool) (xs ys : List Receipt)
    (stale : v ≠ w) : showResult d v w ok xs ys = false := by
  simp [showResult, stale]

theorem no_unfinished_work (d : Dashboard) (v w : Stamp) (ok : Bool) (xs ys : List Receipt)
    (shown : showResult d v w ok xs ys = true) :
    d.paused = true ∧ d.phase = .sealed ∧ d.active = false ∧
    d.pendingApproval = false ∧ d.unfinishedInvestigation = false := by
  rw [showResult, decide_eq_true_eq] at shown
  have h := shown.1
  simp [quiet, and_assoc] at h
  obtain ⟨paused, _, _, _, _, idle, resolved, investigated, sealed⟩ := h
  exact ⟨paused, sealed, idle, resolved, investigated⟩

theorem no_missing_or_duplicate (d : Dashboard) (v w : Stamp) (ok : Bool)
    (xs ys : List Receipt) (shown : showResult d v w ok xs ys = true) :
    xs ≠ [] ∧ (ys.map Receipt.task).Nodup ∧ ∀ proof, proof ∈ xs ↔ proof ∈ ys := by
  rw [showResult, decide_eq_true_eq] at shown
  obtain ⟨_, _, _, nonempty, unique, perm⟩ := shown
  exact ⟨nonempty, (perm.map Receipt.task).nodup_iff.mpr unique,
    fun _ => perm.symm.mem_iff⟩

theorem verified_can_finish (d : Dashboard) (v : Stamp) (xs : List Receipt)
    (ready : quiet d = true) (nonempty : xs ≠ []) (unique : (xs.map Receipt.task).Nodup) :
    showResult d v v true xs xs.reverse = true := by
  rw [showResult, decide_eq_true_eq]
  exact ⟨ready, rfl, rfl, nonempty, unique, List.reverse_perm xs⟩

def sample (bits : Nat) (phase : Phase) : Dashboard :=
  let b := bits.testBit
  ⟨!b 0, !b 1, b 2, b 3, b 4, b 5, b 6, b 7, phase⟩

def a : Receipt := ⟨1, 1, 1⟩
def b : Receipt := ⟨2, 2, 2⟩

-- The validity bit includes the current verdict, terminal status and
-- well-formed host identifiers. The adapter supplies each concrete example.
def evidence : List (String × List Receipt × List Receipt × Bool) := [
  ("normal", [a,b], [a,b], true), ("reverse", [a,b], [b,a], true),
  ("empty", [], [], true), ("missing", [a,b], [a], true),
  ("duplicate", [a,b], [a,a], true), ("extra", [a,b], [a,b,b], true),
  ("otherStep", [a,b], [a,{ b with task := 3 }], true),
  ("oldRun", [a,b], [a,{ b with run := 3 }], true),
  ("oldCommit", [a,b], [a,{ b with commit := 3 }], true),
  ("held", [a,b], [a,b], false), ("failed", [a,b], [a,b], false),
  ("badCommit", [a,b], [a,b], false), ("badRun", [a,b], [a,b], false),
  ("badPost", [a,b], [a,b], false), ("twoPosts", [a,b], [a,b], false),
  ("missingResults", [a,b], [], false)]

end RoamResults

open RoamResults

def main : IO Unit := do
  for phase in [Phase.sealed, .running, .waiting, .queued, .stopping, .unsealed] do
    for i in [:256] do
      let shown := showResult (sample i phase) (1,1) (1,1) true [a,b] [b,a]
      IO.println s!"guard {repr phase} {i} {shown}"
  for (name, xs, ys, valid) in evidence do
    for revision in [:3] do
      for generation in [:3] do
        let shown := showResult (sample 0 .sealed) (1,1) (revision,generation) valid xs ys
        IO.println s!"proof {name} {revision} {generation} {shown}"
