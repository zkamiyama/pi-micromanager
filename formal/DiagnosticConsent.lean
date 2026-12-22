import Std

/- The owner reviews an excerpt in tab A. Another tab B may collect new
   evidence. Only the latest preview in A for the same model can be sent
   from A, at most once, strictly before the expiry boundary. -/
namespace DiagnosticConsent

structure Ticket where
  model : Bool
  expires : Nat
  deriving DecidableEq

def admit (ticket : Option Ticket) (model confirmed : Bool) (now : Nat) : Bool :=
  match ticket with
  | none => false
  | some t => confirmed && t.model == model && decide (now < t.expires)

def remaining (ticket : Option Ticket) (model confirmed : Bool) (now : Nat) :=
  if admit ticket model confirmed now then none else ticket

theorem at_most_once (ticket : Option Ticket) (model : Bool) (now : Nat)
    (ok : admit ticket model true now = true) (later : Nat) (other : Bool) :
    admit (remaining ticket model true now) other true later = false := by
  simp [remaining, ok]
  rfl

theorem explicit_only (ticket : Option Ticket) (model : Bool) (now : Nat) :
    remaining ticket model false now = ticket ∧ admit ticket model false now = false := by
  cases ticket <;> simp [remaining, admit]

theorem current_and_fresh (t : Ticket) (model : Bool) (now : Nat)
    (ok : admit (some t) model true now = true) :
    t.model = model ∧ now < t.expires := by
  simpa [admit] using ok

-- 0 refresh A, 1 refresh B, 2 change model, 3 just before expiry,
-- 4 one millisecond later, 5 ask without consent, 6 confirm original.
structure State where
  ticket : Option Ticket := some ⟨false, 300000⟩
  model : Bool := false
  now : Nat := 0

def step (s : State) (e : Nat) : State × Bool :=
  match e with
  | 0 => ({s with ticket := none}, false)
  | 1 => (s, false)
  | 2 => ({s with model := !s.model}, false)
  | 3 => ({s with now := s.now + 299999}, false)
  | 4 => ({s with now := s.now + 1}, false)
  | _ => ({s with ticket := remaining s.ticket s.model (e == 6) s.now},
          admit s.ticket s.model (e == 6) s.now)

def histories : Nat → List (List Nat)
  | 0 => [[]]
  | n + 1 => (histories n).flatMap fun h => (List.range 7).map (h ++ [·])

end DiagnosticConsent
open DiagnosticConsent

def main : IO Unit := do
  for trace in histories 4 do
    let mut state : State := {}
    let mut replies := ""
    for e in trace do
      let (next, sent) := step state e
      state := next
      replies := replies ++ (if sent then "1" else "0")
    IO.println s!"{String.join (trace.map toString)} {replies}"
