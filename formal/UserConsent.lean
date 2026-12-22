import Std

/- The operator confirms the effective policy, including defaults, and an
   exact profile version. A version identifies the entire normalized profile.
   The receipt key is one project, workspace and request ID. The store also
   checks the text of the goal and unrelated launch prerequisites. -/
namespace UserConsent

inductive Decision where
  | allow | ask | deny
  deriving DecidableEq

open Decision

def effective (production : Bool) (fallback explicit : Option Decision) : Decision :=
  match explicit with
  | some d => d
  | none =>
    if production then
      if fallback = some deny then deny else ask
    else fallback.getD allow

theorem explicit_wins (prod : Bool) (d : Option Decision) (e : Decision) :
    effective prod d (some e) = e := rfl

theorem no_implicit_deploy (d : Option Decision) : effective true d none ≠ allow := by
  simp [effective]
  split <;> decide

-- Replaying an accepted request cannot substitute the current profile.
-- Missing version evidence is different from the initial profile version.
def admit (live : Nat) (receipt reviewed : Option Nat) : Option Nat :=
  let target := receipt.getD live
  if reviewed = some target then some target else none

theorem only_reviewed (live v : Nat) (r seen : Option Nat)
    (h : admit live r seen = some v) : seen = some v ∧ v = r.getD live := by
  unfold admit at h
  dsimp at h
  split at h
  · simp_all
  · contradiction

theorem stable_replay (old live later : Nat) (seen : Option Nat) :
    admit live (some old) seen = admit later (some old) seen := rfl

theorem no_missing_review (live : Nat) (r : Option Nat) : admit live r none = none := by
  simp [admit]

def label : Option Decision → String
  | none => "-"
  | some allow => "allow"
  | some ask => "ask"
  | some deny => "deny"

def number : Option Nat → String
  | some n => toString n
  | none => "-"

end UserConsent

open UserConsent UserConsent.Decision

def main : IO Unit := do
  let options := [none, some allow, some ask, some deny]
  for action in ["git.commit","git.integrate","git.push","github.pr.create","github.pr.merge","deploy.production"] do
    for fallback in options do
      for explicit in options do
        let d := effective (action == "deploy.production") fallback explicit
        IO.println s!"policy {action} {label fallback} {label explicit} {label (some d)}"
  let versions := [none, some 0, some 1, some 2]
  for live in [:3] do
    for receipt in versions do
      for seen in versions do
        IO.println s!"admit {live} {number receipt} {number seen} {number (admit live receipt seen)}"
