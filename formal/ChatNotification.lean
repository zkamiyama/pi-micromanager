import Std

namespace ChatNotification
structure Address where
  person : Nat
  session : Nat
  conversation : Nat
  deriving DecidableEq

structure Event where
  receipt : Nat
  project : Nat
  workflow : Nat
  cause : Nat
  deriving DecidableEq

def eligible (owner exact current enabled delivered : Bool) :=
  owner && exact && current && enabled && !delivered

structure Attempt where
  target : Address
  owner : Bool
  current : Bool
  enabled : Bool
  ack : Bool

-- Fix one arbitrary logical request. Its durable acceptance survives a lost
-- response. An unconfirmed local receipt can retry with the same request ID.
structure State where
  confirmed : Bool
  accepted : List Address

def step (origin : Address) (s : State) (a : Attempt) : State :=
  if eligible a.owner (decide (a.target = origin)) a.current a.enabled s.confirmed then
    ⟨a.ack, if s.accepted.isEmpty then [a.target] else s.accepted⟩
  else s

def invariant (o : Address) (s : State) :=
  s.accepted = [] ∨ s.accepted = [o]

theorem preserved (o : Address) (s : State) (a : Attempt) (h : invariant o s) :
    invariant o (step o s a) := by
  unfold step
  split
  · rename_i ok
    simp [eligible] at ok
    rcases h with h | h <;> simp_all [invariant]
  · exact h

theorem arbitraryRetries (route : Event → Address) (e : Event) (xs : List Attempt) :
    invariant (route e) (xs.foldl (step (route e)) ⟨false, []⟩) := by
  suffices ∀ s, invariant (route e) s → invariant (route e) (xs.foldl (step (route e)) s) from
    this _ (Or.inl rfl)
  induction xs with
  | nil => exact fun _ h => h
  | cons a xs ih => exact fun s h => ih _ (preserved _ s a h)

def permitTool (lesson used : Bool) := lesson && !used
def terminate (rounds : Nat) := decide (rounds ≥ 2)
theorem noDispatch (used : Bool) : permitTool false used = false := by rfl
theorem noRepeat (lesson : Bool) : permitTool lesson true = false := by simp [permitTool]

-- Rank counts remaining unique source events and tool rounds. A report may
-- save a lesson, but neither it nor a rejected tool adds a DAG source event.
inductive Next : Nat × Nat → Nat × Nat → Prop
  | deliver (n : Nat) : Next (n+1, 2) (n, 0)
  | tool (n r : Nat) (ok : terminate r = false) : Next (n,r) (n,r+1)

def rank (s : Nat × Nat) := 3*s.1 + (2-s.2)
theorem decreases {s t} (h : Next s t) : rank t < rank s := by
  cases h with
  | deliver n => simp [rank] <;> omega
  | tool n r ok => simp [terminate] at ok; simp [rank]; omega

theorem noLoop : ¬ ∃ trace : Nat → Nat × Nat, ∀ i, Next (trace i) (trace (i+1)) := by
  rintro ⟨trace,h⟩
  have bound (i : Nat) : rank (trace i) + i ≤ rank (trace 0) := by
    induction i with
    | zero => simp
    | succ i ih => have := decreases (h i); omega
  have := bound (rank (trace 0)+1)
  omega
end ChatNotification
open ChatNotification
def main : IO Unit := do
  for a in [false,true] do
    for b in [false,true] do
      for c in [false,true] do
        for d in [false,true] do
          for e in [false,true] do
            for r in [:4] do
              IO.println s!"{a} {b} {c} {d} {e} {r} {eligible a b c d e} {permitTool a b} {terminate r}"
