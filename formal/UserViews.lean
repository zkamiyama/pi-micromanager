import Std

/- UI promises for a person returning to the workspace to triage activity,
   then editing their instructions. Each workflow has its own identity space.
   Counts are per visible workflow. Input sizes use UTF-16 code units, like
   the JS host. Predicate proofs cover arbitrary natural numbers. Generated
   samples exercise the renderer and independent host validators. -/
namespace UserViews

structure Run where
  executing : Bool
  archived : Bool
  question : Bool
  matchingRun : Bool
  deriving Repr

def pausedForOwner (r : Run) := !r.archived && r.question && r.matchingRun
def working (r : Run) := r.executing && !r.archived && !pausedForOwner r

theorem neverDoubleCount (r : Run) (h : pausedForOwner r = true) :
    working r = false := by simp [working, h]

theorem retiredNeverRuns (r : Run) (h : r.archived = true) :
    working r = false ∧ pausedForOwner r = false := by
  simp [pausedForOwner, working, h]

theorem unrelatedQuestion (r : Run) (h : r.matchingRun = false) :
    working r = (r.executing && !r.archived) := by
  simp [working, pausedForOwner, h]

-- Replaying the same notification does not create a second question.
def unanswered (r : Run) (copies : Nat) : Nat :=
  if r.question && !r.archived && copies > 0 then 1 else 0

theorem replay (r : Run) (n : Nat) :
    unanswered r (n + 1) = unanswered r 1 := by simp [unanswered]

def important (event : String) := event == "error" || event == "model_changed" ||
  event == "agent_settled"
def timeline (events : List String) : List String := events.filter important

theorem errorSurvives (history : List String) (h : "error" ∈ history) :
    "error" ∈ timeline history := by
  exact List.mem_filter.mpr ⟨h, rfl⟩

-- An overlong paste remains available to edit. The submit guard and
-- suggested correction must agree for every possible length.
def correction (length limit : Nat) := length - limit
theorem submitIffFits (length limit : Nat) :
    correction length limit = 0 ↔ length ≤ limit := by
  unfold correction
  omega
theorem minimalEdit (length limit : Nat) (h : length > limit) :
    length - correction length limit = limit := by
  unfold correction
  omega

-- A second limit applies to each non-empty acceptance-criterion line.
def canReview (lengths : List Nat) : Bool :=
  lengths.all (fun n => n ≤ 350) && lengths.length ≥ 2 && lengths.length ≤ 6

theorem noOversizedCriterion (lengths : List Nat) (ok : canReview lengths = true) :
    ∀ n ∈ lengths, n ≤ 350 := by
  simp [canReview, List.all_eq_true] at ok
  exact ok.1.1

def selectable (selected owner : Nat) (listed : Bool) :=
  selected == owner && listed

theorem editInScope (selected owner : Nat) (listed : Bool)
    (ok : selectable selected owner listed = true) :
    selected = owner ∧ listed = true := by
  simpa [selectable] using ok

end UserViews

open UserViews

def main : IO Unit := do
  for e in [true, false] do
    for a in [true, false] do
      for copies in [0, 1, 2] do
        for same in [true, false] do
          let r : Run := ⟨e, a, copies > 0, same⟩
          IO.println s!"status {e} {a} {copies} {same} {working r} {unanswered r copies}"
  for k in ["agent_started","agent_settled","message_delta","message_completed",
            "tool_started","tool_finished","model_changed","error"] do
    IO.println s!"event {k} {important k}"
  for limit in [120,150,350,360,700,750,1000,2000,2105,3000] do
    for n in [0,1,limit-1,limit,limit+1,limit+500] do
      IO.println s!"field {limit} {n} {correction n limit}"
  for lines in [0:8] do
    for length in [1,349,350,351] do
      IO.println s!"criteria {lines} {length} {canReview (List.replicate lines length)}"

  for selected in [0,1] do
    for owner in [0,1] do
      for listed in [true,false] do
        IO.println s!"selection {selected} {owner} {listed} {selectable selected owner listed}"
