----------------------------- MODULE Sync -----------------------------
EXTENDS Naturals
CONSTANTS EarlyAck, EarlyCursor
VARIABLES sending, committed, ack, page, applied, cursor
vars == <<sending, committed, ack, page, applied, cursor>>
Init == /\ sending = FALSE /\ committed = 0 /\ ack = 0
        /\ page = 0 /\ applied = 0 /\ cursor = 0
\* Two immutable operations in a single writer's journal: add, then remove.
Push == /\ ack < 2 /\ sending' = TRUE
        /\ ack' = IF EarlyAck THEN ack+1 ELSE ack
        /\ UNCHANGED <<committed, page, applied, cursor>>
Commit == /\ sending /\ ack < 2
          /\ committed' = ack+1
          /\ UNCHANGED <<sending, ack, page, applied, cursor>>
Reply == /\ sending /\ committed = ack+1
         /\ ack' = committed /\ sending' = FALSE
         /\ UNCHANGED <<committed, page, applied, cursor>>
Pull == /\ cursor < committed /\ page' = cursor+1
        /\ cursor' = IF EarlyCursor THEN page' ELSE cursor
        /\ UNCHANGED <<sending, committed, ack, applied>>
Apply == /\ page > cursor /\ applied' = page /\ cursor' = page
         /\ UNCHANGED <<sending, committed, ack, page>>
Crash == /\ sending' = FALSE /\ page' = 0
         /\ UNCHANGED <<committed, ack, applied, cursor>>
Next == Push \/ Commit \/ Reply \/ Pull \/ Apply \/ Crash
Spec == Init /\ [][Next]_vars
CommittedBeforeAck == ack <= committed
DurableBeforeCursor == cursor = applied /\ applied <= committed
========================================================================
