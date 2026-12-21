def recall (scope sealed compatible : Bool) := scope && sealed && compatible
def sweep (pressure : Bool) (rent rebuild : Nat) := pressure || decide (rebuild ≤ rent)
theorem authorized (a b c : Bool) (h : recall a b c = true) : a = true ∧ b = true ∧ c = true := by
  simp [recall] at h
  exact ⟨h.1.1,h.1.2,h.2⟩
theorem preserve (r b : Nat) (h : r < b) : sweep false r b = false := by
  simp [sweep,h]
theorem pressure (r b : Nat) : sweep true r b = true := by simp [sweep]
def continuePi (compatible complete sameRoot idle reset : Bool) :=
  compatible && complete && sameRoot && idle && !reset
theorem continuation_safe (a b c d e : Bool) (h : continuePi a b c d e = true) :
    a = true ∧ b = true ∧ c = true ∧ d = true ∧ e = false := by
  simp [continuePi] at h
  exact ⟨h.1.1.1.1,h.1.1.1.2,h.1.1.2,h.1.2,h.2⟩

def main : IO Unit := do
  for a in [true,false] do
    for b in [true,false] do
      for c in [true,false] do
        IO.println s!"recall {a} {b} {c} {recall a b c}"
    for r in [:16] do
      for b in [:16] do
        IO.println s!"sweep {a} {r} {b} {sweep a r b}"
    for b in [true,false] do
      for c in [true,false] do
        for d in [true,false] do
          for e in [true,false] do
            IO.println s!"pi {a} {b} {c} {d} {e} {continuePi a b c d e}"
