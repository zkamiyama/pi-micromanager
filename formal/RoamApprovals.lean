import Std

namespace RoamApprovals

-- The host resolves opaque workflow, task, run and commit identities.
-- The attempt numbers below count starts, never approval requests.
def rework (pending commit preCommit sameFlow sameTask implementation ready failed : Bool)
    (started reviewed requested : Nat) : Bool :=
  pending && commit && preCommit && sameFlow && sameTask && implementation && ready &&
  failed && started > 0 && reviewed == started && requested == started + 1

theorem current_only (p c h w t k r f : Bool) (a b n : Nat)
    (shown : rework p c h w t k r f a b n) :
    0 < a ∧ b = a ∧ n = b + 1 ∧ f ∧ w ∧ t := by
  simp [rework, and_assoc] at shown
  obtain ⟨_, _, _, hw, ht, _, _, hf, ha, hb, hn⟩ := shown
  exact ⟨ha, hb, by omega, hf, hw, ht⟩

-- A pending integration blocks its named destination, even if the
-- dependency graph already calls it ready. A live run takes precedence.
def waiting (integration destination directEdge passed current available own active live : Bool)
    (attempts : Nat) : Bool :=
  integration && destination && directEdge && passed && current && available &&
  !own && !active && !live && attempts == 0

theorem no_sibling (i edge p q r own a l : Bool) (n : Nat) :
    waiting i false edge p q r own a l n = false := by simp [waiting]

theorem no_live_wait (i d e p q r o a l : Bool) (n : Nat)
    (running : a ∨ l ∨ 0 < n) : waiting i d e p q r o a l n = false := by
  rcases running with h | h | h
  · simp [waiting, h]
  · simp [waiting, h]
  · simp [waiting, Nat.ne_of_gt h]

theorem before_start : waiting true true true true true true false false false 0 = true := rfl

end RoamApprovals

open RoamApprovals

def main : IO Unit := do
  for mask in [:256] do
    let b := mask.testBit
    for a in [:3] do
      for old in [:3] do
        for request in [1, 2, 3] do
          let ok := rework (b 0) (b 1) (b 2) (b 3) (b 4) (b 5) (b 6) (b 7) a old request
          IO.println s!"retry {mask} {a} {old} {request} {ok}"
  for mask in [:512] do
    let b := mask.testBit
    for a in [:2] do
      let ok := waiting (b 0) (b 1) (b 2) (b 3) (b 4) (b 5) (b 6) (b 7) (b 8) a
      IO.println s!"wait {mask} {a} {ok}"
