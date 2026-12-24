import Std
namespace QuestionHistory

structure Key where
  scope : Nat
  workflow : Nat
  task : Nat
  run : Nat
  input : Nat
  deriving DecidableEq

-- Post and revision identify one offer to answer, independent of the
-- immutable key used to store the first observation.
structure Offer where
  key : Key
  post : Nat
  revision : Nat
  time : Nat

abbrev History := Key → Option Nat
def observe (h : History) (o : Offer) : History :=
  fun k => if k = o.key then (h k).or (some o.time) else h k

theorem isolated (h : History) (o : Offer) (k : Key) (ne : k ≠ o.key) :
    observe h o k = h k := by simp [observe, ne]

theorem retained (h : History) (k : Key) (t : Nat) (old : h k = some t)
    (xs : List Offer) : xs.foldl observe h k = some t := by
  induction xs generalizing h with
  | nil => exact old
  | cons x xs ih =>
    apply ih
    simp [observe,old,Option.or]

theorem firstObservation (h : History) (o : Offer) (fresh : h o.key = none)
    (xs : List Offer) : xs.foldl observe (observe h o) o.key = some o.time := by
  apply retained
  simp [observe,fresh,Option.or]

theorem replay (h : History) (a b : Offer) (same : a.key = b.key) :
    observe (observe h a) b = observe h a := by
  funext k
  by_cases e : k = a.key
  · subst k
    cases old : h a.key <;> simp [observe,← same,old,Option.or]
  · simp [observe,← same,e]

-- One source in one project, with duplicate text across other sources
-- checked separately. Replay and unrelated events cannot undo a save.
structure Gate where
  automatic : Bool
  complete : Bool
  verified : Bool
  samePost : Bool
  chosen : Bool
  safe : Bool
  current : Bool
  sameProject : Bool
  room : Bool
  duplicate : Bool

def allowed (g : Gate) := g.automatic && g.complete && g.verified && g.samePost &&
  g.chosen && g.safe && g.current && g.sameProject && g.room && !g.duplicate

def append (count : Nat) (g : Gate) :=
  if count = 0 ∧ allowed g then 1 else count

theorem necessary (g : Gate) (admit : append 0 g = 1) :
    g.automatic ∧ g.complete ∧ g.verified ∧ g.samePost ∧ g.chosen ∧ g.safe ∧
    g.current ∧ g.sameProject ∧ g.room ∧ g.duplicate = false := by
  simpa [append,allowed,and_assoc] using admit

theorem once (n : Nat) (xs : List Gate) (bound : n ≤ 1) :
    xs.foldl append n ≤ 1 := by
  induction xs generalizing n with
  | nil => exact bound
  | cons g xs ih =>
    apply ih
    unfold append
    split <;> omega

theorem noOverwrite (xs : List Gate) : xs.foldl append 1 = 1 := by
  induction xs with
  | nil => rfl
  | cons g xs ih => simpa [append] using ih

def gate (n : Nat) : Gate :=
  ⟨n.testBit 0,n.testBit 1,n.testBit 2,n.testBit 3,n.testBit 4,
   n.testBit 5,n.testBit 6,n.testBit 7,n.testBit 8,n.testBit 9⟩
def key (n : Nat) : Key :=
  ⟨n.testBit 0 |>.toNat,n.testBit 1 |>.toNat,n.testBit 2 |>.toNat,
   n.testBit 3 |>.toNat,n.testBit 4 |>.toNat⟩
end QuestionHistory
open QuestionHistory
def main : IO Unit := do
  for n in [:1024] do
    IO.println s!"lesson {n} {append 0 (gate n)}"
  for n in [:32] do
    let a : Offer := ⟨key 0, 1, 1, 10⟩
    let b : Offer := ⟨key n, 2, 2, 20⟩
    let h := observe (observe (fun _ => none) a) b
    IO.println s!"question {n} {(h b.key).getD 0}"
