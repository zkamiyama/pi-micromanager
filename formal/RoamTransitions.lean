import Std

/- Observable decisions in Pi Roam. Text classification is a separate,
   fallible step. A positive classification is never an approval. -/
namespace RoamTransitions

-- Only the classifier supplies the target and intent. The gate checks
-- that the quote comes from the current message, never resolved context.
inductive Target where
  | task_graph | other
  deriving Repr, DecidableEq

inductive Intent where
  | run_now | deferred | no_order
  deriving Repr, DecidableEq

def verbatim (quote : List Char) : List Char → Bool
  | [] => false
  | c :: cs => quote.isPrefixOf (c :: cs) || verbatim quote cs

theorem exact_quote (quote words : List Char) (h : verbatim quote words = true) :
    List.IsInfix quote words := by
  induction words with
  | nil => contradiction
  | cons c cs ih =>
    simp only [verbatim, Bool.or_eq_true, List.isPrefixOf_iff_prefix] at h
    rcases h with first | rest
    · exact first.isInfix
    · obtain ⟨left, right, eq⟩ := ih rest
      exact ⟨c :: left, right, by simp [eq]⟩

-- Inputs below have already been trimmed by JavaScript. The adapter tests
-- padding separately, since Lean and JavaScript use different whitespace sets.
-- Measure the final goal in UTF-16 code units.
def units (s : String) := s.foldl (fun n c => n + if c.toNat > 0xffff then 2 else 1) 0

def goal (words context : String) :=
  if context.isEmpty then words else words ++ "\n\nReferenced work: " ++ context

def dispatch (target : Target) (intent : Intent) (words evidence context : String) :=
  target == .task_graph && intent == .run_now &&
  !words.isEmpty && !evidence.isEmpty &&
  verbatim evidence.toList words.toList && units (goal words context) ≤ 3000

theorem dispatch_requires_order (t : Target) (i : Intent) (w e c : String)
    (h : dispatch t i w e c = true) :
    t = .task_graph ∧ i = .run_now ∧ w.isEmpty = false ∧ e.isEmpty = false ∧
    List.IsInfix e.toList w.toList ∧ units (goal w c) ≤ 3000 := by
  simp [dispatch] at h
  obtain ⟨⟨⟨⟨⟨ht, hi⟩, hw⟩, he⟩, hq⟩, hn⟩ := h
  exact ⟨ht, hi, hw, he, exact_quote _ _ hq, hn⟩

theorem original_goal (w c : String) (h : c.isEmpty = true) :
    goal w c = w := by simp [goal, h]

-- Coding supplies the semantic decision. The worker witnesses the basis,
-- whole owner reply and literal anchor in the last delivered answer; the
-- host resolves the destination against its registry. No language grammar.
def confirmed (run reply visible unique agrees mode anchor acceptance : Bool) : Bool :=
  run && reply && visible && unique && agrees && mode && anchor && acceptance

theorem no_inferred_grant (run reply visible unique agrees mode anchor acceptance : Bool)
    (h : confirmed run reply visible unique agrees mode anchor acceptance = true) :
    run = true ∧ reply = true ∧ visible = true ∧ unique = true ∧ agrees = true ∧
    mode = true ∧ anchor = true ∧ acceptance = true := by
  simpa [confirmed, and_assoc] using h

inductive Launch where
  | restored | submitting | planning | dispatching | starting | review | answer
  | unknown | failed | complete
  deriving Repr, DecidableEq

def ownsWrite : Launch → Bool
  | .submitting | .dispatching => true
  | _ => false

def poll : Launch → Bool
  | .restored | .planning | .starting => true
  | _ => false

def revision : Launch → Bool
  | .review | .answer => true
  | _ => false

theorem single_owner (s : Launch) (h : ownsWrite s = true) :
    poll s = false ∧ revision s = false := by
  cases s <;> first | contradiction | decide

def restrict (automatic updates declined : Bool) := (!automatic, !updates || declined)

theorem no_new_grant (a u d : Bool) :
    ((restrict a u d).1 = false → a = true) ∧
    ((restrict a u d).2 = false → u = true ∧ d = false) := by
  cases a <;> cases u <;> cases d <;> decide

def reopen (localCopy ticket destinations : Bool) := localCopy && ticket && destinations

theorem retry_is_scoped (copy ticket dest : Bool) :
    reopen copy ticket dest = true ↔ copy = true ∧ ticket = true ∧ dest = true := by
  cases copy <;> cases ticket <;> cases dest <;> decide

inductive Control where
  | enabled | settling | paused
  deriving Repr, DecidableEq

inductive Phase where
  | absent | reserved | created | connected | configured | running
  | settled | sealed | failed | blocked | uncertain
  deriving Repr, DecidableEq

inductive Action where
  | ignore | interrupted | missing | defer | wait | verify | reconcile
  deriving Repr, DecidableEq

def recheck : Control → Bool → Phase → Action
  | .paused, _, _ => .ignore
  | _, true, _ => .interrupted
  | .enabled, false, .absent => .defer
  | .settling, false, .absent => .missing
  | _, _, .running => .wait
  | _, _, .settled => .verify
  | _, _, _ => .reconcile

theorem reserve_only_when_enabled (c : Control) (stopped : Bool) (p : Phase) :
    recheck c stopped p = .defer ↔ c = .enabled ∧ stopped = false ∧ p = .absent := by
  cases c <;> cases stopped <;> cases p <;> decide

theorem pause_fences (stopped : Bool) (p : Phase) :
    recheck .paused stopped p = .ignore := by cases stopped <;> cases p <;> decide

theorem interruption_is_not_evidence (c : Control) (p : Phase) :
    recheck c true p ≠ .verify := by cases c <;> cases p <;> decide

