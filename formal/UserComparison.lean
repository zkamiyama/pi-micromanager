import Std

/- A person reviewing one untouched implementation with a downstream consumer.
   Both approaches have their own slot. An intervention reserves the next QC
   decision, so it prevents a rewrite but not an implementation. No QC has
   finished in this model. A start therefore makes cancellation irreversible. -/
namespace Comparison

structure State where
  alternatives : Nat := 1
  original : Bool := false
  other : Bool := false
  intervention : Bool := false
  deriving DecidableEq, Repr

inductive Action where
  | two | three | cancel | start | startOther | intervene | release | adopt | downstream
  deriving Repr, DecidableEq

def untouched (s : State) : Bool :=
  !s.intervention && !s.original && !s.other

def next (s : State) : Action → Option State
  | .two => if untouched s && s.alternatives == 1 then some {s with alternatives := 2} else none
  | .three => if untouched s && s.alternatives == 1 then some {s with alternatives := 3} else none
  | .cancel => if untouched s && s.alternatives > 1 then some {s with alternatives := 1} else none
  | .start => if s.original then none else some {s with original := true}
  | .startOther => if s.other || s.alternatives == 1 then none else some {s with other := true}
  | .intervene => if s.intervention then none else some {s with intervention := true}
  | .release => if s.intervention then some {s with intervention := false} else none
  | .adopt | .downstream => none

theorem reversible (s : State) (clean : untouched s = true) (one : s.alternatives = 1) :
    (next s .two).bind (fun q => next q .cancel) = some s ∧
    (next s .three).bind (fun q => next q .cancel) = some s := by
  cases s
  simp_all [next, untouched]

theorem no_erasure (s : State) (locked : s.intervention || s.original || s.other) :
    next s .cancel = none := by
  cases s with
  | mk n a b h => cases a <;> cases b <;> cases h <;> simp_all [next, untouched]

-- Every admissible prefix, plus every possible next action including refusals.
-- The runner sorts by length before replaying, so a mismatch has a shortest witness.
def actions : List Action := [.two,.three,.cancel,.start,.startOther,.intervene,.release,.adopt,.downstream]
def explore (s : State) (path : String) : Nat → IO Unit
  | 0 => pure ()
  | n+1 => do
    for a in actions do
      let label := (toString (repr a)).splitOn "." |>.getLast!
      let p := if path.isEmpty then label else path ++ "/" ++ label
      let result := next s a
      let q := result.getD s
      IO.println s!"{p} {result.isSome} {q.alternatives} {q.original} {q.other} {q.intervention}"
      if result.isSome then explore q p n
end Comparison

def main : IO Unit := Comparison.explore {} "" 7
