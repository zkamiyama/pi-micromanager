import Std

-- Two consumers and one shared join downstream of a comparison. An old
-- investigation has finished and can never be waiting for this reply.
def waiting (openChoice original left right join : Bool) : Nat :=
  if openChoice || original then
    left.toNat + right.toNat + (join && (left || right)).toNat
  else 0

theorem both_candidates (a b j : Bool) :
    waiting true false a b j = waiting true true a b j := by simp [waiting]

theorem shared_join_once : waiting true false true true true = 3 := rfl

theorem settled_alternative (a b j : Bool) : waiting false false a b j = 0 := by
  simp [waiting]

def main : IO Unit := do
  for i in [:128] do
    let b := i.testBit
    IO.println s!"{i} {waiting (b 0) (b 1) (b 2) (b 3) (b 4)}"
