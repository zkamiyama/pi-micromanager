import Std

namespace Studio
structure Request where
  workflow : Nat
  pending : Bool
  deriving DecidableEq

-- Zero denotes a missing selection or an unbound request.
def decide (selected : Nat) (r : Request) : Option Request :=
  if selected = r.workflow ∧ selected ≠ 0 ∧ r.pending then some {r with pending := false} else none

theorem no_selection (r : Request) : decide 0 r = none := by simp [decide]

theorem other_workflow (s : Nat) (r : Request) (h : s ≠ r.workflow) :
    decide s r = none := by simp [decide,h]

theorem exactly_once (s : Nat) (r next : Request) (h : decide s r = some next) :
    next.workflow = s ∧ decide s next = none := by
  unfold decide at h
  split at h
  · rename_i ok
    cases h
    simp [decide,ok.1]
  · contradiction

structure Profile where
  command : String
  autoMerge : Bool
  timeoutMs : Nat
  effort : List String
  permissions : List String
  deriving DecidableEq

def editCommand (p : Profile) (c : String) := {p with command := c}

theorem preserve_settings (p : Profile) (c : String) :
    let q := editCommand p c
    q.autoMerge = p.autoMerge ∧ q.timeoutMs = p.timeoutMs ∧ q.effort = p.effort ∧
    q.permissions = p.permissions ∧ q.command = c := by
  exact ⟨rfl,rfl,rfl,rfl,rfl⟩

inductive Phase where
  | reserved | planning | starting | running | paused | finished | cancelled | needs_attention
  deriving Repr, DecidableEq
open Phase

def available : Phase → Bool
  | finished | cancelled | needs_attention => true
  | _ => false

theorem paused_blocks_start (xs : List Phase) (h : paused ∈ xs) :
    xs.all available = false := by
  apply Bool.eq_false_iff.mpr
  intro t
  have := List.all_eq_true.mp t paused h
  contradiction

-- Inputs represent admitted checks. Optional checks are true only when explicitly waived.
def qualityGate (suite red green proof : Bool) : Bool := suite && red && green && proof

theorem required_checks (s r g p : Bool) :
    qualityGate s r g p = true ↔ s = true ∧ r = true ∧ g = true ∧ p = true := by
  simp [qualityGate, and_assoc]

theorem failing_proof_blocks (s r g : Bool) :
    qualityGate s r g false = false := by simp [qualityGate]

end Studio

-- Executable conformance examples for the TypeScript boundary.
open Studio Studio.Phase
def main : IO Unit := do
  for s in [0,1,2] do
    for w in [0,1,2] do
      for pending in [false,true] do
        IO.println s!"decision {s} {w} {pending} {(decide s ⟨w,pending⟩).isSome}"
  for p in [reserved,planning,starting,running,paused,finished,cancelled,needs_attention] do
    IO.println s!"phase {repr p} {available p}"
  for auto in [false,true] do
    let q := editCommand ⟨"node",auto,109000,["low"],["allow"]⟩ "npm"
    IO.println s!"edit {auto} {q.command} {q.autoMerge} {q.timeoutMs} {q.effort.head!} {q.permissions.head!}"

  for suite in [false,true] do
    for red in [false,true] do
      for green in [false,true] do
        for proof in [false,true] do
          IO.println s!"quality {suite} {red} {green} {proof} {qualityGate suite red green proof}"
