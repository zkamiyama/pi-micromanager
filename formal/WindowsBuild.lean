-- The host has already restricted the caller to a writer or a QC seat.
-- Only a bound host and matching protocol and lane can provide tools.
def access (bound tagged matched writer frozen : Bool) : String :=
  if !bound || !tagged || !matched then "none"
  else if writer then "writer" else if frozen then "reader" else "none"

theorem writerOnly (b t m w f : Bool) (h : access b t m w f = "writer") :
    b = true ∧ t = true ∧ m = true ∧ w = true := by
  cases b <;> cases t <;> cases m <;> cases w <;> cases f <;> simp_all [access]

theorem readerFrozen (b t m w f : Bool) (h : access b t m w f = "reader") :
    b = true ∧ t = true ∧ m = true ∧ w = false ∧ f = true := by
  cases b <;> cases t <;> cases m <;> cases w <;> cases f <;> simp_all [access]

-- A consumed request persists across generations. For the same task and
-- profile, only a different source can be considered, and an exclusive
-- request additionally needs a resolved predecessor.
def fresh (consumed exclusive resolved : Bool) : Bool :=
  !consumed && (!exclusive || resolved)

def afterRequest (consumed accepted : Bool) := consumed || accepted

theorem noReplay (used exclusive resolved : Bool) :
    fresh (afterRequest used true) exclusive resolved = false := by simp [fresh, afterRequest]

theorem noUnresolvedExclusive (used : Bool) :
    fresh used true false = false := by simp [fresh]

-- A project check also consumes its writer even if HEAD changes. Both
-- ordinary and exclusive checks must resolve prior evidence on rework.
def projectFresh (sameSource sameWriter resolved : Bool) : Bool :=
  !sameWriter && fresh sameSource true resolved

theorem oneCheckPerWriter (sameSource resolved : Bool) :
    projectFresh sameSource true resolved = false := by simp [projectFresh]

theorem resolvedRework {s w r : Bool} (h : projectFresh s w r = true) :
    s = false ∧ w = false ∧ r = true := by
  cases s <;> cases w <;> cases r <;> simp_all [projectFresh, fresh]

-- The generic transport check is necessary, not a domain or QC verdict.
-- These inputs abstract comparisons with the original request and claim.
def measured (ticket source trust manifest target intact revoked : Bool) : Bool :=
  ticket && source && trust && manifest && target && intact && !revoked

theorem exactMeasurement {a b c d e f g : Bool} (h : measured a b c d e f g = true) :
    a = true ∧ b = true ∧ c = true ∧ d = true ∧ e = true ∧ f = true ∧ g = false := by
  simpa [measured, and_assoc] using h

-- Contention can repeat an admission check, never an execution.
def probeDecision (observed : String) (held : Bool) : String :=
  if observed == "busy" then "wait" else if observed != "free" then "stop"
  else if held then "execute" else "lock"

theorem observedFree {s : String} {held : Bool} (h : probeDecision s held = "execute") :
    s = "free" ∧ held = true := by
  unfold probeDecision at h
  split at h
  · contradiction
  · split at h
    · contradiction
    · rename_i h1
      simp at h1
      cases held <;> simp_all

def main : IO Unit := do
  let bits := [false, true]
  for b in bits do
    for lane in ["absent", "portable", "invalid", "check", "exclusive", "project", "project-exclusive"] do
      let tagged := ["check", "exclusive", "project", "project-exclusive"].contains lane
      for m in bits do
        for w in bits do
          for f in bits do
            IO.println s!"access {b} {lane} {m} {w} {f} {access b tagged m w f}"
    for e in bits do
      for r in bits do
        IO.println s!"fresh {b} {e} {r} {fresh b e r}"
        IO.println s!"projectFresh {b} {e} {r} {projectFresh b e r}"
    for observation in ["busy", "free", "unknown"] do
      IO.println s!"probe {observation} {b} {probeDecision observation b}"
  for a in bits do
    for b in bits do
      for c in bits do
        for d in bits do
          for e in bits do
            for f in bits do
              for g in bits do
                for tag in ["measured", "projectMeasured"] do
                  IO.println s!"{tag} {a} {b} {c} {d} {e} {f} {g} {measured a b c d e f g}"
