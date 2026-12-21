def recall (scope sealed compatible : Bool) := scope && sealed && compatible
def sweep (pressure : Bool) (rent rebuild : Nat) := pressure || decide (rebuild ≤ rent)
theorem authorized (a b c : Bool) (h : recall a b c = true) : a = true ∧ b = true ∧ c = true := by
  simp [recall] at h
  exact ⟨h.1.1,h.1.2,h.2⟩
theorem preserve (r b : Nat) (h : r < b) : sweep false r b = false := by
  simp [sweep,h]
theorem pressure (r b : Nat) : sweep true r b = true := by simp [sweep]
def main : IO Unit := do
  for a in [true,false] do
    for b in [true,false] do
      for c in [true,false] do
        IO.println s!"recall {a} {b} {c} {recall a b c}"
    for r in [:16] do
      for b in [:16] do
        IO.println s!"sweep {a} {r} {b} {sweep a r b}"
