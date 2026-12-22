import Std

/- One tab holds a snapshot. A policy change affects every draft, whereas
   an autosave affects only its own key. A nonzero stamp identifies a
   particular saved copy. Fresh host versions are modeled by successors. -/
namespace Retention

structure View where
  policy : Nat
  enabled : Bool
  stamp : Nat
  deriving DecidableEq, Repr

def change (now seen : View) (on : Bool) : Option View :=
  if now.policy = seen.policy ∧ now.stamp = seen.stamp then
    some ⟨now.policy + 1, on, if on then now.stamp else 0⟩
  else none

def edit (now seen : View) : Option View :=
  if now.enabled ∧ now.policy = seen.policy ∧ now.stamp = seen.stamp then
    some { now with stamp := now.stamp + 1 }
  else none

theorem unseen_copy (now seen : View) (h : now.stamp ≠ seen.stamp) (on : Bool) :
    change now seen on = none ∧ edit now seen = none := by
  simp [change, edit, h]

theorem old_policy (now seen : View) (h : now.policy ≠ seen.policy) (on : Bool) :
    change now seen on = none ∧ edit now seen = none := by
  simp [change, edit, h]

theorem disabled (now seen : View) (h : now.enabled = false) :
    edit now seen = none := by simp [edit, h]

theorem erase (now : View) :
    change now now false = some ⟨now.policy + 1, false, 0⟩ := by simp [change]

-- Even an empty editor with no per-key version must not regain authority.
def switches (v : View) : List Bool → View
  | [] => v
  | on :: more => switches ((change v v on).getD v) more

theorem count (v : View) (xs : List Bool) :
    (switches v xs).policy = v.policy + xs.length := by
  induction xs generalizing v with
  | nil => simp [switches]
  | cons a xs ih => simp [switches, ih, change]; omega

theorem no_revival (v : View) (xs : List Bool) :
    edit (switches v (false :: true :: xs)) v = none := by
  apply (old_policy _ _ _ true).2
  rw [count]
  simp

structure Pair where
  host : View
  tab : View

def step (p : Pair) (i : Nat) : Pair × String :=
  let h := p.host
  let record := fun (out : Option View) =>
    ({ p with host := out.getD h }, if out.isSome then "1" else "0")
  match i with
  | 0 => (⟨h, h⟩, "1")         -- read the latest view
  | 1 => record (edit h h)     -- another tab saves
  | 2 => record (change h h false)
  | 3 => record (change h h true)
  | 4 => record (edit h p.tab)
  | 5 => record (change h p.tab false)
  | _ => record (change h p.tab true)

def traces (p : Pair) (path results : String) : Nat → IO Unit
  | 0 => IO.println s!"{path} {results}"
  | n+1 => do
    for i in List.range 7 do
      let (next, ok) := step p i
      let state := if !next.host.enabled then "x" else toString next.host.stamp
      traces next (path ++ toString i) (results ++ ok ++ state) n

end Retention

def main : IO Unit :=
  let v : Retention.View := ⟨0, true, 0⟩
  Retention.traces ⟨v, v⟩ "" "" 4
