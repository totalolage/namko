# Household meal planning and grocery shopping

**Approved functional specification**

Help the person coordinating household groceries pick meals for the week, check what’s missing at home and shop from a shared list that follows the household’s usual route through the store.

## Start with an empty household

Everyone in the household can edit recipes, pick meals and update the same live list from separate phones. The household supplies the vocabulary. The app starts without a predefined ingredient catalog, grocery categories, item-to-unit mappings, package sizes, shopping routes or restocking schedules.

Suggest existing household items as people type. Let them create new items and merge duplicates later. Start with metric units for weight and volume, plus common recipe measures including lžíce (15 ml) and lžička (5 ml). In the household unit list, suggest likely matches for confirmation. Use the same editable ratio for every link, including 1:1 for forms such as konzerva and konzervy. Reject inconsistent ratios. Standard unit conversions are arithmetic. Any relationship between a package and its contents comes from household input and applies only to that item.

## Editing and creation

Save valid edits to existing recipes and shopping items automatically after a short pause and when leaving the editor. Wait until the person finishes a field or leaves the editor before creating an ingredient or unit or moving a shopping row between units. Keep the editor open while typing. Show errors for invalid input and preserve the last valid value. Only creation needs an explicit save or add action. Separate decisions such as merging items, confirming shopping changes and recording purchases keep their own actions.

## Cookbook and kitchen check

In the recipe editor, select a suggestion or type a name directly. Suggestions float over the form and include names from other rows. Reuse matching household ingredients, including translated names. Save each distinct new name with the recipe without a creation button or details dialog. Selecting a different ingredient leaves the original household name and photo intact. On a recipe, tap an ingredient to edit that recipe line. Swipe left and tap the pencil to edit the shared household name. Use the shared bottom drawer on phones and centered dialog on unfolded devices and tablets.

A recipe contains a dish name and its ingredients. An ingredient can be just a name, include an amount and unit, or be explicitly marked **Podle chuti** (to taste). To taste hides both quantity fields and never scales. Search existing units without requiring accents or add a new unit from the typed text. Display the appropriate Czech form as the amount changes. The server automatically translates new or edited recipe and ingredient names across the household’s configured languages, deduplicates visually equivalent ingredients onto shared illustration concepts (such as cream variants), and generates consistent multi-variant illustration packs (`profile`, `hero` for recipes, and `icon`) within a household-wide monthly spending cap. In the recipe editor, members can adjust the displayed illustration or regenerate it from scratch. Both actions accept optional instructions and require a connection. Adjust uses the displayed image as a reference. Regenerate uses the usual recipe prompt without a reference. Ingredient illustrations stay read-only. Members cannot upload photos or detach shared illustrations. Shopping rows and item editors show the same household icon, falling back to an existing photo. Loading dots indicate image retrieval only. Queued and budget-paused illustrations without a photo use a static placeholder.

Pick one or more dishes in the cookbook without assigning dates or maintaining a separate cooking queue. Selecting a dish adds it to the current check at **1×**, and the multiplier scales its ingredients for a smaller or larger batch.

Start each kitchen check fresh. Group the selected recipes’ requirements by household item. Combine only quantities that convert exactly. For example, 500 g, 1 kg and 3 individual potatoes appear together as **1.5 kg + 3 potatoes**. Show an unmeasured ingredient once regardless of how many recipes or batches use it.

When the household has defined a package size, show the matching package count and its equivalent quantity together. Select only what’s missing. For each selected measured ingredient, slide from zero to the required quantity to indicate how much is already at home. Show the remaining amount to buy immediately and leave fully stocked items off the shopping list. Unmeasured ingredients need only a check mark. Allow adjustments before adding to the list. Add the selected amount to any quantity already on the list and clear the temporary selection. Changing a quantity later happens directly on the shopping list.

## Restock and add everyday items

Start with recipes, restock suggestions or a typed item. All feed the same live list. Anyone can add an item at any time.

- Make past purchases searchable below the fold in the pantry view (sharing the same above/below-the-fold layout as the shopping list), even before there’s enough history to suggest a repeat purchase.
- Learn from all repeated purchases, including recipe ingredients. Estimate when each item may run out using actual purchase quantities and the household’s intervals between purchases.
- Let people choose what to replenish. Show the current quantity for items already listed and let people increase it.
- Skip a suggestion for the current session and reconsider it after the next shop seals. **Never suggest** hides it permanently.

### Choose a shopping quantity

Use the same number and unit selector for every shopping item. Start a new item at one piece (ks). On the list, show just the count for pieces and omit a count of one. Keep recipes and older unmeasured entries unmeasured until edited.

For an unfamiliar item, suggest pieces, packs (balení), g, kg, ml and l. For familiar items, put units already used by the household first, including units used for pack contents. Keep pieces, packs and related common measurements handy. More units and search always reach the full household catalogue and allow adding a unit. A previous choice never restricts future choices.

