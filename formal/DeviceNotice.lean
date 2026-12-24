import Std
namespace DeviceNotice

-- One stable notification key. Each device means one browser storage partition.
-- Attempts are ordered at IndexedDB transaction commit, after revalidation.
-- All tabs in a partition see the same durable set. Volatile cursors can reset.
inductive Action where
  | attempt (device tab : Nat)
  | resolve
  | reconnect (device : Nat)
  | restart
  | abort

structure State where
  resolved : Bool
  heard : Nat → Bool

def ready (s : State) (d : Nat) := !s.resolved && !s.heard d

def step (s : State) : Action → State
  | .resolve => {s with resolved := true}
  | .attempt d _ => if ready s d then
      {s with heard := fun i => if i = d then true else s.heard i} else s
  | _ => s

def plays (s : State) (d : Nat) : Action → Nat
  | .attempt i _ => if i = d ∧ ready s i then 1 else 0
  | _ => 0

def count (s : State) (d : Nat) : List Action → Nat
  | [] => 0
  | a :: xs => plays s d a + count (step s a) d xs

theorem independent (s : State) (d i t : Nat) (h : i ≠ d) :
    ready (step s (.attempt i t)) d = ready s d := by
  simp only [step]
  split <;> simp [ready, Ne.symm h]

theorem preserved (s : State) (d : Nat) (a : Action) (h : ready s d = false) :
    ready (step s a) d = false ∧ plays s d a = 0 := by
  cases a with
  | attempt i t =>
    by_cases e : i = d
    · subst i; simp [step, plays, h]
    · exact ⟨(independent s d i t e).trans h, by simp [plays, e]⟩
  | resolve => simp [step, plays, ready]
  | _ => simp [step, plays, h]

theorem silent (s : State) (d : Nat) (xs : List Action) (h : ready s d = false) :
    count s d xs = 0 := by
  induction xs generalizing s with
  | nil => rfl
  | cons a xs ih =>
    obtain ⟨next,zero⟩ := preserved s d a h
    simp [count,zero,ih _ next]

theorem first (s : State) (d t : Nat) (xs : List Action) (h : ready s d = true) :
    count s d (.attempt d t :: xs) = 1 := by
  have done : ready (step s (.attempt d t)) d = false := by simp only [step,h,if_true]; simp [ready]
  simp [count, plays,h,silent _ _ xs done]

theorem atMostOnce (s : State) (d : Nat) (xs : List Action) :
    count s d xs ≤ 1 := by
  induction xs generalizing s with
  | nil => simp [count]
  | cons a xs ih =>
    cases a with
    | attempt i t =>
      by_cases e : i = d
      · subst i
        cases h : ready s d with
        | true => exact Nat.le_of_eq (first s d t xs h)
        | false => rw [silent _ _ _ h]; decide
      · simpa [count,plays,e] using ih (step s (.attempt i t))
    | _ => simp [count,plays,ih]

theorem resolved (s : State) (d : Nat) (xs : List Action) :
    count s d (.resolve :: xs) = 0 := by
  have z := silent (step s .resolve) d xs (by simp [step,ready])
  simp [count,plays,z]

theorem reconnectRestart (s : State) (d t u : Nat) (xs : List Action)
    (fresh : ready s d = true) :
    count s d (.attempt d t :: .reconnect d :: .restart :: .attempt d u :: xs) = 1 :=
  first _ _ _ _ fresh

theorem otherDevice (s : State) (d i t u : Nat) (xs : List Action)
    (diff : i ≠ d) (fresh : ready s d = true) :
    count s d (.attempt i t :: .restart :: .attempt d u :: xs) = 1 := by
  have next := first (step s (.attempt i t)) d u xs ((independent s d i t diff).trans fresh)
  simp only [count,plays,step] at next ⊢
  simpa [diff] using next
end DeviceNotice
