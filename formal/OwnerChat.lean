import Lean

/- One Home tab, two mounted projects with valid shared preferences.
   Browser tests arrange the arrivals. This model does not predict network
   delivery, model quality or the user's intent beyond the observed actions. -/
namespace OwnerChat

inductive Phase
  | idle | sending | resetting
  deriving DecidableEq

structure Turn where
  draft : String := ""
  phase : Phase := .idle
  requests : Nat := 0
  deriving DecidableEq

def Turn.pending (t : Turn) : Bool := t.phase != .idle

inductive Action where
  | edit (text : String)
  | send
  | reset
  | failed
  | answered
  | rotated

def apply (t : Turn) : Action → Turn
  | .edit text => if t.pending then t else { t with draft := text }
  | .send => if t.pending || t.draft.isEmpty then t else
      { t with phase := .sending, requests := t.requests + 1 }
  | .reset => if t.pending then t else { t with phase := .resetting }
  | .failed => { t with phase := .idle }
  | .answered => if t.phase = .sending then { t with draft := "", phase := .idle } else t
  | .rotated => if t.phase = .resetting then { t with phase := .idle } else t

theorem resetting (t : Turn) (h : t.phase = .resetting) :
    apply t .send = t ∧ apply t .reset = t ∧ apply t .answered = t ∧
    (apply t .rotated).draft = t.draft ∧ (apply t .rotated).pending = false := by
  simp [apply, Turn.pending, h]

theorem sending (t : Turn) (h : t.phase = .sending) :
    apply t .reset = t ∧ apply t .rotated = t := by
  simp [apply, Turn.pending, h]

theorem no_second_send (t : Turn) (h : t.pending = true) : apply t .send = t := by
  simp [apply, h]

theorem retry_keeps_draft (t : Turn) :
    (apply t .failed).draft = t.draft ∧ (apply t .failed).pending = false := by
  exact ⟨rfl, rfl⟩

abbrev Chats := String → Turn

def update (s : Chats) (project : String) (a : Action) : Chats :=
  fun key => if key = project then apply (s key) a else s key

theorem other_project (s : Chats) (p q : String) (a : Action) (h : p ≠ q) :
    update s p a q = s q := by simp [update, Ne.symm h]

-- Editor revisions count input events, including delete followed by retyping
-- the exact same words. A successful reply consumes only the submitted edit.
def afterReply (sent now : Nat) (draft : String) : String :=
  if sent = now then "" else draft

theorem later_input_survives (sent now : Nat) (draft : String) (h : sent < now) :
    afterReply sent now draft = draft := by simp [afterReply, Nat.ne_of_lt h]

def render (visit response : Nat) (old incoming : List String) :=
  if visit = response then incoming else old

theorem stale_history (visit response : Nat) (old incoming : List String)
    (h : response < visit) : render visit response old incoming = old := by
  simp [render, Nat.ne_of_gt h]

def submits (shift ime legacy held : Bool) : Bool := !(shift || ime || legacy || held)

theorem explicit_enter (shift ime legacy held : Bool) :
    submits shift ime legacy held = true ↔
      shift = false ∧ ime = false ∧ legacy = false ∧ held = false := by
  cases shift <;> cases ime <;> cases legacy <;> cases held <;> decide

structure View where
  project : String
  draft : String
  editable : Bool
  sendEnabled : Bool
  preferencesEnabled : Bool
  requests : Nat
  deriving Lean.ToJson

def view (s : Chats) (key : String) : View :=
  let t := s key
  ⟨key, t.draft, !t.pending, !t.pending,
   (s "alpha").phase != .sending && (s "bravo").phase != .sending, t.requests⟩

-- An error arrives for a background project, then a retry succeeds after
-- the owner has started composing another message in the foreground.
def views : List View :=
  let a := "alpha"
  let b := "bravo"
  let empty : Chats := fun _ => {}
  let first := update (update empty a (.edit "変換\n")) a .send
  let edited := update first b (.edit "Second")
  let both := update edited b .send
  let failed := update (update both a .send) a .failed
  let retry := update failed a .send
  let writing := update (update retry b .answered) b (.edit "Follow up")
  let settled := update writing a .answered
  [view first a, view edited b, view both b, view both a, view failed b,
   view failed a, view retry a, view writing b, view settled b, view settled a]

structure ResetView where
  project : String
  draft : String
  editable : Bool
  sendEnabled : Bool
  resetEnabled : Bool
  preferencesEnabled : Bool
  deriving Lean.ToJson

def resetView (s : Chats) (key : String) (historyOpen : Bool) : ResetView :=
  let t := s key
  ⟨key, t.draft, !t.pending, !t.pending, historyOpen && !t.pending, (view s key).preferencesEnabled⟩

-- Closing a dialog changes visibility. It does not settle a request.
def resets : List ResetView :=
  let a := "alpha"
  let b := "bravo"
  let empty : Chats := fun _ => {}
  let draft := update empty a (.edit "Private follow-up for the new conversation")
  let first := update draft a .reset
  let failed := update first a .failed
  let retry := update failed a .reset
  let done := update retry a .rotated
  [resetView first a false, resetView first b false, resetView first a true,
   resetView failed a true, resetView retry a false, resetView retry b false,
   resetView retry a true, resetView done a false]

def keys : List Bool := Id.run do
  let mut xs := []
  for shift in [false, true] do
    for ime in [false, true] do
      for legacy in [false, true] do
        for held in [false, true] do
          xs := xs ++ [submits shift ime legacy held]
  return xs

end OwnerChat

open OwnerChat
def main : IO Unit := do
  let question := "What are the tradeoffs?"
  let history := render 2 1 (render 2 2 [] ["current"]) ["obsolete"]
  let drafts := [afterReply 1 3 question, afterReply 3 3 question]
  IO.println (Lean.Json.mkObj [
    ("projects", Lean.toJson views), ("resets", Lean.toJson resets), ("keyboard", Lean.toJson [keys, keys]),
    ("replies", Lean.toJson drafts), ("history", Lean.toJson history)]).compress
