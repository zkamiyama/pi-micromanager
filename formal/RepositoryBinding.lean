-- Repo IDs represent verified Git common directories, not user path strings.
structure Request where
  owned : Bool
  requested : Nat
  mounted : Nat
  source : Nat
  empty : Bool
  parked : Bool
  deriving Repr

def gate (owned same distinct empty parked : Bool) : Bool :=
  owned && same && distinct && empty && parked

def allowed (r : Request) :=
  gate r.owned (r.requested == r.mounted) (r.source != r.mounted) r.empty r.parked

-- All branches written by one transaction have the same verified common dir.
def applyLink (r : Request) (repos : Nat → Nat) (atRepo : Nat) :=
  if allowed r && atRepo == r.mounted then repos r.source else repos atRepo

theorem writtenOnlyAsRequested (r : Request) (s : Nat → Nat) (k : Nat)
    (h : applyLink r s k ≠ s k) :
    k = r.requested ∧ k = r.mounted ∧ k ≠ r.source ∧
    r.owned = true ∧ r.empty = true ∧ r.parked = true ∧ applyLink r s k = s r.source := by
  unfold applyLink at *
  split at h
  · rename_i ok
    simp [ok]
    simp [allowed, gate] at ok
    rcases ok with ⟨⟨⟨⟨⟨a,b⟩,c⟩,d⟩,e⟩,f⟩
    exact ⟨f.trans b.symm, f, by rw [f]; exact Ne.symm c, a,d,e⟩
  · contradiction

theorem otherUnchanged (r : Request) (s : Nat → Nat) (k : Nat) (h : k ≠ r.requested) :
    applyLink r s k = s k := by
  apply Classical.byContradiction
  intro change
  exact h (writtenOnlyAsRequested r s k change).1

theorem sourceUnchanged (r : Request) (s : Nat → Nat) :
    applyLink r s r.source = s r.source := by
  apply Classical.byContradiction
  intro change
  exact (writtenOnlyAsRequested r s _ change).2.2.1 rfl

def main : IO Unit := do
  let bs := [false,true]
  for a in bs do
    for b in bs do
      for c in bs do
        for d in bs do
          for e in bs do
            IO.println s!"{a} {b} {c} {d} {e} {gate a b c d e}"
