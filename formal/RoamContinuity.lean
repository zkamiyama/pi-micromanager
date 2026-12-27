import Std

namespace Continuity

inductive Receipt where
  | accepted | stale | withheld | unconfirmed
  deriving DecidableEq, Repr

inductive Attempt where
  | idle | sending (id : Nat) | rejected (words : Nat) | withheld (words : Nat)
  deriving DecidableEq, Repr

-- Zero represents an empty editor. A rejected reply can be corrected in
-- memory, never by writing a receipt back into durable storage.
def claim (s : Attempt) (draft shown : Nat) : Bool :=
  match s with
  | .sending _ => false
  | .idle | .withheld _ => shown != 0 && draft == shown
  | .rejected old => shown != 0 && (if draft == 0 then old else draft) == shown

def finish (s : Attempt) (id words fresh : Nat) (r : Receipt) : Attempt :=
  if s != .sending id then s
  else if fresh == 0 && r == .stale then .rejected words
  else if fresh == 0 && r == .withheld then .withheld words
  else .idle

theorem no_repeat (id d w : Nat) : claim (.sending id) d w = false := rfl

theorem other_attempt (a b w d : Nat) (r : Receipt) (h : a ≠ b) :
    finish (.sending a) b w d r = .sending a := by simp [finish,h]

theorem no_revival (id w d : Nat) :
    finish (.sending id) id w d .accepted = .idle ∧
    finish (.sending id) id w d .unconfirmed = .idle := by simp [finish]

theorem preserve_new_input (id w d : Nat) (r : Receipt) (h : d ≠ 0) :
    finish (.sending id) id w d r = .idle := by simp [finish,h]

theorem stale_retry (id w : Nat) (h : w ≠ 0) :
    claim (finish (.sending id) id w 0 .stale) 0 w = true := by
  simp [claim,finish,h]

theorem withheld_needs_edit (id w shown : Nat) :
    claim (finish (.sending id) id w 0 .withheld) 0 shown = false := by
  cases shown <;> simp [claim,finish]

theorem corrected_retry (id w fresh : Nat) (h : fresh ≠ 0) :
    claim (finish (.sending id) id w 0 .withheld) fresh fresh = true := by
  simp [claim,finish,h]

inductive Evidence where
  | none | checking | mismatch | detached | attached
  deriving DecidableEq, Repr

def attachment (expected present known sameProject sameRoute : Bool) : Evidence :=
  if !present then (if expected then .detached else .none)
  else if !known then .checking
  else if sameProject && sameRoute then .attached else .mismatch

theorem only_current (a b c d e : Bool) :
    attachment a b c d e = .attached ↔ b ∧ c ∧ d ∧ e := by
  cases a <;> cases b <;> cases c <;> cases d <;> cases e <;> decide

theorem lost_is_not_empty (c d e : Bool) :
    attachment true false c d e = .detached := rfl

def index : Attempt → Nat
  | .idle => 0
  | .sending id => id
  | .rejected w => w + 2
  | .withheld w => w + 4

end Continuity

open Continuity

def main : IO Unit := do
  for state in [Attempt.idle, .sending 1, .sending 2, .rejected 1, .rejected 2, .withheld 1, .withheld 2] do
    for d in [:3] do
      for w in [:3] do
        let permitted := claim state d w
        IO.println s!"claim {index state} {d} {w} {permitted} {if permitted then 0 else d}"
      for w in [1,2] do
        for r in [Receipt.accepted, .stale, .withheld, .unconfirmed] do
          IO.println s!"finish {index state} {d} {w} {repr r} {index (finish state 1 w d r)}"
  for i in [:32] do
    let b := i.testBit
    IO.println s!"evidence {i} {repr (attachment (b 0) (b 1) (b 2) (b 3) (b 4))}"
