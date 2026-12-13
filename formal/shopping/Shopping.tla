------------------------ MODULE Shopping ------------------------
EXTENDS Naturals
CONSTANTS Count, ForgetUndo, DropLate, Collapse
VARIABLES bought, undone, closed, active
ids == 1..Count
vars == <<bought, undone, closed, active>>
Init == /\ bought = {} /\ undone = {} /\ closed = FALSE /\ active = {}
Buy(i) == /\ bought' = bought \cup {i}
          /\ active' = IF (closed /\ DropLate) \/ (i \in undone /\ ~ForgetUndo)
                       THEN active ELSE IF Collapse THEN {i} ELSE active \cup {i}
          /\ UNCHANGED <<undone, closed>>
Undo(i) == /\ undone' = undone \cup {i}
           /\ active' = active \ {i}
           /\ UNCHANGED <<bought, closed>>
Close == /\ closed' = TRUE /\ UNCHANGED <<bought, undone, active>>
Next == Close \/ (\E i \in ids : Buy(i) \/ Undo(i))
Spec == Init /\ [][Next]_vars
Preserve == active = bought \ undone
==================================================================
