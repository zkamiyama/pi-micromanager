import Std

/- A single scheduler visit with one implementation worker. "finished" assumes
   a valid settled run, unchanged checkout and successful host checks. Refusal
   and exhaustion close admissions while collecting already-paid results.
   A queued visit is only valid for the generation in which it was requested. -/
namespace UserControl

inductive Mode where
  | running | stopped | refused | exhausted
  deriving Repr, DecidableEq

inductive Worker where
  | reserved | active | finished
  deriving Repr, DecidableEq

inductive Effect where
  | idle | dispatch | collect
  deriving Repr, DecidableEq

def visit (mode : Mode) (worker : Worker) (stale : Bool) : Effect :=
  if stale then .idle else
  match mode, worker with
  | .running, .reserved => .dispatch
  | .stopped, _ => .idle
  | _, .finished => .collect
  | _, _ => .idle

theorem dispatch_needs_authority (m : Mode) (w : Worker) (s : Bool)
    (h : visit m w s = .dispatch) : m = .running ∧ s = false ∧ w = .reserved := by
  cases m <;> cases w <;> cases s <;> simp_all [visit]

theorem stopped_means_no_new_work (m : Mode) (closed : m ≠ .running)
    (xs : List (Worker × Bool)) :
    Effect.dispatch ∉ xs.map (fun x => visit m x.1 x.2) := by
  intro h
  obtain ⟨x, _, dispatch⟩ := List.mem_map.mp h
  exact closed (dispatch_needs_authority _ _ _ dispatch).1

theorem close_finished_sibling (m : Mode) (h : m = .refused ∨ m = .exhausted) :
    visit m .finished false = .collect := by
  rcases h with rfl | rfl <;> rfl

inductive Receipt where
  | absent | pending | failed | stale | pause | advise
  deriving Repr, DecidableEq

inductive Direction where
  | absent | blocked | paused | host | advice
  deriving Repr, DecidableEq

-- Only an actual saved pause can be acknowledged by a subsequent owner start.
def resolve (r : Receipt) (resumed : Bool) : Direction :=
  match r with
  | .absent => .absent
  | .advise => .advice
  | .pause => if resumed then .host else .paused
  | _ => .blocked

theorem host_notice_exactly_after_resume (r : Receipt) (b : Bool) :
    resolve r b = .host ↔ r = .pause ∧ b = true := by
  cases r <;> cases b <;> decide

theorem never_forge_advice (r : Receipt) (b : Bool) :
    resolve r b = .advice ↔ r = .advise := by
  cases r <;> cases b <;> decide

-- Different task worktrees do not change the incident. A change to our
-- task, checkout, source evidence, policy, model, tier or phase does.
def reuse (workspace reviewer model evidence tier phase task policy _other : Bool) : Bool :=
  !(workspace || reviewer || model || evidence || tier || phase || task || policy)

theorem unrelated_checkout (a b c d e f g h : Bool) :
    reuse a b c d e f g h true = reuse a b c d e f g h false := by simp [reuse]

theorem exact_subject (a b c d e f g h i : Bool) (ok : reuse a b c d e f g h i = true) :
    a = false ∧ b = false ∧ c = false ∧ d = false ∧ e = false ∧ f = false ∧ g = false ∧ h = false := by
  simpa [reuse, and_assoc] using ok

end UserControl
open UserControl

def main : IO Unit := do
  for m in [Mode.running, .stopped, .refused, .exhausted] do
    for w in [Worker.reserved, .active, .finished] do
      for stale in [false,true] do
        IO.println s!"visit {repr m} {repr w} {stale} {repr (visit m w stale)}"
  for r in [Receipt.absent, .pending, .failed, .stale, .pause, .advise] do
    for resumed in [false,true] do
      IO.println s!"resolve {repr r} {resumed} {repr (resolve r resumed)}"
  for n in [:512] do
    let bit := fun k => n.testBit k
    let use := reuse (bit 0) (bit 1) (bit 2) (bit 3) (bit 4) (bit 5) (bit 6) (bit 7) (bit 8)
    IO.println s!"reuse {n} {use}"
