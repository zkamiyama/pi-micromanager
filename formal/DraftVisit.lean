import Std

/- A plan read is an owner request to focus one particular saved revision.
   Closing and reopening or deleting and recreating equal text changes its
   identity. Reads have no authority to launch work. -/
namespace DraftVisit

structure View where
  visit : Nat := 1
  latest : Nat := 1
  edit : Nat := 1
  visible : Bool := true
  present : Bool := true
  deriving DecidableEq

inductive Event where
  | close | reopen | remove | edit | read
  deriving Repr
open Event

def step (s : View) : Event → View
  | close => { s with visible := false }
  | reopen => { s with visible := true, visit := s.visit + 1 }
  | remove => { s with present := false, edit := s.edit + 1 }
  | edit => { s with present := true, edit := s.edit + 1 }
  | Event.read => { s with latest := s.latest + 1 }

def owns (atClick now : View) : Bool :=
  now.visible && now.present && now.visit == atClick.visit &&
    now.latest == atClick.latest && now.edit == atClick.edit

theorem monotone (s : View) (events : List Event) :
    s.visit ≤ (events.foldl step s).visit ∧ s.edit ≤ (events.foldl step s).edit ∧
    s.latest ≤ (events.foldl step s).latest := by
  induction events generalizing s with
  | nil => simp
  | cons e es ih =>
    have h := ih (step s e)
    cases e <;> simp only [List.foldl_cons, step] at * <;> omega

theorem superseded (s : View) (e : Event) (es : List Event) (h : e ≠ close) :
    owns s ((e :: es).foldl step s) = false := by
  have bounds := monotone (step s e) es
  cases e <;> simp [owns, step] at * <;> intros <;> omega

theorem after_close (s : View) (es : List Event) :
    owns s (es.foldl step (step s close)) = false := by
  induction es with
  | nil => simp [owns, step]
  | cons e es ih =>
    by_cases h : e = close
    · simpa [h, step] using ih
    · exact superseded (step s close) e es h

-- A retained message keeps its original ID or uses its saved revision.
-- The run/session is checked independently by commandTarget. The seven
-- components cover project, DAG, step, text, timing, revision and ID.
structure Match where
  project : Bool
  workflow : Bool
  task : Bool
  text : Bool
  timing : Bool
  revision : Bool
  id : Bool

def admit (m : Match) :=
  m.project && m.workflow && m.task && m.text && m.timing && m.revision && m.id

theorem exact_delivery (m : Match) (h : admit m) :
    m.project ∧ m.workflow ∧ m.task ∧ m.text ∧ m.timing ∧ m.revision ∧ m.id := by
  simpa only [admit, Bool.and_eq_true, and_assoc] using h

def retry (saved : Nat) (submitted : List Nat) :=
  if saved ∈ submitted then submitted else saved :: submitted

theorem single_submission (saved : Nat) (xs : List Nat) (n : Nat) :
    (List.replicate (n + 1) saved).foldl (fun acc id => retry id acc) xs =
      retry saved xs := by
  induction n with
  | zero => simp
  | succ n ih =>
    rw [List.replicate_succ', List.foldl_append, ih]
    simp [retry]
    split <;> simp_all

end DraftVisit

open DraftVisit DraftVisit.Event

def main : IO Unit := do
  for (name, events) in [("close", [close]), ("reopen", [close, reopen]),
                        ("remove", [remove]), ("review", [])] do
    let state := events.foldl step {}
    let navigate := owns {} state
    IO.println s!"{name} {if navigate then "alpha" else "bravo"} {state.visible && !navigate} {navigate}"
  for i in [:128] do
    let m : Match := ⟨i.testBit 0, i.testBit 1, i.testBit 2, i.testBit 3,
                     i.testBit 4, i.testBit 5, i.testBit 6⟩
    IO.println s!"send {i} {admit m}"
