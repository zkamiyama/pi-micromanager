-- The SDK/storage verifier provides the facts. This models admission only.
def admitted (inScope hostStop complete spent blocked : Bool) : Bool :=
  inScope && hostStop && complete && !spent && !blocked

theorem noSecondSegment (a b c d : Bool) : admitted a b c true d = false := by
  simp [admitted]

theorem provenance {a b c d e : Bool} (h : admitted a b c d e = true) :
    a = true ∧ b = true ∧ c = true ∧ d = false ∧ e = false := by
  simp [admitted] at h
  exact ⟨h.1.1.1.1, h.1.1.1.2, h.1.1.2, h.1.2, h.2⟩

def main : IO Unit := do
  let bits := [false,true]
  for a in bits do
    for b in bits do
      for c in bits do
        for d in bits do
          for e in bits do
            IO.println s!"{a} {b} {c} {d} {e} {admitted a b c d e}"
