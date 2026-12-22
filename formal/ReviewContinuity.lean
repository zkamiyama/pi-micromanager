import Lean

/- A group reply is one confirmation, followed by independent writes.
   The host can accept a prefix. A replacement question belongs to a new
   editing session even when its visible words are identical. -/
namespace ReviewContinuity

inductive Phase
  | editing | reserved | sending | recorded
  deriving DecidableEq

def editable : Phase → Bool
  | .editing => true
  | _ => false

def reserve (sameQuestions : List Bool) : List Phase :=
  List.replicate sameQuestions.length
    (if sameQuestions.all id then .reserved else .editing)

theorem stale_preflight (questions : List Bool) (h : false ∈ questions) :
    reserve questions = List.replicate questions.length .editing := by
  have stale : questions.all id ≠ true := by
    intro fresh
    exact Bool.false_ne_true (List.all_eq_true.mp fresh false h)
  simp [reserve, stale]

inductive Event
  | send | ack | reject | release | replace

def step (p : Phase) (e : Event) : Phase :=
  match p, e with
  | _, .replace => .editing
  | .reserved, .send => .sending
  | .reserved, .release => .editing
  | .sending, .ack => .recorded
  | .sending, .reject => .editing
  | _, _ => p

theorem confirmed_group_locks_all (questions : List Bool)
    (fresh : questions.all id = true) :
    (reserve questions).all (fun p => !editable p) = true := by
  simp [reserve, fresh, List.all_eq_true, List.mem_replicate, editable]

theorem old_events_cannot_submit_replacement (p : Phase) (events : List Event) :
    events.foldl step (step p .replace) = .editing := by
  have idle : step p .replace = .editing := by cases p <;> rfl
  rw [idle]
  induction events with
  | nil => rfl
  | cons event rest ih =>
    have stay : step .editing event = .editing := by cases event <;> rfl
    simpa [List.foldl_cons, stay] using ih

def dispatch (p : Phase) : Nat := if p = .reserved then 1 else 0

theorem no_second_write (p : Phase) : dispatch (step p .send) = 0 := by
  cases p <;> decide

theorem no_write_after_replacement (p : Phase) :
    dispatch (step p .replace) = 0 := by
  cases p <;> decide

-- Chromium captures editor availability, both decision controls and HTTP
-- dispatch count, including the interval before the second write.
def observation (phases : List Phase) (requests : Nat) : Lean.Json :=
  Lean.Json.mkObj [
    ("rows", Lean.toJson (phases.map fun p => List.replicate 3 (editable p))),
    ("requests", Lean.toJson requests)]

def scenarios : List Lean.Json :=
  let stale := reserve [true, false]
  let preflight := dispatch (stale.headD .editing)
  let fresh := reserve [true, true]
  let first := fresh.headD .editing
  let second := (fresh.drop 1).headD .editing
  let inFlight := step first .send
  let failed := preflight + dispatch first
  let retry := failed + dispatch first
  let accepted := step inFlight .ack
  let replacement := step second .replace
  let afterReplacement := retry + dispatch replacement
  let alone := (reserve [true]).headD .editing
  [observation stale preflight,
   observation [step inFlight .reject, step second .release] failed,
   observation [inFlight, second] retry,
   observation [accepted, step replacement .send] afterReplacement,
   observation [accepted, step (step alone .send) .ack] (afterReplacement + dispatch alone)]

end ReviewContinuity

def main : IO Unit := IO.println (Lean.toJson ReviewContinuity.scenarios).compress
