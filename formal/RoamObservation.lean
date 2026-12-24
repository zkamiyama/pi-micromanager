import Std
namespace RoamObservation

-- Milliseconds relative to the first request. The read schedule is a witness,
-- not telemetry. A resolution at time t is visible as resolved at t.
def pending (opened closed tick : Nat) : Bool := decide (opened ≤ tick ∧ tick < closed)

theorem between_reads (l r opened closed tick : Nat)
    (h : l < opened ∧ opened < closed ∧ closed ≤ r)
    (gap : tick ≤ l ∨ r ≤ tick) : pending opened closed tick = false := by
  simp only [pending, decide_eq_false_iff_not]
  omega

-- A current-state observer sees the same trace as if no request existed.
theorem indistinguishable (l r opened closed : Nat) (ticks : List Nat)
    (h : l < opened ∧ opened < closed ∧ closed ≤ r)
    (gap : ∀ t ∈ ticks, t ≤ l ∨ r ≤ t) :
    ticks.map (pending opened closed) = ticks.map (fun _ => false) := by
  apply List.map_congr_left
  intro t ht
  exact between_reads l r opened closed t h (gap t ht)

theorem any_period (period : Nat) (h : 2 ≤ period) :
    ∃ a b : Nat, a < b ∧ ∀ k : Nat, pending a b (k * period) = false := by
  refine ⟨1, period, by omega, ?_⟩
  intro k
  cases k with
  | zero => simp [pending]
  | succ k => simp [pending, Nat.succ_mul]

def intervals : List (Nat × Nat) :=
  [(0,5416),(7017,9521),(11517,14286),(16019,18544),(20520,22784)]
def ticks := (List.range 9).map (fun n => 1800 + 3000*n)
def observed (p : Nat × Nat) := ticks.any (pending p.1 p.2)
example : intervals.map observed = [true,true,true,true,false] := by decide

-- A last-snapshot set is not a durable deduplication key.
def edges (xs : List Bool) (prior : Bool) : Nat :=
  match xs with
  | [] => 0
  | x :: tail => (if x && !prior then 1 else 0) + edges tail x
example : edges [true,false,true] false = 2 := by decide

-- A retained receipt can report the historical fact without authorizing
-- the old request. Assumes an ordered, gap-free log and a committed cursor.
def unseen (cursor high seqNo : Nat) := cursor < seqNo ∧ seqNo ≤ high
theorem replay_partition (c h k n : Nat) (hc : c ≤ h) (hk : h ≤ k) :
    (unseen c k n ↔ unseen c h n ∨ unseen h k n) ∧
    ¬ (unseen c h n ∧ unseen h k n) := by
  unfold unseen
  omega
end RoamObservation

def main : IO Unit := do
  for t in RoamObservation.ticks do
    let flags := RoamObservation.intervals.map fun p =>
      if RoamObservation.pending p.1 p.2 t then "1" else "0"
    IO.println s!"{t} {String.join flags}"
