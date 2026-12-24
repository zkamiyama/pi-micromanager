import Std
namespace NoticeDelivery
-- One source, workflow and retained tab. Positions belong to the ordered
-- filtered stream. Each committed page covers (cursor, high] with no omissions.
-- A lost response or a disconnect is a step with unchanged high.
def consume (cursor high event : Nat) : Nat :=
  if cursor < event ∧ event ≤ high then 1 else 0

def run (cursor event : Nat) : List Nat → Nat
  | [] => 0
  | high :: tail => consume cursor high event + run (max cursor high) event tail

def finalPos (cursor : Nat) : List Nat → Nat
  | [] => cursor
  | high :: tail => finalPos (max cursor high) tail

theorem lower (c : Nat) (pages : List Nat) : c ≤ finalPos c pages := by
  induction pages generalizing c with
  | nil => simp [finalPos]
  | cons h t ih =>
    simp only [finalPos]
    exact Nat.le_trans (Nat.le_max_left _ _) (ih _)

theorem exactly_once (pages : List Nat) (c e : Nat) :
    run c e pages = consume c (finalPos c pages) e := by
  induction pages generalizing c with
  | nil => simp only [run, consume, finalPos]; split <;> omega
  | cons h t ih =>
    simp only [run, finalPos, ih, consume]
    have bound := lower (max c h) t
    repeat' first | split | omega

theorem reconnected (pages : List Nat) (c e : Nat)
    (fresh : c < e) (caught : e ≤ finalPos c pages) :
    run c e pages = 1 := by
  rw [exactly_once]
  simp [consume, fresh, caught]

theorem replay (pages : List Nat) (c e : Nat) (old : e ≤ c) :
    run c e pages = 0 := by
  rw [exactly_once]
  simp [consume, Nat.not_lt.mpr old]

-- Every new subscription starts at the current durable stream position.
-- A fresh browser can have an empty local history and still skip old events.
theorem lateJoin (before after : List Nat) (start joined e : Nat)
    (fresh : start < e) (caught : e ≤ finalPos start before)
    (monotone : finalPos start before ≤ joined) :
    run start e before = 1 ∧ run joined e after = 0 :=
  ⟨reconnected before start e fresh caught, replay after joined e (Nat.le_trans caught monotone)⟩

-- Each claim checks the live ledger after synthesis. A failed check retains
-- the item. Device-local writes serialize tabs on the same ID.
def claim (queued : Bool) (live : Option Bool) : Bool × Bool :=
  match live with
  | none => (queued, false)
  | some pending => (false, queued && pending)

theorem resolved (q : Bool) : claim q (some false) = (false,false) := by
  simp [claim]
theorem offline (q : Bool) : claim q none = (q,false) := rfl
theorem once (q : Bool) (v w : Option Bool) (said : (claim q v).2 = true) :
    (claim (claim q v).1 w).2 = false := by
  cases v <;> cases w <;> simp_all [claim]
end NoticeDelivery

-- Output fixtures for the TypeScript inbox refinement check.
def main : IO Unit := do
  for c in [0,1,2,3,4] do
    for h in [0,1,2,3,4] do
      for e in [1,2,3,4] do
        IO.println s!"{c} {h} {e} {NoticeDelivery.run c e [h,h,c]} {NoticeDelivery.finalPos c [h,h,c]}"
