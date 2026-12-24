import Std
namespace SharedNotice

-- Per stable source key. The database serializes competing grants.
-- The count refers to committed grants, not sound leaving a speaker.
inductive Action where
  | claim (device : Nat)
  | resolve
  | switchTo (device : Nat)
  | restart
  | rollback
  | poll

structure State where
  resolved : Bool
  grants : Nat

def outstanding (s : State) : Bool := !s.resolved && s.grants == 0

def step (s : State) : Action → State
  | .claim _ => if outstanding s then {s with grants := 1} else s
  | .resolve => {s with resolved := true}
  | _ => s

def run (s : State) (xs : List Action) := xs.foldl step s

theorem atMostOnce (s : State) (h : s.grants ≤ 1) (xs : List Action) :
    (run s xs).grants ≤ 1 := by
  induction xs generalizing s with
  | nil => exact h
  | cons a xs ih =>
    apply ih (step s a)
    cases a <;> simp [step, h]
    split <;> simp [h]

theorem irrevocable (s : State) (done : outstanding s = false) (xs : List Action) :
    (run s xs).grants = s.grants ∧ outstanding (run s xs) = false := by
  induction xs generalizing s with
  | nil => exact ⟨rfl, done⟩
  | cons a xs ih =>
    have keep : (step s a).grants = s.grants ∧ outstanding (step s a) = false := by
      cases a <;> simp [step, done, show outstanding {s with resolved := true} = false by simp [outstanding]]
    exact ⟨(ih _ keep.2).1.trans keep.1,(ih _ keep.2).2⟩

theorem handoff (s : State) (xs : List Action)
    (quiet : ∀ a ∈ xs, (∀ d, a ≠ .claim d) ∧ a ≠ .resolve) : run s xs = s := by
  induction xs generalizing s with
  | nil => rfl
  | cons a xs ih =>
    have h := quiet a (by simp)
    have same : step s a = s := by
      cases a <;> simp_all [step]
    change run (step s a) xs = s
    rw [same]
    exact ih s (fun b hb => quiet b (by simp [hb]))

theorem firstClaim (s : State) (ready : outstanding s = true) (device : Nat)
    (rest : List Action) : (run s (.claim device :: rest)).grants = 1 := by
  change (run (step s (.claim device)) rest).grants = 1
  simp only [step, ready, if_true]
  exact (irrevocable _ (by simp [outstanding]) rest).1
end SharedNotice
