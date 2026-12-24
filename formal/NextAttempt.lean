import Std

namespace Attempt

structure Key where
  project : Nat
  graph : Nat
  task : Nat
  seat : Nat
deriving DecidableEq

structure Profile where
  model : Nat
  effort : Nat
deriving DecidableEq

abbrev Queue := Key → Option Profile
def set (q : Queue) (k : Key) (v : Option Profile) : Queue :=
  fun j => if j = k then v else q j

def reserve (q : Queue) (k : Key) (base : Profile) : Profile × Queue :=
  ((q k).getD base, set q k none)

theorem other_key (q : Queue) (k j : Key) (v : Option Profile) (h : j ≠ k) :
    set q k v j = q j := by simp [set, h]

theorem target_once (q : Queue) (k : Key) (v b c : Profile) :
    (reserve (set q k (some v)) k b).1 = v ∧
    (reserve (reserve (set q k (some v)) k b).2 k c).1 = c := by
  simp [reserve, set]

theorem no_sibling_effect (q : Queue) (k j : Key) (v b : Profile) (h : j ≠ k) :
    (reserve (set q k (some v)) k b).2 j = q j := by
  simp [reserve, set, h]

theorem unrelated_start (q : Queue) (k j : Key) (v b : Profile) (h : j ≠ k) :
    (reserve (set q k (some v)) j b).1 = (reserve q j b).1 ∧
    (reserve (set q k (some v)) j b).2 k = some v := by
  simp [reserve, set, h, Ne.symm h]

def start (q : Queue) (k : Key) (base : Profile) (receipt : Option Profile) :=
  match receipt with
  | some p => (p, q)
  | none => reserve q k base

theorem replay (q : Queue) (k : Key) (b old : Profile) :
    start q k b (some old) = (old, q) := rfl

def promote (on writer : Bool) (level failures cap : Nat) :=
  if on && writer then min (level + failures) cap else level

theorem disabled (writer : Bool) (n f cap : Nat) : promote false writer n f cap = n := rfl
theorem reviewer (on : Bool) (n f cap : Nat) : promote on false n f cap = n := by simp [promote]
theorem bounded (n f cap : Nat) (h : n ≤ cap) :
    n ≤ promote true true n f cap ∧ promote true true n f cap ≤ cap := by
  simp only [promote, Bool.and_self, if_true]
  omega

-- The model identifier never participates in conversation isolation.
def context (key : Key) (session : Nat) := (key, session)
theorem independent (k j : Key) (a b : Nat) (h : k.seat ≠ j.seat) :
    context k a ≠ context j b := by
  intro eq
  exact h (congrArg (fun pair : Key × Nat => pair.1.seat) eq)

end Attempt

open Attempt
def main : IO Unit := do
  let target : Key := ⟨0,0,0,0⟩
  let q : Queue := fun _ => none
  for task in [:2] do
    for seat in [:2] do
      for manual in [false,true] do
        for on in [false,true] do
          for f in [:8] do
            let k : Key := ⟨0,0,task,seat⟩
            let b : Profile := ⟨0,promote (on && task == 0) (seat == 0) 0 f 4⟩
            let pending := if manual then set q target (some ⟨1,3⟩) else q
            let (p,rest) := reserve pending k b
            IO.println s!"{p.model} {p.effort} {(rest target).isSome}"