## Shop from the bottom up

Start short lists directly below the progress count. On long lists keep the last unchecked item near the bottom of the screen. Keep the basket below the initial view, even when no unchecked items remain. On mobile, a swipe starting above the end of the unchecked list stops there, including its momentum. Swipe again from that edge to reveal the basket. A ticked row disappears at once and only the rows between it and the nearer edge of the list close the gap: rows above move down when it was in the upper half of the list, rows below move up when it was in the lower half. The same holds when another shopper ticks. If the person is looking at the basket when a row off screen is ticked, the basket rows stay in place instead. Purchases that arrive while the list is open join the top of the basket, even when they were made earlier on a phone that was offline. A shared decision or a failed save never resizes the list while items remain. For five seconds after a local purchase, a toast floats over the bottom of the list, naming the item and saying a tap reverts it. Tap it or use Android Back while it is visible to undo the purchase. It never changes the footer, resizes the list or covers the tick circles. A check moves down into the cart unless reduced motion is enabled. Scroll down and tap a basket row to undo a tick while it is still in the basket. When everything is bought, keep the full progress bar and count and celebrate briefly.

On mobile, swipe an unchecked item left to reveal edit and delete. The pencil edits the household name and this trip’s quantity and unit. Deleting shows a five-second Undo message above the bottom navigation, even after removing the last item. Tapping the message restores the need and keeps purchases already in the basket. If removing the last item ends the session, it restores what was still left to buy.

Place items with no learned position at the bottom where they’re immediately visible. After a short stationary hold, drag to reorder unchecked items for this trip. A drag never records a purchase or opens the picker. Keep the current order stable while shopping. Apply newly learned preferences to the next trip, including items carried over.

Learn one shared household order from the relative order of actual ticks. Treat each participant’s sequence independently, even during the same trip. If one person picks bread before milk and another picks apples before eggs, learn those relationships without inferring an order between bread and apples.

Give recent trips more weight while keeping the usual route resilient to occasional detours. Dragging alone teaches no preference. Undoing a tick discards that observation. If the item is checked again, only the final tick counts toward the route.

## Record what was bought

Keep the amount needed separate from the amount bought. Every purchase requires a positive amount. For a request in packs (balení) or cups (kelímek), tapping opens the pack picker. Keep the requested container unit. For cups, suggest millilitres until the shopper records a size. Remember sizes separately for each item and container type. Start with the outstanding pack count. Offer previously bought sizes for this item, a new amount and unit per pack, or the option to skip the size. Save the count and optional contents together. Two packs of 500 ml satisfy two packs and leave a record of the size without establishing a permanent conversion. Undo removes the purchase from learned sizes.

Tap anywhere on any other unchecked measured row to record its outstanding amount. Tapping an unmeasured row opens the purchase picker (or the custom amount form directly when there are no usual sizes) so the shopper specifies how much was bought. Hold still for half a second and release to choose an amount. Releasing after the drag threshold but before half a second cancels. Use a bottom drawer on phones and a centered dialog on wide screens. When entering a package, specify its contents and optionally name it. A household can define a milk shortcut as **12 × 1 L** and call it a **12-pack**. That definition applies to milk only.

- Record partial purchases and leave the outstanding amount unchecked. Buying 1 L against a 3 L requirement records 1 L and leaves 2 L to buy.

### Acceptance examples for the quantity picker

Learn from relative purchase frequency, giving recent purchases more weight. Keep earlier sizes available in the custom amount form. These examples describe milk purchases in chronological order.

| Purchase history | Usual sizes offered on hold and release |
| --- | --- |
| One 12-pack, then one 2-pack | Offer both sizes. |
| Four 12-packs, then one 2-pack | Offer the 12-pack. |
| Four 12-packs, then two 2-packs | Offer both sizes. |
| Both sizes were usual, then the household consistently buys only 12-packs | Eventually offer only the 12-pack. |

## Automatic shopping sessions

Shoppers never start, join or finish a shop manually. Everyone ticks items off the same live shared list.

- A household shopping session starts on the first active (non-undone) purchase and stays open while any household member keeps ticking within the configured idle window (default **60 minutes**, or **20 minutes** once no unchecked items remain).
- Session rollover is evaluated on app open, foreground return or the next edit—never by a background timer while someone is looking at the screen.
- When a session seals, bought items archive cleanly out of the basket into purchase history, partial purchases collapse into their remaining outstanding quantity, manual drag-reorders reset and the newly learned route takes effect on the next visit.
- Store route learning splits each shopper’s personal walk across pauses longer than the configured route gap (default **40 minutes**) and incorporates only sealed household sessions.
- Household settings allow adjusting all three thresholds (active idle window, completed-list idle window and route walk gap), synced across household devices. A change applies from then on and never reopens or splits an earlier session.

## Scope

Platform, connectivity, architecture and exact weighting formulas remain open for technical design. Product naming and visual identity are separate decisions.
