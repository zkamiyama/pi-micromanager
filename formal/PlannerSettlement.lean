import Std

/- Existing intervention planners can return after a different branch stops
   the workflow. Apply and archive both require independent proof of a valid
   report and a fresh control generation in the host. -/
namespace PlannerSettlement

inductive Control where
  | active | draining | paused
  deriving Repr, DecidableEq

inductive Phase where
  | absent | reserved | created | connected | configured | running
  | settled | sealed | failed | blocked | uncertain
  deriving Repr, DecidableEq

inductive Action where
  | ignore | launch | wait | apply | archive | reconcile
  deriving Repr, DecidableEq

def step : Control → Bool → Phase → Action
  | .paused, _, _ => .ignore
  | .active, false, .absent => .launch
  | _, _, .absent => .ignore
  | _, _, .running => .wait
  | _, true, .settled => .archive
  | _, false, .settled => .apply
  | _, true, .sealed => .ignore
  | _, _, _ => .reconcile

theorem new_launch (c : Control) (cancelled : Bool) (p : Phase) :
    step c cancelled p = .launch ↔ c = .active ∧ cancelled = false ∧ p = .absent := by
  cases c <;> cases cancelled <;> cases p <;> decide

theorem cancellation_final (c : Control) (p : Phase) : step c true p ≠ .apply := by
  cases c <;> cases p <;> decide

theorem drain_result (cancelled : Bool) :
    step .draining cancelled .settled = (if cancelled then .archive else .apply) := by
  cases cancelled <;> decide

theorem pause_fences (cancelled : Bool) (p : Phase) :
    step .paused cancelled p = .ignore := by
  cases cancelled <;> cases p <;> decide

end PlannerSettlement
open PlannerSettlement

def main : IO Unit := do
  for c in [Control.active, .draining, .paused] do
    for cancelled in [false, true] do
      for p in [Phase.absent, .reserved, .created, .connected, .configured, .running,
                .settled, .sealed, .failed, .blocked, .uncertain] do
        IO.println s!"{repr c} {cancelled} {repr p} {repr (step c cancelled p)}"
