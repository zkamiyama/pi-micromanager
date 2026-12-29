-- An approval is for one ticket/source/generation, is reviewed and has a
-- bounded lifetime. The OS claim file is represented by `used`.
def allowed (ticket source generation reviewed fresh used : Bool) : Bool :=
  !used && ticket && source && generation && reviewed && fresh

theorem exactApproval {a b c d e f : Bool} (h : allowed a b c d e f = true) :
    a = true ∧ b = true ∧ c = true ∧ d = true ∧ e = true ∧ f = false := by
  simp [allowed] at h
  exact ⟨h.1.1.1.1.2, h.1.1.1.2, h.1.1.2, h.1.2, h.2, h.1.1.1.1.1⟩

def afterClaim (used accepted : Bool) := used || accepted

theorem noReplay (a b c d e used : Bool) :
    allowed a b c d e (afterClaim used true) = false := by simp [allowed, afterClaim]

-- Local trust is an independent branch, not a forged offline approval.
def localTrust (host project repo policy stopped : Bool) : Bool :=
  host && project && repo && policy && !stopped

theorem localTrustScope {a b c d e : Bool} (h : localTrust a b c d e = true) :
    a = true ∧ b = true ∧ c = true ∧ d = true ∧ e = false := by
  simp [localTrust] at h
  exact ⟨h.1.1.1.1, h.1.1.1.2, h.1.1.2, h.1.2, h.2⟩

-- Caller has already limited the set to active writers and QC. A missing
-- trusted profile denies both; a reader cannot request a build.
def stageCAccess (trusted writer frozen : Bool) : String :=
  if !trusted then "none" else if writer then "writer" else if frozen then "reader" else "none"

theorem cpuWriterOnly (t w f : Bool) (h : stageCAccess t w f = "writer") :
    t = true ∧ w = true := by
  cases t <;> cases w <;> cases f <;> simp_all [stageCAccess]

theorem cpuReaderFrozen (t w f : Bool) (h : stageCAccess t w f = "reader") :
    t = true ∧ w = false ∧ f = true := by
  cases t <;> cases w <;> cases f <;> simp_all [stageCAccess]

-- The task selector cannot confer trust. A CPU-selected run cannot
-- reach the renderer, even when its shared goal mentions both profiles.
def windowsAccess (trusted : Bool) (lane : String) (cpu : Bool) : String :=
  if !trusted || lane == "portable" then "none"
  else if lane == "hyb-scg0" && !cpu then "hyb"
  else if cpu && (lane == "absent" || lane == "stage-c") then "cpu" else "none"

theorem rendererOnly {trusted cpu : Bool} {lane : String}
    (h : windowsAccess trusted lane cpu = "hyb") :
    trusted = true ∧ lane = "hyb-scg0" ∧ cpu = false := by
  unfold windowsAccess at h
  split at h
  · contradiction
  · rename_i h1
    split at h
    · rename_i h2
      simp at h1 h2
      exact ⟨h1.1, h2.1, h2.2⟩
    · split at h <;> contradiction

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
  for a in bits do
    for b in bits do
      for c in bits do
        for d in bits do
          for e in bits do
            for f in bits do
              IO.println s!"{a} {b} {c} {d} {e} {f} {allowed a b c d e f}"
  for a in bits do
    for b in bits do
      for c in bits do
        for d in bits do
          for e in bits do
            IO.println s!"local {a} {b} {c} {d} {e} {localTrust a b c d e}"
  for t in bits do
    for w in bits do
      for f in bits do
        IO.println s!"cpu {t} {w} {f} {stageCAccess t w f}"
  for t in bits do
    for lane in ["absent", "portable", "stage-c", "hyb-scg0"] do
      for cpu in bits do
        IO.println s!"lane {t} {lane} {cpu} {windowsAccess t lane cpu}"
    for observation in ["busy", "free", "unknown"] do
      IO.println s!"probe {observation} {t} {probeDecision observation t}"
