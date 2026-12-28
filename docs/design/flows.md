# Namko user flows

> The joining, finishing, meal plan and cooking states (L8, P4, F1–F5, C0–C2 and S2) are a historical record. PRODUCT.md replaced them with automatic shopping sessions and a cookbook kitchen check.

The [product](../../PRODUCT.md) and [technical design](../../TECHNICAL.md) define the behavior. Each code below identifies an entry point in the [screen gallery](screens.html). All example names, ingredients, packages, habits and meals belong to a fictional household. New installations start empty.

## Access and installation

| Screen | Entry and action | Result and recovery |
| --- | --- | --- |
| [A1 · Sign in](screens.html#A1-390) | Open the site, installed PWA or APK. Continue with Google. | Verified seeded email activates the root. A matching invitation creates a member under its issuer. Existing members return to their list. A new uninvited account goes to A2. A cancelled or failed sign-in can retry. |
| [A2 · Waiting](screens.html#A2-390) | First request is pending. Recheck status or switch accounts. | Approval opens the household after first sync. Decline goes to A3. No household content appears before admission. |
| [A3 · Access declined](screens.html#A3-390) | Open a declined account. | Show the decision. Repeated sign-in creates no new request. An active member can explicitly invite the address. |
| [A4 · Access removed](screens.html#A4-390) | The device learns its membership was revoked. | Reject old writes and clear old local data, including queued photos. No new request or approval of an old request. A new invitation starts a new membership even if it arrived before reconnection. |
| [A5 · Install](screens.html#A5-390) | Open the web install page. | Continue in the browser, follow the browser’s PWA install action or download the signed APK configured for this host. If installation is unavailable, the browser remains usable. |
| [A6 · Android update](screens.html#A6-390) | An installed APK finds a newer signed build. | Optional updates allow installation or deferral. Below the native minimum, block use and offer installation or retry. |
| [A7 · First sync](screens.html#A7-390) | An admitted device has no local copy yet. | Wait for initial data. If unreachable, retry without showing a stale account’s content. An empty successful sync opens L0. |
| [A8 · Installation interrupted](screens.html#A8-390) | The system installer or APK download failed. | Keep the current installation and pending data. Retry or download manually. Resume use only when the minimum version is met. |

**Additional Android states for A6 and A8** (planned beyond the gallery). Show “Aktualizuji…” while applying a cold-start update. On timeout, open the cached app and offer a restart when the update or rollback is ready. A required JavaScript upgrade blocks use until a compatible bundle loads, with retry on failure. A rollback cannot clear that requirement. A required APK takes priority.

## List and purchases

| Screen | Entry and action | Result and recovery |
| --- | --- | --- |
| [L0 · Empty list](screens.html#L0-390) | Open an empty household or clear the last item. | Type a first item, plan meals or check restocks. Never seed the catalog with examples. |
| [L1 · Shared list](screens.html#L1-390) | Open the active list, join explicitly or tick an item. | Joining or ticking makes the person a shopper. Adding and editing alone do not. Show who is shopping and keep the next unchecked row at the bottom. |
| [L2 · Add item](screens.html#L2-390) | Type from anywhere on the list. Choose a household match or create an item. | Save a name alone or add an amount and unit. Place unfamiliar items at the bottom. Preserve the draft on validation errors. |
| [L3 · Edit and move](screens.html#L3-390) | Open a row. Change the amount, remove it or drag by its handle. | Offer explicit up/down moves as a drag alternative. Moving affects this trip only. A later plan review must preserve non-recipe amounts. |
| [L4 · Purchase sizes](screens.html#L4-390) | Tap a checkbox with competing usual sizes or hold any checkbox. | Show usual shortcuts, older sizes on demand and a custom entry. With no preference use the requested amount. With one dominant preference show it alongside the need and record it on tap. |
| [L5 · Custom purchase](screens.html#L5-390) | Enter package count, contents, unit and optional name. | Store the relationship for this item only. Record the actual total. Name-only purchases need no invented quantity. |
| [L6 · Partial purchase](screens.html#L6-390) | Buy less than requested. | Keep the remainder unchecked and the actual purchase below the fold. Extra purchased quantity never becomes a negative remainder. |
| [L7 · Bought and undo](screens.html#L7-390) | Scroll down into checked rows or use the bought shortcut. | Undo restores the need and discards that route observation. A later tick gets a new identity. When everything is bought, keep Finish and Undo available. |
| [L8 · Shopping together](screens.html#L8-390) | Join a trip already in progress. | Merge independent changes live. Learn each shopper’s relative sequence separately. Weight recent trips more, keep the current order stable and apply learning only to later trips. |
| [L9 · Everything bought](screens.html#L9-390) | Check off the final outstanding item. | Finish the trip or scroll to the purchases to undo. |

## Recipes, planning and restocking

| Screen | Entry and action | Result and recovery |
| --- | --- | --- |
| [P0 · Empty recipes](screens.html#P0-390) | Open the household’s empty collection. | Create the first dish. No built-in recipes. |
| [P1 · Recipes](screens.html#P1-390) | Search or browse, open a dish or select it directly. | A tap adds a usual batch at 1×. Selection is undated. Keep the current cooking queue separate. |
| [P2 · Recipe](screens.html#P2-390) | Inspect the ingredients of a dish. | Edit, or add it to the next shop. An optional photo can be missing or queued. |
| [P3 · Recipe editor](screens.html#P3-390) | Create or edit name, optional photo and ingredients. | Reuse household items or create them. Amounts are optional. Save locally, queue the photo separately and flag affected reviewed needs. |
| [P4 · Next meals](screens.html#P4-390) | Change a batch multiplier or remove a selection. | Scale measured ingredients. Keep unmeasured ones once. Start a fresh kitchen check for each trip. |
| [P5 · Kitchen check](screens.html#P5-390) | Check cupboards and select only missing items. Adjust quantities. | Combine exact conversions only. Keep counts and weights separate. Add selected amounts to the live list, preserving existing needs. |
| [P6 · Changed needs](screens.html#P6-390) | Revisit only ingredients affected after review. | Show current total, old and new recipe shares and proposed total. Allow adjustment. Leave the live quantity unchanged until confirmed. |
| [R0 · No history](screens.html#R0-390) | Open restock before enough purchases exist. | Explain how it learns. Allow manual entry and show searchable history as soon as purchases exist. |
| [R1 · Restock](screens.html#R1-390) | Review items likely due based on quantities and time between purchases. | Add, increase the amount already on the list, skip this shop or never suggest again. No automatic additions. |
| [R2 · Past buys](screens.html#R2-390) | Search earlier purchases, including items without a learned interval. | Re-add an item or inspect its purchase sizes. Hidden suggestions remain searchable. |
| [R3 · Merge items](screens.html#R3-390) | Choose duplicates from the household catalog. | Review the surviving name, affected recipes, history and packages before confirming. Keep unlike units separate. Cancel without changing either record. |
| [P7 · Amounts to buy](screens.html#P7-390) | Select what is missing and edit the actual shortfall. | Leave counts separate from weights and show existing list amounts before adding. |
| [P8 · Create recipe](screens.html#P8-390) | Name a dish and add a first ingredient. | Choose an existing suggestion or create a new household item. Photo and quantities are optional. |

## Closure and cooking

| Screen | Entry and action | Result and recovery |
| --- | --- | --- |
| [F1 · Finish](screens.html#F1-390) | Review purchased amounts and outstanding items. | Carry remaining needs unless removed. Finish only yourself. The last participant closes the trip. A solo shopper can close immediately. |
| [F2 · Waiting for others](screens.html#F2-390) | Finish while someone else is active. | Their work continues. Return to the list or review outstanding items before overriding. |
| [F3 · Finish for everyone](screens.html#F3-390) | Check the latest outstanding items and active shoppers. | Confirm household closure or cancel. Preserve late operations for reconciliation. |
| [F4 · Closed](screens.html#F4-390) | Last shopper finishes or an override is confirmed. | Record actual purchases, apply learned order to carryovers, move meal batches into cooking and allow a fresh plan. A restock-only trip adds no meals. |
| [C0 · Nothing to cook](screens.html#C0-390) | No batches remain. | Plan the next meals. |
| [C1 · Cooking](screens.html#C1-390) | Open the queue while building another plan. | Keep uncooked batches across trips. Show repeated dishes independently. Mark only the chosen batch cooked. |
| [C2 · Missing ingredients](screens.html#C2-390) | Open a flagged batch. | Buying the outstanding item clears the flag. Dismiss a flag explicitly without deleting the shopping need. |
| [F5 · Solo finish](screens.html#F5-390) | Finish as the only participant. | Editing the list from home does not make someone a participant. Review carryover and close immediately. |

## Household and synchronization

| Screen | Entry and action | Result and recovery |
| --- | --- | --- |
| [H1 · Household](screens.html#H1-390) | Inspect the invitation tree, requests and outstanding invitations. | Active members can invite or decide requests. Only ancestors see removal controls for descendants. The seeded root has none. |
| [H2 · Invite](screens.html#H2-390) | Enter a Google email, including a declined or removed person’s address. | Preapprove the next matching sign-in. No mail is sent. Show invalid, duplicate and offline states. |
| [H3 · Request](screens.html#H3-390) | Approve or decline a pending person. | First server decision wins. The successful approver becomes the parent. Show a competing decision instead of overwriting it. |
| [H4 · Remove](screens.html#H4-390) | An ancestor reviews a descendant’s removal. | Reparent direct children to the removed person’s parent and cancel unused invitations they issued. Confirm online or cancel. |
| [S1 · Offline](screens.html#S1-390) | Lose connection after initial sync. | Keep planning, shopping, cooking and recipe editing usable. Persist pending operations and photos. Retry automatically without showing a sync button or queue status. Access decisions wait for the server. |
| [S2 · Pending closure](screens.html#S2-390) | Finish offline individually or for everyone. | Make the next list usable immediately, label closure pending and retain previous trip identity. Reconnect automatically. |
| [S3 · Conflict review](screens.html#S3-390) | Open decisions from the shopping list when a conflict needs attention. | Resume safely after interruption. Retry the same operation once in effect. Auto-merge disjoint edits. Ask only about ambiguous changes. Never block unrelated shopping. |
| [S4 · Duplicate purchase](screens.html#S4-390) | Two people independently record milk. | Keep both observations until someone chooses one shared purchase or two separate ones. The first accepted resolution wins for everyone. |
| [S5 · Carryover](screens.html#S5-390) | A late purchase meets an edited carried quantity. | If untouched, clear only the matching carryover automatically. If edited, confirm the remaining amount. Preserve new additions. |
| [S6 · Parallel lists](screens.html#S6-390) | Each phone started a next list offline. | Combine into one list. Preserve distinct additions and review overlapping needs. |
| [S7 · Recipe conflict](screens.html#S7-390) | Two edits touch the same field. | Compare the conflicting values. Merge unrelated fields such as photo and quantity without prompting. |
| [S8 · Resolution received](screens.html#S8-390) | Another member’s decision reached the server first. | Show the accepted value to both people and return to the updated list. |
| [H5 · Request already decided](screens.html#H5-390) | A reviewer tries to act on an outdated request. | Show the first accepted decision, who made it and the resulting access. |
| [H6 · Invitation unavailable](screens.html#H6-390) | Submit an invalid or duplicate address, or try to invite offline. | Show the reason and preserve the email. Correct the address or retry after reconnection. |

## Review routes

Use the screen picker to inspect a branch directly. The arrows step through all states within each section. The size selector keeps the same scene and the comparison view fits compact and large phones side by side when space allows. U1–U3 are Ukrainian versions of the shopping list, package choice and finish review. The examples use draft vector wordmarks and household illustrations. Illustrations are optional sample data.

- Plan and buy — P1 → P4 → P5 → P7 → L1 → L4 → L6 → F1 → F2 → F3 → F4 → C1.
- Shop alone — L9 → F5 → F4. Invite a partner through H1 → H2.
- Reconcile — S1 → S2 → S3 → S4–S7. S8 shows the outcome when another member acted first.

## Layout decisions

Use orange #F47A0B for the wordmark and primary action, with ink labels on it, dark orange #A84300 for orange text and icons, leaf #14573B for the next purchase and successful actions, cream #FFF8EA for the brand surface, ink #222820 for text, sage #E5F3DD for the active row and white #FFFFFF for writing space. Keep red for removing, declining and errors. Use the phone's system sans with a bold title centered at the top, tabular quantities and a separate illustrated wordmark. On detail screens, keep Back on the left in the title row. Reserve equal space on the right so the title stays centered, and wrap long titles. Icons reinforce words. A plain name always works without a picture.

```
Compact and regular phone          Tablet and desktop
Brand          Household           Brand       List             Household
Title             Finish           List        Progress         Trip details
Progress                           Plan        Scrollable       Shoppers
Scrollable list                    Restock     list             Meals
Next unchecked row                 Cooking     Next row         Sync
Add item                           Household   Add item
List   Plan   Restock   Cooking
```

A conventional top-down checklist would put the next tap out of thumb reach. Instead, anchor the pending list to the bottom of its scroll area and put checked rows just beyond it. Keep the whole row readable at 320 px. At 768 px move navigation to a rail and make recipe browsing denser. At desktop width keep a bounded reading column with context alongside it. Give dialogs their own focused screen in this review so their longest content is inspectable at every size.

The gallery is a navigable storyboard. Its sample states can be visited independently. It uses fixed examples for authentication, quantities, decisions, uploads, downloads and sync. No server, personal data or device permissions are involved.

Use a wide rectangle with a centered gray camera outline for an empty recipe photo. Tap to open a bottom drawer with actions to take a photo, choose an image or generate an illustration. On Android, fall back to the in-app camera if the system camera cannot launch. Respect cancellation and permission refusal. Show the selected image in the same space. Generation is optional and online only. Use the same choices for household items in shopping and recipe editors. On ingredient rows, use a compact camera button or thumbnail. On mobile, ask “Vygenerovat obrázek?” with an optional instructions field and actions to generate or cancel. Clear the instructions when the sheet closes. An item illustration uses the item name and any instructions entered for that image. Keep the existing photo on cancellation or failure.

For generated illustrations, show one homemade serving in white ceramic with a leaf-green rim on a plain cream background. Use hand-painted gouache, natural food colors and a small grounding shadow. Avoid text, people and props. Check that the food reads at thumbnail size and survives a center crop.

## Walkthrough checks

- From L1, choose the milk 12-pack, open the bought section and verify 12 l purchased against 3 l needed. Undo and check that 3 l returns. Choose a single litre and check that 2 l remains.
- From L9, finish the solo shop. F5 shows all items bought. F4 shows no carryover and no missing butter. In contrast, the F3 example carries over milk and butter.
- From C1, open last week’s half-batch of boršč. Confirm the half quantity, mark it cooked and verify the full batch and varenyky remain. Changing viewport must preserve that selection.
- At tablet width the household label fits on one line. At each size tick the bottom row and check the next unfinished row stays at the bottom of the scrolling area.
- From L8, join Olena and buy everything. Finish must still go to F1. At desktop width F5 must show only Filip as an active shopper.
- From S1, tick bread, finish individually and choose Finish for everyone. S2 must show the pending closure. From F3 online, continue past F4 and check that only outstanding needs appear, with no checked items from the old trip.
- From P4 choose ½×, confirm the proposed 2 l and verify L1 shows 2 l of milk. From P1 open Varenyky and check the title and ingredient list match.
- From A1 retry the first sync and expect L0. Use L1 directly for an existing household. From H1 choose Marta and verify H4 names Marta and describes her own invitations.
- From L0 add Jogurt. The form has no purchase history. The name appears in L1 with an empty basket.
- From S1 try removing Olena. H1 explains that confirmation requires a connection. Olena remains and Marta still reports to her.
- After closing offline, check the pending notice on the next list (S2). Tick an item and reconnect. Verify the notice clears automatically and the new purchase remains.
- From S4 confirm a shared bottle and then repeat with separate bottles. Expect 1 l and 2 l respectively. Open S8 directly for the competing decision.
- In P4 halve Mléčná rýže for the milk example. Double Boršč instead and verify 1,500 g of potatoes including the unchanged 500 g for Varenyky.
- At desktop width L8 shows Olena shopping alone. Join or tick bread and verify Filip now appears as shopping too.
- Before joining L8, verify Finish is unavailable. After joining or ticking an item, verify the shared finish flow opens.
- From L1 double Boršč via the meal plan. Verify 1 kg of potatoes stays bought, only 500 g remains, and checkout shows both quantities. From P1 double Houbové rizoto and check that P6 names Parmazán.
- From L0 check that purchase history and cooking are empty. Save Bramboráky with Brambory in P8. P1 should contain only that recipe. Open it and verify the ingredient.
- Confirm P7’s 1 kg + 2 ks of potatoes. Both units remain visible in L1. Close the trip and verify milk rice, boršč and varenyky keep their planned multipliers in C1.
- With 1 kg of potatoes bought and another 500 g due, hold the checkbox and enter 200 g. Expect 1,200 g bought and 300 g due. Ticking and undoing the balance restores the earlier purchase.
- Open the older milk package in L4. L5 starts with a count of 2 and a total of 2 l.
- Finish a first trip with 2 ks of Jogurt. Verify R2 can find the purchase and R0 has no suggestions yet. Finish a trip with Bramboráky planned and mark that batch cooked from C2.
- In P5 deselect butter. P7 should offer only the potato fields. Confirm directly from P5 for 1,5 kg + 3 ks, or accept P7’s adjusted 1 kg + 2 ks. Both routes keep the previous 1 kg purchase.
- Search for Jogurt in the first trip’s history. Tap + and verify L2 has Jogurt, 2 and ks. Confirm and check the new list shows Jogurt 2 ks unchecked.
- Undo the 1 kg potato purchase in L1 before the kitchen check. Select only potatoes. Confirming directly shows 2,5 kg + 3 ks. Confirming through P7 shows 2 kg + 2 ks.
- After closing F3 with 1 l of milk bought, select the older 12 × 1 l purchase in R2. L2 should use that package. From R1 increase the listed 1 l of milk by 2 l and verify a single 3 l row.
- From L1 double Boršč. With 1 kg bought and 500 g due, add P7’s 1 kg + 2 ks of potatoes. Check that the list and checkout both keep 1 kg bought and 1,5 kg + 2 ks due.
- Undo the 1 kg purchase in L1 and add P7’s potato shortage first. Double Boršč in P4. P6 must show 2 kg + 2 ks changing to 2,5 kg + 2 ks, and confirmation must keep both units.
- Repeat the mixed-unit P6 review. Edit the proposed 2,5 kg + 2 ks to 2 kg + 3 ks before confirming. Verify L1 shows 2 kg + 3 ks and checkout retains both edits.
- From L1 with 1 kg of potatoes bought, double Boršč and enter 0 kg + 3 ks in P6. Tick the 3 ks due. Verify 1 kg + 3 ks bought and no pending potatoes. Undo the tick and verify 1 kg bought and 3 ks due.
- From L0 add Jogurt by name alone. Hold its checkbox and confirm without a quantity. Jogurt moves into the basket with the amount blank.
- From L1 hold the egg checkbox and record 2 ks. With 8 ks due, tap normally. The displayed usual pack adds 12 ks, leaving 14 ks bought and none due. Undo restores 2 ks bought and 8 ks due.
