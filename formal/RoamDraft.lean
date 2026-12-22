import Std

namespace Draft

-- A scope is the signed-in person's exact editor. Zero denotes no stored
-- words. Distinct nonzero values let us model an edit during a confirmation.
abbrev Editors := Nat → Nat

def retire (before : Editors) (source shown : Nat) : Editors :=
  fun k => if k = source ∧ shown ≠ 0 ∧ before source = shown then 0 else before k

def revise (current original : Nat) (sameRequest : Bool) : Nat :=
  if sameRequest ∧ current = 0 ∧ original ≠ 0 then original else current

theorem sent_is_absent (s : Editors) (k : Nat) : retire s k (s k) k = 0 := by
  by_cases h : s k = 0 <;> simp [retire, h]

theorem separate (s : Editors) (a b w : Nat) (h : b ≠ a) : retire s a w b = s b := by
  simp [retire,h]

theorem newer_text_wins (s : Editors) (k w : Nat) (h : s k ≠ w) : retire s k w = s := by
  funext x
  simp [retire,h]

theorem old_reply_preserves_edits (current original : Nat) (same : Bool) (h : current ≠ 0) :
    revise current original same = current := by simp [revise,h]

end Draft

open Draft

def main : IO Unit := do
  -- Vary each component of the origin and each component of a Home question.
  for i in [:64] do
    IO.println s!"goal {i} {i == 0}"
  for i in [:128] do
    IO.println s!"home {i} {i == 0}"
  for word in [:3] do
    for shown in [:3] do
      for same in [false,true] do
        let editors := fun k : Nat => if k = 0 then word else 2
        let next := retire editors 0 shown
        let sent := shown != 0 && word == shown
        IO.println s!"retire {word} {shown} {same} {sent} {next 0} {next 1} {revise word shown same}"
