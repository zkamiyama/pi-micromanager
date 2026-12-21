import Std

def resumeInput (parked answered current enabled capacity : Bool) : Bool :=
  parked && answered && current && enabled && capacity

theorem noSilentStart (p a c e s : Bool) (h : resumeInput p a c e s = true) :
    p = true ∧ a = true ∧ c = true ∧ e = true ∧ s = true := by
  simpa [resumeInput, and_assoc] using h

theorem consumedOnce (a c e s : Bool) : resumeInput false a c e s = false := by
  simp [resumeInput]

def classify (kind n : Nat) (safe : Bool) : String :=
  if kind < 2 then "owner" else if kind = 2 ∧ safe ∧ n < 2 then "retry" else "review"

theorem bounded (k n : Nat) (s : Bool) (h : classify k n s = "retry") :
    k = 2 ∧ s = true ∧ n < 2 := by
  unfold classify at h
  split at h
  · contradiction
  · split at h
    · assumption
    · contradiction

def maySuggest (access first advised : Bool) : Bool := !access && first && advised

theorem noDeferral (access first advised : Bool) (h : maySuggest access first advised = true) :
    access = false ∧ first = true ∧ advised = true := by
  simpa [maySuggest, and_assoc] using h

def main : IO Unit := do
  for i in [0:32] do
    let b := fun (k : Nat) => i.testBit k
    IO.println s!"{i} {resumeInput (b 0) (b 1) (b 2) (b 3) (b 4)} {classify (i%4) ((i/4)%4) (b 4)} {maySuggest (b 0) (b 1) (b 2)}"
