---------------------------- MODULE Release ----------------------------
EXTENDS Naturals
CONSTANTS SkipCheck, CrossRuntime
VARIABLES staged, verified, live, rollback
vars == <<staged, verified, live, rollback>>
Init == /\ staged = 0 /\ verified = 0 /\ live = 0 /\ rollback = 0
Stage == /\ staged < 2 /\ staged' = staged+1
         /\ UNCHANGED <<verified, live, rollback>>
Verify == /\ verified' = staged /\ UNCHANGED <<staged, live, rollback>>
Promote == /\ (verified = staged \/ SkipCheck) /\ live' = staged
           /\ rollback' = 0 /\ UNCHANGED <<staged, verified>>
Rollback(i) == /\ live > 0 /\ (i = live \/ CrossRuntime)
               /\ rollback' = i /\ UNCHANGED <<staged, verified, live>>
Next == Stage \/ Verify \/ Promote \/ (\E i \in 1..2: Rollback(i))
Spec == Init /\ [][Next]_vars
Checked == live <= verified
Compatible == rollback = 0 \/ rollback = live
========================================================================
