import Lean

/- One standalone project. None identifies the editor before the first workflow.
   A saved row represents committed input. A browser restart discards its view.
   Revisions and request IDs stand for distinct opaque tokens. -/
namespace StandaloneRestart

structure Draft where
  description : String := ""
  goal : String := ""
  workflowJson : String := ""
  deriving DecidableEq

structure Intent where
  goal : String
  profile : Nat
  deriving DecidableEq

structure Row where
  draft : Draft := {}
  edit : Nat := 0
  pending : Option Intent := none
  reservation : Nat := 0
  keys : Nat := 0

def intent (r : Row) (profile : Nat) : Intent := ⟨r.draft.goal.trim, profile⟩

abbrev Origin := Option String
abbrev Store := Origin → Row

def save (db : Store) (origin : Origin) (d : Draft) : Store :=
  fun k => if k = origin then { db k with draft := d, edit := (db k).edit + 1 } else db k

structure Page where
  saved : Row
  view : Row
  sends : Nat := 0

def reopen (s : Page) : Page := { s with view := s.saved }

theorem restore (db : Store) (k : Origin) (d : Draft) (old : Row) :
    (reopen ⟨save db k d k, old, 0⟩).view.draft = d := by simp [save, reopen]

theorem separate (db : Store) (k other : Origin) (d : Draft) (h : k ≠ other) :
    save db other d k = db k := by simp [save, h]

theorem passive (s : Page) :
    (reopen s).sends = s.sends ∧ (reopen s).saved = s.saved := ⟨rfl, rfl⟩

-- A confirmed retry of the same normalized goal and profile reuses its ID.
-- A send is counted only after the reservation and draft check commit.
def submit (s : Page) (profile : Nat) (confirmed committed : Bool) : Page :=
  if confirmed ∧ committed ∧ s.view.edit = s.saved.edit ∧
      s.view.reservation = s.saved.reservation then
    let i := intent s.saved profile
    let r := { s.saved with
      keys := if s.saved.pending = some i then s.saved.keys else s.saved.keys + 1
      pending := some i
      edit := s.saved.edit + 1
      reservation := s.saved.reservation + 1 }
    ⟨r, r, s.sends + 1⟩
  else s

theorem no_confirmation (s : Page) (p : Nat) (ok : Bool) :
    submit s p false ok = s := by simp [submit]

theorem no_commit (s : Page) (p : Nat) :
    submit s p true false = s := by simp [submit]

theorem stale_tab (s : Page) (p : Nat)
    (h : s.view.edit ≠ s.saved.edit ∨ s.view.reservation ≠ s.saved.reservation) :
    submit s p true true = s := by
  rcases h with h | h <;> simp [submit, h]

theorem same_intent (s : Page) (p : Nat)
    (h : s.saved.pending = some (intent s.saved p)) :
    (submit (reopen s) p true true).saved.keys = s.saved.keys := by
  simp [submit, reopen, h]

theorem changed_intent (s : Page) (p : Nat)
    (h : s.saved.pending ≠ some (intent s.saved p)) :
    (submit (reopen s) p true true).saved.keys = s.saved.keys + 1 := by
  simp [submit, reopen, h]

-- A missing reply leaves the committed request outstanding. Reopen and
-- explicitly resend any number of times before receiving its acknowledgement.
def attempts (p : Nat) (s : Page) : Nat → Page
  | 0 => s
  | n+1 => submit (reopen (attempts p s n)) p true true

theorem retry_key (p : Nat) (s : Page) (n : Nat) :
    (attempts p s (n+1)).saved.keys = (attempts p s 1).saved.keys := by
  induction n with
  | zero => rfl
  | succ n ih =>
    rw [← ih]
    simp only [attempts, submit, reopen, intent, and_self, Bool.true_eq, ↓reduceIte]

