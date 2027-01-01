import Std

def resumeInput (parked answered current enabled capacity : Bool) : Bool :=
  parked && answered && current && enabled && capacity

theorem noSilentStart (p a c e s : Bool) (h : resumeInput p a c e s = true) :
    p = true ∧ a = true ∧ c = true ∧ e = true ∧ s = true := by
  simpa [resumeInput, and_assoc] using h

theorem consumedOnce (a c e s : Bool) : resumeInput false a c e s = false := by
  simp [resumeInput]

def classify (kind n : Nat) (safe : Bool) : String :=
  if kind < 2 then "owner" else if kind = 2 ∧ safe ∧ n < 2 then "retry" else "review"

theorem bounded (k n : Nat) (s : Bool) (h : classify k n s = "retry") :
    k = 2 ∧ s = true ∧ n < 2 := by
  unfold classify at h
  split at h
  · contradiction
  · split at h
    · assumption
    · contradiction

def maySuggest (access first advised : Bool) : Bool := !access && first && advised

theorem noDeferral (access first advised : Bool) (h : maySuggest access first advised = true) :
    access = false ∧ first = true ∧ advised = true := by
  simpa [maySuggest, and_assoc] using h

-- Owner answers have structural bounds only. Public evidence is separate.
def ownerReply (text nonblank inRange representable : Bool) : String :=
  if !(text && nonblank && inRange) then "length"
  else if !representable then "format"
  else "allow"

theorem replyBoundary (t n r v : Bool) :
    ownerReply t n r v = "allow" ↔ t ∧ n ∧ r ∧ v := by
  cases t <;> cases n <;> cases r <;> cases v <;> decide

-- Technical evidence is not an owner decision. Eligibility and source
-- identity are supplied by the host, not the question text or reviewer.
def relayFact (enabled first missing writer sourced : Bool) : Bool :=
  enabled && first && missing && writer && sourced

theorem groundedReply (e f m w s : Bool) (h : relayFact e f m w s = true) :
    e = true ∧ f = true ∧ m = true ∧ w = true ∧ s = true := by
  simpa [relayFact, and_assoc] using h

theorem accessStaysWithOwner (e f w s : Bool) : relayFact e f false w s = false := by
  simp [relayFact]

-- A follow-up does not gain authority just because an earlier reply was accepted.
def localInput (managed live missing worker distinct : Bool) : Bool :=
  managed && live && missing && worker && distinct

theorem localBoundary (m l f w d : Bool) (h : localInput m l f w d = true) :
    m = true ∧ l = true ∧ f = true ∧ w = true ∧ d = true := by
  simpa [localInput, and_assoc] using h

theorem noRepeat (m l f w : Bool) : localInput m l f w false = false := by
  simp [localInput]

-- Home may defer a question only for admission or its one live review.
def screenBeforeHome (enabled first missing claimed live window : Bool) : Bool :=
  enabled && first && missing && (if claimed then live else window)

theorem abandonedScreen (e f m w : Bool) : screenBeforeHome e f m true false w = false := by
  simp [screenBeforeHome]

theorem ownerOnly (e f c l w : Bool) : screenBeforeHome e f false c l w = false := by
  simp [screenBeforeHome]

def mayReviewGap (enabled ready first budget blocked proved : Bool) : Bool :=
  enabled && ready && first && budget && !blocked && proved

theorem advisoryRequiresProof (e r f b h p : Bool) (ok : mayReviewGap e r f b h p = true) :
    e = true ∧ r = true ∧ f = true ∧ b = true ∧ h = false ∧ p = true := by
  simpa [mayReviewGap, and_assoc] using ok

-- No account, trust, retry or approval transition is in this action set.
def explainRefusal (first factual writer live denied pixelOnly : Bool) : Bool :=
  first && factual && writer && live && denied && pixelOnly

theorem requiresRefusal (f q w l d p : Bool) (h : explainRefusal f q w l d p = true) :
    f = true ∧ q = true ∧ w = true ∧ l = true ∧ d = true ∧ p = true := by
  simpa [explainRefusal, and_assoc] using h

-- Rechecking a reviewed literal move does not establish GREEN or QC.
def recheckMove (owner pin attempt original moved distinct : Bool) : Bool :=
  owner && pin && attempt && original && moved && distinct

theorem reviewNecessary (o p a x y d : Bool) (h : recheckMove o p a x y d = true) :
    o = true ∧ p = true ∧ a = true ∧ x = true ∧ y = true ∧ d = true := by
  simpa [recheckMove, and_assoc] using h

def main : IO Unit := do
  for i in [0:32] do
    let b := fun (k : Nat) => i.testBit k
    IO.println s!"{i} {resumeInput (b 0) (b 1) (b 2) (b 3) (b 4)} {classify (i%4) ((i/4)%4) (b 4)} {maySuggest (b 0) (b 1) (b 2)}"
  for i in [:16] do
    let b := i.testBit
    IO.println s!"reply {i} {ownerReply (b 0) (b 1) (b 2) (b 3)}"
  for i in [:32] do
    let b := i.testBit
    IO.println s!"fact {i} {relayFact (b 0) (b 1) (b 2) (b 3) (b 4)} {localInput (b 0) (b 1) (b 2) (b 3) (b 4)}"
  for i in [:64] do
    let b := i.testBit
    IO.println s!"screen {i} {screenBeforeHome (b 0) (b 1) (b 2) (b 3) (b 4) (b 5)} {mayReviewGap (b 0) (b 1) (b 2) (b 3) (b 4) (b 5)}"
  for i in [:64] do
    let b := i.testBit
    IO.println s!"deny {i} {explainRefusal (b 0) (b 1) (b 2) (b 3) (b 4) (b 5)}"
  for i in [:64] do
    let b := i.testBit
    IO.println s!"move {i} {recheckMove (b 0) (b 1) (b 2) (b 3) (b 4) (b 5)}"