def sibling (independent automatic : Bool) (p : Phase) :=
  independent && automatic && (p == .running || p == .settled)

theorem one_verdict (a : Bool) (p : Phase) : sibling false a p = false := by rfl

def resume (c : Control) (restricted review complete : Bool) :=
  c == .paused && !restricted && !review && !complete

theorem settlement_fences (r v f : Bool) : resume .settling r v f = false := by rfl

-- Registry order can change after every event. A planner is concurrent
-- with a worker, never a replacement for its question or role.
inductive Worker where
  | active | waiting | queued | stopping | ended
  deriving Repr, DecidableEq

def count (current planning : Bool) (w : Worker) :=
  (if current && w == .active then 1 else 0) + (if planning then 1 else 0)

theorem no_phantom (w : Worker) : count false false w = 0 := by simp [count]
theorem planner_independent (w : Worker) (current : Bool) :
    count current true w = count current false w + 1 := by simp [count]

-- A diagnostic must not turn a claim, registration or start acknowledgement
-- into a verified launch. The adapter tests matching and malformed receipts.
def reportStart (batch sameReceipt sameGraph started sameCount : Bool) : Bool :=
  batch && sameReceipt && sameGraph && started && sameCount

theorem no_receipt_no_start (b g s c : Bool) : reportStart b false g s c = false := by
  simp [reportStart]

theorem no_batch_no_start (r g s c : Bool) : reportStart false r g s c = false := by rfl

theorem truncated_not_started (b r g s : Bool) : reportStart b r g s false = false := by
  simp [reportStart]

theorem reported_start_bound (b r g s c : Bool) (h : reportStart b r g s c = true) :
    b = true ∧ r = true ∧ g = true ∧ s = true ∧ c = true := by
  simp [reportStart, and_assoc] at h
  exact h

-- Keeping scheduling open is not a Start or a retry decision. A stopped
-- task can never resume its own admission through this branch.
def keepSibling (delegated enabled cascade occupied allCurrent : Bool) : Bool :=
  delegated && enabled && cascade && occupied && allCurrent

theorem fencedSibling (d e c o a : Bool) (h : keepSibling d e c o a = true) :
    d = true ∧ e = true ∧ c = true ∧ o = true ∧ a = true := by
  simp [keepSibling, and_assoc] at h
  exact h

theorem pausedNeverStarts (d c o a : Bool) : keepSibling d false c o a = false := by
  simp [keepSibling]

end RoamTransitions
open RoamTransitions

def main : IO Unit := do
  for i in [:32] do
    let keep := keepSibling (i.testBit 0) (i.testBit 1) (i.testBit 2) (i.testBit 3) (i.testBit 4)
    IO.println s!"keepSibling {i} {keep}"
  for i in [:32] do
    let visible := reportStart (i.testBit 0) (i.testBit 1) (i.testBit 2) (i.testBit 3) (i.testBit 4)
    IO.println s!"reported_start {i} {visible}"
  for i in [:256] do
    let accept := confirmed (i.testBit 0) (i.testBit 1) (i.testBit 2)
      (i.testBit 3) (i.testBit 4) (i.testBit 5) (i.testBit 6) (i.testBit 7)
    IO.println s!"confirmed {i} {accept}"
  for i in [:8] do
    let a := i.testBit 0
    let b := i.testBit 1
    let c := i.testBit 2
    IO.println s!"retry {i} {reopen a b c}"
    IO.println s!"choices {i} {(restrict a b c).1} {(restrict a b c).2}"
  -- Use opaque strings. These are structured decisions, not language examples.
  for n in [0, 3, 3000, 3001] do
    let words := if n == 0 then "" else if n == 3 then "abc" else
      "abc🧭" ++ String.mk (List.replicate (n - 5) 'x')
    for m in [0, 7, 2978, 2979] do
      let context := if m == 0 then "" else "context" ++ String.mk (List.replicate (m - 7) 'y')
      for evidence in ["", "b", "abc", "B", "ac", "context"] do
        for target in [Target.task_graph, .other] do
          for intent in [Intent.run_now, .deferred, .no_order] do
            let accept := dispatch target intent words evidence context
            IO.println s!"dispatch {repr target} {repr intent} {n} {m} {evidence} {accept}"
  for p in [Launch.restored, .submitting, .planning, .dispatching, .starting, .review,
            .answer, .unknown, .failed, .complete] do
    IO.println s!"launch {repr p} {ownsWrite p || poll p} {poll p} {revision p} {p != .complete}"
  for c in [Control.enabled, .settling, .paused] do
    for i in [:16] do
      let restricted := i.testBit 0 && !i.testBit 1
      IO.println s!"resume {repr c} {i} {resume c restricted (i.testBit 2) (i.testBit 3)}"
  for p in [Phase.absent, .reserved, .created, .connected, .configured, .running,
            .settled, .sealed, .failed, .blocked, .uncertain] do
    for c in [Control.enabled, .settling, .paused] do
      for stop in [false, true] do
        IO.println s!"recheck {repr c} {stop} {repr p} {repr (recheck c stop p)}"
    for i in [:8] do
      IO.println s!"sibling {repr p} {i} {sibling (i.testBit 0) (i.testBit 1) p}"
  for w in [Worker.active, .waiting, .queued, .stopping, .ended] do
    for i in [:32] do
      let current := i.testBit 0
      let planning := i.testBit 1 && i.testBit 2
      let n := count current planning w
      let role := if i.testBit 3 then "qc" else "implementer"
      let label := if current && w == .active then role else if planning then "planner" else "implementer"
      IO.println s!"worker {repr w} {i} {n} {label}"
