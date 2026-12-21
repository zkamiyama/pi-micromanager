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

inductive Review where
  | missing
  | owner
  | level (tier : Int)

def review (n failures a k : Nat) (complete : Bool) : Review :=
  if !complete || failures > n then .missing
  else if n ≥ a+k+1 then .owner
  else .level (stage failures a k)

theorem missingStops (n f a k : Nat) : review n f a k false = .missing := by
  simp [review]

theorem streakBelowThreshold (n f a k : Nat)
    (valid : f ≤ n) (room : n < a+k+1) (short : f < a) :
    review n f a k true = .level (-1) := by
  simp [review, stage, Nat.not_lt.mpr valid, Nat.not_le.mpr room, short]

theorem lifetimeStop (n f a k : Nat) (valid : f ≤ n) (stop : n ≥ a+k+1) :
    review n f a k true = .owner := by
  simp [review, Nat.not_lt.mpr valid, stop]

def remaining (n ceiling comparison : Nat) := min ceiling comparison - n

def canRetry (n ceiling comparison used rounds : Nat) :=
  decide (remaining n ceiling comparison > 0 ∧ used < rounds)

theorem retryBounds (n ceiling comparison used rounds : Nat) :
    canRetry n ceiling comparison used rounds = true ↔
      n < ceiling ∧ n < comparison ∧ used < rounds := by
  simp only [canRetry, remaining, decide_eq_true_eq]
  omega

def render : Review → String
  | .missing => "missing"
  | .owner => "owner"
  | .level t => toString t

def main : IO Unit := do
  for a in [1:9] do
    for k in [1:4] do
      for n in [0:11] do
        for p in [0:12] do
          let valid := render (review n p a k true)
          let gap := render (review n p a k false)
          let left := remaining n 10 (a+k+1)
          let retry := canRetry n 10 (a+k+1) p a
          IO.println s!"{n} {a} {k} {p} {stage n a k} {allowed n (a+k+1) 10 p} {valid} {gap} {left} {retry}"

def verified (host qc : Bool) := host && qc

theorem noOverride (host qc : Bool) (ok : verified host qc = true) :
    host = true ∧ qc = true := by
  simpa [verified] using ok
