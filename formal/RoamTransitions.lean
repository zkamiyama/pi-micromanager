import Std

/- Observable decisions in Pi Roam. Text classification is a separate,
   fallible step. A positive classification is never an approval. -/
namespace RoamTransitions

def order (graph imperative withdrawn : Bool) := graph && imperative && !withdrawn

theorem cancellation (g i : Bool) : order g i true = false := by simp [order]

inductive Launch where
  | restored | submitting | planning | dispatching | starting | review | answer
  | unknown | failed | complete
  deriving Repr, DecidableEq

def ownsWrite : Launch → Bool
  | .submitting | .dispatching => true
  | _ => false

def poll : Launch → Bool
  | .restored | .planning | .starting => true
  | _ => false

def revision : Launch → Bool
  | .review | .answer => true
  | _ => false

theorem single_owner (s : Launch) (h : ownsWrite s = true) :
    poll s = false ∧ revision s = false := by
  cases s <;> first | contradiction | decide

def restrict (automatic updates declined : Bool) := (!automatic, !updates || declined)

theorem no_new_grant (a u d : Bool) :
    ((restrict a u d).1 = false → a = true) ∧
    ((restrict a u d).2 = false → u = true ∧ d = false) := by
  cases a <;> cases u <;> cases d <;> decide

def reopen (localCopy ticket destinations : Bool) := localCopy && ticket && destinations

theorem retry_is_scoped (copy ticket dest : Bool) :
    reopen copy ticket dest = true ↔ copy = true ∧ ticket = true ∧ dest = true := by
  cases copy <;> cases ticket <;> cases dest <;> decide

inductive Control where
  | enabled | settling | paused
  deriving Repr, DecidableEq

inductive Phase where
  | absent | reserved | created | connected | configured | running
  | settled | sealed | failed | blocked | uncertain
  deriving Repr, DecidableEq

inductive Action where
  | ignore | interrupted | missing | defer | wait | verify | reconcile
  deriving Repr, DecidableEq

def recheck : Control → Bool → Phase → Action
  | .paused, _, _ => .ignore
  | _, true, _ => .interrupted
  | .enabled, false, .absent => .defer
  | .settling, false, .absent => .missing
  | _, _, .running => .wait
  | _, _, .settled => .verify
  | _, _, _ => .reconcile

theorem reserve_only_when_enabled (c : Control) (stopped : Bool) (p : Phase) :
    recheck c stopped p = .defer ↔ c = .enabled ∧ stopped = false ∧ p = .absent := by
  cases c <;> cases stopped <;> cases p <;> decide

theorem pause_fences (stopped : Bool) (p : Phase) :
    recheck .paused stopped p = .ignore := by cases stopped <;> cases p <;> decide

theorem interruption_is_not_evidence (c : Control) (p : Phase) :
    recheck c true p ≠ .verify := by cases c <;> cases p <;> decide

def sibling (independent automatic : Bool) (p : Phase) :=
  independent && automatic && (p == .running || p == .settled)

theorem one_verdict (a : Bool) (p : Phase) : sibling false a p = false := by rfl

def resume (c : Control) (restricted review complete : Bool) :=
  c == .paused && !restricted && !review && !complete

theorem settlement_fences (r v f : Bool) : resume .settling r v f = false := by rfl

-- Registry order can change after every event. A planner is concurrent
-- with a worker, never a replacement for its question or role.
inductive Worker where
  | active | waiting | queued | stopping | ended
  deriving Repr, DecidableEq

def count (current planning : Bool) (w : Worker) :=
  (if current && w == .active then 1 else 0) + (if planning then 1 else 0)

theorem no_phantom (w : Worker) : count false false w = 0 := by simp [count]
theorem planner_independent (w : Worker) (current : Bool) :
    count current true w = count current false w + 1 := by simp [count]

end RoamTransitions
open RoamTransitions

def main : IO Unit := do
  for i in [:8] do
    let a := i.testBit 0
    let b := i.testBit 1
    let c := i.testBit 2
    IO.println s!"order {i} {order a b c}"
    IO.println s!"retry {i} {reopen a b c}"
    IO.println s!"choices {i} {(restrict a b c).1} {(restrict a b c).2}"
  for p in [Launch.restored, .submitting, .planning, .dispatching, .starting, .review,
            .answer, .unknown, .failed, .complete] do
    IO.println s!"launch {repr p} {ownsWrite p || poll p} {poll p} {revision p} {p != .complete}"
  for c in [Control.enabled, .settling, .paused] do
    for i in [:16] do
      let restricted := i.testBit 0 && !i.testBit 1
      IO.println s!"resume {repr c} {i} {resume c restricted (i.testBit 2) (i.testBit 3)}"
  for p in [Phase.absent, .reserved, .created, .connected, .configured, .running,
            .settled, .sealed, .failed, .blocked, .uncertain] do
    for c in [Control.enabled, .settling, .paused] do
      for stop in [false, true] do
        IO.println s!"recheck {repr c} {stop} {repr p} {repr (recheck c stop p)}"
    for i in [:8] do
      IO.println s!"sibling {repr p} {i} {sibling (i.testBit 0) (i.testBit 1) p}"
  for w in [Worker.active, .waiting, .queued, .stopping, .ended] do
    for i in [:32] do
      let current := i.testBit 0
      let planning := i.testBit 1 && i.testBit 2
      let n := count current planning w
      let role := if i.testBit 3 then "qc" else "implementer"
      let label := if current && w == .active then role else if planning then "planner" else "implementer"
      IO.println s!"worker {repr w} {i} {n} {label}"
