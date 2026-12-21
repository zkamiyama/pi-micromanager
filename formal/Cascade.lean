import Std

-- After the first diagnosis, every additional failed attempt advances
-- to the next auditor until the terminal sentinel.
def stage (n a k : Nat) : Int :=
  if n < a then -1 else ↑(min (n - a) (k + 1))

def allowed (n limit ceiling permit : Nat) : Bool :=
  decide (n < ceiling ∧ (n < limit ∨ permit = n + 1))

theorem monotone (n a k : Nat) : stage n a k ≤ stage (n+1) a k := by
  unfold stage
  split <;> split <;> omega

theorem terminal (n a k : Nat) (h : a+k+1 ≤ n) :
    stage n a k = ↑(k+1) := by
  unfold stage
  split <;> omega

theorem needsOwner (n l c p : Nat) (h : n ≥ l) (ok : allowed n l c p) :
    p = n+1 ∧ n < c := by
  simp [allowed] at ok
  omega

theorem noReplay (n l c : Nat) (h : n ≥ l) :
    allowed (n+1) l c (n+1) = false := by
  simp [allowed]
  omega

theorem finite (n l c p : Nat) (h : n ≥ c) : allowed n l c p = false := by
  simp [allowed]
  omega

def main : IO Unit := do
  for a in [1:9] do
    for k in [1:4] do
      for n in [0:11] do
        for p in [0:12] do
          IO.println s!"{n} {a} {k} {p} {stage n a k} {allowed n (a+k+1) 10 p}"

def verified (host qc : Bool) := host && qc

theorem noOverride (host qc : Bool) (ok : verified host qc = true) :
    host = true ∧ qc = true := by
  simpa [verified] using ok
