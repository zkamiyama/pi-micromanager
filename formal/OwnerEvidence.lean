import Lean

/- A single project's Home editor, observed when idle. A change to the
   project, thread, Home or Planner invalidates the selection. "shared" means
   a request carrying a search and its reviewed digest left the browser.
   Provider intake and subsequent model handoffs are separate host checks. -/
namespace OwnerEvidence

structure State where
  attached : Bool := false
  draft : Bool := false
  deriving DecidableEq

inductive Action where
  | edit | attach | staleReview | changeRoute | detach | blocked | lost | answered
  deriving DecidableEq

open Action

def step (s : State) : Action → State × Bool
  | edit => ({ s with draft := true }, false)
  | attach => ({ s with attached := true }, false)
  | staleReview | blocked => (s, false)
  | changeRoute | detach => ({ s with attached := false }, false)
  | lost => if s.draft then ({ s with attached := false }, s.attached) else (s, false)
  | answered => if s.draft then ({}, s.attached) else (s, false)

theorem share_only_on_dispatch (s : State) (a : Action) :
    (step s a).2 = true ↔ s.attached ∧ s.draft ∧ (a = lost ∨ a = answered) := by
  cases s with
  | mk g d => cases g <;> cases d <;> cases a <;> decide

theorem lost_preserves_draft (s : State) : (step s lost).1.draft = s.draft := by
  cases d : s.draft <;> simp [step, d]

def anyShare (s : State) : List Action → Bool
  | [] => false
  | a :: rest => (step s a).2 || anyShare (step s a).1 rest

theorem no_implicit_grant (s : State) (xs : List Action)
    (none : s.attached = false) (fresh : attach ∉ xs) : anyShare s xs = false := by
  induction xs generalizing s with
  | nil => rfl
  | cons a rest ih =>
    simp only [List.mem_cons, not_or] at fresh
    have keep : (step s a).1.attached = false ∧ (step s a).2 = false := by
      cases a <;> simp_all [step] <;> split <;> simp [none]
    simp [anyShare, keep.2, ih _ keep.1 fresh.2]

theorem no_reuse (s : State) (a : Action) (xs : List Action)
    (used : (step s a).2 = true ∨ a = changeRoute ∨ a = detach)
    (fresh : attach ∉ xs) : anyShare (step s a).1 xs = false := by
  apply no_implicit_grant _ _ _ fresh
  rcases used with h | rfl | rfl
  · obtain ⟨_, d, rfl | rfl⟩ := (share_only_on_dispatch s a).mp h <;> simp [step, d]
  · rfl
  · rfl

structure View where
  attached : Bool
  manual : Bool
  draft : Bool
  shared : Bool
  deriving Lean.ToJson

def observe (actions : List Action) : View :=
  let (s, shared) := actions.foldl (fun state a => step state.1 a) ({}, false)
  ⟨s.attached, !s.attached, s.draft, shared⟩

-- Each group ends at a Chromium observation in tests/owner-evidence.mjs.
def traces : List (List Action) :=
  [[edit, attach], [changeRoute], [attach, changeRoute],
   [changeRoute, staleReview], [attach, changeRoute, changeRoute],
   [attach, lost], [answered], [edit, attach, detach], [answered],
   [edit, attach, answered], [attach, edit, blocked],
   [edit, changeRoute, changeRoute, blocked]]

end OwnerEvidence

open OwnerEvidence
def main : IO Unit := do
  let mut events := []
  let mut views := #[]
  for group in traces do
    events := events ++ group
    views := views.push (observe events)
  IO.println (Lean.toJson views).compress
