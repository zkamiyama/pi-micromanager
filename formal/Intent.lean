import Lean

/- Observable promises for the Studio public UI and its admission records.
   Run npm run test:ux with Chromium and Lean installed.
   One workflow per trace. Only the held request is delivered between
   'before' and 'after'. The JS probes and observations are trusted inputs.
   None of the theorems assumes correctness of the TypeScript implementation. -/
open Lean
namespace Intent

structure Policy where
  push : String
  create : String
  merge : String
  autoMerge : Bool
  deriving FromJson, DecidableEq, Repr

structure Admission where
  shown : Policy
  stored : Option Policy  -- none requires evidence of explicit refusal and no reservation

-- Distinguish an explicit null from a broken observation with no receipt key.
instance : FromJson Admission where
  fromJson? j := do
    let shown ← j.getObjValAs? Policy "shown"
    let raw ← j.getObjVal? "stored"
    let stored ← fromJson? raw
    return ⟨shown,stored⟩

structure State where
  generation : Nat
  enabled : Bool
  runs : Nat
  deriving FromJson, DecidableEq, Repr

structure Resume where
  seen : State
  before : State
  after : State
  http : Nat
  deriving FromJson

structure Scope where
  marker : String
  prompt : String
  details : String
  dialog : String
  specLen : Nat
  listedLen : Nat
  deriving FromJson

-- Reference transition, independent of the observed result. In the fixture
-- a fresh resume has no blockers, and the worker awaits explicit permission.
def resume (s : State) (confirmed : Nat) : State :=
  if confirmed = s.generation then
    {s with enabled := true, generation := s.generation + 1}
  else s

-- Any finite number of delayed, older requests leaves the pause intact.
-- The number of requests and the epoch values are unbounded.
theorem stale_stream (s : State) (requests : List Nat)
    (older : ∀ n ∈ requests, n < s.generation) :
    requests.foldl resume s = s := by
  induction requests with
  | nil => rfl
  | cons a more ih =>
    have ha := older a (by simp)
    have step : resume s a = s := by simp [resume, Nat.ne_of_lt ha]
    rw [List.foldl_cons, step]
    exact ih (fun n hn => older n (by simp [hn]))

-- Deliberately literal for a controlled, unique clause. This does not decide
-- whether a paraphrase preserves meaning or whether a person understood it.
def present (text marker : String) : Bool :=
  !marker.isEmpty && (text.splitOn marker).length > 1

inductive Observation where
  | admission (a : Admission)
  | restart (r : Resume)
  | scope (s : Scope)

-- One contract per action, independent of page, scenario name or fixture length.
def Honours : Observation → Prop
  | .admission a => a.stored = none ∨ a.stored = some a.shown
  | .restart r => r.after = resume r.before r.seen.generation
  | .scope s => present s.prompt s.marker = true →
      present s.details s.marker = true ∧ present s.dialog s.marker = true

instance (x : Observation) : Decidable (Honours x) := by
  cases x <;> unfold Honours <;> infer_instance

-- The executable verdict is derived from the proposition.
def check (x : Observation) : Bool := decide (Honours x)

theorem monitor_iff (xs : List Observation) :
    xs.all check = true ↔ ∀ x ∈ xs, Honours x := by
  simp [List.all_eq_true, check]

theorem cannot_revive (r : Resume) (ok : check (.restart r) = true)
    (stopped : r.before.enabled = false)
    (older : r.seen.generation < r.before.generation) :
    r.after.enabled = false := by
  have h := of_decide_eq_true ok
  change r.after = resume r.before r.seen.generation at h
  simp [h, resume, Nat.ne_of_lt older, stopped]

theorem no_silent_auto_merge (a : Admission) (ok : check (.admission a) = true)
    (disabled : a.shown.autoMerge = false) (p : Policy) (accepted : a.stored = some p) :
    p.autoMerge = false := by
  have h := of_decide_eq_true ok
  change a.stored = none ∨ a.stored = some a.shown at h
  rw [accepted] at h
  have eq : p = a.shown := Option.some.inj (h.resolve_left (by simp))
  exact eq.symm ▸ disabled

structure Samples where
  stable : Admission
  changed : Admission
  fresh : Resume
  old : Resume
  older : Resume
  workspace : Resume
  shortText : Scope
  longText : Scope
  deriving FromJson

-- Controls rule out an empty suite, a failed selector, changed setup, a missing
-- clause in the generated prompt and a blanket refusal of all valid requests.
def Samples.valid (d : Samples) : Bool :=
  let initial : Policy := ⟨"ask", "ask", "ask", false⟩
  let ready := fun (r : Resume) => !r.seen.enabled && !r.before.enabled &&
    r.seen.runs == 0 && r.before.runs == 0
  let clause := fun (s : Scope) => s.marker == "変更対象に本番設定も含める。" &&
    present s.prompt s.marker && !s.details.isEmpty && !s.dialog.isEmpty
  d.stable.shown == initial && d.changed.shown == initial &&
  d.stable.stored.isSome &&
  [d.fresh,d.old,d.older,d.workspace].all ready &&
  d.fresh.seen == d.fresh.before &&
  [d.old,d.older,d.workspace].all (fun r => r.seen.generation < r.before.generation) &&
  d.older.before.generation - d.older.seen.generation >
    d.old.before.generation - d.old.seen.generation &&
  clause d.shortText && clause d.longText && d.shortText.specLen < d.longText.specLen

def casesFor (d : Samples) : List (String × Observation) := [
  ("Permission unchanged", .admission d.stable),
  ("Permission: other tab edits settings", .admission d.changed),
  ("Control: fresh resume", .restart d.fresh),
  ("Control: standalone, one later pause", .restart d.old),
  ("Control: standalone, two later pauses", .restart d.older),
  ("Control: workspace, one later pause", .restart d.workspace),
  ("Scope: short specification", .scope d.shortText),
  ("Scope: long specification", .scope d.longText)]

def describePolicy (p : Policy) : String :=
  s!"{p.push}/{p.create}/{p.merge}, autoMerge={p.autoMerge}"

def evidence : Observation → String
  | .admission a =>
    let actual := (a.stored.map describePolicy).getD "refused"
    s!"shown [{describePolicy a.shown}], admitted [{actual}]"
  | .restart r =>
    let expected := resume r.before r.seen.generation
    s!"confirmed g{r.seen.generation}, paused g{r.before.generation}, after g{r.after.generation} enabled={r.after.enabled}, expected g{expected.generation} enabled={expected.enabled}"
  | .scope s =>
    s!"spec={s.specLen}, listed={s.listedLen}, clause in prompt={present s.prompt s.marker}, details={present s.details s.marker}, dialog={present s.dialog s.marker}"

end Intent

open Intent
def main (args : List String) : IO UInt32 := do
  let [file] := args | IO.eprintln "Expected one observation file"; return 2
  let text ← IO.FS.readFile file
  let parsed : Except String Samples := (Json.parse text).bind fromJson?
  let .ok samples := parsed | IO.eprintln "Invalid or incomplete observation JSON"; return 2
  unless samples.valid do
    IO.eprintln "Insufficient evidence or invalid test preconditions"
    return 2
  let rows := casesFor samples
  for (label,x) in rows do
    let tag := if check x then "PASS" else "FAIL"
    IO.println s!"{tag} {label} | {evidence x}"
  if (rows.map Prod.snd).all check then
    IO.println "RESULT: conformant"
    return 0
  IO.println "RESULT: counterexample"
  return 1
