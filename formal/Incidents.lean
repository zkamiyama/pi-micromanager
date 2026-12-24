import Std
namespace Incident

-- Keys stand for full, scoped identities, never time or message text.
structure Operation where
  scope : Nat
  run : Nat
  call : Nat
  deriving DecidableEq
def recover (failed : Operation) (proof : Option Nat) (success : Operation × Nat) :=
  if proof.isNone && failed == success.1 then some success.2 else proof

theorem firstSuccess (failed : Operation) (xs : List (Operation × Nat)) (time : Nat) :
    xs.foldl (recover failed) (some time) = some time := by
  induction xs with
  | nil => rfl
  | cons a _ ih => simpa [recover] using ih

theorem exact (failed : Operation) (xs : List (Operation × Nat)) :
    xs.foldl (recover failed) none ≠ none ↔ ∃ t, (failed,t) ∈ xs := by
  induction xs with
  | nil => simp
  | cons a xs ih =>
    obtain ⟨op,time⟩ := a
    by_cases h : failed = op
    · subst op
      simp [recover,firstSuccess]
    · simp [recover,h,ih]

structure Evidence where
  review : Bool
  task : Bool
  run : Bool
  accepted : Bool
  resume : Bool
  receipt : Bool
  enabled : Bool

def attach (e : Evidence) := e.review && e.task && e.run
def restart (e : Evidence) := e.accepted && e.resume && e.receipt && e.enabled
theorem ancestry (e : Evidence) (h : attach e && restart e) :
    e.review ∧ e.task ∧ e.run ∧ e.accepted ∧ e.resume ∧ e.receipt ∧ e.enabled := by
  simpa [attach,restart,and_assoc] using h

theorem unrelated (e : Evidence) (h : e.receipt = false) : restart e = false := by
  simp [restart,h]
end Incident

def main : IO Unit := do
  let bits := [true,false]
  for a in bits do
   for b in bits do
    for c in bits do
     for d in bits do
      for e in bits do
       for f in bits do
        for g in bits do
          let v : Incident.Evidence := ⟨a,b,c,d,e,f,g⟩
          IO.println s!"{a} {b} {c} {d} {e} {f} {g} {Incident.attach v} {Incident.restart v}"
