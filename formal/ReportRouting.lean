import Std

/- Report admission at the orchestration boundary. The host supplies the scope
   comparisons and verification facts. Storage, transport and proof collection
   remain outside this model. -/
namespace ReportRouting

structure Version where
  revision : Nat
  generation : Nat

def mayReplace (previous : Option Version) (next : Version) : Bool :=
  match previous with
  | none => true
  | some old => decide (old.revision ≤ next.revision ∧ old.generation ≤ next.generation)

theorem monotone (a b : Version) :
    mayReplace (some a) b = true ↔
      a.revision ≤ b.revision ∧ a.generation ≤ b.generation := by
  simp [mayReplace]

-- A permission can change without advancing the workflow counters.
theorem same_version_refresh (v : Version) : mayReplace (some v) v = true := by
  simp [mayReplace]

theorem successive_refreshes (a b c : Version)
    (hab : mayReplace (some a) b = true) (hbc : mayReplace (some b) c = true) :
    mayReplace (some a) c = true := by
  have ab := (monotone a b).mp hab
  have bc := (monotone b c).mp hbc
  exact (monotone a c).mpr ⟨Nat.le_trans ab.1 bc.1, Nat.le_trans ab.2 bc.2⟩

def mayAnswer (current submitted : Version) (sameRoute sameQuestion pending offered : Bool) : Bool :=
  decide (current.revision = submitted.revision ∧ current.generation = submitted.generation ∧
    sameRoute = true ∧ sameQuestion = true ∧ pending = true ∧ offered = true)

-- Route and question identifiers are opaque. Equal counters alone do not identify a request.
theorem answer_scope (v w : Version) (route target question reply : Nat) (pending offered : Bool)
    (h : mayAnswer v w (decide (route = target)) (decide (question = reply)) pending offered = true) :
    route = target ∧ question = reply ∧ pending = true ∧ offered = true := by
  simp [mayAnswer] at h
  exact h.2.2

theorem stale_answer (v w : Version) (r q p o : Bool)
    (stale : v.revision ≠ w.revision ∨ v.generation ≠ w.generation) :
    mayAnswer v w r q p o = false := by
  apply Bool.eq_false_iff.mpr
  intro h
  simp [mayAnswer] at h
  exact stale.elim (fun hr => hr h.1) (fun hg => hg h.2.1)

theorem choice_required (v w : Version) (r q p : Bool) :
    mayAnswer v w r q p false = false := by
  simp [mayAnswer]

theorem resolved_cannot_authorize (v w : Version) (r q o : Bool) :
    mayAnswer v w r q false o = false := by
  simp [mayAnswer]

def mayComplete (selected verified : Nat) (stopped blocked : Bool) : Bool :=
  decide (selected > 0 ∧ selected = verified ∧ stopped = true ∧ blocked = false)

def countVerified (check : Nat → Bool) : List Nat → Nat
  | [] => 0
  | x :: xs => if check x then countVerified check xs + 1 else countVerified check xs

theorem count_bound (check : Nat → Bool) (xs : List Nat) :
    countVerified check xs ≤ xs.length := by
  induction xs with
  | nil => simp [countVerified]
  | cons x xs ih =>
    cases hc : check x <;> simp [countVerified, hc] <;> omega

theorem all_verified (check : Nat → Bool) (xs : List Nat)
    (h : xs.length = countVerified check xs) :
    ∀ x ∈ xs, check x = true := by
  induction xs with
  | nil => simp
  | cons x xs ih =>
    have bound := count_bound check xs
    cases hc : check x with
    | false =>
      simp [countVerified, hc] at h
      omega
    | true =>
      simp [countVerified, hc] at h
      have equal : xs.length = countVerified check xs := by omega
      intro y hy
      rcases List.mem_cons.mp hy with same | rest
      · rw [same]
        exact hc
      · exact ih equal y rest

-- Count receipts against the actual selection, so excluded alternatives cannot
-- compensate for a missing proof on a selected step.
theorem completion_sound (check : Nat → Bool) (xs : List Nat) (stopped blocked : Bool)
    (h : mayComplete xs.length (countVerified check xs) stopped blocked = true) :
    xs.length > 0 ∧ stopped = true ∧ blocked = false ∧ ∀ x ∈ xs, check x = true := by
  have facts : xs.length > 0 ∧ xs.length = countVerified check xs ∧
      stopped = true ∧ blocked = false := by
    simpa [mayComplete] using h
  exact ⟨facts.1, facts.2.2.1, facts.2.2.2, all_verified check xs facts.2.1⟩

end ReportRouting

open ReportRouting

-- Exercise all relative orderings and the maximum safe JavaScript integer.
def samples : List Nat := [0, 1, 9007199254740991]
def versions : List Version := samples.flatMap fun r => samples.map fun g => ⟨r, g⟩

def main : IO Unit := do
  for v in versions do
    IO.println s!"replace - - {v.revision} {v.generation} {mayReplace none v}"
    for w in versions do
      let pair := s!"{v.revision} {v.generation} {w.revision} {w.generation}"
      IO.println s!"replace {pair} {mayReplace (some v) w}"
      for r in [false,true] do
        for q in [false,true] do
          for p in [false,true] do
            for o in [false,true] do
              IO.println s!"answer {pair} {r} {q} {p} {o} {mayAnswer v w r q p o}"
  for n in samples do
    for k in samples do
      for s in [false,true] do
        for b in [false,true] do
          IO.println s!"complete {n} {k} {s} {b} {mayComplete n k s b}"