-- The caller validates goal, workflow identity and phase. Here valid
-- also requires that the receipt update could commit. An accepted request
-- may have newer unsent text in the editor. Retain that text verbatim.
def accept (s : Page) (key : Nat) (captured : String) (valid : Bool) : Page :=
  if valid ∧ s.saved.pending.isSome ∧ key = s.saved.keys then
    let cleared := { s.saved with
      pending := none
      reservation := s.saved.reservation + 1 }
    let r := if captured = s.saved.draft.goal then
      { cleared with draft := { s.saved.draft with goal := "" }, edit := s.saved.edit + 1 }
      else cleared
    ⟨r, r, s.sends⟩
  else s

theorem incomplete (s : Page) (k : Nat) (t : String) :
    accept s k t false = s := by simp [accept]

theorem wrong_request (s : Page) (k : Nat) (t : String) (h : k ≠ s.saved.keys) :
    accept s k t true = s := by simp [accept, h]

theorem newer_draft (s : Page) (k : Nat) (t : String) (h : t ≠ s.saved.draft.goal) :
    (reopen (accept s k t true)).view.draft = s.saved.draft := by
  simp [accept, reopen, h]
  split <;> rfl

theorem consumed (s : Page) (h : s.saved.pending.isSome) :
    let next := reopen (accept s s.saved.keys s.saved.draft.goal true)
    next.view.draft = { s.saved.draft with goal := "" } ∧ next.view.pending = none := by
  simp [reopen, accept, h]

-- One durable host reservation for the ID above. An admission is the first
-- successful claim in SQLite. Retries may observe an existing or terminal
-- claim. This counts admissions, not provider-side effects.
inductive Phase | absent | reserved | terminal deriving DecidableEq
inductive Event | send | obsoleteProfile | lookup | stop | restart deriving DecidableEq

def step : Phase → Event → Phase × Nat
  | .absent, .send => (.reserved, 1)
  | .reserved, .stop => (.terminal, 0)
  | s, _ => (s, 0)

def admissions (s : Phase) : List Event → Nat
  | [] => 0
  | e :: es => (step s e).2 + admissions (step s e).1 es

def remaining (s : Phase) : Nat := if s = .absent then 1 else 0

theorem limit (s : Phase) (es : List Event) : admissions s es ≤ remaining s := by
  induction es generalizing s with
  | nil => exact Nat.zero_le _
  | cons e es ih =>
    have bound : (step s e).2 + remaining (step s e).1 ≤ remaining s := by
      cases s <;> cases e <;> decide
    exact Nat.le_trans (Nat.add_le_add_left (ih (step s e).1) _) bound

theorem at_most_once (es : List Event) : admissions .absent es ≤ 1 := limit .absent es

theorem no_second_start (es : List Event) :
    admissions .reserved (.restart :: es) = 0 :=
  Nat.eq_zero_of_le_zero (limit .reserved (.restart :: es))

-- Another tab can change either slot independently between read and submit.
structure Race where
  draftChanged : Bool
  reservationChanged : Bool
  sent : Bool
  deriving Lean.ToJson

def races : List Race :=
  [false, true].flatMap fun d => [false, true].map fun r =>
    let saved : Row := { edit := d.toNat, reservation := r.toNat }
    ⟨d, r, (submit ⟨saved, {}, 0⟩ 1 true true).sends == 1⟩

structure Transition where
  event : String
  phase : String
  admitted : Bool
  deriving Lean.ToJson

def traces (s : Phase) : Nat → List (List Transition)
  | 0 => [[]]
  | n+1 => [Event.send, .obsoleteProfile, .lookup, .stop].flatMap fun e =>
    let (next, count) := step s e
    let event := match e with
      | .send => "send" | .obsoleteProfile => "obsolete" | .lookup => "lookup"
      | .stop => "stop" | .restart => "restart"
    let phase := match next with
      | .absent => "absent" | .reserved => "reserved" | .terminal => "needs_attention"
    (traces next n).map (⟨event, phase, count == 1⟩ :: ·)

