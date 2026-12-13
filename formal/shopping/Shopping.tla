------------------------ MODULE Shopping ------------------------
EXTENDS Naturals, FiniteSets
CONSTANTS Count, ForgetUndo, DropLate, Collapse, DoubleCount
VARIABLES bought, undone, closed, active, due, bread
ids == 1..Count
vars == <<bought, undone, closed, active, due, bread>>
Init == /\ bought = {} /\ undone = {} /\ closed = FALSE /\ active = {} /\ due = 3 /\ bread = 1
Remaining(s) == IF Cardinality(s) >= 3 THEN 0 ELSE 3 - Cardinality(s)
Buy(i) == /\ bought' = bought \cup {i}
          /\ active' = IF (closed /\ DropLate) \/ (i \in undone /\ ~ForgetUndo)
                       THEN active ELSE IF Collapse THEN {i} ELSE active \cup {i}
          /\ due' = IF DoubleCount /\ i \in active /\ due > 0 THEN due - 1 ELSE Remaining(active')
          /\ UNCHANGED <<undone, closed, bread>>
Undo(i) == /\ undone' = undone \cup {i}
           /\ active' = active \ {i}
           /\ due' = Remaining(active')
           /\ UNCHANGED <<bought, closed, bread>>
Close == /\ closed' = TRUE /\ UNCHANGED <<bought, undone, active, due, bread>>
Next == Close \/ (\E i \in ids : Buy(i) \/ Undo(i))
Spec == Init /\ [][Next]_vars
Preserve == active = bought \ undone /\ due = Remaining(bought \ undone) /\ bread = 1
==================================================================
