-- IDs represent verified physical Git directories. Persisted pins survive restart.
structure State where
  current : Nat → Nat
  pins : Nat → Nat → Option Nat

def selectDest (pin : Option Nat) (current : Nat) (creating : Bool) :=
  pin.or (if creating then some current else none)

def setRepo (s : State) (project repo : Nat) : State :=
  { s with current := fun p => if p = project then repo else s.current p }

def start (s : State) (project dag : Nat) : State :=
  { s with pins := fun p d => if p = project ∧ d = dag then
      selectDest (s.pins p d) (s.current p) true else s.pins p d }

inductive Step : State → State → Prop where
  | set (s p r) : Step s (setRepo s p r)
  | launch (s p d) : Step s (start s p d)
  | restart (s) : Step s s

theorem stable {s t : State} {p d r : Nat} (h : s.pins p d = some r)
    (step : Step s t) : t.pins p d = some r := by
  cases step with
  | launch => simp [start, h, selectDest]
  | set => exact h
  | restart => exact h

inductive Trace : State → State → Prop where
  | empty (s) : Trace s s
  | next {s t u} : Trace s t → Step t u → Trace s u

theorem runningPinned {s t : State} {p d r : Nat} (h : s.pins p d = some r)
    (steps : Trace s t) : t.pins p d = some r := by
  induction steps with
  | empty => exact h
  | next _ step ih => exact stable ih step

theorem nextOnly (s : State) (p d r : Nat) (h : s.pins p d = none) :
    (start (setRepo s p r) p d).pins p d = some r := by simp [start,setRepo,h,selectDest]

theorem unrelated (s : State) (p q r : Nat) (h : q ≠ p) :
    (setRepo s p r).current q = s.current q := by simp [setRepo,h]

def permit (expected observed : Nat) (path branch : Bool) :=
  expected == observed && path && branch

def writeRepo (s : State) (p d observed : Nat) (path branch : Bool) (old : Nat → Nat)
    (value k : Nat) :=
  match s.pins p d with
  | none => old k
  | some target => if permit target observed path branch && k == observed then value else old k

theorem noWrongWrite (s : State) (p d obs : Nat) (a b : Bool) (old : Nat → Nat)
    (v k : Nat) (h : s.pins p d ≠ some k) :
    writeRepo s p d obs a b old v k = old k := by
  unfold writeRepo
  split
  · rfl
  · rename_i dest he
    split
    · rename_i ok
      simp [permit] at ok
      exact False.elim (h (by rw [he,ok.2,ok.1.1.1]))
    · rfl

def main : IO Unit := do
  for pin in [none,some 1,some 2] do
    for current in [1,2] do
      for creating in [false,true] do
        IO.println s!"select {pin.getD 0} {current} {creating} {(selectDest pin current creating).getD 0}"
  for target in [1,2] do
    for obs in [1,2] do
      for a in [false,true] do
        for b in [false,true] do
          IO.println s!"permit {target} {obs} {a} {b} {permit target obs a b}"
