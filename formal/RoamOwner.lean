import Std

namespace RoamOwner

-- A visit owns the write until its own result arrives. This model applies
-- separately to each (host instance, project, resource) on a single page.
abbrev Writer := Option Nat

def view (w : Writer) (v : Nat) : String :=
  match w with
  | none => "idle"
  | some id => if v = id then "writing" else "waiting"

def finish (w : Writer) (v : Nat) : Writer :=
  if w = some v then none else w

theorem revisit_waits (a b : Nat) (different : b ≠ a) :
    view (some a) b = "waiting" ∧ finish (some a) b = some a := by
  simp [view, finish, different, Ne.symm different]

theorem only_idle_can_start (w : Writer) (v : Nat) :
    view w v = "idle" ↔ w = none := by
  cases w <;> simp [view]
  split <;> decide

theorem unrelated_replies (a : Nat) (xs : List Nat) (h : a ∉ xs) :
    xs.foldl finish (some a) = some a := by
  induction xs with
  | nil => rfl
  | cons v vs ih =>
    simp only [List.mem_cons, not_or] at h
    simp [finish, h.1, ih h.2]

def listing (n : Nat) (partialView : Bool) : String :=
  match partialView, n with
  | true, 0 => "unavailable"
  | true, _ + 1 => "partial"
  | false, 0 => "empty"
  | false, _ + 1 => "listed"

theorem no_first_run_on_partial (n : Nat) : listing n true ≠ "empty" := by
  cases n <;> simp [listing]

-- The live run count is authoritative even when paused. The status
-- fallback is for snapshots that do not carry any activity count.
def live (status : String) (active : Option Nat) : Nat :=
  match active with
  | some n => n
  | none => if status = "running" then 1 else 0

def needsInput (status : String) : Bool :=
  ["waiting", "held", "needs_human"].contains status

theorem explicit_zero (s : String) : live s (some 0) = 0 := rfl

-- Split the changing parts of an owner review. Other fields, including
-- project, workflow and the Studio instance, stay fixed in these cases.
structure Review where
  title : Bool
  scope : Bool
  criteria : Bool
  approach : Bool
  target : Bool
  revision : Bool
  generation : Bool
  readable : Bool
  localOnly : Bool
  completeChoices : Bool
  stableHome : Bool

def admit (r : Review) : Bool :=
  r.title && r.scope && r.criteria && r.approach && r.target && r.revision &&
  r.generation && r.readable && r.localOnly && r.completeChoices && r.stableHome

theorem review_matches (r : Review) (ok : admit r = true) :
    r.title ∧ r.scope ∧ r.criteria ∧ r.approach ∧ r.target ∧ r.revision ∧
    r.generation ∧ r.readable ∧ r.localOnly ∧ r.completeChoices ∧ r.stableHome := by
  simp only [admit, Bool.and_eq_true, and_assoc] at ok
  exact ok

end RoamOwner
open RoamOwner

def main : IO Unit := do
  for w in [none, some 0, some 1] do
    for v in [0, 1, 2] do
      IO.println s!"write {w.getD 3} {v} {view w v} {(finish w v).getD 3}"
  for n in [0, 1, 2] do
    for t in [false, true] do
      IO.println s!"list {n} {t} {listing n t}"
  let states := ["blocked", "ready", "running", "awaiting_qc", "held", "passed",
    "integrated", "done", "needs_human", "waiting", "queued", "stopping"]
  for a in states do
    for b in states do
      for m in [none, some 0, some 1, some 2] do
        for n in [none, some 0, some 1, some 2] do
          IO.println s!"work {a} {m.getD 3} {b} {n.getD 3} {live a m + live b n} {needsInput a || needsInput b}"
  for i in [:2048] do
    let b := i.testBit
    let r := Review.mk (b 0) (b 1) (b 2) (b 3) (b 4) (b 5) (b 6) (b 7) (b 8) (b 9) (b 10)
    IO.println s!"review {i} {admit r}"