def drafts : List String :=
  let db := save (fun _ => {}) none ⟨"first\nline two", "goal α", "{\"id\":"⟩
  let load := fun (store : Store) (origin : Origin) =>
    let d := (reopen ⟨store origin, {}, 0⟩).view.draft
    [d.description, d.goal, d.workflowJson]
  let next := save db (some "second") ⟨"second", "goal β", "{\"other\":"⟩
  load db none ++ load db none ++ load next (some "second")

structure Observation where
  sends : Nat
  keys : Nat
  draft : String
  deriving Lean.ToJson

def launches : List Observation :=
  let row : Row := { draft := { goal := "recover this" } }
  let first := attempts 1 ⟨row, {}, 0⟩ 1
  let mismatch := accept (reopen first) 0 first.view.draft.goal true
  let second := submit mismatch 1 true true
  let edited := { second.saved with
    draft := { second.saved.draft with goal := "  recover this  " }
    edit := second.saved.edit + 1 }
  let third := submit (reopen { second with saved := edited }) 1 true true
  let ok := accept third third.saved.keys third.view.draft.goal true
  [first, mismatch, second, reopen second, ok, reopen ok].map fun s =>
    ⟨s.sends, s.saved.keys, s.view.draft.goal⟩

-- One run and one session. The browser stores a digest of the exact input,
-- modeled here by equality of the original strings. A changed delivery mode
-- is also a distinct instruction. A restart reloads the committed record.
namespace Instructions

structure Input where
  text : String := ""
  next : Bool := false
  deriving DecidableEq

structure State where
  draft : Input := {}
  pending : Option Input := none
  keys : Nat := 0
  sends : Nat := 0

def reserve (s : State) (current consent : Bool) : State :=
  if current ∧ (s.pending = none ∨ s.pending = some s.draft ∨ consent) then
    { s with
      pending := some s.draft
      sends := s.sends + 1
      keys := if s.pending = some s.draft then s.keys else s.keys + 1 }
  else s

def receipt (s : State) (key : Nat) : State :=
  if key = s.keys ∧ s.pending = some s.draft then
    { s with draft := { s.draft with text := "" }, pending := none }
  else s

theorem stale (s : State) (consent : Bool) : reserve s false consent = s := by
  simp [reserve]

theorem retry (s : State) (consent : Bool) (h : s.pending = some s.draft) :
    (reserve s true consent).keys = s.keys := by simp [reserve, h]

theorem changed (s : State) (original : Input)
    (p : s.pending = some original) (h : original ≠ s.draft) :
    reserve s true false = s ∧ (reserve s true true).keys = s.keys + 1 := by
  simp [reserve, p, h]

theorem wrong_reply (s : State) (k : Nat) (h : k ≠ s.keys) :
    receipt s k = s := by simp [receipt, h]

theorem keep_edit (s : State) (k : Nat) (h : s.pending ≠ some s.draft) :
    receipt s k = s := by simp [receipt, h]

structure View where
  sends : Nat
  keys : Nat
  timing : String
  text : String
  deriving Lean.ToJson

def observations : List View :=
  let initial : State := { draft := ⟨"  verify totals\nagain", true⟩ }
  let first := reserve initial true false
  let staleTab := reserve first false true
  let retried := receipt (reserve staleTab true false) 0
  let cancel := reserve { retried with draft := { retried.draft with next := false } } true false
  let changedMode := receipt (reserve cancel true true) 0
  let edited := reserve { changedMode with draft := ⟨"different text", false⟩ } true true
  let accepted := receipt (reserve edited true false) edited.keys
  [first, staleTab, staleTab, retried, cancel, changedMode, edited, accepted, accepted].map fun s =>
    ⟨s.sends, s.keys, if s.draft.next then "followUp" else "steer", s.draft.text⟩

end Instructions

end StandaloneRestart

open StandaloneRestart

def main : IO Unit :=
  IO.println (Lean.Json.mkObj [
    ("drafts", Lean.toJson drafts), ("launches", Lean.toJson launches),
    ("instructions", Lean.toJson Instructions.observations),
    ("races", Lean.toJson races), ("traces", Lean.toJson (traces .absent 4))]).compress
