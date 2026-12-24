import Std

namespace Rebuild

inductive State where
  | running (remaining : Nat)
  | claimed
  | pending
  | investigating (remaining : Nat)
  | synthesis
  | retry
  | review
  | stopped
deriving DecidableEq
open State

-- Count only progress transitions. Waiting, restart and polling are stutters.
inductive Step (automatic owner : Bool) : State → State → Prop where
  | repeatQC (n) : Step automatic owner (running (n+1)) (running n)
  | exhausted : Step automatic owner (running 0) claimed
  | proposal : Step automatic owner claimed pending
  | approve (n : Nat) (bound : n ≤ 2) (auth : automatic || owner) :
      Step automatic owner pending (investigating n)
  | report (n) : Step automatic owner (investigating (n+1)) (investigating n)
  | combine : Step automatic owner (investigating 0) synthesis
  | resume : Step automatic owner synthesis retry
  | written : Step automatic owner retry review
  | stop (s) (h : s ≠ stopped) : Step automatic owner s stopped

def rank : State → Nat
  | running n => n+10
  | claimed => 9
  | pending => 8
  | investigating n => n+4
  | synthesis => 3
  | retry => 2
  | review => 1
  | stopped => 0

theorem decreases {a h s t} (e : Step a h s t) : rank t < rank s := by
  cases e with
  | stop s ne => cases s <;> simp_all [rank]
  | _ => simp [rank] <;> omega

theorem noInfinite (f : Nat → State)
    (steps : ∀ i, ∃ a h, Step a h (f i) (f (i+1))) : False := by
  have bound (i : Nat) : rank (f i) + i ≤ rank (f 0) := by
    induction i with
    | zero => simp
    | succ n ih =>
      obtain ⟨_, _, e⟩ := steps n
      have := decreases e
      omega
  have := bound (rank (f 0)+1)
  omega

theorem defaultRequiresOwner {h n} (e : Step false h pending (investigating n)) :
    h = true := by cases e; simp_all

theorem finalReviewStops {a h t} (e : Step a h review t) :
    t = stopped := by cases e; rfl

def mayReuse (writer matching verified : Bool) (oldLevel newLevel : Nat) :=
  matching && verified && (writer || oldLevel == newLevel)

theorem writerKeepsContext (x y : Nat) : mayReuse true true true x y = true := by
  simp [mayReuse]

theorem isolated (writer verified : Bool) (x y : Nat) :
    mayReuse writer false verified x y = false := by simp [mayReuse]

def allowed (used : Bool) (attempt limit cap rounds budget : Nat) :=
  !used && attempt == limit && decide (attempt < cap) && decide (rounds < budget)

theorem noReclaim (a b c d e : Nat) : allowed true a b c d e = false := by
  simp [allowed]
end Rebuild

def main : IO Unit := do
  for used in [false,true] do
    for a in [4,5,6] do
      for cap in [5,6] do
        for budget in [4,5,6] do
          IO.println (Rebuild.allowed used a 5 cap a budget)
  for w in [false,true] do
    for same in [false,true] do
      for valid in [false,true] do
        for level in [0,1] do
          IO.println (Rebuild.mayReuse w same valid 0 level)
