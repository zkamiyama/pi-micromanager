import Lean

/- An owner can retire a review only after a result for every destination,
   in the order approved. Existing work or a failed start is an outcome too.
   A partial, unknown or unrelated result leaves the review open. -/
namespace LaunchReceipts

abbrev Destination := String × String

inductive Outcome
  | started | existing | failed | unknown
  deriving Repr, DecidableEq

structure Row where
  target : Destination
  outcome : Outcome

def settled (requested : List Destination) (reply : List Row) : Bool :=
  !requested.isEmpty && requested == reply.map Row.target &&
  reply.all fun row => row.outcome != .unknown

theorem exact_delivery (requested : List Destination) (reply : List Row)
    (h : settled requested reply) : requested = reply.map Row.target := by
  simp [settled] at h
  exact h.1.2

theorem incomplete_keeps_review (requested : List Destination) (reply : List Row)
    (h : requested.length ≠ reply.length) : settled requested reply = false := by
  apply Bool.eq_false_iff.mpr
  intro ok
  exact h (by simp [exact_delivery requested reply ok])

theorem unknown_keeps_review (requested : List Destination) (reply : List Row)
    (row : Row) (member : row ∈ reply) (h : row.outcome = .unknown) :
    settled requested reply = false := by
  simp [settled, List.all_eq_true]
  intros
  exact ⟨row, member, h⟩

theorem all_started (requested : List Destination) (h : requested ≠ []) :
    settled requested (requested.map (fun dest => ⟨dest, .started⟩)) = true := by
  simp [settled, List.map_map, Function.comp_def, h]

open Lean

def first : Destination := ("alpha", "wk-B-0")
def second : Destination := ("bravo", "wk-B-1")
def expected := [first, second]
def candidates : List Row :=
  [⟨first, .started⟩, ⟨first, .existing⟩, ⟨first, .failed⟩, ⟨first, .unknown⟩,
   ⟨second, .started⟩, ⟨second, .existing⟩, ⟨second, .failed⟩, ⟨second, .unknown⟩,
   ⟨("bravo", "wk-B-0"), .started⟩, ⟨("alpha", "wk-old-0"), .started⟩]

def encode (r : Row) : Json :=
  let fields := [("project", toJson r.target.1), ("workflowId", toJson r.target.2)]
  Json.mkObj (fields ++ match r.outcome with
    | .started => [("started", toJson true)]
    | .existing => [("started", toJson false), ("existing", toJson true), ("status", toJson "paused")]
    | .failed => [("started", toJson false), ("error", toJson "Check the inbox")]
    | .unknown => [("started", toJson false)])

def cases : List Json :=
  let replies := [[], [⟨first, .started⟩, ⟨second, .started⟩, ⟨second, .started⟩]] ++
    candidates.flatMap fun a => [a] :: candidates.map (fun b => [a, b])
  replies.map fun reply => Json.mkObj [
    ("results", toJson (reply.map encode)), ("settled", toJson (settled expected reply))]

end LaunchReceipts

def main : IO Unit := IO.println (Lean.toJson LaunchReceipts.cases).compress
