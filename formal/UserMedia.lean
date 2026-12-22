import Std

/- One still image in Home's composer. A grant is for one submission, not
   one *successful* reply. A lost response and a bad plan can both occur
   after the provider has received the bytes. "shared" is the expected
   image in the submitted turn, not a claim about network delivery. -/
namespace UserMedia

inductive State where
  | empty | localOnly | attached
  deriving Repr, DecidableEq

inductive Action where
  | preview | attach | detach | close | switchProject | send | lostReply | badPlan
  deriving Repr, DecidableEq

open State Action

def step (s : State) : Action → State × Bool
  | preview => (if s = empty then localOnly else s, false)
  | attach => (if s = localOnly then attached else s, false)
  | detach => (if s = attached then localOnly else s, false)
  | close | switchProject => (empty, false)
  | send => if s = attached then (empty, true) else (s, false)
  | lostReply | badPlan => if s = attached then (localOnly, true) else (s, false)

theorem explicit_selection (s : State) (a : Action) :
    (step s a).2 = true ↔ s = attached ∧ (a = send ∨ a = lostReply ∨ a = badPlan) := by
  cases s <;> cases a <;> decide

theorem cancellation_revokes (s : State) (a : Action)
    (h : a = detach ∨ a = close ∨ a = switchProject) :
    (step s a).1 ≠ attached := by
  rcases h with rfl | rfl | rfl <;> cases s <;> decide

def grants (s : State) : Nat := if s = attached then 1 else 0
def issued (a : Action) : Nat := if a = attach then 1 else 0
def used (s : State) (a : Action) : Nat := if (step s a).2 then 1 else 0

def shares (s : State) : List Action → Nat
  | [] => 0
  | a :: rest => used s a + shares (step s a).1 rest

-- Every prefix has spent at most as many grants as its user has issued.
theorem budget (s : State) (xs : List Action) :
    shares s xs ≤ grants s + (xs.map issued).sum := by
  induction xs generalizing s with
  | nil => simp [shares]
  | cons a rest ih =>
    have one : used s a + grants (step s a).1 ≤ grants s + issued a := by
      cases s <;> cases a <;> decide
    have later := ih (step s a).1
    simp only [shares, List.map_cons, List.sum_cons]
    omega

theorem no_resend (s : State) (a : Action) (rest : List Action)
    (shared : (step s a).2 = true) (fresh : attach ∉ rest) :
    shares (step s a).1 rest = 0 := by
  have remaining : grants (step s a).1 = 0 := by
    cases s <;> cases a <;> first | rfl | contradiction
  have zero : (rest.map issued).sum = 0 := by
    clear shared
    induction rest with
    | nil => rfl
    | cons b bs ih =>
      simp only [List.mem_cons, not_or] at fresh
      simp [issued, Ne.symm fresh.1, ih fresh.2]
  have bound := budget (step s a).1 rest
  rw [remaining, zero] at bound
  exact Nat.eq_zero_of_le_zero bound

-- Drive Chromium through both ordinary use and a fault after provider intake.
def journeys : List (List Action) :=
  [[preview, send], [preview, attach, detach, send], [preview, attach, close, send],
   [preview, attach, switchProject, send],
   [preview, attach, switchProject, switchProject, send],
   [preview, attach, send, send]] ++
  [lostReply, badPlan].flatMap fun failure =>
    [[preview, attach, failure, send],
     [preview, attach, failure, attach, send, send],
     [preview, attach, failure, switchProject, send]]

end UserMedia

def main : IO Unit := do
  for journey in UserMedia.journeys do
    let mut s := UserMedia.State.empty
    let mut trace := #[]
    for a in journey do
      let (next, shared) := UserMedia.step s a
      trace := trace.push s!"{repr a} {repr next} {shared}"
      s := next
    IO.println (String.intercalate "|" trace.toList)
