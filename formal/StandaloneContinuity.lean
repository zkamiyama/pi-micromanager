import Lean

/- Acknowledgements for one standalone page and one outstanding quick launch.
   A visit is counted on intentional navigation, including returning to the
   same screen. Snapshot refreshes are not navigation. Request IDs are modeled
   as distinct naturals. The host separately enforces reservation uniqueness. -/
namespace StandaloneContinuity

-- Receiving the first workflow is a live update on an idle page. Opening
-- an editor or typing a draft first changes who controls selection.
inductive BeforeFirst where
  | idle | settings | draft | explicitlyUnassigned
  deriving DecidableEq

def followFirst (page : BeforeFirst) : Bool := page == .idle

theorem first_visible : followFirst .idle = true := by decide
theorem keep_editor (page : BeforeFirst) (active : page ≠ .idle) :
    followFirst page = false := by simp [followFirst, active]

def arrivals := [BeforeFirst.idle, .settings, .draft, .explicitlyUnassigned].map followFirst

structure Visit where
  create : Bool
  history : Nat
  moved : Bool
  deriving Lean.ToJson

def mayNavigate (sent current : Nat) : Bool := sent == current

theorem newerVisit (sent later : Nat) (h : 0 < later) :
    mayNavigate sent (sent + later) = false := by
  simp [mayNavigate, Nat.ne_of_lt (Nat.lt_add_of_pos_right h)]

theorem uninterrupted (sent : Nat) : mayNavigate sent sent = true := by
  simp [mayNavigate]

def visits : List Visit :=
  [true, false].flatMap fun create =>
    [1, 2, 0].map fun n => ⟨create, n, mayNavigate 0 n⟩

structure Intent where
  goal : String
  profile : Nat
  deriving DecidableEq

structure State where
  keys : Nat := 0
  pending : Option Intent := none
  draft : String := ""
  deriving DecidableEq

def submit (s : State) (i : Intent) : State :=
  { keys := if s.pending = some i then s.keys else s.keys + 1
    pending := some i
    draft := i.goal }

-- The client checks identity, the goal and the presence of a workflow and
-- known phase. A refresh can separately recover a matching recorded goal.
def acknowledge (s : State) (receipt : Option Nat) (valid : Bool) : State :=
  if valid && s.pending.isSome && receipt == some s.keys then
    { s with pending := none, draft := "" }
  else s

theorem noDuplicate (s : State) (i : Intent) :
    submit (submit s i) i = submit s i := by simp [submit]

theorem differentIntent (s : State) (i j : Intent) (h : i ≠ j) :
    (submit (submit s i) j).keys = (submit s i).keys + 1 := by
  simp [submit, h]

theorem lost (s : State) : acknowledge s none true = s := by simp [acknowledge]

theorem unrelated (s : State) (k : Nat) (h : k ≠ s.keys) :
    acknowledge s (some k) true = s := by simp [acknowledge, h]

theorem incomplete (s : State) (r : Option Nat) :
    acknowledge s r false = s := by simp [acknowledge]

theorem confirmed (s : State) (i : Intent) :
    (acknowledge (submit s i) (some (submit s i).keys) true).draft = "" := by
  simp [submit, acknowledge]

structure View where
  keys : Nat
  draft : String
  deriving Lean.ToJson

def quick : List View :=
  let i := Intent.mk "check receipt" 1
  let lostReply := acknowledge (submit {} i) none true
  let wrongReply := acknowledge (submit lostReply i) (some 0) true
  let replay := submit wrongReply i
  let success := acknowledge replay (some replay.keys) true
  [lostReply, wrongReply, success].map fun s => ⟨s.keys, s.draft⟩

end StandaloneContinuity

open StandaloneContinuity

def main : IO Unit :=
  IO.println (Lean.Json.mkObj [
    ("arrivals", Lean.toJson arrivals), ("visits", Lean.toJson visits),
    ("quick", Lean.toJson quick)]).compress
