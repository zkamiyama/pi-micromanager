-- An approval is for one ticket/source/generation, is reviewed and has a
-- bounded lifetime. The OS claim file is represented by `used`.
def allowed (ticket source generation reviewed fresh used : Bool) : Bool :=
  !used && ticket && source && generation && reviewed && fresh

theorem exactApproval {a b c d e f : Bool} (h : allowed a b c d e f = true) :
    a = true ∧ b = true ∧ c = true ∧ d = true ∧ e = true ∧ f = false := by
  simp [allowed] at h
  exact ⟨h.1.1.1.1.2, h.1.1.1.2, h.1.1.2, h.1.2, h.2, h.1.1.1.1.1⟩

def afterClaim (used accepted : Bool) := used || accepted

theorem noReplay (a b c d e used : Bool) :
    allowed a b c d e (afterClaim used true) = false := by simp [allowed, afterClaim]

def main : IO Unit := do
  let bits := [false, true]
  for a in bits do
    for b in bits do
      for c in bits do
        for d in bits do
          for e in bits do
            for f in bits do
              IO.println s!"{a} {b} {c} {d} {e} {f} {allowed a b c d e f}"
