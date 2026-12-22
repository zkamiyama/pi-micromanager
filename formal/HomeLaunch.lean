import Std

/- One Home request ID and its first payload fingerprint. A start means
   admission to the planning callback, which may or may not launch a DAG.
   Assume atomic durable SQLite claims, intact storage and fingerprint
   equality. Browser ID selection and project execution are outside the model. -/
namespace HomeLaunch

inductive Phase where
  | fresh | running | saved | interrupted
  deriving Repr, DecidableEq

inductive Event where
  | submit | different | lookup | finish | restart
  deriving Repr

inductive Answer where
  | start | share | replay | conflict | absent | blocked | ack | ignored
  deriving Repr, DecidableEq

-- A restart loses the in-process promise but retains claims and receipts.
-- Before a claim exists, either submitted payload can establish its identity.
def step : Phase → Event → Phase × Answer
  | .fresh, .submit | .fresh, .different => (.running, .start)
  | .fresh, .lookup => (.fresh, .absent)
  | .running, .submit => (.running, .share)
  -- A lookup waits for settlement and returns only the receipt, even when
  -- the original caller still has a pending promise for the full plan.
  | .running, .lookup => (.running, .replay)
  | .saved, .submit | .saved, .lookup => (.saved, .replay)
  | .interrupted, .submit | .interrupted, .lookup => (.interrupted, .blocked)
  | s, .different => (s, .conflict)
  | .running, .finish => (.saved, .ack)
  | s, .finish => (s, .ignored)
  | .running, .restart => (.interrupted, .ack)
  | s, .restart => (s, .ack)

def cost (r : Answer) : Nat := if r = .start then 1 else 0
def remaining (s : Phase) : Nat := if s = .fresh then 1 else 0

def starts (s : Phase) : List Event → Nat
  | [] => 0
  | e :: es => cost (step s e).2 + starts (step s e).1 es

theorem budget (s : Phase) (es : List Event) : starts s es ≤ remaining s := by
  induction es generalizing s with
  | nil => exact Nat.zero_le _
  | cons e es ih =>
    have localBound : cost (step s e).2 + remaining (step s e).1 ≤ remaining s := by
      cases s <;> cases e <;> decide
    exact Nat.le_trans (Nat.add_le_add_left (ih (step s e).1) _) localBound

theorem at_most_once (es : List Event) : starts .fresh es ≤ 1 := budget .fresh es

theorem restart_cannot_reclaim (es : List Event) :
    starts .running (.restart :: es) = 0 :=
  Nat.eq_zero_of_le_zero (budget .running (.restart :: es))

theorem lookup_is_read_only (s : Phase) :
    (step s .lookup).1 = s ∧ (step s .lookup).2 ≠ .share ∧ (step s .lookup).2 ≠ .start := by
  cases s <;> decide

theorem receipt_survives (e : Event) : (step .saved e).1 = .saved := by
  cases e <;> rfl

theorem conflicting_input (s : Phase) (used : s ≠ .fresh) :
    step s .different = (s, .conflict) := by
  cases s <;> simp_all [step]

end HomeLaunch

open HomeLaunch

def main : IO Unit := do
  for s in [Phase.fresh, .running, .saved, .interrupted] do
    for e in [Event.submit, .different, .lookup, .finish, .restart] do
      let (next, answer) := step s e
      if answer ≠ .ignored then
        IO.println s!"{repr s} {repr e} {repr next} {repr answer}"
