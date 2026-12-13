---------------------------- MODULE Access ----------------------------
EXTENDS Naturals
CONSTANTS Reuse, Overwrite
VARIABLES generation, queued, badWrite, first, winner
vars == <<generation, queued, badWrite, first, winner>>
Init == /\ generation = 1 /\ queued = FALSE /\ badWrite = FALSE
        /\ first = 0 /\ winner = 0
Queue == /\ generation = 1 /\ queued' = TRUE
         /\ UNCHANGED <<generation, badWrite, first, winner>>
Remove == /\ generation = 1 /\ generation' = 0
          /\ UNCHANGED <<queued, badWrite, first, winner>>
Readmit == /\ generation = 0 /\ generation' = 2
           /\ UNCHANGED <<queued, badWrite, first, winner>>
Deliver == /\ queued /\ (generation = 1 \/ (Reuse /\ generation = 2))
           /\ badWrite' = (generation # 1)
           /\ UNCHANGED <<generation, queued, first, winner>>
Decide(i) == /\ generation # 0
             /\ first' = IF first = 0 THEN i ELSE first
             /\ winner' = IF winner = 0 \/ Overwrite THEN i ELSE winner
             /\ UNCHANGED <<generation, queued, badWrite>>
Next == Queue \/ Remove \/ Readmit \/ Deliver \/ (\E i \in 1..2: Decide(i))
Spec == Init /\ [][Next]_vars
Scoped == ~badWrite
FirstWins == winner = first
========================================================================
