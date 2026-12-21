import Std

namespace Parallel

def dispatch (review reserved live full sessionsFull roleFull : Bool) : Bool :=
  !live && !sessionsFull && (if review then !full && !roleFull else reserved)

theorem noReplay (q r f s c : Bool) : dispatch q r true f s c = false := by
  simp [dispatch]

theorem sessionLimit (q r a f c : Bool) : dispatch q r a f true c = false := by
  simp [dispatch]

theorem reviewNeedsSpace (r a f s c : Bool) (h : dispatch true r a f s c = true) :
    f = false ∧ s = false ∧ c = false := by
  simp [dispatch] at h
  exact ⟨h.2.1, h.1.2, h.2.2⟩

theorem noReservationLost (f c : Bool) : dispatch false true false f false c = true := by
  simp [dispatch]

def joinReady (parallel approved sealed clean tracked : Bool) : Bool :=
  parallel && approved && sealed && clean && tracked

theorem safeJoin (p a s c t : Bool) (h : joinReady p a s c t = true) :
    p = true ∧ a = true ∧ s = true ∧ c = true ∧ t = true := by
  simp [joinReady] at h
  exact ⟨h.1.1.1.1,h.1.1.1.2,h.1.1.2,h.1.2,h.2⟩

def slots (cap pressure occupied : Nat) := min cap (max 1 pressure) - occupied

theorem bounded (c p n : Nat) (h : slots c p n > 0) :
    n + 1 ≤ c ∧ n + 1 ≤ max 1 p := by
  unfold slots at h
  omega

theorem workConserving (c p n : Nat) (hc : n < c) (hp : n < max 1 p) :
    slots c p n > 0 := by
  unfold slots
  omega

end Parallel

open Parallel

def main : IO Unit := do
  for a in [false,true] do
    for b in [false,true] do
      for c in [false,true] do
        for d in [false,true] do
          for e in [false,true] do
            IO.println s!"join {a} {b} {c} {d} {e} {joinReady a b c d e}"
            for f in [false,true] do
              IO.println s!"dispatch {a} {b} {c} {d} {e} {f} {dispatch a b c d e f}"
  for c in [1,2,4,32] do
    for p in [0,1,2,8,32] do
      for n in [0:34] do
        IO.println s!"slots {c} {p} {n} {slots c p n}"
