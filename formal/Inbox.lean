import Std
namespace Inbox

-- One owner, binding and stable request. Polling only applies a complete
-- current Home snapshot. An unverified or partial snapshot is a no-op.
inductive Event where
  | markRead | ownerAccepted | resolve | reconnect | restart
  | error | retry | silence | incomplete | stale
  deriving DecidableEq

structure State where
  active : Bool
  seen : Bool
  answered : Bool
  deriving DecidableEq

def step (s : State) : Event → State
  | .markRead => {s with seen := true}
  | .ownerAccepted => {s with seen := true, answered := true}
  | .resolve => {s with active := false}
  | _ => s

def run (s : State) (xs : List Event) := xs.foldl step s

def disposition (s : State) : String :=
  if s.active then "keep" else if s.answered then "answer" else "withdraw"

theorem readOnly (s : State) :
    disposition (step s .markRead) = disposition s ∧ (step s .markRead).seen = true := by
  simp [step,disposition]

theorem invariant (s : State) (xs : List Event) :
    (run s xs).active = true ↔ s.active = true ∧ Event.resolve ∉ xs := by
  induction xs generalizing s with
  | nil => simp [run]
  | cons a xs ih =>
    change (run (step s a) xs).active = true ↔ _
    rw [ih]
    cases a <;> simp [step]

theorem authenticated (s : State) (xs : List Event) :
    (run s xs).answered = true ↔ s.answered = true ∨ Event.ownerAccepted ∈ xs := by
  induction xs generalizing s with
  | nil => simp [run]
  | cons a xs ih =>
    change (run (step s a) xs).answered = true ↔ _
    rw [ih]
    cases a <;> simp [step]

theorem autoResolved (s : State) (xs : List Event) (unanswered : s.answered = false)
    (noReply : Event.ownerAccepted ∉ xs) (done : Event.resolve ∈ xs) :
    disposition (run s xs) = "withdraw" := by
  simp [disposition,invariant,authenticated,unanswered,noReply,done]

theorem ownerResolved (s : State) (xs : List Event)
    (reply : Event.ownerAccepted ∈ xs) (done : Event.resolve ∈ xs) :
    disposition (run s xs) = "answer" := by
  simp [disposition,invariant,authenticated,reply,done]

theorem pending (s : State) (xs : List Event) (active : s.active = true)
    (openItem : Event.resolve ∉ xs) : disposition (run s xs) = "keep" := by
  simp [disposition,invariant,active,openItem]

def needsAction (kind : String) : Bool :=
  ["permission","clarification","intervention","review","compare","recovery"].contains kind

theorem transient : needsAction "error" = false ∧ needsAction "stall" = false ∧
    needsAction "recovery" = true ∧ needsAction "intervention" = true := by decide
end Inbox

def main : IO Unit := do
  for kind in ["permission","clarification","intervention","review","compare","recovery","error","stall","paused","complete","unknown"] do
    for active in [false,true] do
      for read in [false,true] do
        for answered in [false,true] do
          IO.println s!"{kind} {Inbox.needsAction kind} {active} {read} {answered} {Inbox.disposition ⟨active,read,answered⟩}"
