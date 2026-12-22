# Changelog

## Unreleased — each item's own packaging word, as entered (needs backend migration 144)

- **An item search brings the best 20 and says when there are more (WH-765, needs backend migration 321 `item_search_keeps_limit`).** The item field of the GRN form, the item picker of a register photo and the Item filter got every hit of a search, for a short text nearly the whole list. Now the best 20 come, and under them stands "Showing the first 20 of 57 items. Type more letters." An item is also found by words of its name and its packing together, in any order ("egg trey"), and the search in the phone's copy gives the same items in the same order. An older server sends every hit, as before, and no line is shown.

- **Answers that an earlier version left in Android's network cache are deleted (WH-768).** The server now marks its answers "do not store", but before that Android was free to keep lists of customers and people in the app's cache folder, outside the locked phone copy. The first start of this version deletes that one folder, before anything is asked of the server; if that fails the next start tries again. The phone copy, unsent work, photos, settings and the sign-in are not touched. On an iPhone nothing is deleted yet: this needs a native part.

- **A customer's lists no longer load the whole history (WH-766, needs backend migration 320 `customer_lists_by_page`).** Search, filter and sort of a customer account's own dispatches happen on the server and the phone gets one page; before, one search could download everything the customer ever dispatched. The invoice list comes without the lines it never showed, and GRN details asks once for the dispatches of all items instead of once for each. Nothing on the screens changes. An older server is asked as before.

- **Create a GRN from a photo of the paper register page (WH-706, needs the backend function `read-grn-page` and migration 288 `register_photo_count`).** Off by default: the camera button beside the search on the GRN list shows only when the server's configuration has the capability `registerPhoto`, and only for a role that may create GRNs. The photo is sent to the facility's server to be read, and "Check the GRN" shows the values beside the photo, with a mark where the person should look. Nothing is saved before "Create GRN", which saves as the typed form does, with the page as the GRN's photo. "Scan next page" follows a created GRN. Each failure says why and offers "Try again", "Retake photo" or "Type by hand". An older server shows no button. `expo-keep-awake`, which `expo` already brings, is now a direct dependency (no new native code). Gujarati is a draft.

- **The payment form stays open when the connection drops (WH-715).** Record payment and Edit payment closed when the phone went offline, also while the answer of a Save was awaited; the form then opened empty and the same payment could be entered twice. Now the form keeps what was typed, Save says "Needs a connection", and an awaited answer is followed to its end: saved once, with one request number. The same for deleting a payment.

- **A refused edit no longer takes an earlier unsent edit with it (WH-714).** A GRN edited with no connection and edited again before the first change was sent: when the server refused the second Save, both changes and their photos were gone. Now only the refused change is taken back. The first one waits as before and is sent, and the form stays open with the refused change and its photos.

- **The phone's daily comparison with the server no longer repeats without end (WH-738).** A comparison that got no answer was tried again after every sync, about once a minute, and kept the server busy. Now the phone asks for one kind of data at a time and writes the try down before it asks; after a try that failed it waits an hour, also when the app was closed in between, and asks only for what is still open. A comparison that works keeps its rhythm of once a day.

- **Changes that come together with a reload are kept (WH-738).** When the server's answer ordered one kind of data to be loaded again and also held changes of other kinds, the phone loaded the first and dropped the rest; they were missing until the next daily comparison. Now both are stored, in one step.

- **A range of more than 100 papers says so (WH-732, needs the backend change of the print functions and WH-744).** The server now refuses a print of more than 100 GRNs, dispatches or invoices as a whole. The print dialog says that nothing was printed and how many can be printed at a time, and keeps both numbers; after saving, the message stands in place of "Check the printer and try again".

- **A payment is recorded only for the customer the form showed (WH-775, needs the backend change `payment_for_the_customer_shown`).** When somebody moved the invoice to another customer while the payment form was open, the payment went to the new customer without a word. Now the server refuses it, the form says why and keeps everything typed, and a second Save is refused again. An older server works as before.

- **A waiting Save that only takes photos off a GRN says so (WH-781).** It was listed as "0 photos for GRN …". The list of unsent work, "Sent today" and the holding list now name how many photos were removed, or both numbers when photos were added too.

- **Two quick changes of one lot at the same moment are both kept (WH-783).** The second one was worked out from what waited before the first and dropped it. They are now stored one after the other: different fields are both kept, and of the same field the later one counts.

- **A paid invoice stays with its customer (WH-726, needs the backend change `paid_invoice_keeps_customer`).** When the server refuses to move an invoice with a payment to another customer's GRN, or one of two GST documents to another GRN, the edit form says so in the person's language, names the GRN to choose again, and stays open on Details with everything that was typed. On an older server nothing changes.

- **A change saved while an earlier one starts to be sent is not lost (WH-725).** The app joined the newer change to the waiting one, sent the text it had read before that, and said "Saved". Now the joined text is sent, or the newer change waits as its own item. The same for undoing and deleting a waiting change at that moment. A quick change of rack or mark that is refused at once is always told in its sheet.

- **Photos added to a GRN with no connection reach the server (WH-719).** "Edit" on a GRN with only a photo added or taken off was sent as an edit with nothing in it, which the server refuses, and a second such edit deleted the first one's photo and never kept its own. Now only the photos are kept and sent, in the order they were saved, before a later edit of the same GRN. When an earlier edit is refused, only the photos of a line it added stay behind with it. Undoing a waiting edit keeps its photos, except those of a line that the undo takes out, and what an earlier version left waiting is sent too.

- **Leaving an edit of an unsent GRN keeps its photos (WH-716).** "Edit" on a GRN that is not sent yet, then "Discard", deleted the photo files of the GRN itself, and a photo taken off in the form was gone before the edit was saved. A photo that belongs to unsent work is now never deleted by an unfinished form.

- **Rates set on a GRN that waits on the phone stay with it (WH-711).** "Edit" on a GRN that is not sent yet, and "Accept with changes" on a held one, open with the rates set at the first save and send them, unless they are changed or removed there. Before, saving the edit dropped them and the GRN was charged at the usual rate. No new text.

- **GRN list smart search (WH-652, needs backend migration 283 `smart_search`).** The GRN search reads "GRN no., customer or item"; a typed date is ordinary text (dates only through the Date filter). When the exact search finds nothing, the server looks for close customer and item names: one clear match shows its GRNs under "No match for \"...\". Showing ...", several are offered under "Similar names" to tap into the Customer or Item filter. While typing, up to five customers and items show in a dropdown under the field; a tap puts one in its filter. Online only; an older server shows today's search without dates. The search text is no longer written to the log. Gujarati is a draft.

- **Staff can add a customer from a new GRN (WH-643, needs backend migration 280 for staff).** "Add new customer" in Select sender and Select customer shows for staff too. Staff still cannot open a customer's page, so a customer found to exist already has no "Open customer" button for them. An older server shows staff no button. Gujarati is a draft.

- **`domutils` 4.1.0 (WH-709).** `overrides` pins it for five new advisories (GHSA-42h4-gpjh-8xhf and four more). It comes with the CSS part of `react-native-svg`, which the app does not use; the app itself does not change. See `docs/DEPENDENCY_SECURITY.md`.

- **`plist` 5.0.1 and `parse5` 8.1.1 (WH-709).** `overrides` pins both for GHSA-rwwr-mcmf-whxp and GHSA-wp8c-jm64-5g84. They are build and test tooling only; the app itself does not change. See `docs/DEPENDENCY_SECURITY.md`.

- **Locally backport `css-what@8.1.0` security fixes into `css-what@6.2.2` (WH-586).** Repaired `GHSA-4x64-245j-54h4` (CSS delimiter rejection in `parse` and escaping in `stringify`), `GHSA-2xp8-p559-r942` (iterative stack in `parseSelector`), and `GHSA-9j36-46c5-8qff` (iterative stack in `stringify`) across both `lib/commonjs` and `lib/es` via `scripts/security-backports.json`, with `acceptedAdvisories` entries in `scripts/audit-dependencies.mjs` reviewed by `2027-02-13`. No app code changed.

- **Project organisation `gurucold`, DCO sign-off and project mailbox (WH-135).** Moved repository links to `github.com/gurucold/...`, updated security/conduct/support contacts to `project@gurucold.in`, documented Developer Certificate of Origin (DCO 1.1) sign-off in `CONTRIBUTING.md`, and added the pull-request `dco` CI check.

- **With no connection, recording stops 2 hours after the last update; viewing lasts 7 days (WH-576).** The 2-hour recording limit now counts from the phone copy's last finished sync rather than the oldest unsent item, with or without unsent work, and every recording entry point (including dispatches) and offline no-copy saves refuse past 2 hours until a sync finishes. Viewing GRNs, stock reports and "Find goods" from the copy continues; row 4 keeps "Try again" at the limit, the bar shows when recording stops (`Connect by {{time}} to keep recording.`), and the offline signed-in window is 7 days instead of 30 (unsent work stays on the phone). Gujarati wording is a draft.
- **Dispatch "Choose goods" pad shows up to three GRN letters (WH-580, needs backend migration 272 `grn_prefixes_stock_quantity`).** The letters are picked by the stock quantity of each GRN series and by its number of GRNs. An older server sends no stock quantity, so the pad ranks by number of GRNs only.
- **Statement and Customer dues take unmatched payments off the due (WH-578, needs backend migration 273 `dues_subtract_unmatched_payments`).** "Due on invoices" is the server's lowered figure. The Statement says "Already taken off: {amount} paid, not matched to an invoice." and, when money is left over, "Paid in advance: {amount}"; a "Customer dues" row shows "Paid in advance" as its fourth figure. An older server or a kept answer stored before the upgrade keeps today's "Paid, not matched to an invoice" words, and the app subtracts nothing. Gujarati is a draft.
- **Connection history (WH-177, needs backend migration 188).** While the app is open and signed in, it notes each time it could reach the server neither over the internet nor over the warehouse network (length by the phone's monotonic clock, saves tried and answers lost during it) and hands the notes to the server on the next contact: a gap ending, the app coming to the foreground, or a sign-in. No new timer or polling. Settings, Warehouse tools, "Connection history" (administrators): the last 30 days, one row per day, newest first, "No gaps" for a clean day. Gujarati is a draft. An older server hides the row and keeps the notes for 30 days.
- **Customer statement and Customer dues (WH-155, needs backend migration 176).** Reports, "Customer dues" (administrators and supervisors): the facility's "Due on invoices" ("Invoiced" when the facility does not record payments), "Not yet invoiced: goods that have left" and "Not yet invoiced: goods in store (estimate)", then one row per customer that owes, in the server's order, each opening that customer's Statement. "Statement" (Reports card for customer accounts; Customer activity, a customer, Quick access, for administrators, supervisors and customers): "As of", the three figures, the goods that have left by GRN, the stock in store by GRN (opening to its lots, "No rate yet" for a lot without a rate), the invoices with the payment tag and due, and Share PDF (English, made by the server). Every figure is the server's and read when the screen opens or is pulled down; a failed read shows no figures, never an earlier answer. Staff see neither; an older server hides both. Gujarati is a draft.
- **"Create invoice" on GRN details (WH-162, needs backend migration 174).** GRN tab, a card, Invoices: "Create invoice" shows for a role that may create invoices when the server says an invoice can be made now (a dispatch line on no live invoice). It reads the server's preview and the suggested number first and opens the invoice form straight at Review with this GRN, today's date and every free dispatch line; when the preview fails nothing opens and GRN details says why, and when the Details or Items checks would stop the person (no number, a line with no rate) the form opens at that step with today's message. Back reaches Items and Details; leaving the form returns to the GRN. No new text. An older server shows no button.
- **Sensor history says the latest hours may be missing (WH-35).** Beside "Export CSV", and under the "6 months", "1 year" and "2 years" charts: "Hourly figures are added once a day, so the latest hours may not appear yet." (Gujarati wording is a draft.) The 7, 14, 30 and 90 day charts have no line.
- **Dispatch "Add item" on an incomplete line (WH-30).** No "Check this item" alert any more: the field messages show, nothing is added, and the screen moves to the first missing field (a picker is scrolled into view with screen-reader focus and stays closed; a text field takes focus). The unused add-item sheet and its text are removed.
- **Document number boxes show the whole number (WH-33).** The dispatch number box (Dispatch tab, "Create dispatch") and the GRN "Receipt number" box now take a row of their own on a narrow phone, so a 20-character number shows in full; the date moves below it. At a large text size the number wraps instead of scrolling. The invoice number box already had a row of its own (digits only, shorter). New rule in the style guide, text fields. No new text.
- **Text cleanups (WH-32).** Settings, Account: "Delete my account" (was "Delete account"). The dispatch "saved, photos not uploaded" message says to add them under "Images", the tab's name. The order "remove this item" question starts with a capital. The Operations dashboard's "Administrators and supervisors only" notice names who can open it. Removed text nobody could reach: the facility-code "staff only" message and the "pending tally sync" server-text mapping. Gujarati wording is a draft.
- **Help names the minimum phone (WH-31).** Settings, "Help and about", "Help", under "Getting help": "This app needs a phone with at least 4 GB of RAM and Android 12 or newer." (Gujarati draft, with Gujarati digits.) Plain text, shown to every role; nothing blocks a smaller phone. The operator install guide states the same.
- **The GRN and Dispatch "loaded at" time survives a restart (WH-29).** Offline, the GRN list now reads as the last first page loaded, with the time it was loaded, also after the app is closed and opened again (the Dispatch list already kept its page; the GRN list kept nothing). The "Couldn't refresh GRNs. Showing the GRNs loaded at ..." strip and the "Last updated" line on GRNs and dispatches show the date too when that was not today. The kept page is removed on sign-out, a facility switch and a server switch, and is never shown to another account. No new text. Orders and Reports are unchanged.
- **"Server being updated" comes only from the "upgrading" 503 (WH-28).** The app no longer reads `maintenanceMode` from the configuration (it no longer requires the key either); the banner shows while the gateway answers "upgrading" and clears when the server answers normally. Nothing else changes.
- **Over-the-air updates removed (WH-27, needs a new build).** `expo-updates`, the update prompt and its text are gone; every change ships through the store. Nothing visible changes; "Update the app" for a version below the minimum stays.
- **A deactivated customer's stock can still go out (WH-26, needs backend migration 147 for staff).** Dispatch "Choose customer" and the order customer choice (Orders tab, "Create order") list deactivated customers with the "Deactivated" tag, in the search and in the recent customers (a recent pick deactivated since shows it; a deleted one never shows). The GRN customer pickers still hide them, and a new GRN for one is still refused by the server. The "Deactivate" confirmation now says so: "They won't appear when you choose a customer for a new GRN. Their stock can still go out on orders and dispatches. ..." (Gujarati wording is a draft). On a backend without migration 147, administrators and supervisors see the tag already; staff see no deactivated customers until it is deployed.
- **PDF refusals read properly (WH-16).** When the server will not make a PDF, "Share PDF" on a GRN, dispatch or invoice, and a report export, say why in the app's own words: "Too long for a PDF" (over the line or page limit, HTTP 400), "Document changed" (it changed while printing, 503) and "PDF not available" (the renderer is down, 503). They are matched on the status and the start of the server's text; any other failure keeps today's message. Gujarati wording is a draft. The older `errors.pdf.tooManyLines` family stays for the service's own error text.

- **"Delete invoice" beside "Cancel invoice" (WH-43, needs backend migration 146).** Administrators and supervisors see it on the invoice page, on live and cancelled invoices (staff and customers do not). One question ("Delete invoice 12?"), then the invoice and its lines are removed for good and its number is free again; refused when payments refer to it, and when someone else changed the invoice since the page was read ("Someone else changed this invoice ..."). A delete whose answer is lost checks whether the invoice is still there before anything is sent again. "Cancel invoice" is unchanged. A cancelled invoice can be deleted too, which frees its GRN to be deleted. Gujarati wording is a draft.
- **The word comes from the item.** Bag, Box and Crate read as before ("12 bags", "1 box", "12 crates", "નંગ" in Gujarati); any other word ("Katta", "Trey", "Unit", "Sack")
  shows as typed with no plural ("12 Katta", "₹6.00 per Trey"); a blank word reads "bag". Outer spaces and invisible characters (U+FEFF, U+2007, U+202F, no-break
  space) never change a word and the match ignores case, as on the server (`warehouse_security.shared_packaging`). Totals over lines of one word say that word, over
  different words "units". Rate labels, the clear-item question and the how-an-invoice-picks-a-rate help take the item's word; the all-customers report tiles and
  filters read "Units" (Gujarati "નંગ").
- **Add item and Edit item require packaging** ("Packaging is required"). "Egg" + "Box" and "Egg" + "Trey" are two items; the same name and word is refused ("An item
  with this name and packaging already exists."). Pickers and lists show the word beside the name ("Egg · Trey"): GRN item search, order catalog, Items list, dispatch
  Choose item, rate item picker, stock summary, stock aging, customer activity. The recent-items pills and the catalog's recent list tell two items of one name apart by
  the catalog item. A blank word reads "Bag" beside the name everywhere. The rate history, add-rate and customer-rate headers show the word too (the two rate reads carry `item_packaging`). An older server still works; it shows typed words as "bag".
- **"Add item" from the GRN "Items" step (WH-42, needs backend migration 145).** Once something is typed in the item search of Create GRN or Edit GRN, the drop-down ends with an
  "Add item" row, with or without matches. It opens a quick sheet (item name filled with the typed text, packaging with the words used before, "Save item"); on save the sheet
  closes, the new item is chosen with its word filled, and nothing else on the step or the GRN changes. Staff may use it: their item is active with no rate even when a standard
  rate is saved (Review shows "No rate yet for …", Items shows "No rate"), decided by the server; administrators and supervisors get the standard rate as on Add item. A duplicate
  name and word shows the field message and keeps the sheet open; a save whose answer is lost says it couldn't be confirmed and asks to search again. An older app has no sheet.

## Unreleased — app 0.7.0: the backend audit follow-ups (needs backend migrations 134, 136, 139, 140; floor 127)

- **Version 0.7.0.** `MIN_BACKEND_MIGRATION` is 127: a facility whose public config says its newest migration is lower sees "This facility's server
  needs an update" and cannot be used; a backend that does not say is never blocked.
- **An invoice is cancelled, not deleted (migration 134).** "Cancel invoice" asks for a reason of 3 to 500 characters; a cancelled invoice shows a
  Cancelled tag, the date and reason, cannot be edited, and is left out of the Paid, Pending and month figures of the invoice reports.
- **Payments (migration 139).** Paid and Pending figures, tags and the Payment filter show only where `capabilities.payments` is true (off by default).
- **Sensor history (migration 136).** 6 months, 1 year and 2 years from the hourly summary, with the lowest and highest, and Export CSV.
- **Signed-in devices (migration 140).** The administrator's user page lists a person's devices and signs one out.
- **Order lists** keep rows beyond 200 on a silent refresh (the server's page is held to 200, migration 135).
- **Direct reads** that can pass the 2,000-row cut (GRN lines, GRN photos, own businesses) are paged (migrations 137 and 138).

## Unreleased — follow-ups to the device re-test

Needs backend migration 133 for the no-rate check, the dispatch list packaging and the prefix buttons (rate history is app-only); the app still works on older servers (each falls back as noted).

- **Staff are told before the save which items have no rate yet.** Review calls `get_items_without_rate` with each line's item and weight, the GRN's
  pricing mode, the GRN date and (on an edit) the GRN id. An older server (no function) or any failure falls back to the notice after the save, which is
  still shown when Review showed it. Administrators and supervisors never call it.
- **Boxes and crates on dispatch lists.** The dispatch list cards count in the packaging the server sends per line (`packaging`, migration 133); an older
  server sends none and the card says bags. A total over lines of different packaging says "units" (Gujarati નંગ) instead of bags, also in the item chooser.
- **Rate history.** A new rate is shown against the rate in force on its start day (else the earliest); a same-day correction shows "₹11 → ₹12";
  rates a save deleted and no new band took over are listed under Removed.
- Prefix buttons for dispatch GRN search work with a single digit as prefix, and a tapped prefix searches from the start of the number (any characters, digits too, may lie
  between the prefix and the digits typed after it; backspacing past it or Clear goes back to "contains").
- Review skips the no-rate check and notice for an invoiced GRN (the server skips the rate check for it too).
- Removed the unused `GRNDispatchTimeline` component and the Reanimated dependency arrays in the invoice sideways viewport.

## Unreleased — Expo SDK 58

- **The app is on Expo SDK 58** (React Native 0.88, React 19.3, Expo Router 58 with React Navigation 8, Jest 30). Compile SDK is 37 (build tools 37.0.0,
  `platforms;android-37.0`); target SDK stays 36. `react-test-renderer` is 19.3.0. Needs a new APK and iOS build.
- **Fewer install patches.** The navigation decoder adapter and the zod backport are gone (their packages are no longer installed), together with the
  `decode-uri-component` override. Postinstall runs the USB loopback patch and the security backports.
- **Node.js 22.18+, 24.3+ or 26+** (`engines.node`); Node 23 and 25 are not supported by React Native 0.88.
- **Leaving the code screens.** The central code step and the facility code step note that they are being left as soon as Back is pressed
  (header, leave control or hardware key), not only when React Navigation reports the removal, so a code check answered in between cannot
  act for a screen that is going away.
- **Route guard and leave guard** act on the navigator's real state under React Navigation 8. The route guard forgets a requested way out that
  never lands and asks again; the hardware-Back marker listens only while its screen is focused and marks only when Back can leave it; a
  polled route mounted behind another one waits for its focus before the first run.
- **Dependency gate.** `glob` (GHSA-3g3m-2fjr-6pw4) and `minimatch` (GHSA-g3hv-75wg-m249) are accepted without a local repair, for build and
  dev tooling only, until 2026-12-15 (`acceptedWithoutRepair`); the gate fails if the production dependency tree declares either outside a
  listed tooling package. See `docs/DEPENDENCY_SECURITY.md`.

## Unreleased — deepmerge repair for the dependency gate

- **deepmerge 4.3.1 repaired locally.** `npm run audit:dependencies` failed on GHSA-gcqx-w48m-w2h4 (deepmerge `>=4.2.0 <=4.3.1`,
  prototype poisoning of the object `mergeObject()` returns; no patched release) for the copy that `expo` and `jest-config` load.
  `scripts/security-backports.json` now defines an own `__proto__` key as a data property in `dist/cjs.js` and `dist/umd.js`
  (the upstream PR 277 approach; every other merge result is unchanged), with an `acceptedAdvisories` entry reviewed by
  2027-01-28 and tests that run the advisory's proof cases. The installer exempts exactly deepmerge 3.3.0 (under `react-native-paper`'s theme provider, in the app; it is outside the
  advisory range but its older `mergeObject` has no prototype guard, and it merges only app-defined theme objects, so it is
  exempted by exact version, not repaired) and refuses any other version it has no entry for. The gate is `PASS_WITH_VERIFIED_BACKPORTS`
  again. No app code changed.

## Unreleased — Document numbers (WS-8, needs backend migration 127 for the new behaviour)

Pairs with backend migration 127 (`suggest_document_number`, `get_document_numbering`, `set_document_numbering`, the `NUMBER_FORMAT`
refusal; merge and deploy the backend first). The same build works on an older backend: it keeps the `get_next_*_number` functions
(`backendFeatures.documentNumbering`, migration 127; a backend that does not say its `schemaHead` counts as older). Needs a new APK and iOS build.

- **The number in a new GRN, dispatch or invoice comes from the facility's numbering rule.** The three forms ask
  `suggest_document_number` (the invoice for 1 April of its financial year, so the rule answers for the form's year). The made-up `G0001`
  and `D0001` fallbacks are gone: when the rule offers no number (free text, a full series) the box stays empty, and a GRN with no number is not
  sent (the person is asked to type it).
- **A number outside the rule is refused in words.** A GRN or dispatch save refused with `NUMBER_FORMAT` says "This number does not follow
  this facility's numbering (A####)." (the pattern as the server wrote it), flags the number on step 1 and takes the person there; with no pattern
  (a number over 20 characters) the server's sentence is shown. The forms no longer refuse numbers the server accepts: the GRN and dispatch
  number boxes take 20 characters (they took 8), the dispatch number needs no minimum length, and it may hold `/` and `-` (a financial-year rule).
- **Settings > Warehouse tools > Document numbers (administrators).** One row per document type with its rule in words, whether numbers outside it
  are refused, and how many existing numbers do not follow it. A row opens a sheet: the schemes the backend allows (GRN and dispatch: letters, financial year,
  plain sequence, typed by hand; invoice: restart every financial year, or keep counting), the fields of the scheme, an example of the first number,
  the switch for refusing numbers outside the rule, and a confirm step that says existing documents keep their numbers. English and Gujarati drafts.

## Unreleased — The version gate and the upgrade answer (app 0.6.0)

Pairs with the backend release that publishes `backendRelease`, `schemaHead` and the release's own `minimumClientVersion` in
`get-public-config`, and answers 503 `{"code":"upgrading"}` while it upgrades. Needs a new APK and iOS build.

- **The app has a real version.** `app.json` and `package.json` say `0.6.0` (they said `0.1.0` since the first commit), and the
  Android `versionCode` follows it (`MAJOR*10000 + MINOR*100 + PATCH`, 600). Every release build bumps the version first:
  `scripts/app-version.test.mjs` (part of `npm run test:setup`) fails when `app.json` and `package.json` differ and when the
  `versionCode` does not follow; in a checkout that has the release tags it also fails when the version is still the one of the newest
  tag once commits follow it (a reminder for maintainers; CI checks out without tags and skips it). The rule that guards a release is
  `scripts/check-release.sh`, run by the release workflow: the tag, without its `v` and any `-prerelease`, must equal `expo.version` in
  `app.json`. A facility compares this version with its `minimumClientVersion`, so a build that never moved would be refused or
  accepted wrongly.
- **"Update the app".** A facility whose `minimumClientVersion` is above this build is no longer reported as unreachable: the app
  shows a full-screen "Update the app", "This facility needs app version X or newer. You have Y.", and a button to this build's public
  Google Play listing, built from the real application id (the id the build was made with, else `EXPO_PUBLIC_ANDROID_PACKAGE`); with
  no real id (missing, or the template's `com.example...`) or on iOS there is no button and it says to ask the facility. Both ways in
  show it: the facility chosen by its address (and a start with that facility selected), and a facility opened from My facilities
  (`app_too_old` outcome; Android Back closes it). The person's access status is left as it was.
  A phone that is resumed, or stays open, through an upgrade is told too: every return to the foreground checks the facility again,
  and a minimum above the build there puts the same screen over the app (`appTooOld.ts`, shown by `BootstrapApp`). When the banner
  below goes down because the server answers again, the next request checks the facility once more first, so a new minimum or a new
  release is picked up without restarting the app.
- **The server is being updated.** The gateway's 503 `upgrading` answer is read once, in the request layer, for every screen: a
  banner "The facility's server is being updated. Try again in a few minutes." (a status, not an error; the session is untouched).
  A read waits `Retry-After` (at most 30 s, the limit a read has anyway; the caller's abort ends the wait) and is sent once more; a
  write is never sent again silently. The same answer to a check of the facility (start, return to the foreground) raises the
  banner and carries the code `upgrading`, so queries do not ask again; the banner is cleared when the server or the session changes.
  An edge function (PDF, print, sign-in code) that gets it says the same sentence instead of its HTTP status. A GRN, dispatch or other save that gets it
  is a definite "not saved" with that message: it is no longer taken for a lost answer and sent to the "checking" flow (a RESEND that
  gets it stays unsettled and goes back to the check, because the original may have landed). The facility's `maintenanceMode` shows
  the same banner.
  A start or a check of a facility during an upgrade says the same sentence instead of "HTTP 503", and an HTTP 429 at discovery says
  the server is busy ("The facility's server is busy. Try again in a moment."); neither touches the identity the phone holds. Opening
  a facility from My facilities says both too, and no longer "can't be reached". An
  invoice save gets the same message as the GRN and dispatch saves.
  Both Supabase clients now have `db: { retry: false }` (`src/config/supabaseConfig.ts`): postgrest-js otherwise repeated every
  failed table read three times and waited the gateway's `Retry-After` (120 s) between the tries, about six minutes for one read
  during an upgrade. The request layer alone decides about a repeat of a read; the query client does not ask again after the
  "upgrading" answer (nor while the notice is up). Table reads made outside the query client no longer get the silent network retries
  of postgrest-js either, including the retry of PostgREST's brief 503 after a schema reload.
- **Older backends are told by the release, not by a failed call.** Whether the backend knows `p_expected_updated_at` on an order
  line is read from `schemaHead` (`src/config/backendFeatures.ts`: the migration number that introduced it, 121). An older backend is
  sent the call without it, silently; a current one is sent it with, and a PGRST202 from it is a real error. Nothing is remembered
  for the run any more. A backend that does not say its release (no `schemaHead`: a release from before the field existed) counts as
  OLDER: the call goes without the version, silently, as it did before this change, so a facility that is not upgraded yet keeps
  editing order lines; the price is that such a backend does not get the concurrency check it may have.
- **Codes, not texts.** `isMissingFunction` reads PGRST202 / 42883 only; the operations dashboard, the rate functions and the
  queries' retry rule read 42501 and the other codes, not the English words; "Active account required" is no longer matched (it
  cannot reach the app over HTTP). Kept on purpose, as text, until the backend gives those refusals a code: the wrapped refusal of
  `update_user_role` (`INTERNAL_ERROR` inside an HTTP 200, `admin-user-service.ts`) and the report refusals
  (`rpcRefusal.ts`, `isAccessRefusal`); each says so in a comment.
- Gujarati for the new texts is a draft for the owner's wording review (`components.appTooOld`, `components.upgrading`, `errors.server.discoveryBusy`).

## Unreleased — fix batch 2026-10

- **node-forge 1.4.1.** `overrides` pins `node-forge` to 1.4.1 (published 2026-10-27, about ten high fixes). The local GHSA-86w9-cpqp-85rv
  repair (upstream PR 1152, closed unmerged) is retired because 1.4.1 compares a canonical DigestInfo encoding and rejects the same
  forgery; the dependency gate now accepts three advisories (braces, sprintf-js, zod) and the Dependabot ignore for node-forge is
  gone. No backend migration; no native change.
- **SDK 58 preparation on SDK 57 (no backend change, no new APK needed for behaviour; the swipe rows use another gesture component).**
  - Swipe rows (customers, items, GRN list, items summary sheet, GRN and lot pickers) use `ReanimatedSwipeable`; lint refuses
    `import { Swipeable }` from `react-native-gesture-handler` (gesture-handler 3 has none).
  - `npm run typecheck:strict` type-checks against React Native's strict TypeScript API (the SDK 58 default) and runs in CI; ref types
    use `React.ComponentRef<typeof X>` through `src/types/nativeRefs.ts`.
  - The worklets Babel plugin is added once (by `babel-preset-expo`), no longer twice.
  - Dead code removed: `rpc.types.ts`, `retryUtils.ts`, `clearExpiredCacheInBackground`, `MaintenanceScreen`, the `@/screens` alias.
  - Unused packages removed: `react-native-calendars`, `react-native-dropdown-picker`, `react-native-modal-datetime-picker`,
    `@react-native-community/slider`. `react-test-renderer` 19.2.3 is declared as a devDependency.
  - `scripts/patch-navigation-decoder.mjs` says it is obsolete (and succeeds) once no package needs `query-string`;
    `scripts/check-android-sdk.mjs` compares CI's Android pins with React Native's `libs.versions.toml`.
  - New: `docs/SDK_UPGRADE.md` (checklist for each Expo SDK step) and a monthly `sdk-watch` workflow that opens an issue when a newer
    Expo SDK is released.

- **Guards and docs (maintainability review items 18 and 23).** No backend migration needed; no new APK needed for the guards. One
  session-scoped registry (`src/config/sessionScopedRegistry.ts`) that `clearSessionScopedState` runs, with a scan test that fails for a
  new module-level cache under `src/services` or `src/features` that is neither registered nor allow-listed; the route tables are
  exported and tested against `app/`; a redacted save-outcome event (`reportOutcome`: refused, failed, lost answer, lost answer settled)
  goes through the existing error reporting when a DSN is set (see `docs/TELEMETRY_AND_PRIVACY.md`); `npm test` runs Jest in parallel at half the CPUs (`--maxWorkers=50%`; 2 min 12 s with two workers instead of 7 min 24 s with `--runInBand` on an 8-core machine); `docs/DEVELOPER_HANDOFF.md` says which list is cached.

## Unreleased — Warehouse network fallback (WS-L app, 2026-10-26)

Pairs with the backend `gateway-lan` workstream (WS-L backend: `lan.sh on`, `urls.lan` in the authenticated `get-config`, the
`X-Warehouse-Path` header). Needs a new APK and iOS build (native configuration changes); merge and deploy the backend first.

- **Owner decision 2026-10-26 amends D24.** Cleartext is allowed to a private LAN address only, as a fallback when the public path
  fails. The phone uses the server's LAN address (`http://<private IPv4>:<port>`, plain http) only after the public address has failed,
  and goes back to the public address when it works again. iOS gets `NSAllowsLocalNetworking = true` and
  `NSLocalNetworkUsageDescription`; Android gets a network-security config. `NSAllowsArbitraryLoads` stays `false` and no exception
  domain is allowed. The accepted exposure (tokens readable on the warehouse Wi-Fi during an outage) is written down in the backend's
  `docs/CONTAINER_SECURITY.md`.
- **The path.** Requests go over the facility's public address; the identity (supabase client URL, token store
  key `origin|instanceId`, caches, headers) never changes. When the public address fails, the host of a request
  becomes the LAN address, and only inside the request path: `gatedFetch`, `discoverOperator`, the configuration
  fetch, the share download and the eight signed-URL sites (`src/config/lanTransport.ts`;
  `src/config/__tests__/lanCallSites.test.ts` lists them and fails when one is missing or a new one appears). The
  address comes from `urls.lan` of the authenticated `get-config` (never of `get-public-config`), is saved in the
  server's record at sign-in and refreshed on every answer of the public path, and is accepted only as
  `http://<RFC 1918 IPv4>:<port>` (`src/config/lanAddress.ts`).
- **The switching rule.** Stay on the current path. A request fails on it when its fetch rejects, no response
  headers arrive within 4 s, or the tunnel answers instead of the facility: Cloudflare's 530, or a 5xx without the
  gateway's `X-Warehouse-Path` header (a 429 or a 5xx that carries the header is the facility's own answer and no
  failure). On the LAN path it also fails with an answer without `X-Warehouse-Path: lan`, a 403 of the listener,
  or the gateway's key-rejection 401. The app then asks `GET /functions/v1/hello` of the other path (3 s); before
  it sends a credential to the LAN address it also checks, with no credential, that the address answers as this
  warehouse (`X-Warehouse-Path: lan` and the saved `instanceId`). It also asks the current path's own `hello` when
  the failure did not prove the path down, so a slow request does not move the phone while the public path works.
  A slow WRITE never starts a check (it waits for its own answer), and neither does a failed probe of NetInfo or a
  slow read while a photo is going out over the public path (the upload may be what makes the probe slow). If the
  other path answers, the phone switches and sticks to it for 10 minutes. The failed read is sent once more on the
  new path; a write is never sent again (it ends as a lost answer and the screen re-asks through the lost-answer
  rule). On the LAN path the public `hello` is asked after the stick, at most once per 10 minutes, and the phone
  goes back when it answers. A probe that failed, or a path found working, is not asked again for 15 s. The
  association sign-in exchange (`central-exchange`) never goes over the LAN. Operator sign-in does, so an
  administrator's break-glass code works during an outage.
- **Where the LAN path may be used, and when the phone leaves it (WS-L app review H1).** Only while NetInfo says Wi-Fi or
  Ethernet AND the LAN address lies inside the phone's own subnet (NetInfo's `ipAddress` and subnet mask; a mask of
  `255.255.255.255`, `0.0.0.0` or any that is not a run of ones, which is what the platforms report when they cannot
  read it, counts as unknown). When the subnet cannot be determined, or on mobile data, another Wi-Fi in another
  range, a VPN or no network, the LAN path is not used and nothing is probed or sent to it. Every NetInfo event tells
  the transport the network (`noteNetworkState`, from `src/config/netReachability.ts`); a change of network type,
  Wi-Fi address, subnet or connection puts the phone back on the public path and forgets what was found, so the
  identity check runs again, before any credential, on the new network. The phone also leaves the LAN path at once,
  whether or not the public path answers, when the address answers as another device (no `X-Warehouse-Path: lan`),
  refuses it (403), or a failed request is followed by a failed identity check; requests then fail on the public
  path, which sends nothing anywhere unexpected. Only the real server's key rejection (old keys after a rotation)
  keeps the phone on the LAN path. A cold start that fails before NetInfo has said where the phone is waits up to
  1.5 s for it. The "old configuration" warning is cleared on every switch.
- **A key rejection over the LAN path never ends the session** (WS-L backend review H1). A LAN listener that was
  not recreated after a key rotation answers REST calls with the gateway's `401 {"message":"Unauthorized"}`. Over
  the LAN path that is a failure of the path: the read goes back to the public path when it answers, a write is
  not sent again, nothing reaches the session code, and when the public path is down too the offline banner says
  "The warehouse network answered with an old configuration." The public path still ends the session on it.
- **Online means the server answers.** NetInfo's reachability probe is the facility's `GET
  /functions/v1/hello` (only a 200 counts), installed in `bootstrapApp`, applied again when the selected server
  changes and reset when none is selected (`src/config/netReachability.ts`). `useIsOffline` and
  `ensureNetworkConnection` no longer treat a failed public probe as offline while the warehouse network reaches
  the server, so saves are not refused during an outage; a Wi-Fi that blocks Google no longer looks offline
  either. A failed public probe makes the phone ask the public `hello` once more and then the LAN address, so the switch does not wait for a request to fail. The 1-hour public configuration cache now serves an
  expired copy when neither path answers (a failure of the path: a rejected fetch, a 530 or a 5xx without the gateway's
  header). The public `hello` counts a 200, a 429 and any answer with the gateway's header as "reachable": every phone
  behind the facility's address shares the functions limit, and a busy bucket must not mark the internet unreachable
  or move the phone to plain http (WS-L app review M1).
- **Help → Connection.** Connected via (a status tag: Internet / Warehouse network), the warehouse network address and
  whether it is the server's or typed, a field to correct it when the saved value is stale, Check now (a status tag
  and, for a problem, the reason in a sentence: Reachable; Not reachable because nothing answered, another device
  answered or the server refused the phone's Wi-Fi address; Not on the warehouse Wi-Fi when the phone's network
  cannot hold the address, which asks nothing and is not kept), and the last check. The section uses `HelpSection`,
  `StatusTag` (new rows in style guide 3.5), the alert icon for a problem, no millisecond figure (developer text),
  and a label with its value as one screen-reader element (review L9). The typed address (review M2, backend
  hand-off item 3): possible only while the server sends an address, and only as a change of its host part (the same
  first three numbers, not `.0` or `.255`, any port); it is dropped when the server sends a different address or none
  (`lan.sh off` withdraws the fallback from every phone), and "Change address" is not offered when the server
  offers none. The phone checks the address by itself once a day, only on Wi-Fi inside the address's subnet with the
  internet up (never at home or on another network, where the answer would only be "not reachable"), asks the
  server's configuration first so a changed address is the one checked, and repeats a check that did not find it
  reachable after about an hour (a first check can fail while iOS asks for the Local Network permission; on iPhone
  the sentence for "nothing answered" also says where to allow it).
  New text: `settings.connection.*`, `components.offline.warehouseNetworkOldConfiguration`; the Gujarati is a draft
  for the owner's wording review. The old-configuration advice now asks the operator to run the server's start step
  again (`bash start.sh`), because a restart keeps the stale container; the matching TROUBLESHOOTING anchor belongs
  to the backend repository.
- **Native configuration (new APK and iOS build).** iOS: `NSAllowsLocalNetworking = true` in every build and
  `NSLocalNetworkUsageDescription`; `NSAllowsArbitraryLoads` stays `false`, no exception domain; the Release
  guard still refuses anything wider. `WAREHOUSE_IOS_LOCAL_NETWORKING` is gone (local networking is in every
  build; `npm run ios` is plain `expo run:ios`); regenerate an old `ios/` with `npx expo prebuild --platform ios
  --clean`. Android: a network security config (`plugins/with-android-lan-cleartext.js`, no new dependency) with
  `cleartextTrafficPermitted="true"` in the base-config, because Android cannot name an address range; the app
  limits cleartext to private addresses. See `docs/RELEASE_PREPARATION.md`.
- **Android 17.** `ACCESS_LOCAL_NETWORK` is declared now (harmless on target SDK 36); a test fails when the target
  SDK reaches 37 without a runtime request in `src/` (review M3, `docs/RELEASE_PREPARATION.md`).
- **Other fixes of the WS-L app review.** The port range is 1024-65535 as the contract says (L1); the stale
  public-configuration rule treats a 5xx without the gateway's header as a path failure (L2); the lost-answer
  listeners subscribe to NetInfo again after `NetInfo.configure` (L4); signed links come back on the address in use
  when they were signed on the other one, and photos already on screen follow a change of path
  (`useViaCurrentPath`, the photo grids and the full-screen viewer, L6); the call-site test now also catches an alias of `fetch`, `globalThis.fetch`,
  `XMLHttpRequest`, `expo/fetch`, upload tasks and `Image.prefetch`, with exemptions by line (L7); the iOS plugin
  comment quotes Apple's wording and says the key is required since iOS 17 (L11); the Android cleartext
  exposure now says plainly that redirects are included (L12). Not done: NetInfo's `reachabilityShouldRun` as a
  background or upload switch (NetInfo reads it only when the connection changes, and "no" there reports the
  internet as unreachable), so a failed probe during an upload is ignored by the transport instead.
- **Known limits.** The phone starts on the public path every time; a cold start during an outage pays up to 4 s for
  the failed request, up to 3 s for the public `hello` (the current path is asked first when the failure is not
  definitive), and then the LAN probe. A photo already on screen (the grids and the full-screen viewer) follows a
  change of path; a cached detail query keeps the link it was loaded with until it is loaded again. Sign-in still
  needs the internet (an administrator's break-glass code excepted). The identity check is not authentication (see
  `docs/RELEASE_PREPARATION.md`).

## Unreleased — Operator install fixes

- **Metro and Expo Go troubleshooting.** New "Running Metro for a phone" in `docs/DEVICE_ACCEPTANCE.md` (linked from the README's Expo Go paragraph): `--lan` needs the phone on the Metro host's network (a NAT'd VM is not reachable; allow 8081 from the LAN only), `--tunnel` can fail to start, a Cloudflare Tunnel in front of Metro (`exps://`, `EXPO_PACKAGER_PROXY_URL`, a WAF rule on `node_modules`), `ExpoAsset` in Expo Go, the DevTools `chrome-sandbox` message, and restarting with `--clear` after `.env` changes. Docs only.
- **Sign-in wording.** `docs/IOS_USB_DEVELOPMENT.md` and `.env.example` no longer mention a demo or fictional OTP service (there is none: codes are real MSG91 SMS, and a test installation uses the `isolated-` sentinel key and a `.test` address). The advice to keep a development backend off the LAN and tunnels stays.
- **Audit.** The lockfile's dev-only `zod` (via `eslint-plugin-react-hooks`) moves from 4.6.5 to 4.6.7. The remaining `npm audit` findings (`zod` 3 inside `@expo/cli`, `node-forge`) have no fix in the Expo 57 line, are build-time tools that are not in the app bundle, and are recorded in `docs/DEPENDENCY_SECURITY.md`; never run `npm audit fix --force` (it downgrades expo to 54). No app code changed.
- **zod repair for the Expo CLI.** `npm run audit:dependencies` failed on GHSA-mrhx-c7xc-m3w5 (zod `<4.6.6`, memory exhaustion on an oversized array or set) for the `zod` 3.25.76 that `@expo/cli` loads. `scripts/security-backports.json` now carries a local size gate for its `v3/types.cjs` and `v3/types.js` (an input over `.max`/`.length` is rejected before any element is parsed, as zod 4.6.6 does for v4; v3 has no upstream fix), with an `acceptedAdvisories` entry reviewed by 2027-01-24 and tests. The installer now chooses entries by exact version and leaves zod 4.6.6 and later alone. No app code changed.
- **Icons work in Expo Go.** Icons now come from `@expo/vector-icons/MaterialCommunityIcons` (works in Expo Go) instead of `react-native-vector-icons`, and the unused `react-native-worklets-core` was removed. No backend change.

## Unreleased — Fixes from the phone fault test (2026-10-21)

Pairs with backend migration 124 for the duplicate warning only. Deploy order does not matter: on a server without 124 the app falls
back (two stages, `p_rates` kept) and an older server ignores the dispatch's `warn_duplicate` key. The unfinished-save check uses `get_submission_result` (migration 120). I did not check that every facility has it (the GCS box
may not): on a server without it the app cannot say what became of a save, so the notes are kept and nothing is told.

- **Unfinished creates are remembered.** Before a GRN or dispatch create is sent, the app writes down the kind, the request code
  actually sent, the number and the customer's name, per facility and per signed-in person (`src/services/unfinishedSaves.ts`). The note
  is removed when the answer is known (saved, refused, found stored, or never sent), and when a screen tells the person to check the
  list (the number refused twice after a lost answer). It is kept while the answer is lost; a screen that gives up hands it back so a
  later start or sign-in can settle it. At the next start, once the session is ready, the app asks `get_submission_result` once per
  note that is at least 30 s old (the lost-answer wait plus 20 s; a younger one waits, with one timer): "Earlier save" / "GRN … was
  saved." [OK | Open], "Earlier save" / "No saved GRN … was found. Enter it again if you still need it." [OK] (a record saved and
  deleted since is not found either, so the wording never says the app closed or that nothing was saved), or nothing (no answer, an
  error or a server without the function). Notes older than 7 days are dropped. New text: `errors.unfinished.*`, `common.open`.
- **Possible duplicate.** A normal GRN create sends `p_warn_duplicate: true`; a direct dispatch create sends `warn_duplicate: true` in
  `p_dispatch_data` (a dispatch from an order sends none). The server's POSSIBLE_DUPLICATE answer opens "Possible duplicate"
  [Cancel | Save anyway]; Save anyway sends the same save (same number and form id) with the flag false, once the question's dialog
  has finished closing (`whenAlertsClosed`, `AlertHost`; iOS cannot open a Modal over one that is closing). New text:
  `errors.refusal.duplicate.*`.
- **Until migration 124 is deployed** a server answers a GRN save carrying `p_warn_duplicate` with PGRST202, so every GRN create costs one
  extra round trip: the app then sends the save again without that parameter (a dispatch's extra JSON key is ignored). Two stages, each
  its own request: first only `p_warn_duplicate` is dropped (`p_rates` stays, `p_rates: []` included); only if that is refused the same
  way and no rates were set is `p_rates` dropped too (a server without migration 86 as well).
- **GRN delete asks once** (the Overview tab no longer asks before the page's own, fuller question).
- **Orders > Queue > Recently dispatched:** the header counts all the dispatches made from orders (the server's `total_count`); the
  list keeps the newest 10, and "See all N →" at its end opens a full list (`app/recent-dispatched.tsx`: newest first, 20 at a time,
  load more; `get_recent_dispatched_orders` already takes `p_limit` and `p_offset`). The section is read again, quietly, when the person
  returns to the queue, and an older read never replaces the rows of a newer one. New text: `lists.recent.seeAll`, `seeAllLabel`,
  `loadMoreFailed`.
- **Customer rate screen:** the unit ("per bag, per month") is said once beside "Default rate", not again on the box.
- **Dispatch create and save:** a resend after a lost answer uses the current sign-in token (a client holds the token it was made with).
- **Invoice create/edit while a lost answer is checked:** the X and the Android Back key open "Leave without an answer?" [Keep waiting |
  Leave anyway] (already in the code; a test now pins it for create and edit).

## Unreleased — Old invoice rate editor removed

- Old invoice rate editor removed: `app/item-rates/edit.tsx`, `editorPath`/`InvoiceEditorParams`, mode `'invoice'`, the Received start chip, `findCustomerPrice`, 10 `pricing.edit` keys. No backend change.

## Unreleased — CI jobs can run on the project's own runner

- Every CI job now takes its runner from a repository variable: `CI_RUNNER` for the lint/test, dependency and secret-scan jobs, `ANDROID_ARTIFACT_RUNNER` (as before) for the Android artifact audit. Without the variable a job runs on `ubuntu-latest`.
- A pull request from a fork always runs on GitHub's hosted runners, so code from a fork never runs on the project's machine.
- No app change.

## Unreleased — Orders and sensors refresh on a timer; no Realtime connection

The backend's Realtime service is no longer used by the app, so the backend can remove it.

- **What you see.** An order change (a customer adding or changing a line, a status change) appears within 15 seconds on the Orders list, the Order queue and the order screen. Sensor values on the Sensors list and a sensor's page refresh every minute while shown. Nothing refreshes while the screen is covered by another, the app is in the background or the phone is offline; coming back refreshes as before (once on the return to a screen or the foreground).
- **How.** `useLiveUpdates` is now a timer: it calls the screen's refresh 15 s (orders) or 60 s (sensors) after the end of the previous call (timed reads never overlap; a catch-up on return may run beside a read that started before), and only while the screen is shown, the app is in the foreground, the phone is online and a user is signed in. The first timed read comes one interval after the screen opens (the screen loads itself).
- **Removed.** `table-live-updates.ts`, `order-live-updates.ts` and `sensor-live-updates.ts` (the per-screen Realtime clients) and their tests. No app code opens a Realtime connection. The `realtime` field of the facility capabilities is left as it is; nothing gates on it.
- **Docs.** `docs/ORDER_LIVE_UPDATES.md` describes the timer.

## Unreleased — Clean-up: dead session branches and unused dispatch list call

No backend change.

- **Three dead `auth.getSession()` branches removed** (`checkAuthSession`, `getAllGRNItems`, and the start-up restore in `authSlice.ts`). Every supabase-js client is created with `persistSession: false` and the app never calls `setSession` or `signIn*` on it, so the call always returned no session. The custom session marker and stored-token restore behave as before.
- **Dead session-marker read removed** from `getAllGRNItems` (nothing writes the old `session_marker` key), and the unused `serviceAuth` module and its test deleted (no runtime caller).
- **Unused types removed:** the old `get_dispatch_list` row type `RpcDispatchListItem` and `RpcDispatchListResponse` in `rpc-canonical.types.ts`, with their exports and imports.
- **Unused `getDispatchList` removed** (with `GetDispatchListParams`). The Dispatches list and search use `get_dispatch_list_with_items`; no app code names `get_dispatch_list` any more, so the backend can drop it.

## Unreleased — Invoice Items, Invoices list and Line items tab: dispatch table, shared rates, speed

Pairs with the backend PR abhiguru/supabase-warehouse-template #128. Merge and deploy the backend first for the full behaviour:
migration 100 (`invoice.grn_pricing_mode`) and migration 109 (`get_invoice_detail` lines gain `item_id`, `dispatch_id` and `rack`, in
the order of the Create preview). On an older server the app still works. Edit asks `get_invoice_data` only for the pricing mode; its lines always come from
`get_invoice_detail`. Without migration 109 those lines carry no `item_id`, `dispatch_id` or `rack`: the Items step then groups by
mark alone (`invoiceGroupKey`), so two items with one mark share a card; the lines come in no fixed order, and `savedLineOverrides`
compares by item name. The Line items tab is unaffected by 100 and 109 (it uses `get_invoice_data` plus
`get_invoice_items_detailed`). Migrations 101,
102 and 110 and the Kong gzip are server-side only (smaller, faster answers; the app needs nothing from them).

- **Invoice -> "Step 2 of 3 · Items": dispatch details behind a toggle.** Each item and mark card shows its dispatch lines behind
  "Show dispatch details (N)" / "Hide dispatch details" at the bottom of the card, closed by default (a card of one line starts
  open; coming back from Review keeps the cards as they were). Next opens the card of the first wrong figure, even a closed one;
  a closed card with refused text says "N figures to fix" under its toggle. The "N of N bags dispatched" line sits under the name,
  and the Group total line is gone.
- **One sideways-scrolling table per card** (a style-guide exception approved by the owner for this section, §13.7): Dispatch
  (pinned, stays on the left) | Date (DD/MM/YY) | Months | Days | Qty | Charge (editable, always boxed) | Labour (editable on every
  line, a per-dispatch exception) | Tax (read-only) | Amount. All the lines of a card share one sideways position, with edge
  cues and a swipe hint. The columns come from the TanStack setup (`lineColumns.ts`). While TalkBack (a screen reader) is on, the
  lines are line cards instead, each editable figure a short input with + / −.
- **"All dispatches" (shared Charge, Labour and Tax) side by side** with + / − steppers (0.25 / 0.25 / 1). The shared Charge shows
  the average charge weighted by bag-months (by bags for a one-time GRN) with the note "Average of N lines" (and "N lines keep
  their own charge"); the steppers step from the rate that the lines without their own charge share, not from the average.
  Emptying a Mixed or average field reverts it (nothing is applied) and the average or "Mixed" shows as the placeholder again.
- **Charge entry limit 9999.99** for typing and the steppers only; Next and Save still accept stored figures up to 999999 (the
  server's range), so an old invoice with a higher charge opens and saves, and − brings it to 9999.99. The error text says
  the range 0 to 9999.99.
- **Edit keeps saved exceptions.** When an invoice is opened for editing, lines whose Charge or Labour differs from the strict
  majority of their card, item and bag weight are kept as their own (`savedLineOverrides`), so an "All dispatches" entry does not
  overwrite them; a tie or a single line marks nothing.
- **Pricing pencil removed** (`usePricingPencil` and its test deleted).
- **Speed (phone timings on a big GRN, HVD4).** The formatter cache; narrowed form subscriptions (typing in step 1 no longer
  redraws step 2); frozen lines; the per-field validation fast path on Next and Save with the full yup check as the fallback;
  the stored sign-in session kept in memory (cleared on every write, sign-out, server switch, session change and return to the
  foreground); a cheaper GRN load and Review drawn with `deferBody`. Next on Items: 5 s -> 0.5 s; picking a big GRN: first byte about
  0.75 s -> about 0.45 s (the phone was on a faster network for the second figure), storing the answer 280 ms -> 38 ms, the answer itself 27 MB -> 2.2 MB (gzip on top); a key in a line field: about 350 ms -> about 100 ms.
- **Invoices list card.** The amounts are a nested table (a NULL amount is shown as 0). The header shows the invoice number only
  (the spoken label is still "Invoice N"), with the date and the GRN on one line.
- **Invoice details -> Line items tab.** An opened lot shows the same table as step 2 (Dispatch pinned, Date, Months, Days, Qty,
  Charge, Labour, Tax, Amount), read-only; the lot summary shows Rate and Labour only when every line of the lot agrees.
  While a screen reader is on, each line is one link element (a Pressable over the row) that reads the whole line and opens the
  dispatch. A long lot is drawn in steps (the first 40 lines, then 80 a frame).
- **Gujarati drafts for the owner's wording review** (`invoice.items.*` unless noted): `colMonths`, `colDays`, `colQty`,
  `swipeHint`, `stepNameCharge`, `stepNameLabour`, `stepNameTax`, `stepAmountMoney`, `stepAmountTax`, `stepDecrease`,
  `stepIncrease`, `stepLineDecrease`, `stepLineIncrease`, `stepLowerToMax`, `stepLineLowerToMax`, `stepUnitMoney`, `stepDone`,
  `stepDoneAverage`, `averageNote`, `groupAverageA11y`, `showLines`, `hideLines`, `showLinesA11y`, `hideLinesA11y`,
  `linesToFix`; `invoice.detailsTable.lineSpoken`, `lineSpokenOneTime`; and the changed `invoice.validation.chargeRange` text (limit
  9999.99). Unused keys removed in English and Gujarati: `lists.invoice.labour`, `labourAmount`, `adjustmentAmount`, `netBeforeTax`, `tax`.

## Unreleased — Dispatch and invoice review; invoice form

No backend change. (An edit may already move an invoice into another financial year with another number:
`update_invoice` sets `inv_fin_year` and `inv_no`, and migration 73 checks the number.)

- **Device fixes (phone runs P2 and E2).** A charge cell keeps its own text while it has the focus (typing "5" no longer shows "5.00"); the focused field's entry survives the native text input releasing and setting its ref on every key (only a field that is really gone is dropped); closing the keyboard blurs the focused field on all three invoice steps (`useBlurOnKeyboardHide`); the Items list closes the keyboard on a drag, and a cell that unmounts gives up the focus; the Next key scrolls the next field into the upper part of the screen, above the keyboard. A tap on a table cell scrolls its row into the upper part of the screen and focuses it; a second tap on the focused cell selects all its text; the layout (widths, table or cards) is held from the touch down until the field is left, so the columns do not move under the finger; the cell's wrapper never takes touches, so a swipe over the table scrolls the page and a tap no longer places the cursor or opens paste in a table cell. While a screen reader is on (TalkBack, VoiceOver) the lines are cards, since TalkBack's explore-by-touch does not reach a table cell. A figure typed wider than its column is cut with "…" until the field is left; a change of width, text size or screen reader is not held.
- **Invoice Review step on the review kit.** INVOICE DETAILS, ITEMS (a nested table of the item groups with a total row) and CHARGES (open first) in one folding card like GRN Review; one Total row; "How the total is calculated" is a dialog; "Set the final amount" is a tertiary button with a dialog (no second filled button); round up and down keep the typed discount and show two decimals; a refused discount never changes the total; the reasons turn red only after a refused save; the shared bottom bar on Details and Review; the invoice dialog and the error alert of a save open only after the confirm has finished closing (iOS).
- **One set of steps for a new invoice and an edit.** Details, Items and Review are one screen each
  (`src/features/invoice/screens`, with `mode`), driven by one hook, `useInvoiceForm({ mode, step })`. The route files
  are one line each. The hook checks from the screen's own step, so Back from step 2 and then Next on step 1 checks
  step 1 again. `app/invoice-form/step4.tsx`, the unused item card, the swipe-navigation helper (it showed field keys,
  "Please fix: inv_no, gr_id") and the hook's old edit mode are gone, and the invoice code logs through `createLogger`.
- **Saving.** A second tap while a save is being checked or sent does nothing. The question before it is busy until the
  save is over, in both modes. An edit is checked as a new invoice is (the 8-digit cap only when its number changed).
- **Leaving.** The swipe back is off in both invoice stacks. Back on step 1 of an edit asks "Discard changes to this
  invoice?" when something changed. Cancel and "View invoice" after an edit return to the invoice's page; "Create
  another invoice" leaves one step 1 in the stack, with a new number.
- **Print and share.** A printed invoice is a toast on the screen the form returns to; a failed print is an alert.
  Cancelling Print returns to the invoice dialog. A failure to share the PDF is shown inside that dialog.
- **GRN.** Choosing another GRN asks first when rates, a discount or reasons would be lost (always in an edit) and
  keeps the previous GRN and its lines when the load fails. The picker drops stale answers, lifts over the keyboard,
  announces its count, and lists the invoice's own GRN first in an edit. A long GRN number wraps.
- **Edit.** The form opens only after the invoice is loaded; a failed load is a full screen error with Try again and
  Close. Moving the date into another financial year asks for that year's next number (moving back restores the
  saved one). Messages of the fields show when a field is left and on Next, and go when it changes.
- **Invoice → Items on the rate-box model.** Each item and mark is one card with its lines always shown as a table that fits the screen (Dispatch | Qty | Charge ₹ | Amount, Charge typed in its cell), rows for Labour, Tax and (2 or more lines) Charge "(all lines)" with "Mixed" and a note for lines that keep their own charge, cards from font scale 1.3 or when crowded, one virtualized keyboard-aware list, `WizardBottomBar`, and a tertiary "How pricing works" in place of the guide strip. There is no open/close of a group left to blank a card (checked in Jest only, with list rows that are reused; the phone run decides), the layout does not change while a field is focused, the field keeps its text as typed until it is left, the Android Back key leaves the field, and a refused figure never changes a total (the value from focus stays until the text is valid; the error shows on leaving the cell or on Next). `InvoiceItemsTable` and `RateInput` are gone; the pricing pencil is `usePricingPencil`. Gujarati: `invoice.items.*` (fixRates, hint, howPricingWorks, helpMessage, col*, *All, mixed, allDispatches, keepOwn*, oneTime, qtyOf, dispatchedOf, markA11y, totalA11y, groupCellA11y, unit*) are drafts for the owner's wording review.
- **Shared Review sections.** The folding Review card of GRN is now `src/components/review/ReviewSections.tsx` (`ReviewCard`, `ReviewSection`, `useReviewSections`, `ReviewKeyValue`); GRN Review draws it with no visible change, except that its key-value rows stack label over value from font scale 1.5.
- **Wizard bottom bar.** On Android the bar no longer adds the bottom inset twice (the root stack already pads by it); iOS is as before. From font scale 1.5 the Back and Next buttons stack, Next on top. Optional Back label and test ids.
- **Step circles.** Each circle of the step header has a `touchTarget`-wide touch target; the circles stay 28 dp.
- **Dispatch Review looks and works like GRN Review.** One folding card (DETAILS, PHOTOS on a new dispatch, ITEMS, one open at a time, ITEMS first) with a nested table of the lines (Item | GRN/Received | Qty, stacking at large text, a total row), the shared bottom bar, a busy confirm dialog, toasts instead of Snackbars (said after the dialog or step is gone), a share failure inside the success dialog, and, in an edit, the stock read once per GRN with a visible error and Try again. Gujarati: the new `dispatch.review.*` texts (address, totalItems, closedItems, closedNoPhotos, photosHeading, stockLeft, stockInStock, stockChecking, stockNotChecked, stockErrorMessage) are drafts for the owner's wording review.

## Unreleased — GRN tab and filters: design review fixes (2026-10-18)

Fixes from the 2026-10-18 design review of the GRN tab and its filters, judged against `docs/STYLE_GUIDE.md`.
Needs backend migration 98 (`grn_list_receipt_pages`: receipt pages and the low-stock filter): merge and deploy
the backend first. On a facility without it the list pages lines as before, the apply button reads "Show
results", and the Stock filter does not offer Low stock (the app learns from the list's answers that the facility
pages by line; a stored Low stock is not sent and shows no chip).

- **Whole GRNs on every page.** The list asks for pages of receipts (`p_filters.page_by = 'receipt'`, 20 a page),
  so a GRN's lines are never split across two pages and its stock, item count and tag are always its own. A
  customer account with several customers merges receipts, not lines. "Show 9 GRNs" counts GRNs.
- **Actions by role.** Customers get a plain card: no swipe and no Edit (it used to bounce them back to the list).
  For the other roles, Print and Edit are also screen-reader actions of the card, and its hint says so.
- **Load errors as the guide says (§14.9).**
  - A failed refresh keeps the rows under a strip that says when they were loaded, with Try again.
  - A failed next page is the last row with Try again.
  - A failed new filter is the error state, not old rows.
  - Offline, the top of the list says when it was loaded.
  - A print job sent is a toast; a failed or unconfirmed one is a dialog.
- **Shared parts.** The header, the empty, filtered-empty and error states, the skeleton and the date headings
  ("20+" while more pages remain) are the shared ones.
- **The open card's lines are a nested `DataTable`.**
  - Number columns are sized to their figures, so 9,999 bags never break at font scale 1.3.
  - "Kg each" moves under the item when crowded.
  - A line that is not In stock has its status under the item.
- **Phone run GL fixes.**
  - The open cards' figures (GRN and Dispatch line tables) are no longer auto-shrunk: one row drew its figures tiny on Android. Columns are drawn 4 dp wider than the estimate.
  - A long package mark in those tables is cut with "…" on one line at the normal size; the weight is on its own line under it; the full mark stays in the row's spoken label.
  - The GRN card's stock text keeps "9,999 bags" together; a wrap falls after "of".
  - Dispatch: a pull to refresh answered from the list saved on the phone (the network was down) is a failed refresh: the strip shows, with the time of the real load (the service marks such an answer `fromCache`).
- **Dispatch cards' open lines are a nested `DataTable`** (Item | Kg each | GRN | Qty), as on the GRN list: figures are
  sized to their values and stay on one line, 9,999 bags never split at font scale 1.3, and "Kg each" moves under the
  item when crowded or at font scale 1.5 and over. Every spoken label is unchanged.
- **Review R4 fixes: both lines tables keep the item column at least 5 em.**
  - Dispatch card: when crowded or from font scale 1.5, "Kg each" and the GRN text both move under the item, leaving
    Item | Qty. A Qty that would still crowd the item, or take over 45 % of the row, goes on its own line under it
    (new `lastColumnAlone` in `common/DetailTable`). At 392 dp, font scale 2.0 and 9,999 bags the item used to get
    0 dp.
  - GRN card: the same rule. "Kg each" moves first, then Bags (at font scale 2.0 on 392 dp Bags now sits under the
    item too, leaving Item | Stock), then Stock if it would still crowd the item.
  - The GRN text of the Dispatch card is left-aligned text, as on Dispatch → Items.
  - Stacked, the search highlight bolds only the searched package mark, not "50 kg each".
  - "Kg each" has 72 dp at font scale 1 on both tables, room for the Gujarati heading on one line (as in e8d3fe9).
    On a 360 dp phone ordinary Dispatch card lines therefore stack at font scale 1.
  - The Dispatch card's figures now sit at the top of their row, as in the other tables (they were centred).
  - Tests: column sets and the item column's width at font scale 1, 1.3, 1.5 and 2.0 on 360, 392 and 411 dp; the role
    picker test fails when roles share one background.
- **Review R6 fixes (Dispatch and GRN card tables).**
  - Identifier text is never cut: the width estimate counts capital letters at 0.76 em and W and M at 0.92 em (digits, separators, ₹ and Gujarati unchanged), so "WMWM8884/21" fits its GRN column; under the item the Dispatch GRN text may wrap instead of ending in "…".
  - The Dispatch layout counts the 4 dp margin the columns are drawn with, as the GRN table does. Result: on 392 dp at font scale 1 the lines now stack to Item | Qty (English and Gujarati); 411 dp keeps four columns for ordinary data. The item column keeps 5 em and 25 % of the row; the matrix test runs in English and Gujarati and checks both.
  - "Kg each" stays 72 dp (owner decision).
  - The Dispatch row's spoken label now includes the full package mark (as the GRN card's does); this corrects the earlier note that said it did.
  - A searched GR number is bold in the Dispatch card table, in its column and under the item (the quantity after "/" stays plain).
  - A Dispatch list answered only from the list saved on the phone (first load, new search, filter or sort) says "Last updated" with the time that list was saved, not now (`getEntry` on the bounded cache, `cachedAt` on the service answer).
  - Tests: an offline sort change and a next page answered from the saved list keep their rows; the no-auto-shrink tests cover every figure and identifier Text in both card tables.
- **Role picker icons** take their colour from `avatarColors` (`avatarColorsAt` for a role's fixed palette index),
  not from a check of the mode (§3.8).
- **Open cards are kept by the list.** A card no longer shows another GRN's open state after scrolling. Expand all
  also opens cards loaded later and is not animated; one card opening skips its animation under Reduce Motion.
- **The card.**
  - The package icon that was the same on every row is gone.
  - The right side reads "120 of 200 bags" over the status tag, instead of "120 / in stock / In stock".
- **Busy line.** While new results load over the rows on screen, a moving line shows over the filter bar's bottom
  edge (`FilteredListHeader` `busy`).
- **Stock filter:** All, In stock, Low stock, Fully dispatched, the words of the cards' tags.
- **Search hint:** "GRN no., customer, item or date".
- **Filters on every list.**
  - The × of an active chip is a whole touch target.
  - Reset and Done in sheet and page headers are whole targets.
  - Customer and Item rows on Sort and filter press like rows.
  - A range the wrong way round no longer disables Apply: a press announces what to fix, scrolls the first wrong
    field into view on Sort and filter, and moves screen-reader focus to its error (§10, §11.3).
- **Dispatch and Invoice lists: load errors as the guide says (§14.9), like the GRN list.**
  - A failed refresh keeps the rows under a strip that says when they were loaded, with Try again.
  - A failed first page or a failed new search, filter or sort is the error state, not the old rows.
  - A failed next page is the last row with Try again, which asks for the same page; the snackbar is gone.
  - Offline, the first date heading (the top of the list when sorted by number or, for invoices, not by date) says when the rows were loaded.
  - A customer account's capped Dispatch history ("Only the newest 10000 dispatches...", `CUSTOMER_DISPATCH_MAX`) is a footnote above the list, not a snackbar. It also shows when the capped history matches nothing, in the empty and filtered-empty states.
- **Dispatch cards' open state is kept by the list**, as on the GRN list: a card no longer shows another dispatch's
  open state after scrolling. Expand all also opens dispatches loaded later and is not animated; one card skips its
  animation under Reduce Motion.
- **Removed dead GRN filter keys.** `item_name`, `customer_name`, `gr_no` and `rack` of `GRNFilters` were ignored by
  the staff function `get_all_grn_items` and set by no caller; they are gone from the type and from `getAllGRNItems`.
- **Gujarati:** the new and changed texts are drafts for the owner's wording review.

Fixes from the 2026-10-18 code review of this change (R1-01 to R1-08, R2-1 to R2-5, R3-02):

- **Repeated rows on the next page (R1-01).** When a receipt is created while the list is open, the next page
  repeats a receipt already loaded. A GRN card no longer counts its lines twice (it showed "40 of 40 bags" for a
  GRN of 20), the offset still advances by the page as the server counted it, and a customer account's merge no
  longer joins a repeated receipt to the held one. The Dispatch and Invoice lists already skipped repeated rows.
- **Backend updated while the list is open (R1-03).** An answer in another unit than the loaded pages (lines, then
  receipts) reloads the list from the first page instead of mixing offsets; the customer merge starts again in the
  same call.
- **After a failed next page** the end of the GRN list no longer asks again by itself; Try again does (R1-04).
- **A reload that fails on a list with no rows** shows the error state, not the old empty state (R1-05).
- **Swipe state belongs to the GRN (R1-06):** a recycled cell cannot show another GRN already swiped open.
- **Low stock on a facility without migration 98 (R1-07, R3-02, owner decision):** not offered until the facility's
  list has answered in receipts; a stored Low stock is not sent and shows no chip.
- **Item filters say lots are hidden (R1-02, owner decision).** With Stock other than All, Item, Weight each,
  Package or a search, the card reads "3 matching items" and "Only the items that match the filters are shown."
  (also in its spoken label): its bags and tag are those of the matching items only.
- **Dispatch: capped-history footnote with no rows (R2-1).** It is drawn above the list, so it also shows in the
  empty state.
- **Dispatch and Invoice: paging offset after a failed refresh (R2-2).** The offset is no longer reset before the
  answer, so the next page continues after the rows on screen.
- **Blocked Apply (R2-3):** moves focus as the guide says (see Filters on every list).
- **Busy line under Reduce Motion (R2-4):** a still bar, half the track wide and centred, does not slide.
- **Tests (R1-08):** a next page answered after a new filter or a refresh is dropped, and the next offset is the new
  list's.
- **Gujarati:** the two new GRN card texts (`lists.grn.matchingItems`, `lists.grn.filteredNote`) are drafts for the
  owner's wording review.

## Unreleased — Ops review wave 4: tooling (2026-10-18)

Fixes from the 2026-10-17 operational review (findings M03, M04, M10, M11, M13, and a Low left from wave 2). No
runtime change apart from logging.

- **CI type-checks the tests (M03).** `npm run typecheck:tests` runs in `ci.yml` and `release.yml`; the nine test
  type errors are fixed (the review had counted six).
- **expo-doctor is pinned (M04).** `expo-doctor@1.21.4` is an exact dev dependency and CI runs
  `npx --no-install expo-doctor`, so a run can no longer fetch an unreviewed tool. It is bumped by hand with Expo SDK
  upgrades.
- **The artifact audit reads every file (M10).** No silent skip above 10 MiB (the Hermes bundle is 12 MB); a file
  over 256 MiB stops the audit; the report shows scanned and skipped counts; CI and release audit the exported
  `dist` too.
- **Unused ASCII-only validator removed (M11, owner decision D23).**
- **Lint and logging (M13, owner decision D25).** The unused lint directives are gone; CI and release run the same
  lint with `--max-warnings 636`; every `console.*` call in `src/config/` and `src/store/` goes through the redacting
  logger (in a release build the logger writes errors only, so former `console.warn` lines no longer appear there);
  the logger writes an `Error` as its name and message. A 30 s timer left by `getItemStoragePrices` is cleared, so
  Jest exits cleanly.
- **iOS release guard (wave 2 follow-up).** The Release build phase also fails when the built `Info.plist` is missing
  or unreadable, PlistBuddy is missing, or `NSExceptionDomains` is present. The README says how to regenerate an
  `ios/` folder made for release (`WAREHOUSE_IOS_LOCAL_NETWORKING=1 npx expo prebuild --platform ios --clean`).

## Unreleased — Ops review wave 3: correctness (2026-10-18)

Fixes from the 2026-10-17 operational review (findings M02, M05, M06, M09, M14, M15). No backend change;
"Sign out on all phones" needs an association service of 0.4.0 or later.

- **Request deadlines cover the response body (M02).** On Expo 57 the global `fetch` is `expo/fetch`, which
  answers as soon as the headers arrive, so a body still downloading was neither timed nor tracked: a save
  whose answer was still arriving no longer held back a facility switch, and a body that never finished never
  timed out. Now one deadline covers headers and body (reads 30 s, writes 60 s), a request stays tracked until
  its body is read, a switch still ends a read at once, and an error page that a service returns on without
  reading is closed at once (print, PDF, settings). The association sign-in calls read their answer inside
  their time limit too.
- **"Sign out on all phones" (M06, owner decision D20).** My facilities → your name → Account: a new button
  above "Delete my account" ends the association sign-in on every phone (open facility sessions on other
  phones stay until they sign out there; the confirm dialog says so). If this phone's sign-in had already
  ended, the phone is cleared and the app says other phones may still be signed in. Gujarati texts are drafts.
- **The ended sign-in message points to it (M14, M15).** "Your association sign-in has ended. Sign in again.
  If you did not expect this, open your account after signing in and choose Sign out on all phones." The
  association service's documents quote the same sentence; `docs/CENTRAL_LOGIN.md` gains a "Session
  contract" section quoting the service's 401 rule word for word (refresh once, repeat once, otherwise sign
  in again), with contract tests.
- **Crash reports carry less (M09, owner decision D22).** No request body, no account id (only the role), no
  query string or fragment in any address (list searches put typed text there), cookie values redacted,
  header names matched by substring. The privacy screen and `docs/TELEMETRY_AND_PRIVACY.md` now say crash
  reporting is switched on or off for a whole build by the organisation that distributes it;
  `docs/RELEASE_PREPARATION.md` gains the store declarations for a build with a DSN.
- **Deep links with a custom scheme (M05).** The scheme now comes from the build's own configuration and is
  compared as plain text (case-insensitive), so `warehouse+review://…` replays and `warehouse.review` no
  longer matches other schemes. `EXPO_PUBLIC_APP_SCHEME` is ignored.

## Unreleased — Ops review wave 2: security (2026-10-18)

Fixes from the 2026-10-17 operational review (findings M01, M07, M08, M12). No backend change.

- **A facility session left for the previous person is ended (M08).** With central login, when the person on
  the phone changed while a facility was opening and that facility answered with a session, the app left it
  once and ignored a refusal (a write in flight), so the previous person's facility session could stay on a
  shared phone. Now the facility goes on a stale list on the phone as soon as the late answer arrives, so a
  restart at any point keeps that session from being restored; the leave is tried again after the write has
  had 5 s to settle, and if it still cannot run the session is ended without waiting (late answers are
  dropped; offline the local clear is enough). The cleanup acts only on that session: a sign-in someone began
  meanwhile, with its waiting request, drafts and selected facility, is left alone. My facilities says
  "Earlier sign-in closed" (or "Couldn't close the earlier sign-in" with the advice to restart); while the
  cleanup is pending the facility is not restored at start or opened ("This phone is still closing an earlier
  sign-in. Try again in a minute."), and it is retried at start, on every return to the foreground and before
  an open. None of these messages names the facility.
- **Crash reports: nothing nested deeper than 8 levels is sent (M01).** Such an object or array is replaced by
  `[TRUNCATED]`; strings are still scrubbed, now also for 64-character session tokens and database row values,
  in breadcrumb messages, tag values, `user.username` and header values too; a key is redacted when its name
  contains token, secret, passw, otp, authorization, cookie, credential or phone. Only a build with an
  operator-set DSN was affected; it ships with the next store release (OTA updates are off).
- **iOS release builds allow no arbitrary loads (M12, owner decision D24).** A config plugin sets
  `NSAllowsArbitraryLoads = false` with no exception for release builds; local networking only for a
  development project (`WAREHOUSE_IOS_LOCAL_NETWORKING=1`, set by `npm run ios`, the USB helper, or the EAS
  `development` profile; EAS `preview`/`production` refuse those switches), and a Release build phase fails
  an archive whose `Info.plist` still allows local networking or arbitrary loads. Not yet built on a Mac:
  check the generated plist before an iOS release.
  **Amended 2026-10-26 (owner decision, WS-L):** cleartext is now allowed to a private LAN address only, as a
  fallback when the public path fails. See "Warehouse network fallback" at the top of this file; every other
  part of D24 (no arbitrary loads, no exception domains, https for every other origin) stands.
- **Docs: catalogue trust is TLS-only (M07, owner decision D21).** `docs/CENTRAL_LOGIN.md` says the app does not
  verify the catalogue signature and cites the identity contract; `docs/RELEASE_PREPARATION.md` asks for a
  publicly trusted certificate on the association service.

## Unreleased — Orders screen polish (2026-10-17)

- **Order card.** The units total is the main value on the right ("25" over "units"), with the status tag under
  it only when it says something (Dispatched, Empty); an open order with items has no tag. The card has the
  Dispatch card's frame (border and shadow). The Queue card loses its fixed "Open" tag; both keep "Deactivated".
- **TalkBack reads what the card shows**, in card order: "Order for Riverbank Produce, 1 item · 25 units,
  16 Oct", the status only when its tag shows, and "Matched Garlic" when a search found the order by an item,
  package mark or GRN number (as on the Dispatch card).
- **Section heading.** "ACTIVE ORDERS" uses the shared section header (badge after the title, 24 above and 8
  below) and counts "20+" while more pages remain to load ("more than 20 orders" for TalkBack). The queue's
  heading is "Recently dispatched" (one line).
- **Load errors are inline, never a snackbar (§13.9).** A failed refresh with orders on screen shows the red
  strip "Couldn't refresh orders." / "Showing the orders loaded at 10:42 pm." with "Try again"; it stays until a
  refresh works (the order queue gets the same strip). A failed next page says "Couldn't load more orders." in
  the list's last row with "Try again". With nothing loaded, only the full-screen error shows.
- **Offline (§14.9).** While the phone is offline, "Last updated 10:42 pm" shows under the first heading on
  Orders and at the top of the order queue.
- **Crash guard.** The Orders tab's lists sit in `ListErrorBoundary` like GRN and Dispatch: "Couldn't show the
  orders. Try again." under the Orders | Queue switch, which keeps working; switching view clears the error.
- Unused props removed (`OrderFlashList.hasItemsOnly`, `MemoizedOrderItem.onViewDetails` / `onConvertToDispatch`).

## Unreleased — Item rates reorganised (2026-10-16)

- **Staff have no Item pricing (owner, 2026-10-16).** Settings no longer offers Item pricing to staff, its
  screens (the item list, an item's rates, the edit and stop screens, a customer's rate) send them home, and
  the GRN form (new GRN and Edit) has no Rates step for them: no Rates block, no rate sheet, no check that
  every line has a rate, and the save leaves `p_rates` out, so a GRN saved by staff is accepted as before
  with no rate check and an administrator or supervisor sets the rates afterwards. The price pencil on the
  invoice form is for administrators and supervisors only, and the role description of Staff no longer
  mentions prices. Needs backend migration 90 ("staff lose item pricing"); until it is deployed the server
  still accepts staff writes, but the app no longer offers them. Deploy the app first or together with
  migration 90, else a staff phone on the old app meets refusals (42501).
- **The item page edits the default rate in a box (owner, 2026-10-16).** Settings, Item pricing, an item:
  under "DEFAULT RATE" the rate in force is a table, one row per weight band: "Up to (kg) | Rent (₹) |
  Labour (₹) | Tax (%)", each figure typed over in place (a 2 px ring on the cell being typed in; the
  upper weight, the rent, labour and tax; labour and tax are two rows under the table unless the bands
  differ in them). "Add band" and a remove control per row are in the box, and "Copy weight bands from
  another item" when a new rate is added. Tags Standard / This item stay under each band while nothing is
  changed. As soon as a figure is changed a Save bar appears under the page with "Starts on" (Today, next
  month, 1 April, another date; a manager may pick a past day and gets the existing warning), the lots
  rule, the live "What changes" lines, Discard and Save; with the keyboard up it keeps only Discard and
  Save. Leaving with a change unsaved asks first. The separate Change rate screen is gone from this page:
  "Edit new rate" puts the planned rate into the box, "Correct this rate" puts the rate in force into it
  with its start day fixed, and "Stop this rate" still opens the stop screen. An item with no rate shows
  "Add default rate", and an item with one price type "Add one-time rate" / "Add monthly rate", which open
  an empty box on the page. Only one box is edited at a time. At large text (1.3 and up), or when the
  columns do not fit, the box shows one card per band instead of the table (the same fields).
- **Customer rates and GRN rates are one line each.** "Customer rates for this item (N) ›" opens a new list
  (Customer rates: a row per customer with an own rate, each opening that customer's Pricing tab, which the next step of this change builds);
  "Add customer rate" has left the page, and customer rates are added under Customers, Pricing. "Rates typed
  on single GRNs (N) ›" appears only when there are some; it opens a list with a row per GRN (number,
  customer, day, figures) that opens the GRN. The cards of the GRN-only rates are no longer on the page.
- **The day control is behind a link.** "Change date", "Back to today" and "You're looking at rates for…" are
  hidden; "See rates on another day" at the bottom of the page shows them. A day other than today shows the
  rate cards read-only, as before; a link that carries a day opens the controls at once.
- **Customers → customer has a Pricing tab (owner, 2026-10-16).** The customer page has the tabs
  "Overview | Pricing" for administrators and supervisors (anyone else sees the Overview alone, no tab bar;
  the page is for managers anyway). The Overview is the page as it was. **Pricing**: "ITEMS WITH THEIR OWN
  RATE (N)" with "+ Add item"; a row per item the customer has an own rate for (item name, "since {date}",
  a line per weight band "band · rent · labour · tax", "Default rate: ₹x per bag, per month", tags New rate /
  Rate ends, a chevron), by item name; the footer "All other items are charged at the default rate."; with no
  own rate yet, "{customer} has no rates of their own yet." and the same "+ Add item". "+ Add item" lists the
  active items that have no own rate for this customer and opens that item's box already seeded from the
  default rate. A row opens the customer's rate box of that item
  (`item-rates/[itemId]/customer/[customerId]`): the same rate box as the item page, typed over in place, with a
  Save bar and "Starts on", "Default rate: …" beside it, Correct / Stop under it, "Add one-time rate" /
  "Add monthly rate", old rates folded, and the day control behind "See rates on another day". "From" of a
  band is editable there. The old separate edit screens are no longer used by this page. A link with
  `tab=pricing&item=…` (the item page's customer list, GRN → Rates) lands on the Pricing tab and opens that
  box once, so Back returns to the tab. New texts: "Pricing" (tab; Gujarati દર), "Overview" (tab), "Add
  item", "Add an item rate for {{customer}}", "Items with their own rate", "since {{date}}", and the footer and
  empty texts above. App only.
- The "Add" link of the Item pricing list can open the item with one more empty band in the box
  (`add_band`). New routes `item-rates/[itemId]/customers` and `item-rates/[itemId]/grns` (same access as
  the item page: administrators and supervisors). App only; the backend is unchanged by this part.
- **Settings → Item pricing (the list) is items only (owner, 2026-10-16).** The search matches item
  names, not the names of customers with their own rate; the Customer chip and the "{customer}'s own
  rate" line are gone (a saved Customer filter is ignored). The "N customer rates" tag stays. The "+"
  button, after an item is picked, opens that item's page with an empty band ready in the box instead of
  the old edit screen (an item without a default rate shows "Add default rate" there). Customers' own
  rates are found under Customers → customer → Pricing.
- **GRN → Overview → Rates: a manager's tap goes to the rate's home (owner, 2026-10-16).** For an
  administrator or supervisor a row whose rate is the item's default opens the item's page in Item
  pricing with today's rates (no day, so no "You're looking at..." section); a row with the customer's own
  rate opens that customer's Pricing tab on the item's box (`customerPricingPath`, needs the customer
  page's Pricing tab). A rate typed on this GRN only, a rate taken from an invoice and a row without a
  rate are plain rows, not links. Staff still get no link; a customer still gets "Your rate". New text:
  "Opens {{customer}}'s own rate." (screen-reader hint).
- **GRN → Overview → Rates: a rate typed on this GRN opens the GRN's Rates block (owner, 2026-10-17).** The
  row was plain text and looked greyed out next to the links. For an administrator or supervisor who may edit
  the GRN it now opens Edit GRN on its Review step (`grnRatesStepPath`, `focus: 'rates'`), scrolled to the
  Rates block where that rate is set and changed. Opened this way, the step's Previous and the Back key put
  steps 1 and 2 under it (step 1 replaced in, step 2 pushed) and Edit details opens step 1, so the wizard
  still goes back one step at a time. A rate from an invoice and a row without a rate stay plain. New text:
  "Opens Edit GRN at its Rates, where this rate is changed." (screen-reader hint).
- **GRN Review step: the sections fold, one open at a time (owner, 2026-10-17).** On new GRN and Edit GRN, step 3
  (Review), the headings GRN DETAILS, GRN PHOTOS, ITEMS and RATES open and close their section; opening one closes
  the one that was open, and tapping the open one closes it. ITEMS is open when the step opens; RATES when the
  step was opened from GRN → Overview → Rates, and RATES opens by itself when a save is blocked by a missing or
  refused rate. A closed heading carries one line: GRN DETAILS "number · date · customer", GRN PHOTOS "N photos"
  or "No photos yet", ITEMS "Total quantity N", RATES "Every item has a rate" (or the red "N without a rate" tag,
  "Loading rates", "Couldn't load the rates", "Invoiced; the rates cannot change here"). The Edit pencils stay
  beside the headings as their own buttons. The SUMMARY section is gone: Total items and Total quantity are the
  last lines of GRN DETAILS. A closed section stays mounted, only hidden, so photo uploads and rate rows keep
  their state.
  The step is one table card (§13.7, as GRN → a GRN → Items): each section is a row; the open one is a panel on
  table.insetFill (no accent bar or accent chevron), its heading in the text colour; the
  Edit pencil is an icon beside the chevron. Inside the panel: GRN DETAILS as a nested label/value table with the
  totals under a separator; GRN PHOTOS in a nested card; ITEMS as a nested table Item | Qty with a Total row;
  RATES as a nested table Item | Rent (₹) | Labour (₹) | Tax (%) (labour and tax under the item when crowded, as
  the Overview's Rates), the weight of one bag under the item (no weight band, as on the Overview), the tags and the row's actions under it.
- **Tables on TanStack Table v9 (2026-10-17).** `@tanstack/react-table` 9.2.4 (installed with scripts off). One setup,
  `components/table/appTable.ts` (`createTableHook`: expanding + sorting, column meta for widths), and one renderer,
  `components/table/DataTable.tsx` (card / nested, FlatList or map, open rows with the accent bar, totals footer,
  sortable headers), drawn in the shared `common/DetailTable` styles. Moved onto it: GRN → Items / Dispatches /
  Invoices, Dispatch → Items / GRNs / Invoices, Invoice → Line items, GRN Overview → Rates, the Review step's Items
  and Rates, the rate screens' reference tables, the Old/New figures, the read-only band list, the Add customer rate
  form's tables, Reports → Invoice history → Monthly breakdown, and the stock trend and sensor table views. New:
  tap-to-sort headers (not sorted → ascending → descending; totals unchanged) on GRN/Dispatch → Invoices, GRN → Items,
  Dispatch → Items (bags) and Monthly breakdown. Monthly breakdown fits the phone by width rules instead of a pinned,
  sideways-scrolling column. Removed `FioriDataTable` and its styles and wrappers (1,442 lines). Left as they were, on
  purpose: the invoice form's pricing table, the editable rate-band table and the item tables inside list cards.
- **Customer → Pricing → + Add item: a full-screen "Add customer rate" form (2026-10-17).** Header "Add rate for
  <customer> · Monthly" over the item; Type when it can be chosen; Starts on chips with "For lots received from …";
  weight bands as an accordion (one open; titles "Band 1 · 0–10 kg", closed ones with their rate); From / Up to and
  rent (and labour / tax per band, or once for every band) with + and −; Add weight band, Copy weight bands; "View
  default rate" (closed by default); "What changes · from …" as a table once something changed, figures that differ
  from the default in bold accent. Save pinned above the keyboard, disabled until a change; a focused field scrolls
  above the keyboard; leaving with changes asks "Discard changes?"; a save returns to the Pricing tab. The customer
  rate page's "Add customer rate" opens it too.
- **Review → RATES: Change rate / Add rate is a full screen (2026-10-17).** Replaces the bottom sheet. Header: ✕
  at the start, then "Change rate · 1 kg each · Monthly" over the item name, each on one line (the price type is the
  GRN's, a fact here). Top to bottom:
  - **For**: the line saying what the choice does ("Only WMWM8885 changes" / "Only this customer's rate changes" /
    "The default rate changes", one line, main text colour, accent chevron) opens an outlined panel with what each
    choice means above the choices; the choices are the GRN's own number first (read out "This GRN, WMWM8885"; "This
    GRN" before it has one), then Customer | Everyone (chips at large text; `SegmentedControl` takes `dense` and
    options take `a11yLabel`, as do `ChoiceChips` options).
  - **Dates**: a full-width filled pill with a locked calendar, "From 10 Oct 2026 · No end date" (the start never
    changes here); for Customer and Everyone the No end date / Until a date choice is always shown under it.
  - **Weight band**: "From (kg)" / "Up to (kg)", editable when changing too, checked when a field is left or
    stepped: only the wrong field turns red and its label names the limit ("From (kg) · at most 1 kg", "Up to (kg)
    · at least 1 kg", "· whole kg"; `Input` takes `invalid`); a clash with another rate is said in words.
  - **"View customer and everyone rates"**: a full-width outlined pill, closed by default, that opens into the same
    box: "In force on 10 Oct 2026" and a table of this GRN's own (or waiting) rate, the customer's rate ("None" when
    there is none) and the rate for everyone, for this weight.
  - **Rent ₹/month, Labour ₹, Tax**: side by side (stacked from font scale 1.3), rent and labour with two decimals,
    no asterisks (every field is required), + and − under each, 8 apart (₹0.25, ₹0.25, 1%; the weights 1 kg; never
    below 0, tax not above 100); the keypad's Next moves through the fields, Done on the last.
  - **Save rate** pinned above the keyboard; on Change it is disabled until something changed; a refused save scrolls
    to the first wrong field. ✕ and Back ask "Discard changes?" when something changed.
  The confirmation and what is saved are unchanged. Toasts now sit above the keyboard (`ToastHost`).
- **Review step: tags wrap (2026-10-17).** `StatusTag` takes `wrap`: the label goes onto a second line instead of
  ending in "…". The Review step's tags use it (RATES: "Customer rate", "No rate", "Removed when you save"…;
  ITEMS: weight, rack, mark, photos, locked; the section heading's red tag). Tags elsewhere stay one line.
- **Review → RATES: Remove asks first (2026-10-17).** "Remove" on a rate this GRN already has (tag "This GRN
  only") now asks "Remove this GRN's own rate?" (the item is then charged at the customer's or default rate; the
  rate goes when the GRN is saved) with Cancel / Remove; before, one tap dropped it with no question. "Undo
  change" on an edit made in the form still acts at once. Remove's TalkBack label now says Remove, not Undo.
  After Remove the row shows the tag "Removed when you save" and an "Undo remove" button that puts the GRN's own
  rate back before the save (kept in the form as `removedGrnRates`; cleared when a GRN is loaded). A rate typed on
  the row after Remove comes first: Undo remove shows again once that change is undone.
- **Cleanup: the edit screen is the invoice pencil's alone (2026-10-16).** `item-rates/edit` opens only with
  `mode=invoice` and a customer (the price pencil of an invoice line); it resolves to Correct rate or Add
  customer rate itself, and any other link (another mode, or no customer) shows "This rate has changed or no
  longer exists." instead of editing something. Its Change rate, Add default rate, Edit new rate, copy bands,
  customer-picker and manager-only branches are gone, and so are the staff branches of the editor (the staff
  sentences of the invoice pencil, the past-day and "rate began today" checks for staff, the "move a new rate
  only after today" check). Removed components: `CustomerPickerSheet` and the cards of `GrnOnlyRatesSection`
  (the helpers `grnOnlyLine`, `grnOnlyFigures`, `groupByGrn` live in `grnOnlyText.ts`); `RateCard` is
  read-only (no action props, no staff notes); `useRateActions` keeps stop, cancel new rate and undo stop.
  Texts removed in English and Gujarati: the Change rate, Add default rate and "Customer rates" header texts,
  the customer picker texts, the staff notes, `edit.err.moveAfterToday`, `customerNeeded`, `forDefault`.
  "Use Change rate to fix it." (two rates cover the same weights) now reads "Change the figures in the box to
  fix it.", and the correction warning no longer points to a Change rate button. App only.

## Unreleased — GRN Overview: the Rates as a table; a tap leads to Item pricing or "Your rate" (2026-10-16)

App only (uses backend migration 88, already deployed; migration 89 for the customer's answer). The Rates
section on the GRN page's Overview tab is now a table in the object-page style (common/DetailTable):
Item | Rent (₹) | Labour (₹) | Tax (%), with the units in the headings and one width per number column,
so the values line up under their headings. The item cell holds only the name (the weight of one bag
only when an item has more than one row). A one-time GRN has no Labour column; at large text labour and
tax move under the item; a note under the rows gives the unit (per bag, per month or once); a lot
without a rate shows "No rate set" and "—".

The table is the GRN's applicable rates. What a tap on a row does (owner, 2026-10-16):
- **Administrator, supervisor:** the item's page in Item pricing, the same as from Settings (the full
  list of the item's rates, with the usual actions), on the GRN's day; Back returns to the GRN. A row
  without a rate opens it too, so a rate can be set.
- **Staff:** nothing; staff get the table only, no link to the price list (Settings → Item pricing is
  unchanged).
- **Customer:** "Your rate" (new route `grn-rate/[grnId]/[itemId]`): only the rate their own lots of that
  item are invoiced at, read from get_grn_item_rates, with the rent and its unit, Weight each (the weight
  of the customer's own bags, never the band of the rate row), Labour and Tax, and the GRN number and day
  above. The source is never named to a customer (no "Item rate", "Customer rate" or "This GRN only", in
  the screen-reader label either), so an item's default rate reads as the customer's own. Lots of
  different bag weights with different rates get a card each; an invoiced GRN shows the invoice's
  figures and says so; a row without a rate is not a link.

On the item page in Item pricing, "For GRNs only" is no longer one dense line per rate: it has a section
header with the number of GRNs and one card per GRN, laid out like the rate card above it: "GRN A0010"
and the customer, the rent with its unit, then Weight each, Labour, Tax and GRN date as rows. A GRN with
several weight bands shows them as a band list in its one card; a one-time GRN has no Labour row.

## Unreleased — GRN details: Rates for every item on the Overview tab (2026-10-16)

Needs backend migration 88 (`get_grn_item_rates`): merge and deploy the backend first. On a server
without it the section stays as before: the "Rates for this GRN only" block when the GRN has such
rates, otherwise nothing.
- The Overview tab has a "Rates" section: one row per item and bag weight with the rate the GRN is
  invoiced at (rent, labour and tax; one-time GRNs show no labour), and a tag for where it comes from:
  This GRN only, Customer rate, Item rate, or On the invoice (with "differs by dispatch" when a lot's
  invoice lines differ). An item with no rate shows "No rate set". Lots with the same item, weight and
  figures share a row. Customers see the rates of their own GRNs. The section is read again when the
  screen regains focus, and shows a short error with Retry when the server cannot be reached.

## Unreleased — Tables: columns that fit their numbers, a card that scrolls into view (2026-10-16)

App only. Fixes from phone runs with stretch data on Dev (30-character names, 59-character marks,
the edge cases the owner set: quantities and totals up to 9,999 bags, amounts up to ₹99,999.00) and
visual reviews of their screenshots. The invoice amount column (84 dp at font scale 1) fits ₹99,999.00
in bold and its Bags column (44 dp) fits 9,999, so a table at the edge keeps its columns at font
scale 1.3 with room for the item names; larger numbers stack as a fallback.
- Every number column on the Dispatch, GRN and invoice pages has one width for the whole table,
  sized to its widest value or total, so numbers line up from row to row and never split
  ("10,82,34" / "8"). When huge numbers would leave the first column under 25 % of the row, the
  middle columns move under the first, as at large text; ordinary data keeps its columns. When a
  stacked table's amount column would still crowd the item or take most of the row (large amounts
  at large text), the amount goes on its own line under the item, so the item keeps whole words.
- Dispatch Items: the GRN/Received column is sized to the GRN/received text, and a long mark is
  cut with "…" at the normal size instead of shrinking until unreadable.
- Invoice Line items: the tax of a dispatch line sits under its period, so the dispatch numbers
  keep their width; the amount column is the same width on every row.
- The card's end scrolls into view (it was cut off on Android): the card is drawn in parts and the
  space round it is padding; rows overlap by a pixel so the card's edge has no seams. Row
  dividers are 1 dp. Numbers keep their units at line breaks, and a line never starts with "·".
  An open row's accent bar is its own view (as a 3 dp border it drew as two thin lines at 420 dpi).
  The details of an open row start in line with the chevron. In light mode the open panel has its
  own fill (#F0F3F6). The chevron sits on the first line at any text size. The GRN page's
  Dispatches column shows from 600 dp. The Invoices tab's note is inside its card.
- Invoice form step 2: a fade at the scroll edge of the dispatch table, the mark chip cut with
  "…" inside its column, a straight accent bar on an open group, chips outlined on the open fill,
  the chevron and Qty on the first line, "Applies to this line" for one line.
- Detail page headers: the figures stay on one line (the invoice page lists them one per row
  when they do not fit side by side), and the subtitles wrap instead of being cut. From font
  scale 1.5 the headers give the table room: the document label and big number are hidden (the
  title bar shows the number; the Dispatch title now reads "Dispatch <number>"), header texts and
  tab labels stop growing at 1.5×, and the GRN page hides its stock bar (its figures stay). The
  doubled bottom inset above the Android navigation bar is gone (iOS keeps its inset). The
  selected tab scrolls into view, so "Invoices" is no longer cut on the GRN page.

## Unreleased — Tables: clear edges in dark mode, a cleaner open row (2026-10-16)

App only. Every table (the Dispatch, GRN and invoice pages' tabs, the invoice form's items table,
and the reports table) takes its colours from a new `table` token group. In dark mode the card has
a 1 dp outline (#4A5868), the heading row is lighter than the rows instead of darker, its text is
the lighter grey (#A9B4BE, 6:1; the label grey was 4.1:1 there), and the row dividers are
stronger. Light mode changes only slightly (a light outline, a slightly darker heading row). An open
row and its details are now one panel on a slightly different fill with a 3 dp accent bar at the
start and an accent chevron; the details use the panel's full width, and a table inside them is a
small outlined card. The invoice form's open group has the same bar and fill.

## Unreleased — Dispatch page Items: GRN and received in one cell, mark under it (2026-10-16)

App only. On the Dispatch page's Items table the source GRN cell reads "GRN/received" (for example
"Z0004/100": the GRN number and the bags received on that lot), with the lot's package mark under
it instead of the GRN date (the GRNs tab keeps the date). The item cell keeps the weight of one bag.
The received quantity no longer needs a row that opens, so the rows do not open. The column heading
is "GRN/Received". The column is as wide as its longest text (GRN/received, mark, footer, heading)
at the current font scale, at most half the row, and each of those stays on one line (shrinking a
little rather than wrapping when it is longer).

## Unreleased — Dispatch, GRN and invoice pages: their lists as tables (2026-10-16)

App only; no backend migration. The Dispatch page reads only the `get_dispatch_details` answer
it already used (its fields were checked against the live function, and
`RpcDispatchItemDetails` now lists them). The GRN page's Invoices tab also reads the invoice
list the account may already read (`get_invoices_list` for staff, `get_customer_invoice_summary`
for a customer account), matched to the GRN by id. Both pages share `common/DetailTable.tsx`
and `common/InvoicesTable.tsx` (style guide §13.7).

### Dispatch page

- **Items**: a table (Item | Source GRN | Bags dispatched) in place of one card per line, one row
  per dispatch line, so two lots of one item stay two rows. The mark and the weight of one bag
  ("PM · 50 kg each") sit under the item, the GRN date under its number. The GRN number opens the
  GRN only when the line has a GRN id. A row expands to the bags received on its lot. The footer
  totals the bags, item lines and source GRNs. A GRN without a date shows "—" (it used to show
  today's date).
- **GRNs**: an expandable table (Source GRN | Item lines | Bags dispatched), grouped by GRN id (it
  was grouped by GRN number; a line without a GRN id is its own row and cannot be opened). A row
  opens to its lines (Item | Mark | Bags dispatched) and a separate "View GRN" button; one GRN
  starts open. Totals in the footer.
- **Invoices**: a count and a table (Invoice | Invoice total, with the date under the number on
  phones and in its own column from 600 dp) in place of the two large tiles. Each invoice once,
  amounts with two decimals; a row opens the invoice page, where PDF and sharing stay. The amounts
  are whole invoice totals (an invoice bills one GRN and can include other dispatches' lines), so
  the column is "Invoice total" and a note says so. If the lines do not name every invoice, the
  table falls back to the invoice numbers with no date, amount or link, and the summary total.
  Empty: "No invoices linked to this dispatch."
- Rows keep the server's order, which is the order of entry (line ids are time-based); GRN groups
  follow their first line. At font scale 1.5 and above the middle columns move under the first,
  and number columns widen with the text, so no quantity is cut. Light and dark themes use tokens
  only.

### GRN page
- **Items**: a table (Item | Received | In stock) in place of one card per lot. The mark and the
  weight of one bag sit under the item, with a Low stock or Fully dispatched tag (the In stock
  column says the rest). A row opens to the bags dispatched, rack and packaging, and "View
  dispatches". Footer: item lines and both totals. At large text Received moves under the item.
- **Dispatches**: one table (Item | Dispatches | Bags dispatched) in place of one card per lot. A
  row opens to its dispatches (Dispatch | Date | Bags), each opening the dispatch; the first lot
  with dispatches starts open, as before. The footer counts each dispatch once even when it took
  several lots.
- **Invoices**: the count and table of the Dispatch page in place of three tiles. The tiles were
  wrong: "Total with tax" read a field the server never sends (always ₹0), and "Amount before
  tax" showed the stored invoice totals, which include tax. Each amount is now labelled "Invoice
  total" (with tax, less any discount). A spinner shows while the rows are read; if they cannot
  be read or do not match every invoice of the GRN, the table falls back to the invoice numbers
  and the summary total.
- `GRNItemCard` and `GRNItemDispatchTable` are removed, with the text keys only they used.
- Items tab: only a Low stock tag shows under an item (a "Fully dispatched" tag was cut to
  "Fully dispatc…" at font scale 1.3, and the In stock column already reads 0).

### Invoice page
- **Items**: one table (Item | Bags | Amount) in place of a large card per GRN lot with a
  sideways-scrolling six-column table inside and a separate summary card. A row shows the lot's
  mark and weight of one bag and its rates ("Rate ₹9.00 · Labour ₹3.00 · Tax 5%"); it opens to the
  dispatch lines (Dispatch | Bags | Amount) with the date, days and months charged under each
  dispatch number and the tax under the amount, and the lot's amount before tax and its tax. One lot
  starts open. Amounts are the server's line totals with tax. The footer adds the rows (items,
  dispatch lines, bags, amount); a note says the invoice total, after its rounding and discount, is
  on the Breakdown tab, and "View GRN" opens the invoice's GRN. Dispatch numbers open the dispatch.
- `InvoiceLineItemGroup` and `InvoiceLineItemCard` are removed, with the text keys only they used.

Gujarati text for the new keys was drafted by Claude and waits for the owner's reading.

## Unreleased — fixes from the outside backend review (2026-10-15)

Works with any backend; backend migration 87 adds the `ALREADY_CONFIRMED` answer that lets the
first fix report an attached photo as attached (older servers answer `NOT_FOUND`: the photo is
then reported as failed but its file is kept).

- **Photo upload rollback**: when the server confirmed a GRN or dispatch photo but the answer never
  reached the phone, the app no longer deletes the stored file. It now reads the cancel answer and
  removes the file only when the server really removed the pending record; a confirmed photo is
  kept, and reported as attached when the server says `ALREADY_CONFIRMED`. One shared helper
  (`src/services/uploadRollback.ts`) for the four upload paths (GRN and dispatch, immediate and
  deferred).
- **GRN edit**: the Leon flag is always sent as true or false, so unticking it on an edit is saved
  (it used to be sent as "no change"). A cleared note or registration is sent as empty text, so it
  is cleared too.
## Unreleased — GRN Review: a cleaner Rates card and "Change the rate?" question (2026-10-15)

App only; no backend migration. Layout and wording only: what is saved does not change.

- **Rates card** (GRN step 3 Review): each row reads like the Items card above it and the Item
  pricing list. The rent is the row's main value on the right ("₹9.00", "Rent per month"); the
  weight is the same "40 kg each" tag as on the Items card, beside the source tag (Item rate,
  Customer rate, This GRN only, Changed · …); band, labour and tax are one line under the name
  ("Weight band 0–100 kg · Labour ₹3.00 · Tax 5%"). A change waiting in the form shows the rent it
  replaces struck through under the new one. "No rate" stands where the rent would be. Change, Add
  rate and Undo change are small buttons with icons at the end of the row. At large text the rent
  drops under the name. The note on an invoiced GRN is an information strip.
- **"Change the rate?"**: in place of one centred block of up to ten lines, the question is in parts:
  the item and band under the title; who pays the new rate, with what that means for other customers
  or for this customer's own rate; the figures as Old / New columns, the ones that change in bold
  with an arrow; the period, with what happens to the old rate before and after it; and which GRNs it
  reaches, as a footnote. The body scrolls when it is long, and the three buttons are stacked
  (Change the rate, Only this GRN, Back) instead of wrapping two and one.

## Unreleased — fixes from the outside frontend review (2026-10-15)

App only; no backend migration. 15 of the review's 19 findings were already fixed on main (it
reviewed an older app). These three were still open:

- **GRN edit**: when the server keeps a changed quantity because that line has been dispatched
  meanwhile (a dispatch made while the edit was open; lines dispatched before are locked in the
  form), Save now shows "GRN saved. Some quantities were not changed…" with one line per item
  ("Item: 3 already dispatched"), not a plain "GRN saved." The app read the result in the wrong place.
  Dispatched lines whose quantity was not changed do not raise the warning. The warning is its own
  dialog, "Some quantities were not changed" with OK, shown before "GRN updated" (or before "Photos
  not uploaded"), so the success dialog no longer hides it (owner decision).
- **Sign out** (without central login): if this phone cannot remove the sign-in from its secure
  storage, it says so ("This phone couldn't remove your sign-in…"), and the next start removes the
  session and stays signed out instead of signing the same person back in. This is the same fix
  central sign-out already had (a sign-out marker, `secure_signed_out`).
- **Pending access request**: an access-request token that is saved after the person has already
  switched to another facility is deleted, and that sign-in is refused, so it is never sent to the
  other facility.

## Unreleased — every item always has a rate: standard rate, Add on Item pricing, rates on the GRN Review step (2026-10-15)

Needs backend migrations 85 (standard rate) and 86 (rates on the GRN sheet, rate start floor). On a
facility still on 85 or older, a GRN saves as before when no rate was touched; a rate set on the
Review step then shows "This cold storage's server needs an update". Owner decisions of 2026-10-15.

- **Standard rate** (Tools and settings → Standard rate; administrators and supervisors): the
  facility's monthly weight bands (0–10, 11–20, 21–30, 31–50 kg to start) with rent, labour and tax
  each. Saving it gives every item that has no rate the bands from its first GRN's day, and the
  toast says how many items got it. Changing it later does not change items that already have a rate.
- **Items → Add item** has a Rate choice: Standard rate (the default, with the bands shown) or Same
  as another item (copies that item's rate in force today). The toast says which rate the item got.
- **Item pricing**: an **Add** button in the list header picks an item and opens its rate with one
  empty band appended; the "N items need a rate" link and the Needs a rate chip are gone (a strip asks
  for the standard rate while any item still has none). In the rate editor "Add weight band" now
  appends after the last band, removing the last band shortens the range (a middle band gives its
  weights to the band before), and "Copy weight bands from another item…" replaces the bands with
  another item's. On the item page each default monthly band is tagged **Standard** or **This item**.
  A "For GRNs only" section lists rates set for single GRNs.
- **GRN → step 3 Review → Rates**: one row per item and weight with the rate the invoice will use
  (Customer rate / Item rate / This GRN only) or **No rate**. Create GRN and Save GRN are blocked
  until every row has a rate ("Add the missing rates before saving."). **Add rate** and **Change**
  open a short pre-filled sheet: Applies to This customer only / Everyone (this weight band) / Only
  this GRN; rent, labour, tax; the band; the start date is the GRN date; an optional last day. A
  change to a rate in force asks first, listing item, band, scope, old → new figures, the period,
  what ends or resumes and which GRNs it reaches, with Change the rate / Only this GRN / Back.
  Everything is saved together with the GRN; discarding the GRN discards it. Staff may set all
  three from the GRN date. A rate for one GRN only is archived once the GRN is invoiced; an
  invoiced GRN's Rates section is read-only. GRN details show "Rates for this GRN only".
- **Rate start date**: the earliest allowed start is the facility's oldest GRN or three years back,
  whichever is earlier; a typed earlier day gets "Choose a start date on or after <date>."
- Fixes from the two Opus reviews of this batch: the Standard rate screen saves from a fresh read,
  item pickers keep the typed search and offer Try again, the rate editor keeps its scroll position
  on errors, and an "Everyone" change on the GRN sheet never hides a customer's own rate.
- New Gujarati strings drafted (પ્રમાણભૂત for Standard, વજન મર્યાદા for weight band) — owner review pending.

## Unreleased — sign-in mobile number is ten digits (2026-10-15)

- The sign-in field keeps at most ten digits: an eleventh typed digit is dropped, and a pasted
  `+91 98765 43210` or `919876543210` loses its country code. Gujarati digits still count as 0-9.
  App only; no backend change.

## Unreleased — GRN for a deactivated business (2026-10-15)

Needs backend migration 83 (same batch as 82): `save_grn` refuses a new GRN for a business that is
deactivated in Customers, answer `This business is deactivated. Activate it in Customers to receive
new goods.` (P0001). A GRN form can already be open when the business is deactivated, so this can
show on GRN → step 3 Review → Create.

- **The refusal is shown in the app's words** in the existing "could not save" alert, in English and
  Gujarati (the server answers with the bare sentence). Only that exact sentence is replaced; any other
  text that merely contains those words is left as before. The form is not reset: the
  user's input stays, and Create works once the business is activated.
- **"Business is not active"** (deleted business, migration 82) is worded the same way, in both
  languages, wherever the app shows a server text (it was shown bare in English and as the generic
  message in Gujarati).
- On a facility before migration 83 nothing changes: the server creates the GRN as before.

### Gujarati, for review

- New Gujarati strings are drafts that await the owner's review: `errors.parsed.businessDeactivated`
  ("આ વેપારી નિષ્ક્રિય છે. નવો માલ લેવા માટે વેપારીઓમાં તેને સક્રિય કરો."),
  `errors.parsed.businessNotActive` ("આ વેપારી સક્રિય નથી, તેથી તેના માટે નવું કંઈ ઉમેરી શકાતું નથી. પહેલા વેપારીઓમાં તેને સક્રિય કરો.").
  "Customers" is written વેપારીઓ, as on the tab.

## Unreleased — open items (2026-10-15)

Needs backend migration 82 (supabase-warehouse-template `fix/open-items-2026-10-15`): it adds
`set_customer_active`, refuses an order only for a deleted business, refuses to delete a business
that has data (a soft delete of a business with data deactivates it instead, answer
`delete_type: 'deactivated'`), makes `restore_customer` re-activate deleted or inactive businesses,
stops staff reports hiding deactivated businesses, and adds `customer.active` to each Orders list
row. Older facilities:

- **The app always asks the server to open an order**; the customer record only chooses the wording
  and the banner.
- **On migration 80 or 81:** the server refuses an order of a deactivated (soft-deleted) business
  with "Business is not active". A customer login is always refused; staff can still open an
  existing OPEN order. The Orders list and Queue show no "Deactivated" tag (no
  `customer.active`).
- **Before migration 80:** the server refuses nothing, so both roles open the order as they always
  did.
- **Deactivate on an older facility** falls back to the old soft delete (`safe_delete_customer`),
  so it is still refused while the business has stock, and it marks the business deleted
  (`deleted_at` set). Its customer logins then cannot open its orders (the server refuses) and
  Create order hides it. Activate falls back to `restore_customer`.
- **Staff refused on such a facility** see "This business is deactivated. Turn it on in Customers
  to take orders." (Customers shows both soft-deleted and deactivated businesses as "Deactivated",
  so there is no separate "deleted" wording). If the record could not be read they get the
  customer sentence.

### Customers and Orders

- **Deactivate only switches a business off; it never deletes it** (owner decision 2026-10-15).
  Customers → Deactivate and Activate call `set_customer_active`; it is allowed even with stock.
  The confirmation stays. A deactivated business is hidden from staff pickers for new GRNs,
  dispatches and orders, but its customer logins still see all past GRNs, dispatches, invoices,
  stock and reports and can order their goods out. A business with any data can never be deleted.
- **A deactivated business can still order its goods out.** Its order opens normally for customer
  logins and staff, the header "+" and Add stay on, and a neutral banner says "Deactivated at the
  cold storage" with "You can still order your goods out." (customer login) or "No new goods are
  taken in. Turn it on in Customers to change that." (staff). This replaces the 2026-10-14 "turned
  off" banner and the disabled "+" and Add; `orders.manage.businessOff` is removed.
- **A deleted business** is still refused by the server: customer logins see "This business is no
  longer active. Ask your cold storage."; staff see "This business is deactivated. Turn it on in
  Customers to take orders." The header "+" is disabled only after such a refusal.
- **Orders → Create order lists a customer's deactivated businesses too**, with a "Deactivated" tag
  (before, a customer with several businesses could not reach one). Only deleted businesses are left
  out; on an older facility a deactivated business counts as deleted, so it stays hidden there.
- **Customers shows "Deactivated"** (was "Inactive") on the row and the customer page.
- **Orders tab and Queue cards of a deactivated business show a small "Deactivated" tag** next to
  the status tag, and the spoken label ends with ", deactivated".

### Tests

- Two timing flakes under full parallel load are fixed: the ItemCatalogBrowser "loads the next
  browse page" test has its own timeout, and the configService public-cache TTL test pins the clock.

### Gujarati, for review

Drafts in the glossary's words (વેપારી = business or customer); the owner has not reviewed them.

- `orders.manage.deactivatedTitle`: કોલ્ડ સ્ટોરેજમાં નિષ્ક્રિય
- `orders.manage.deactivatedCustomer`: તમે હજુ પણ તમારો માલ ઑર્ડર કરીને બહાર લઈ જઈ શકો છો.
- `orders.manage.deactivatedStaff`: નવો માલ લેવાતો નથી. બદલવા માટે વેપારીઓમાં તેને ચાલુ કરો.
- `orders.manage.businessDeactivatedStaff`: આ વેપારી નિષ્ક્રિય છે. ઑર્ડર લેવા માટે વેપારીઓમાં તેને ચાલુ કરો.
- `lists.order.statusDeactivated`: નિષ્ક્રિય
- `lists.order.accessibilityDeactivated`: નિષ્ક્રિય
- `customers.list.statusDeactivated`: નિષ્ક્રિય

## Unreleased — a facility's own code (2026-10-15)

Pairs with backend migration 81 (supabase-warehouse-template `feat/central-single-sign-in`): one
association sign-in opens existing profiles; a facility can ask for its own code too
(`--central-local-code on`, off by default), and then asks at every new sign-in.

- **The code step is the facility's own code, asked each time.** "Enter the code from <facility>"
  with "<facility> asks for its own code each time you sign in" replaces "Confirm your number at
  <facility> once". The My facilities tag "Confirm number" is now "Code needed" and the screen
  title "Facility code". The Gujarati texts are drafts for review.
- **The start-up skip opens a facility that asks for its code.** When it is the only facility that
  can be opened, My facilities no longer waits on the list because its tag is "Code needed".

## Unreleased — backlog fixes (2026-10-14)

Needs backend migration 80 (supabase-warehouse-template `fix/backlog-2026-10-14`) for the
business-access message and the switched-off business rules; on an older facility those screens
behave as before.

### Orders

- **A customer whose businesses were all removed is told so.** Orders tab → Create order → the
  business sheet shows "Your cold storage has removed your businesses. Ask them to add one." instead
  of "No business linked" (backend `get_my_access_status`). Nobody is signed out; an error or an
  older facility keeps the old guidance.
- **A switched-off business.** A customer login gets "This business is no longer active. Ask your
  cold storage." instead of a general alert. Staff, supervisors and admins can still open an
  existing order of such a business to look at it or clear it, with the banner "This business is
  turned off. Turn it on in Customers to take new orders."; the header "+" and Add are disabled.
- **Changing business on an open order screen drops the old order at once.** The spinner shows,
  the Add items picker and history close, and late answers for the old business are ignored. A
  write already started (a pending quantity, an Add items save, a removal) goes to the order it was
  made for, never to the new business's order; an Add items save stops at the next lot.

### GRN and Dispatch

- **Edit GRN → Items: tapping a locked Quantity shows "Quantity locked" on Android too.** The
  non-editable field never received the focus the alert relied on.
- **Print results the printer did not confirm** now say "The printer did not confirm the job. Check
  the printer before printing again." on the GRN list, GRN and Dispatch details and both Review
  steps (as invoices did), also when the facility could not log the job. On the two Review steps
  print failures are dialogs, so they are not lost when the step closes; the step now closes once.
- **Package marks wrap** instead of ending in "…" on the GRN list and in the Dispatch list and
  Recent dispatches item tables.

### Settings and Item pricing

- **Settings → Users → a user → Role:** the sheet fits its four options (Customer was below the fold
  at large text) and scrolls only when they do not fit.
- **Item pricing → a customer rate can leave a gap between weight bands.** Bands after the first have
  an editable "From"; a gap shows "41–60 kg: default rate" (those bags pay the default rate, as the
  facility prices them). A default rate still cannot have a gap. The From fields take part in "go to
  the first error", the keyboard and Next; retyping a gap's own start is not a change.

### Clean-up

- Total weights that no screen shows are no longer computed or typed in the dispatch, order,
  report and dashboard services (each screen showed only the weight of one package already).

### Gujarati, for review

- New: `orders.manage.businessInactive`, `orders.manage.businessOff`, `lists.order.businessesRemoved`,
  `pricing.edit.gapHint`, `pricing.edit.err.fromOverlap`, `pricing.edit.err.gapDefault`,
  `grn.review.printFailedTitle`, `grn.review.printUnconfirmedTitle`, `dispatch.review.printFailedTitle`,
  `dispatch.review.printUnconfirmedTitle`. The four `*.printUnconfirmed` messages reuse the invoice's
  existing Gujarati.

### Not changed

- GRN details → Dispatches at font scale 2.0 (first item under the tab strip, seen once): not
  reproduced on the phone with this build (the first item's header sits 43 px below the tab strip at
  font scale 2.0); a first change that did not alter the layout was reverted, so nothing changes here.

## Unreleased — catalogue availability (2026-10-14)

No backend migration is needed: nothing changes in the facility backend. The tags need central identity service 0.8.0, which publishes `town`, `district`, `online`, `last_seen_at` and members with `origin: null`; against an older central service the catalogue looks as before, sorted by name, with no tags.

### Add facility (central login)

- **Each member's availability.** Every row of the association's catalogue has one tag: Online, Offline or No app server yet, as the association's service last saw the facility (it checks about once a minute). An offline row says when the facility was last reached ("Last seen 5 min ago", "Last seen just now", "Not reached yet") and can still be picked. Online rows come first, then offline ones, then members with no app server, each group by name. A catalogue that reports nothing shows no tags.
- **Members with no app server yet are listed.** They are greyed, end in an information icon, and a tap explains "<name> is not on the app yet" instead of adding or opening anything. A catalogue entry whose address is missing or not valid is still left out.
- **Town and district.** The second line of a row is "Town, District" (the district left out when it is the town), and the search finds a facility by name, town or district: "Search by name, town or district".
- **Pull to refresh** asks the association again without blanking the list; when it fails, the rows stay and one line under the search field says "Couldn't refresh the list." with the reason.
- **"On your list"** is a footnote with a check under the row, no longer a second tag.
- **Fresher list.** The app keeps the catalogue for 60 seconds (was 10 minutes) and asks for it with `Cache-Control: no-cache`, so Android's HTTP cache cannot answer pull to refresh or "Try again" with an old copy.
- Picking a facility stores its town as the place shown on My facilities; "Enter address" is unchanged.

### Gujarati, for review

- New or changed Gujarati strings are drafts that await the owner's review: `central.catalogue.searchPlaceholder`, `central.catalogue.noMatchMessage`, `central.catalogue.refreshFailed`, `central.catalogue.status.online`, `central.catalogue.status.offline`, `central.catalogue.status.noServer`, `central.catalogue.lastSeen`, `central.catalogue.lastSeenJustNow`, `central.catalogue.neverSeen`, `central.catalogue.noServerTitle`, `central.catalogue.noServerMessage`, `central.catalogue.noServerHint`. The glossary has a new Draft row: જિલ્લો for "District".
- `central.catalogue.cellLabel` is deleted in both languages: a row is now read out as its visible lines joined by commas.

## Unreleased — phone review fixes (2026-10-14)

No backend migration is needed. The PDFs a facility's server makes are not changed by this app change.

### Orders

- **A customer account with several businesses chooses one on Create order (PW-01).** Create order on the Orders tab opens a bottom sheet, "Choose a business", that lists the account's own businesses by name, each with its city; picking one opens that business's order. It no longer matters whether an order already exists. An account with exactly one business still goes straight to its order, and admin, supervisor and staff keep the customer search sheet. The businesses are asked of the facility each time the sheet opens, without the deactivated or deleted ones, so an account with none is told "No business linked" there; a failed read says "Couldn't load your businesses" and offers "Try again". The two four-second messages that used to answer the button are gone.
- **The Add items picker keeps its selections (OI-01).** The picker takes the order's saved lines once, when it opens. Coming back from the background, a refresh, a live update or a line another user adds no longer changes what was chosen, and a renewed sign-in token or a profile read no longer puts the order screen back to its loading spinner, which used to take the open picker and its selections with it. Selections are kept in memory only; nothing is stored on the phone.
- **Closing the picker with unsaved selections asks first.** Cancel, the Back key, a tap outside and a swipe down show "Discard selections?" with "Keep editing" and "Discard selections" when something was chosen and not added, and close at once when nothing was. After a swipe down, "Keep editing" brings the sheet back with what was chosen, also when the sheet was flung down and Back, Cancel or a tap outside asked the question before it was gone.
- **Add waits for the server and shows the reason on a lot that failed.** The lots are sent one after another and the picker stays open with "Saving 1 of 3…"; meanwhile Cancel, the quantity buttons and every way of closing do nothing. When every lot was saved the picker closes. Otherwise the saved lots are done and the lots that were not saved stay selected, listed first under a summary line, each with its reason: "Only 5 bags in stock.", "This lot is already in the order.", "5 bags already dispatched. Choose that many or more.", "This order is closed. Go back and open it again." or "Not saved. Check your connection and try again." No database text is shown. The two general alerts after a failed Add are gone.
- **Add stops at the first call the server does not answer.** A lot the server refuses is an answer, and the next lot is still sent. A call that timed out, could not be sent, could not renew the session for want of a connection, or failed inside the app ends the save: that lot and the lots not sent are marked "Not saved. Check your connection and try again." and stay selected. While the phone reports no network at all (network type "none"), nothing is sent; "connected, but no internet" does not count, because a facility's own server can still answer on its local network, and neither does a reading the phone cannot make ("unknown"): the save is tried. On a connection that stopped answering the picker therefore waits for one write at most (a write is given up after 60 seconds), whatever the number of lots.
- **The order is read again after any call, saved or not.** A write that timed out may still have been applied by the server; the next Add then finds the lot in the order with that quantity, sends nothing and closes the picker, where it would otherwise answer "This lot is already in the order." every time. The same read finds a line someone else removed, so the next Add adds that lot again and does not fail on the line that is gone. When the server answered every call the picker waits for this read. After a save that ended for want of a connection the read is started and not waited for, so the picker is not held for it as well.
- **Add sends only what was changed.** A saved line the user did not touch is never sent and never removed, so a line another user added while the picker was open stays on the order.
- **Add never overwrites a line someone else changed while the picker was open.** Each change carries the quantity the picker believed was saved. When the order now holds another quantity for that lot, nothing is sent for it and the lot says "Changed by someone else: now 6 bags in the order. Tap Add again to make it 1 bag." ("… Tap Add again to remove it." when it was being taken off; "Removed by someone else. Tap Add again to add 1 bag." when the line is gone). The picker then takes the order's quantity as saved, so a second Add applies the user's number knowingly. Before, staff adding a lot at 6 bags while a customer's picker was open and the customer tapping +1 turned the line into 1 bag without a word.
- **Only open lines count.** A fully dispatched line with the same quantity no longer makes Add report a lot saved without sending anything.
- **The number on the Add button counts unsaved changes.** An order with 20 saved lots opens its picker with "Add", not "Add (20)"; choosing one more lot gives "Add (1)".

### GRN

- **The Items step asks before an item that was not checkmarked is left (UX-01),** on every way out: the footer's Next and Back, both step circles, the phone's Back key (new GRN and edit) and opening another saved item. A new item is asked about with "Save this item?", a correction of a saved item with "Save changes to this item?", which names the item ("Your changes to item 5 (Potato) haven't been saved yet."); the buttons are Keep editing, Discard item and Save item for a new item, and Keep editing, Discard changes and Save changes for a correction. Before, Next with a correction in the form asked nothing and Review showed the old values. A new item that is only partly filled is asked about too. A saved item that was opened and not changed is not asked about. Save is the checkmark's own action: an item that cannot be saved stays in the form as typed, with its errors shown, and after OK the sideways row is brought to the first field with an error, also when that is Weight, Rack or Mark, which are out of view beside Item and Quantity.
- **Opening another saved item from the saved-items sheet asks only once the sheet is gone.** The sheet closes first, and the question about the item in the form follows (on iOS when the sheet reports it was dismissed, on Android when it is hidden). On iOS the question was raised while the sheet was still closing, which iOS refuses to show; every way out of the step then stopped working. With nothing unsaved the item opens at once, as before. Not checked on an iPhone.
- **A photo still being prepared when its item is discarded is let go quietly.** It no longer shows "photo couldn't be added" later (possibly on Review) when preparing it fails, and the prepared copy is released when it succeeds instead of waiting for the form reset or the 7-day clean-up.
- **A GRN step cannot be swiped away from the left edge (iOS).** The new-GRN and edit-GRN wizards switch the edge swipe off for all their steps, as the two Dispatch wizards do; the swipe took the Items step away without the question. Not checked on an iPhone.
- **Discard really discards.** "Discard item" used to store the item it had just discarded. Now a discarded new item is gone, and "Discard changes" leaves the saved item as it was, its photos included: a photo added to the correction is taken off again and a photo removed from it is put back. A photo that finished being prepared while the item was open again is kept as it is stored now, not put back as it was while being prepared, and a photo that could not be prepared does not come back.
- **The item name and quantity show in the strip above the entry row (UX-04).** The row of fields still scrolls sideways and the save button is still a bare checkmark. The fixed strip above it now reads "Editing item" or "New item" with the "10 saved" link at the end of that line, then "Item 5 · Potato" ("Item 5" until an item is chosen; a long name wraps to three lines), then the quantity with its packaging, "99 Bag", following the Quantity field as it is typed. A screen reader hears "Editing item 5, Potato, quantity 99, Bag, View 10 saved items".

### Dispatch

- **The Review step circle saves like Next (UX-01).** On the Items step the circle used to open Review directly, which showed a corrected item with its old value. It now does what the footer's Next does: an item in the form, new or a correction, is saved first. With no item at all it says "Add an item first". Dispatch still asks nothing before it saves.
- **The Details circle, a swipe right and the Back key ask before going back.** They show "Go back to details?" as the footer's Back does, when there are saved items or a valid item in the form. They used to go back at once.
- **Next stops on an invalid correction.** A correction that cannot be saved (no bags, or more than the lot holds) stays on the Items step with "Check the item" and its field marked; it used to go on to Review with the old value. Above the lot's limit the field shows the one message that names the limit, and text that is not a whole number ("12.5") keeps its own reason, "Quantity must be a whole number".
- **A correction can be given up in a new dispatch too.** The strip above the form that reads "Editing item" with the item and its GRN, and holds the "Stop editing this item" control, was drawn in an edited dispatch only. It now shows whenever a saved item is being corrected, so a correction that Next refuses always has a way out. The control asks "Discard changes to this item?" (Keep editing, Discard changes) when the bags were changed, then puts a new item into the form; the saved item stays as it was saved.

### Weights

- **A weight is the weight of one package and reads "50 kg each" on every screen (UX-06).** A lot stores one weight, that of one bag, box or crate, and "50 kg" beside a quantity read like a total. It now says "each" wherever it is shown or read out: the GRN saved-items sheet, Review and details; the Dispatch Items step, lot picker, saved-items sheet, Review ("Weight 50 kg each", was "Unit weight") and details tabs; the order item card, the Add items picker and the order's change history; the invoice items table and invoice details; the stock summary and item stock summary reports. One helper, `formatWeightEach`, writes it in both languages (Gujarati "દરેક ૫૦ કિલો").
- **The GRN entry field is "Weight each",** read out as "Weight each, in kilograms", and it is wider (152, was 117) so the label stays on one line at large text. The GRN list's weight filter is "Weight each" too. The narrow weight column of the GRN list, the dispatch card and the recent dispatched order card is headed "Kg each" (Gujarati "દરેકના kg") over the plain number, with a dash for a lot without a weight. On the Dispatch list's expanded table the item name may take two lines beside that column, as on the GRN list, and the GRN cell keeps at least 8 dp of space from the weight number (a long "RV15001/100" used to run into it). On GRN details → Dispatches the mark and the weight wrap onto a second line instead of being cut at large text.
- **An invoice group whose lots weigh differently shows every weight.** The invoice form groups lines by item and mark, not by lot, so one group can hold a 25 kg lot and a 50 kg lot. Its header has one "kg each" tag for each distinct weight, lightest first ("25 kg each", "50 kg each"), and reads them out in that order; weights that are written the same are one tag, and a lot without a weight adds none. The pencil still opens the price of the first line's weight.
- **Total weights are no longer shown.** Removed: the "Total weight" badge of the GRN saved-items sheet and the total under the stock tag of a GRN list card; the "Weight" badge of the Dispatch saved-items sheet, "Total weight" in Dispatch Review (details card, summary and each opened item) and the total under the bags on a dispatch card; the weight of each dispatch and of each line in the Dispatch activity report, with its Weight sort (a Weight sort a phone still remembers opens on date, newest first); and the "Total weight" tile of the Operations dashboard, which leaves three tiles under "Right now".
- **A lot without a weight shows none.** No weight tag, row or spoken part is drawn for a weight that is missing, is not a finite number, or rounds to zero; several Dispatch screens used to print "0 kg". On the Dispatch saved-items sheet a lot with no mark, no rack and no weight has no details row and no gap under its header.
- No price changes: the weight of one package still picks the price band of an invoice line (a group on the invoice form now carries `weights_each`, the distinct weights of its lines; the field it replaces, `total_weight`, held the weight of one package and never a total).

### Gujarati, for review

- New or changed Gujarati strings await the owner's review: `common.weightEach`, `lists.order.chooseBusiness`, `lists.order.chooseBusinessHint`, `lists.order.businessesFailed`, `lists.order.noBusinessTitle`, `lists.order.noBusinessMessage`, `orders.catalog.discardTitle`, `orders.catalog.discardMessage`, `orders.catalog.discardSelections`, `orders.catalog.savingProgress`, `orders.catalog.notSavedSummary`, `orders.catalog.reasonStock`, `orders.catalog.reasonAlreadyInOrder`, `orders.catalog.reasonBelowDispatched`, `orders.catalog.reasonOrderClosed`, `orders.catalog.reasonNotSaved`, `orders.catalog.reasonChangedMeanwhile`, `orders.catalog.reasonChangedMeanwhileRemove`, `orders.catalog.reasonRemovedMeanwhile` (its "આ જથ્થો" is the owner's wording), `grn.item.itemNumberWithName`, `grn.item.quantityWithPackaging`, `grn.item.a11yViewSaved`, `grn.item.weightInputLabel` (changed), `grn.itemsStep.saveChangesTitle`, `grn.itemsStep.saveChangesMessage`, `grn.itemsStep.discardChanges`, `grn.itemsStep.saveChanges`, `dispatch.listRow.noWeight`, `dispatch.listRow.noWeightRack`, `invoice.table.groupA11yNoWeight`, and the word `each` ("દરેક {w}") in `src/i18n/locales/common.ts`. The glossary has two new Draft rows: દરેક for "each" and દરેકનું વજન for "Weight each". `orders.catalog.notSavedSummary` has a singular form for one lot, "૧ જથ્થો સચવાયો નથી. તેના પર કારણ જુઓ."
- `lists.card.colKgEach`, the heading of the narrow weight column, is "દરેકના kg": the owner's choice of 2026-10-14, not a draft. The first draft, "દરેક kg", could be read as "per kg"; the owner's first choice, "નંગ દીઠ kg", wrapped onto two lines in the narrow column. The glossary has a row for it.
- Text keys nothing reads any more are deleted in both languages: `grn.review.weightEach`, `grn.item.totalWeightLabel`, `grn.itemsStep.fillRequired`, `grn.itemsStep.fixHighlightedAdding`, `reports.stockSummary.weightEach`, `reports.operations.totalWeight`, `reports.operations.kg`, `dispatch.review.totalWeight`, `dispatch.review.unitWeight`, `lists.card.colKg`, `lists.order.selectExisting`, `lists.order.noAssignedCustomer`, `orders.manage.couldNotUpdateTitle`, `orders.manage.someNotUpdatedTitle`, `orders.manage.someNotUpdatedMessage`.

## Unreleased — Settings, Item pricing and master-data screens (2026-10-14 review)

Requires backend migrations 76–78 (supabase-warehouse-template PR #101); merge and deploy the backend first.

### Settings, Profile, Help and legal pages

- Change warehouse server shows the server in use, has a Back control, no example address and one language control. Sign out is an ordinary action; the only administrator is told before the delete-account steps.
- Profile shows each fact once; Change name has Back, a bottom Save, a discard question and a "Name saved." message. The version footer reads "Version x (build y)"; Help shows the version once and has clearer administrator text. Row subtitles are clearer and the colours row is "App colours".
- Terms and Privacy name the connected cold storage and no longer carry template text or features the app does not have.
- Every form that holds unsaved work asks "Discard changes?" before it is left (Back, the Android Back key and the swipe), and saves show a short message at the bottom.

### Customers

- A customer page and a one-page Add/Edit form replace the 3-step wizard. The list has search, a count line, an A-Z rail that reaches every name (digits, accents, Gujarati), an honest refresh failure message and a clearer deactivate question. Adding a customer who already exists warns first.
- Access requests (was: approvals) lets an administrator approve a person as customer, staff or supervisor, and pick the customers they can see by search.

### Items and Users

- Items: search, delete questions that say the item's rates go too and name what blocks the delete (GRN lines, order lines), a bottom Add/Save bar, packaging suggestions and Delete in Edit item.
- Users: search, a clear question when a role changes ("Make <name> a supervisor?"), a message after changes, section headers, plain role descriptions and the user count as "users". Edit user draws its own header.

### Sensors

- The history chart fits its card, with whole date labels, one set of figures and stacked readings at large text sizes. One period shows no chip row.

### Item pricing

- The list shows one row per item with its rate today, a search box, and filters Customer, Type and "Needs a rate". "Change date" shows the rates for lots received on another day. Administrators and supervisors get "All rate changes".
- The item page shows the default rate, the rate that starts next, customer rates (each with its own page), old rates and a short "How an invoice picks a rate". Actions: Change rate, Correct this rate, Stop this rate, Add one-time rate, Add customer rate, Edit or Cancel a new rate, Undo stop.
- One editor for every change: start day chips (Today, 1 Nov 2026, 1 Apr 2027, Other date), weight bands in whole kg that follow on from 0, rent, labour and tax per band, a summary of what changes, and a question before a planned rate is replaced. Rates start today or later; administrators and supervisors can correct a rate in force or start one in the past. Typing in a rate field replaces the old value without tapping the clear button first.
- Stop this rate: choose the last day (today, a chip or another date); a planned later rate is asked about first.
- Changes per item: one card per save, with only the values that changed and money shown with two decimals.
- The pencil on an invoice line opens the same editor, and the rate saved there comes back to the invoice.
- Rates stay on screen from the last load while they refresh and are forgotten at sign-out.

### Photos and the Add items picker

- GRN item photos: the file the picker or camera wrote into the cache is deleted once the prepared copy has taken its place, when the photo is refused or removed, and with the form; a photo is recorded under the item that is in the form when it comes back. A shot that finishes after the camera was closed is deleted.
- The Add items picker asks "No items selected" when every saved lot was deselected, instead of removing every line of the order; an older order read that answers last no longer replaces newer lines.

### Gujarati, for review

- New or changed Gujarati strings await the owner's review; see `review-2026-10-14-settings/fixes/gujarati-strings.md` (316 strings, about 200 of them Item pricing).

## Unreleased — live sensors (2026-10-13)

Needs backend migration 74 (`sensor_latest`, `get_sensor_device`, the new `get_sensor_polling_data`): merge and deploy the backend first.

### Facility capabilities

- The app now reads a facility's `capabilities` from its public config (get-public-config) at every server verification and when a facility is opened, keeps them per server, and uses the demo set (printing and sensors off, live order updates on) until they are known.
- Sensors (the Sensors screen, sensor details and the Settings row) are offered only where the facility's config turns `sensors` on, still to admin, supervisor and staff only; elsewhere the Settings row is hidden and a link to a sensors screen goes home. The row's subtitle now reads 'Live readings and history'.

### Realtime

- Realtime live updates are now table-agnostic: `subscribeToTableChanges` and `useLiveUpdates` carry the existing orders rules, and orders keep the same behaviour (channel `warehouse-orders`, 150 ms coalescing, no refetch on the first join, catch-up on refocus and reconnect).
- Sensor screens follow `public.sensor_latest` live (channel `warehouse-sensors`) through `useSensorLiveUpdates`. A change marks only the sensor list and detail queries out of date, not a sensor's history; it needs backend migration 74, which publishes `sensor_latest`.

### Sensors

- The Sensors screen is now the live list for facilities with sensors: Sensors / Online / No recent data / Battery low figures, a Needs attention strip that names each sensor with a link to it, one row per sensor, with the reports' loading, error, saved-copy and pull-to-refresh behaviour.
- The sensors list and the sensor detail no longer poll every 10 seconds. A Realtime change to `sensor_latest` asks for the latest values again, and a once-a-minute tick moves 'No recent data' and 'Updated N min ago' without a request. "No recent data" is measured from when the sensor was last heard from (`last_seen_at`, which a heartbeat without new values refreshes; else `measured_at`), the server's own rule.
- The sensor detail reads the sensor with `get_sensor_device` and draws the sensor's temperature limits (`alert_config.temperature_max/min`, when a facility sets them) on the chart. The backend passes `alert_config` through as stored; a config without those keys (legacy rows carry only on/off flags) draws no lines. Needs backend migration 74: merge and deploy the backend first.

### Gujarati, for review

- New or changed Gujarati strings await the owner's review: `settings.features.sensorsSubtitle`, `sensors.list.offlineCount`, `sensors.list.alertsTitle`, `sensors.list.alertOpenHint`, `sensors.detail.thresholdMax`, `sensors.detail.thresholdMin`.

## Unreleased — Settings and Reports UX review fixes (2026-10-13)

Backend PR #96 (report PDF filters) merges first; the app falls back with consent on an older server.

### Settings

- **One set of account actions in Settings and Profile (SR-01).** With central login, "Leave this facility" and "Sign out of this phone" say what each ends; Profile no longer promises a phone sign-out that keeps the association sign-in.
- **Edit profile names the real role (SR-07)** (Staff, Admin, Customer) instead of "User".
- **A failed customer-access lookup says so and offers Retry (SR-08),** keeping the typed name; it is no longer shown as "no access".
- **Deleting a facility account names the facility (SR-09)** and says that the association sign-in stays.
- **Settings and Profile show the real app version and build (SR-12),** with "Share these details" for support.
- **The deletion warning no longer promises to erase preferences the phone keeps (SR-13);** an empty confirmation field never matches.
- **The deletion confirmation keeps its buttons above the keyboard (SR-15).**
- **Settings is grouped as Warehouse tools, Preferences, Account, Help and about (SR-O02).**
- **The Settings button is a gear icon (SR-O03)** in the tab headers.
- **Preferences are compact rows that open a sheet (SR-O04);** the language sheet reopens after the language change rebuilds the screen.
- **The language row says it belongs to this phone (SR-O05);** the phone's choice is not uploaded at sign-in, a change made while signed in is uploaded once.
- **Self-edit is "Change name" (SR-O06),** with the account details collapsed and the customer access in plain words.
- **A Help screen (SR-O07):** who to ask, roles, what to do on a new phone or number, and the app details.

### Reports

- **Item stock figures keep their meaning under a search for every sort (SR-02):** "All items" and "All stock" come from the whole list, and the time shown is that of the figures.
- **Sharing a PDF never silently widens the report (SR-03).** The filters and search are sent to the server; when the PDF cannot apply them (an older server, a search it does not take) the app asks before sharing the full report, and a cut-short PDF is said so.
- **Stock aging counts lots as lots (SR-04):** "Stock lots" and "Lots over 364 days", with a footnote that items are counted by name.
- **The item stock drill-down shows more than 100 GRN lines (SR-05)** with "Show more GRN lines".
- **A search stays with the customer it was typed for (SR-06);** opening a customer clears only the search, a card's "View …" clears the search and the choices.
- **Coming back to a report after 30 seconds or more refreshes it (SR-10),** reports are refreshed after GRN, dispatch and invoice changes, and a kept copy says "Saved copy, refreshing…".
- **The stock trend no longer shows future months or calls the current month a month-end (SR-11);** the current month is "as of" today.
- **Customer activity and Operations separate period totals from current stock and latest activity (SR-14),** under "In <period>", "Right now" and "Latest … (any date)".
- **Every period report has Today, Yesterday and Last 7 days (SR-O01):** customer activity, GRN activity, dispatch activity, invoice history and Operations.
- **Customer cards sorted by invoiced amount show that amount (SR-O08).**
- **The Reports tab names each report by what it shows (SR-O09):** stock by customer, stock by item, "View stock age".
- **Long customer names and chart labels fit (SR-O10):** cards stack under large text or long names; charts leave headroom.
- **Reports show the facility name in their headers (SR-O11),** and so does the Reports tab.

### Follow-ups

- **The print range dialog keeps Print above the keyboard (SR-15 follow-up):** the two number fields scroll and the buttons stay below them, as in the deletion confirmation.
- **Operations no longer says "in this period" when the latest activity is empty (SR-14 follow-up):** that list is of any date, so it now reads "No GRNs or dispatches yet. The latest ones appear here."
- **The version footer shows the version and build of the installed app (SR-12 follow-up),** read with the new dependency `expo-application` (~57.0.3), not the embedded app.json number an EAS build with remote versions may leave at 1; Expo Go and missing values fall back to the embedded config. The Play install-referrer permission its Android library asks for (`com.google.android.finsky.permission.BIND_GET_INSTALL_REFERRER_SERVICE`) is removed from the manifest by a config plugin in `app.config.js`.
- **Stacked customer cards no longer leave a wide gap above the PDF button (SR-O10 follow-up):** the icon sits a small gap under the facts; its touch area is still full size, below the row.

## Unreleased — performance review fixes (2026-10-13)

No backend change.

### Performance

- **Fewer reads of the saved sign-in (DATA-01).** Each request reads the stored session once instead of twice, and requests made at the same moment share one read: 20 at once now cost 4 reads instead of 160.
- **Scrolling a GRN list of several customers no longer downloads earlier pages again (DATA-02).** Ten pages now take 10 requests and 800 rows instead of 84 requests and 7,600 rows. Sorted by date, oldest first, the rows keep the order shown before, rows without a date included.
- **Photos upload four at a time (MEDIA-2).** Saving a GRN or dispatch with many photos no longer starts every upload at once or holds every photo in memory together.
- **Lists load once (R1).** Opening the Orders, Order queue, Invoices or Dispatches list, or changing a filter on it, loads it once instead of twice; coming back to a list after a change made elsewhere loads it once more.
- **Signing in opens the tabs without restoring the session again (R2).**
- **Sensor screens stop asking for readings while hidden (R3),** and one request at a time runs while they are shown.
- **Changing the sensor history period sends one request (DATA-03),** and only the history area shows that it is loading.
- **Print job status is polled less often (DATA-04):** about half as many requests while a job runs, and only a few a minute while nothing is printing; nothing after the sheet is closed.
- **Order lists listen for live changes only while shown (R4),** and joining live updates no longer reloads a list that has just loaded. The order editor and the Orders and Order queue lists still load once when the app comes back to the foreground or the phone comes back online while they are shown.
- **The dispatch list kept for offline use stays small (DATA-05):** older pages and filters are dropped instead of filling the phone's storage.
- **A customer's history is forgotten at sign-out (DATA-06),** and only the last few customers opened are kept in memory.
- **Long invoice pricing, GRN review and dispatch review forms draw only the rows on screen (UI-1);** typing a rate redraws only its own group.
- **The order editor redraws only the lines that changed (R6)** when the order is refreshed.
- **Opened groups in the stock summary and stock aging reports scroll smoothly (UI-2),** even with hundreds of lots under one item.
- **Changing rates on a long invoice stays quick (F1);** grouping 1,000 dispatches no longer takes half a million comparisons.
- **A camera photo is encoded once instead of twice (MEDIA-1).**
- **Photos taken or prepared by the app are deleted from the phone once nothing needs them (MEDIA-3):** when removed from a form, when a form is reset or discarded, after a confirmed upload, at sign-out, and at start-up for files older than seven days. A photo kept for a retry stays until it is uploaded, also when the upload could not start, and goes when it is given up with "Continue without photos" on a GRN or at sign-out.
- **"Next" on the GRN items step with nothing changed does no work (FORM-1),** even on a GRN with hundreds of lines.
- **A shared PDF larger than the limit is stopped while it downloads (F5),** instead of after all of it has been downloaded into memory.
- **The sensor countdown no longer redraws every sensor row each second (R5).**

## Unreleased — backlog fixes outside central login (2026-10-13)

No backend change.

- **A link with a query is opened once (backlog A26).** A link into the running app that
  carries a query (for example `warehousemanager://reports/stock-aging?customerId=…`) was
  handled twice: expo-router opened the route, then `useColdStartDeepLink` compared the shown
  path (which has no query) with the link including its query, found them different and
  replaced the screen, which mounted and fetched again. The same happened to a link that
  started the app, once the sign-in was restored. Both comparisons now use the link's path
  alone. A link to another path is still opened.
- **`npm run typecheck:tests` reports no errors (backlog A6).** The 50 type errors left in 22
  test files of the reports work and of shared code are typed away: casts of the mocked
  component tags (as `OperatorServerSelectionKeyboard.test.tsx` does), `jest.mocked(...)` for
  mocked functions, typed fake answers and props the components no longer take. No assertion
  changed, no test removed or skipped, and each of the 22 files runs the same 380 tests as
  before.

## Unreleased — reports (2026-10-12)

No backend change is needed for the entries below unless an entry says so
(item stock summary, report PDFs and their payment filter, dispatch weights).

- **Reports tab: pinned, recent and categories.** The tab now shows the reports
  you pinned (in the order you pinned them), up to three you opened last, then
  every report you may open under Stock, Movement, Financial and Operations. A
  star at the end of each row pins or unpins the report (filled when pinned;
  the screen reader says "Pin … to the top" / "Unpin …" and whether it is
  selected). Pins and recent reports are kept per facility and account. A
  pinned or recent report that the account's role may not open, such as the
  operations dashboard for staff and customer accounts, is never shown.
- **Stock age bars (stock aging, customer activity).** Both reports draw the
  stock-age buckets with one shared component, `AgingBucketBar`. Each bar shows
  its bucket's share of all stock, so the four bars add up to 100%, instead of
  its share of the largest bucket. The share is worked out from quantities on
  both screens: the stock aging report used to show the backend's share of
  stock entries, so its percentages change. Every quantity shows its unit, a
  screen reader reads the group as one summary with a sentence per bucket, and
  a customer with no stock sees "No stock yet". The "Over 1 year" KPI is
  unchanged for now: its backend count uses more than 365 days while the last
  bucket is over 364 days; the stock aging rebuild aligns it.
- **Stock reports share one item card.** The stock summary and the item stock
  summary draw their items with `StockItemCard` instead of two copies. GRN
  numbers are shown in full and wrap instead of being cut off. Opening an item
  animates for 200 ms instead of 300 ms, and not at all with Reduce Motion on.
  The item header tells screen readers whether it is open; a GRN row that opens
  the GRN reads as one button with the hint "Opens the GRN", and a row that
  cannot open has no chevron. In the item stock summary the item's packaging
  and GRN count share one line, and "Low stock" is the only tag.

Fixes on the report screens:

- **Invoice history** now shows its figures (invoices and amount for all
  customers; invoices, paid and pending for one customer). They were worked
  out but only ever drawn as a loading placeholder.
- **Invoice history, one customer: the Monthly breakdown now adds up.** The old
  table mixed the invoice totals (right) with paid and pending sums that
  counted labour and tax twice, so the columns did not add up (for example
  Amount 699 against Pending 818 with Paid 0). The table is now built in the
  app from the period's invoices, using each invoice's total, with the columns
  Month, Invoices, Amount, Paid and Pending. Paid plus Pending is the Amount
  when every invoice is paid or pending; an invoice with any other status
  counts in Invoices and Amount only. The table covers every invoice of the
  period: the search and the Paid or Pending choice do not narrow it. No
  backend change.
- **Report days follow India's calendar (Invoice history, GRN activity).** The
  months in the Monthly breakdown, and the date headings in the invoice history
  and GRN activity reports, now use the calendar day in India. An invoice or a
  GRN made between midnight and 5:30 am India time sits under its own day and
  month, whatever the phone's time zone. GRN activity also drew one heading per
  moment when two GRNs of a day had different times; it now draws one heading
  per day.
- **Stock summary**: a customer with nothing in stock can see their
  out-of-stock items. The "no stock" message used to replace the whole screen.
- **Item stock summary**: a search typed while a load was in flight is no
  longer dropped, and an older answer can no longer replace a newer one. A
  GRN list that failed to load says so and offers "Try again"; it used to read
  "No GRNs with this item in stock".
- **Dispatch activity** asks the server once on opening, not twice, and no
  longer asks for every customer when it was opened for one.
- Dispatch activity, GRN activity and Invoice history show a failure the same
  way (error tone, one "Try again" that shows the loading state), and their
  "no customers match" state offers "Clear search".
- Three texts that were always English follow the app's language.
- The eight reports are listed in one table
  (`src/features/reports/reportRegistry.ts`) that the Reports tab and the
  route declarations both read; all eight routes are now declared.

**GRN activity report** is the first report on the shared report layout
(`ReportScaffold`). Its period is a chip in the filter bar next to a sort, and
both are remembered after the app is closed; a search finds customers, or GRNs
by number, sender, vehicle, invoice or item, with the match in bold, and one
customer's GRNs can be narrowed to invoiced or not. A line under the figures
gives the dates, how many rows are shown of how many and when they were read;
a failed refresh keeps the rows and says they are not current. A customer
opens on a page of its own, so the phone's back button returns to the list,
and the customer opened last is offered above the list. Date headings appear
only while GRNs are sorted by date.

The other report screens on the shared layer, and the work they build on:

- **Stock summary on the shared report layout.** The stock summary now has the
  same layout as GRN activity: search and sort (stock, items, GRNs, name for
  customers; stock, name for items), "Clear all" that keeps the sort, the sort
  remembered per facility and account, the last-opened customer shown above
  the list, and pull to refresh that keeps the old figures with a "Couldn't
  update" note. A customer's items can be searched by item name or GRN number;
  a closed item names the GRN it matched. The out-of-stock section (last 360
  days) still shows when nothing is in stock. Sharing a stock PDF keeps each
  customer's button busy on its own, says so in an alert when the PDF can't be
  made or shared, and keeps letters of any script in the file name. The
  per-row share button is its own target for screen readers. No backend
  change.
- **Stock aging.** Rebuilt on the shared report layer. Customers can be
  searched by name and sorted by average age, stock or name; the sort is
  remembered, and the last opened customer is offered. One customer's items
  can be searched by item or GRN number, sorted by age, stock or item, and
  filtered by age bucket. Each GRN line now opens on its own (two lines of one
  GRN used to open together). The item tag reads "Oldest N days" and the
  customer tag "Average: \<bucket\>". Details stack at large text. **KPI
  change:** the oldest-stock figure is now `by_bucket['364+'].item_count`,
  labelled "Over 364 days", so it matches the bar; it used to be the RPC's
  `items_over_365_days`, which counts from 365 days. No backend change.
- **Customer activity.** Rebuilt on the shared report layer, with the period
  chip, a customer search, and sorts by last active, stock, invoiced amount or
  name. The customer dashboard keeps the stock trend: full-screen chart or
  table, chart/table switch now full touch targets, y-axis numbers formatted
  with a unit, and an empty state. Quick-access cards open their report for
  the customer and are counted from the period totals. GRN, dispatch and
  invoice preview rows open the document. No backend change.
- **Item stock summary.** Now on the shared report layer. The server searches,
  sorts (item name, stock, received quantity, GRN count) and pages it, and the
  Stock figure is the server's total for the whole filtered list. **Needs
  backend migration 52** (`get_item_wise_stock_list` with
  `p_sort_by`/`p_sort_order` and `data.summary`); deploy the backend first.
  Against an older backend the app asks once more without the sort and stops
  asking for that facility; it then sorts only the items already loaded and
  shows "—" for Stock until every item is loaded. "Showing N of M", a
  load-more footer with "Try again", and the GRNs read when a card opens all
  work as before.
- **Operations dashboard.** Now on the shared report layer, with the period
  chip the other rebuilt reports use instead of its own period selector. Recent
  activity rows no longer look tappable (they carry no document id), and their
  reference reads the same on screen and to a screen reader. Still for
  administrators and supervisors only; a refusal from the server shows its
  reason. No backend change.
- **Dispatch activity** is built on the shared report layer: the period, search
  and sort are in the filter bar, and the period and sort are remembered; a
  warehouse role opens a customer as its own page, and the customer opened last
  is one tap away; customers sort by bags, dispatches or name; a customer's
  dispatches search by number, supervisor and item names (a closed card names
  the item it matched) and sort by date, number and bags, and by weight when
  the server sends weights (backend migration 58; see "Dispatch activity:
  weights"), with date headings only under the date sort; opening a dispatch is
  its own target beside the card, not a button inside it; an item row is read
  with its weight, the "of N" quantity, rack and mark; an empty report no longer
  suggests a longer period when the longest is chosen. No backend change,
  except for weights (migration 58).
- **Invoice history** is built on the shared report layer: each customer row
  shows its amount, and customers sort by amount, invoices or name; a
  customer's invoices search by invoice number, GRN and item names, sort by
  date, number or amount, and can be narrowed to paid or pending; the
  figures (invoices, paid, pending) always cover the whole period; the monthly
  breakdown is a table with the month column fixed and a totals row, collapsed
  until opened; a payment status other than paid or pending shows as "Unknown"
  instead of "Pending"; opening a customer from a link no longer shows two
  placeholder tiles before the three real ones. No backend change.
- **Report PDFs.** Every report except the operations dashboard can be shared
  as a PDF with "Share PDF" in its header, for all customers and for one
  customer; the PDF follows the period and the sort on screen (a sort the PDF
  has no column for leaves the PDF in its own order). `generateReportPDF` in
  `src/services/pdf-service.ts` calls the backend's `generate-report-pdf`;
  `useReportExport` runs the export and
  `reportPdfSort` (`src/features/reports/reportPdfSort.ts`) holds the one table
  of sort names. Failures are shown in a dialog in the app's language; a share
  that fails gives the share sheet's own reason (for example "Sharing is not
  available on this device"). File names keep letters of any script (shared PDF
  file names now keep letters, vowel signs and digits of any script, capped at
  100 characters and 200 bytes), and a name with none falls back to the start
  of the customer id. **Needs the backend release with migrations 52–53 and the
  `generate-report-pdf` function.** With an older backend the first export
  shows "This facility's server needs an update before reports can be shared
  as PDF." and the export action is hidden for that facility until the app is
  restarted; the stock summary instead falls back to the facility's existing
  stock PDF (`generate-customer-stock-pdf`) for a customer's row and for one
  customer's header, with no message, and hides only the all-customers PDF,
  which has no older version.
- **Refusals in any language.** Every report refusal carries a machine code
  (the server's 42501, else `ACCESS_REFUSED`), and the operations dashboard's
  `STAFF_ONLY` is recognised as a refusal too, so a refusal shown in Gujarati
  without a server code is still treated as one.
- **Last figures kept on the phone.** Reports opened after the app was closed
  show their last figures at once, with the time they were given, and refresh
  behind them; if the refresh fails the figures stay with the "not updated"
  message. The copy is kept on the phone per facility and account for at most
  three days, skips very large answers, and is removed with the other caches
  at sign-out and facility switch. A refusal from the facility (the account
  lost its role or the customer) removes the kept answer and drops the figures
  on screen, so the report shows only the refusal.
- **Cleanup.** Removed the report components no screen used after the rebuild
  (`PeriodSelector` with `getDateRangeForPeriod`, `ReportCustomerSearch`,
  `ReportCustomerScope`), the old `ReportPeriod`/`CustomerActivityPeriod`/
  `ReportDefinition`/`ReportCategory` types in `src/types/report.types.ts`, and
  the English and Gujarati texts only they used. The report registry test now
  renders the root stack instead of matching its source text.

Review fixes (2026-10-12):

- **Stock screens.**
  - Stock aging: the oldest-stock figure now reads "Items over 364 days" and
    matches the red bar; customer rows no longer show a separate "over 1 year"
    count, and their average age wraps instead of being cut.
  - Stock summary: the items that ran out are rows of the list under an "Out of
    stock" header that opens and closes them, so long lists scroll smoothly; a
    search that finds only items that ran out says so and opens them; the
    header action reads "Share PDF" and the quantity figure "Stock", as on the
    other reports; an item with no GRNs says so when opened.
  - Stock reports: a GRN's package mark is shown in full in the row's details
    instead of in a tag that could cut it.
- **The shared report layer and filter kit.**
  - "Last updated" gives the date as well as the time for figures kept from an
    earlier day, and is never cut off; screen readers announce the "Showing X
    of Y" count after a search.
  - Every filter chip, choice chip and recent-search chip can be tapped across
    the full 48 dp (Android) / 44 pt (iOS) target, not only the 36 dp pill; the
    filter bar keeps one height.
  - While a report first loads, screen readers hear "Loading figures" once.
  - The sort chip's spoken label uses the full field name.
  - Filter sheets and the full-screen stock trend chart fade instead of
    sliding when Reduce Motion is on.
  - With large text (above 1.2×) the figure tiles show two across.
  - The last row of a report and of the customer picker is no longer hidden
    under the system navigation bar; empty states can offer a button, and
    period reports offer "Show last 420 days" until the longest period is
    chosen.
  - The search field keeps its clear button during a background refresh; the
    spinner shows only for a server search (item stock), also while a new
    search is first answered.
  - A double tap on a report or a customer row opens it once.
- **Item stock summary, report queries, kept figures and PDFs.**
  - Item stock summary: opening an item no longer closes when an earlier
    item's GRNs answer late, after a search or a pull to refresh.
  - Item stock summary: an opened item says "Showing 100 of N" under its GRNs
    when it has more than the 100 shown.
  - Item stock summary: the Items and Stock figures stay those of every item
    while a search is typed.
  - Item stock summary: a pull to refresh keeps the items loaded below the
    first page until the new first page arrives, and keeps them if the refresh
    fails; no next page is loaded against a page still being refreshed or
    shown from the phone.
  - Item stock summary on a facility server without migration 52: a note says
    the order covers only the items loaded, and Share PDF is not offered.
  - Reports keep only first pages without a search on the phone, so other
    reports' saved figures are no longer pushed out.
  - Reports show their own wording, not the server's or the system's, when a
    report cannot be loaded; access refusals still show the facility's reason.
  - When the facility refuses a customer's report, that customer's saved
    figures for every period are removed, not only the period asked for.
  - Share PDF says how many rows a shortened PDF holds before sharing it, and
    shows plain wording instead of system error text when sharing fails.
  - PDF file names for all customers say "All customers" in the app's
    language.
- **Shared report parts and wording.** Every report says "No customer linked"
  in the same words when a customer account has none (it was worded four
  ways); GRN activity's failure reads "Couldn't load GRN activity. Check your
  connection and try again." instead of "Failed to fetch GRN activity";
  customer activity's quick-access cards and stock trend axis count bags, as
  every other report does, instead of "units"; and a stock trend whose months
  are all 0 says "Highest 0" instead of "Highest 1". The no-customer state,
  the date heading over a day's rows and the header's "Share PDF" are one
  shared part each (`ReportNoCustomer`, `ReportDateHeading`,
  `exportHeaderActions`) instead of a copy in each screen.

After the device runs (2026-10-12):

- **Rows that tie.** Rows with equal sort values (for example several
  customers with the same bags) appear A to Z by name in both directions
  instead of in server order.
- **Reports tab.** When Recent or Pinned appears at the top, the tab scrolls
  up so it is visible.
- **Search fields (lists and reports).** Pressing the clear (×) button also
  closes the keyboard.
- **Report customer cards (stock aging and the other customer reports).** The
  status tag, such as "Average: 121–240 days", sits on its own line under the
  subtitle instead of in the value column, so names and subtitles no longer
  shrink to a sliver at large text sizes; a subtitle may use two lines.
- **Status tags.** A tag's label can no longer draw wider than its box in a
  narrow column.
- **Avatars (everywhere).** Initials come from the first letter or digit of
  the first two words that have one, so a name that starts with an emoji or a
  symbol, such as "🧊 Ice Depot", shows "ID" instead of a broken character.
  Other names and all colours are unchanged; the customers list and the
  profile use the same rule.
- **Item stock summary.** A facility whose server has no item sort is noted
  as one info line in the log instead of an error; the report works as
  before.
- **Invoice history (Monthly breakdown).** Table headers stay on one line and
  shrink slightly before they are cut, and the Invoices column is wider, so
  "Invoices" no longer breaks as "Invoice / s" at large text.
- **Dispatch activity, one customer.** The Weight sort is removed, because the
  server sends no weight for a dispatch and the sort changed nothing; a Weight
  sort remembered from before opens on date, newest first. Since changed: the
  Weight sort is offered again when the server sends weights (see "Dispatch
  activity: weights" below).
  Note (2026-10-14): removed again, see the note under "Dispatch activity:
  weights" below.
- **Dispatch activity: opening a dispatch.** The control that opens a dispatch
  from its card appears only when the server sends the dispatch's id, which
  **needs backend migration 57**; against an older backend the cards open and
  close as before and have no such control.
- **Dispatch activity: weights.** When the facility's server sends dispatch
  weights, each dispatch card of one customer shows the dispatch's weight (kg)
  on its own line under the bags, a screen reader hears it with the card, and
  the sort sheet offers Weight. This **needs backend migration 58**:
  `get_customer_dispatch_activity` then returns `total_weight` (kg) for each
  dispatch and `weight` for each item line. Deploy the backend first. Weight is
  offered while a dispatch of the period has a weight above zero. On an older
  backend nothing changes: no weight on the cards, the sort options are Date,
  Dispatch number and Bags, and a Weight sort remembered from before opens on
  date, newest first (the remembered choice is kept and comes back once weights
  are sent). The report PDF has no weight column, so a PDF shared while sorted
  by Weight is in its own order.
  Note (2026-10-14): the weights on the cards and lines and the Weight sort
  were removed on 2026-10-14, because they are totals (bags × the weight of
  one bag) and total weights are no longer shown; see "phone review fixes
  (2026-10-14)" above. The report sorts by Date, Dispatch number and Bags.
- **Start-up.** Neither `reportPrefsSlice` nor `listFilterSlice` imports
  `authSlice` any more. Both react to sign-out by the action's type string,
  `'auth/logout/fulfilled'`, so the "Require cycle" warning at start-up
  (`authSlice` to `sessionScopedState` to the slice and back) is gone. A test,
  `src/tests/storeRequireCycle.test.ts`, fails if anything imported by
  `sessionScopedState` imports `authSlice` again.

After the seed-data check (2026-10-12):

- **Invoice history shows the invoice total.** The report used the server's
  "net" figure. On a server without backend migration 61 that figure counts
  labour and tax a second time and takes the discount off a second time: one
  customer showed 818 where the real amount is 699, and one discounted invoice
  showed as a negative amount. The invoice cards, the Monthly breakdown, the
  Paid and Pending tiles and their counts (now worked out in the app from the
  period's invoices), the all-customers amount, the customer rows and the sorts
  by amount now use the invoice total. It is the same figure as the invoice
  list, the invoice screen and the invoice PDF. The label is "Amount", no longer
  "Net amount". The amount of each invoice is right on servers with or without
  backend migration 61; such a server also lists an invoice once per payment,
  which "Fixes after the independent review" below repairs for one customer's
  screen. The customer activity report's invoiced amounts and the report PDFs follow the
  server and are right from backend migration 61. The Monthly breakdown is
  described above.
- **Invoice history, Monthly breakdown: paise.** When any amount in the table
  has paise, every amount cell (rows and Total) shows two decimals, so Paid plus
  Pending equals the Amount and the rows add up to the Total. A table of whole
  rupees looks as before, and the figure tiles stay in whole rupees. The amount
  columns are wider while paise are shown, so a large amount is not cut.
- **Invoice history, one customer: Share PDF follows the Payment filter.** With
  Paid or Pending chosen, the PDF holds only the paid, or only the pending,
  invoices of the period. The search does not narrow it. **Needs the backend
  release with migrations 59 to 61**, where `generate-report-pdf` accepts the
  optional `status` field. On a server without it nothing is shared: the app
  says that the facility's server can't filter the PDF by payment yet, and to
  remove the Payment filter or ask for a server update. Exports without the
  filter still work there. (At first the app asked once more without the filter
  and shared the PDF of all the period's invoices with no warning; changed
  after the independent review, below.)
- **Every report date follows India's calendar.** This extends "Report days
  follow India's calendar (Invoice history, GRN activity)" above to all the
  reports, on a phone in any time zone: card dates, "Latest" dates, "Active
  today", the GRN dates in stock aging and in an item's stock, older activity
  on the operations dashboard, and "Today" and "Yesterday" in date headings.
  The period sheet shows the same two days the request sends, and a report
  asks again when the day turns over in India. The year that a short date
  leaves out is India's current year on every screen. The GRN, dispatch,
  invoice and pricing lists are unchanged and still use the phone's own today.
  Nothing changes on a phone in India. The app needs no backend migration for
  this; the stock reports' server-side days follow India's calendar from
  backend migration 60.
- **Dispatch activity: the weight has its own line.** A dispatch card's weight
  now sits on its own line under the bags, at the same right edge on every
  card, so a long weight no longer wraps the dispatch number. A card without a
  weight is unchanged. See "Dispatch activity: weights" above.
- **Data table: the totals row.** A screen reader now reads the totals row as
  one element that names each column with its total, as it already read a data
  row. Before, it read the bare figures one at a time. Invoice history's
  Monthly breakdown is the one table that draws a totals row.
- **Customer activity: the stock trend.** The trend draws the month in
  progress at the Stock tile's figure, so its latest and highest figures no
  longer fall below the tile. The same holds for any later month of a period
  that runs past today. Finished months keep the server's month-end figures.
  Why the server's two figures for the month in progress differed for one
  customer has not been found.
- **Gujarati.** The pin label on the Reports tab was corrected after a wording
  review: "… સૌથી ઉપર પિન કરો". A model did the review, not a native speaker.
  Five app texts and seven report PDF labels are marked as doubtful and left
  as they are, for the owner's own check, which is still open.

After device run 5 (2026-10-12):

- **Paid and Pending follow the money (invoice history).** Paid is now the
  money received and Pending is what is still owed. An invoice counts as Paid
  only when no more than ₹0.50 is owed; a part-paid invoice stays Pending with
  its balance. Until now any payment made an invoice paid for its whole amount.
  The Paid and Pending tiles, the Monthly breakdown, the Payment filter and each
  card's tag use this one rule, worked out in the app from each invoice's total
  and the payments recorded against it, so Paid plus Pending always equals the
  Amount. A part-paid invoice's card adds one line, "Paid: ₹4.00 · Pending:
  ₹10.00", which a screen reader also reads; fully paid and unpaid cards are
  unchanged. The screen is the same on a server with or without backend
  migration 62; it needs backend migration 61 for the received amount to be the
  sum of an invoice's payments. The report PDF's Paid or Pending filter, and the
  customer activity report's recent invoices and pending amount, follow the same
  rule from backend migration 62. An invoice whose status the app does not know
  no longer shows as "Unknown" here: the money decides, so with no payment
  recorded it counts as Pending for its whole amount.
- **Stock reports say "1 unit".** A stock of one reads "1 unit" on stock aging,
  the stock summary and the item cards (English; the Gujarati word does not
  change).
- **Stock aging, one customer: the Items figure counts items.** It counts the
  items shown as cards, not the stock lines (a customer with one item in two
  lots read one more than its cards). The all-customers level keeps the
  server's count.
- **Filter bar: "Clear all" at large text, not changed.** At large text sizes
  "Clear all" sits past the end of the filter row until the row is swiped.
  Pinning it at the end of the row was tried and taken back the same day: on
  the phone it left too little room for the chips, so the active filter chip
  and its remove button were cut off. The row is as it was.
- **Gujarati wording.** Five report texts were reworded after the wording
  review: "દેખાય છે" for how many rows show, "દિવસ" for the age sort, a plainer
  note that only loaded items are sorted, "એકાઉન્ટ" and "લાઇન" in the PDF
  messages. The owner's own check of the Gujarati is still open.

Fixes after the independent review (2026-10-12):

- **A refused report no longer shows earlier figures.** After a facility
  refuses an account a customer's report, figures from before the refusal could
  stay on screen or come back: a copy kept on the phone that was still being
  read, or the answer to a request sent before the refusal (another period, or
  a pull to refresh). Neither is shown or kept now; the report shows the
  refusal. A request sent after the refusal is treated as usual, so the report
  comes back when access is given back. A report also no longer stays on
  "loading" when the refused request was not the last one sent for it.
- **A report names its customer as the facility does, not as a link does.** A
  link can open a customer's report with any name written in it
  (`...?customerId=...&customerName=...`), and the report showed that name over
  the customer's real figures; the shared PDF's file carried it too. The name
  in a link is no longer read. A report shows the facility's own name: the row
  that was tapped, the customer picker's list, the account's assigned
  customers, or one lookup by id; until the facility has answered it shows no
  name. The PDF's file is named after the customer as the PDF itself names
  them. "Last opened" keeps the facility's name, and a name kept by an earlier
  version is corrected the first time that customer is opened. A customer
  account with one customer now sees that customer's name under the report
  title. Nothing about access changes: the id is still what the server judges.
- **"Share PDF" is offered again for a replaced facility server.** The note
  that a facility's server cannot make report PDFs was kept per address; it is
  now kept per address and instance, so a server replaced by a new instance at
  the same address offers the export without restarting the app.
- **Invoice history, one customer: an invoice paid in several parts is one
  invoice.** A server before backend migration 61 lists an invoice once per
  payment. The app now merges those rows: the list, the Invoices tile, the
  Monthly breakdown, the Paid and Pending tiles and the cards count the invoice
  once, with its payments added up (an invoice of 14 paid as 4 and 10 is 1
  invoice, Paid 14, Pending 0; it showed as 2 invoices, Amount 28, Pending 14).
  The Invoices tile counts the invoices listed, not the server's own count.
  Still server-dependent before migration 61: the all-customers level (its
  figures are the server's totals), the customer activity report and the PDF.
- **Invoice history, one customer: a filtered PDF is never shared unfiltered.**
  See "Share PDF follows the Payment filter" above: on a server whose PDF
  function does not know the Payment filter the app now refuses with a clear
  message and shares nothing.
- **Operations dashboard: daily averages over the whole period.** "GRNs per
  day" and "Dispatches per day" divide by every day of the period that has
  happened, not only by the days that had events: seven GRNs on one day of a
  week read 1 a day, not 7. A period that runs past today, such as "This
  month", is counted up to today in India. An average that is not zero but too
  small for one decimal reads "<0.1", never "0". "Recent activity" still shows
  the latest events whatever the period.
- **Item stock summary: the list starts again when it changed.** If the list
  changes while you scroll (an item leaves stock, or the total stock or
  quantity moves), the next page is no longer added to the old pages. The list
  loads again from its first page, at most twice in a row, so no item in stock
  is skipped and no removed one stays on screen. Needs backend migration 52 for
  the totals; without them the item count alone decides.
- **Stock aging, one customer: "Items over 364 days" counts items.** It counts
  the items with at least one lot over 364 days, not stock lines: an item with
  two such lots counts once, like the Items figure beside it. The bar still
  shows the server's quantities, and the all-customers level and the PDF keep
  the server's count.
- **Data tables on iOS.** The scrolling half of each row and of the totals row
  is now hidden from VoiceOver as it already was from Android's screen reader,
  so a row's figures are not read twice. Not checked on an iPhone.

Backend migrations this release of the reports work relates to: 52 (server
sort and whole-list totals for item stock), 53 with the `generate-report-pdf`
function (report PDFs), 54–56 (a period includes its last day; report days
follow India's calendar), 57 (the dispatch id), 58 (the dispatch weight), 59
(GRN activity weight totals; the app shows neither figure), 60 (the stock
reports cut their days on India's calendar), 61 (invoice amounts in the
reports are the invoice total; the customer activity report and the report PDFs
are right from it) and 62 (Paid and Pending follow the money in the invoice
reports and their PDF) and 63 (the GRN activity of one customer lists a GRN
once whatever its number of invoices), and the optional `status` field of
`generate-report-pdf` (the Payment filter of one customer's invoice history
PDF), which comes with the release of 59 to 61. The app works against a backend
without them, with the fallbacks described in the entries above, and nothing in
the app needs migrations 54–56. Without them these figures are wrong or
missing: the customer activity report's invoiced amounts are overstated before
61, the stock summary's GRN days are cut in UTC before 60, the PDF of one
customer's invoice history is not made with a Payment filter without `status`
(the app refuses instead), without 62 the customer activity report's recent
invoices and the PDF still treat any payment as paid in full, and without 63 a
GRN with two old invoices is listed and counted twice in one customer's GRN
activity.

## Unreleased — central login in the app (2026-10-12)

**Off unless the build sets the central origin** (`EXPO_PUBLIC_CENTRAL_ORIGIN`). Without it
nothing changes: one facility at a time, that facility's own SMS sign-in, the same screens
and route decisions. With it the app needs a **central identity service**
([central-identity-template](https://github.com/gurucold/central-identity-template)) and, at
every facility that takes part, **facility backend migration 49** (`central-exchange`, with
the operator's `CENTRAL_ISSUER` set to the same issuer). The design, the flow as built and
what is still open are in [docs/CENTRAL_LOGIN.md](docs/CENTRAL_LOGIN.md). Run on an Android
phone against the development central service on 2026-10-12 (the walkthrough of plan D17 by
hand, 44 of 45 steps on an earlier commit, and as 18 Maestro flows on the code of 21:24, all
passed; with central login off, plans D18 to D20 and the smoke flow); what has not been run is
listed under "Not tested" there.

- **Build settings** (`src/config/envConfig.ts`, `.env.example`):
  `EXPO_PUBLIC_CENTRAL_ORIGIN`, an `https://` origin (a development build also accepts
  `http://localhost:PORT` and `http://127.0.0.1:PORT`), and `EXPO_PUBLIC_CENTRAL_ISSUER`, the
  issuer name facilities trust (defaults to the origin).
- **Central sign-in** (`app/central-login.tsx`, `app/central-otp.tsx`): mobile number and
  one-time code at the association's service, in the layout of the facility sign-in. The
  first sign-in of a number on a phone has a terms tick box; "Send code" is disabled until it
  is ticked, and `terms_version` is sent only for a number whose tick was given.
- **The central session** (`src/config/centralSession.ts`) keeps its tokens under its own
  SecureStore keys (`secure_central_*`), apart from a facility session. One refresh at a time,
  ahead of expiry and once on a 401; a refusal signs the person out centrally and says why.
- **My facilities** (`app/facilities.tsx`): the person's own list, kept on the phone per
  central person (`central_facilities_v1:<id>`, no token in it), newest-opened first, with a
  status tag: Approved, Requested, Revoked, Confirm number, Unavailable. A status is checked
  when the facility is opened; no facility is contacted in the background, and a facility
  that cannot be reached keeps its status. With exactly one approved facility and nothing
  waiting, the list is skipped at start.
- **Add facility** (`app/facility-catalogue.tsx`): the association's catalogue, searched by
  name or city, or "Enter address" (typed or scanned) for a facility that is not listed.
- **Opening a facility** (`src/config/openFacility.ts`): discover it, switch to it with the
  existing server-switch cleanup, get a token for that facility from the central service and
  hand it to the facility's `central-exchange`. A session enters the facility; a waiting
  request shows the existing waiting screen; a profile that existed before is linked once
  with a code the facility sends ("Confirm your number at <facility> once"); every refusal
  is a plain message on My facilities. A facility that does not accept association sign-in
  is offered its own SMS sign-in.
- **Inside a facility**: Settings has "Switch facility" (with the facility's name) in place
  of "Change warehouse server", "Sign out" there signs out of that facility only, and
  "Delete account" there deletes the profile at that facility, takes it off the list and
  returns to My facilities. "Sign
  out" on My facilities ends the central sign-in and leaves the current facility; the
  account entry has the name and "Delete my account" (the association's account only; each
  facility keeps its own records).
- **Route guard**: a new state, signed in centrally with no facility session, which may open
  My facilities, the catalogue, the address entry, the linking step and the account, and is
  sent to My facilities from every facility screen. Signed in nowhere goes to central
  sign-in. With central login on the app starts without a selected server.
- **Known limit: the catalogue's signature is not verified in the app.** It is an ES256
  token and Hermes has no ES256. The app checks its type, issuer and expiry and relies on TLS
  to the configured origin. Access is decided by each facility, which verifies its own
  tokens, so a forged catalogue could show a wrong address but could not open anyone's data.
- **Server address screen and the keyboard** (`src/components/OperatorServerSelection.tsx`,
  used for the first server choice, "Change warehouse server" and, with central login,
  "Enter address"). Tapping "Check server", or the keyboard's Go key, now closes the keyboard,
  so the result card and "Use this server" are no longer hidden behind it until you close it
  by hand. On Android the screen now shrinks above the keyboard the way the sign-in screens
  do, so you can scroll to the card with the keyboard open and tap "Use this server" once.
  Nothing else on the screen changes. Not yet run on a phone.
- **Central screens and a facility's screens no longer stay under one another (review
  fixes).** Central login only; a build without it behaves as before. A facility session that
  ends on a pushed screen after the central session has ended now leaves central sign-in
  alone (it left `[home, central-login]`, and Back showed a spinner), and the same for the
  facility's own sign-in; the waiting screen's "My facilities" after a facility's own SMS
  sign-in leaves My facilities alone, with that sign-in taken off the stack (it left
  `[login, facilities]`); and Back during the central code check, followed by a correct code,
  no longer navigates from the removed code step (it put a second My facilities in place of
  the first), nor does a wrong code speak over the screen shown by then. The real-router tests
  now cover the guard's "entering a facility takes the stack down" rule and a facility's own
  SMS sign-in that clears its marker as the app does.
- **Two more fixes from the same review (central login only).** The waiting screen's "My
  facilities", followed by hardware Back before the facility's sign-out returned, replaced the
  My facilities that was already shown and mounted it a second time; when My facilities is the
  route shown (or the stack cannot be read) the return now changes nothing. And Back during the
  central code check, then a new code step, then a correct answer of the first check, left the
  person signed in on the new code step; that answer now takes the stack down to My facilities
  alone. Tests added for both, for a single approved facility opening by itself after Back
  during the code check, and for sign-in taking the stack down from a form with its own stack.
  Test only: several tests in `centralSession.test.ts` failed whenever a second boundary fell
  between two readings of the clock that built the same access token (one when the service
  stand-in issued it, one when the assertion built it again); all tokens there now share one
  issue time.
- **The stored central session and the code step (review fixes, central login only).** A code
  check overtaken by a newer check or by a sign-out while it was writing to the secure store
  answered "failed" but left its session stored (the next start signed that person in, also
  as another number); a check whose write failed could empty the session a newer check had
  just stored, or leave the app saying signed in over an empty store; and a start-up read
  that found a leftover could remove a session stored after the read. The check, the store
  write and the undo are now one queued store operation, and a leftover is removed in the
  operation that read it. (A code check that starts during a token refresh and then fails
  lost the refresh's new tokens: fixed in the next entry.) Pressing "Verify code"
  within 300 ms of the sixth digit started two checks with the same code; it starts one, and
  the code step ignores a second press made before it has redrawn. Tests added for each,
  and for when the access token expires on the device's clock (no code change there).
- **Refresh, profile, deletion and start-up of the central session (low-severity review
  items, central login only).** The new token pair of a refresh is written in one queued
  store operation, and only if the refresh token stored at that moment is the one the
  refresh sent; otherwise (another person signed in, or a sign-out or an undone check
  emptied the store) nothing is written. Before, a code check that failed during a refresh
  dropped the new pair, so the next refresh presented a spent token and the service ended
  the session; and a refresh answer arriving after a check for another person had stored its
  session could write the first person's tokens over it (signed in as one person with
  another's tokens), or into an emptied store. A refresh asked for after a code check began
  now waits for the one in flight instead of sending the same token beside it. The profile
  is kept only while the stored session is still that person's. Deleting the account checks
  the stored person in the same queued read that takes the token for the request (and again
  after a refresh, and before it sends again after a 401): if that person is not the one in
  memory, nothing is sent and the deletion fails. (The first version of this check read the
  person in one queued operation and the token in a later one, so a code check for another
  person stored in between could still make the deletion carry that person's token.) A refresh
  that finds the store empty ends the session only while the app says someone is signed in:
  one that waited behind a slow refresh across a sign-out used to begin during the next
  sign-in, find the store empty and cancel that sign-in (the right code answered "failed").
  One failed read of the stored refresh token as a refresh answer arrives no longer signs the
  person out: the new pair is written if nothing has begun since the refresh did, and dropped
  only if something has. A start with some token keys but no whole session and no user used to
  leave those keys behind; it now clears all four. Tests: a state-and-store sweep of 5,000
  fixed random interleavings (and 2,500 that start from broken stored keys) against a stand-in
  service whose refresh tokens work once (it also checks whose token every account deletion
  carried and that the last right code of a run signs in), the refresh and profile cases one
  by one, a failed read of the refresh token, the start-up cases, the deletion mismatch, and
  the central code step's release of its guard after a wrong code.
  Test only: the type errors in the operator-server and central-leave tests are fixed.
- **Whose session a refresh writes, ends and uses (external review of 2026-10-12, R1 and R7,
  central login only).** A refresh of one person could still write that person's new token
  pair over another person's session: when a code check for the second person began before
  the refresh and stored its session while the refresh was out, one failed read of the stored
  refresh token let the pair through (the "nothing has begun" rule of the entry above went by
  the moment a check began, not by what it stored), and an account deletion asked as the
  second person then carried the first person's token. A refresh now notes a session revision
  (moved by every write or removal of the token pair) with its one read and writes its pair
  only if the revision has not moved and the stored refresh token is the one it sent; a failed
  read with the revision unchanged counts as unchanged, so a check that began and failed no
  longer costs the new pair (R35 now keeps it). A refusal of the refresh token ends the
  session only if that token is still the stored one, checked and ended in one queued step: a
  late refusal for the first person no longer signs out the second.
- **A token pair is tied to its person (R1, central login only).** A stored pair belongs to a
  person only when its access token's `sub` names the stored user; the account deletion and
  the facility token (`requestFacilityToken(audience, onlyFor)`, now always for one person)
  are sent only with that person's pair, and a start removes a whole set whose `sub` names
  someone else (a phone already in the state above starts signed out).
- **Sign-out says when the phone kept the session (R3, central login only).** Every failed
  deletion of a secure-store key was ignored, so "Sign out" reported success while the whole
  session stayed stored, and the next start signed the person back in. Each key's deletion is
  now tried twice; `signOutCentral` answers whether all four keys are gone, and My facilities
  shows "Couldn't sign out" with "This phone couldn't remove your association sign-in from its
  secure storage. Restart the app and check that you're signed out before anyone else uses
  this phone." A sign-out marker (`secure_central_signed_out`, a short digest of the refresh
  token being removed, outside the four session keys) is written before the deletion and
  removed once it succeeded; the next start that finds it beside that session removes the
  session again and stays signed out, and the session is not refreshed meanwhile (that last
  rule was found by the fault sweep below: a refresh after the failed deletion replaced the
  pair the marker named). A new sign-in removes an old marker.
- **Opening a facility belongs to the person it began for (R5, central login only).** An open
  begun for one person went on after the central person changed: it switched, asked for a
  token with whoever was stored by then, wrote the first person's list and put the facility
  profile in the store, and the linking step used the number in memory at that moment. The
  open now takes a ticket (the person and an identity generation that moves at every sign-in,
  sign-out or change of person, `src/config/centralState.ts`) and checks it before the switch,
  the token request (asked for that person), the exchange, each list write, the profile and
  the linking code; if the person changed it stops with "sign in again", shows nothing, and
  leaves a facility session the exchange had already started. The profile is now put in the
  store before the list is written; the linking code goes to the number the open began with,
  and a code step begun for another number is not completed. The facility's own SMS sign-in
  checks the same before it switches.
- Tests: the cases R36 to R40 (and R37b, R38b, R38c) in `centralSessionRace.test.ts`, the
  facility-token owner check in `centralSession.test.ts`, O1 to O5 in `openFacility.test.ts`,
  the sign-out message in `centralLeave.test.ts` and `CentralLoginScreens.test.tsx`. The
  sweep of `centralSessionFuzz.test.ts` gained 1,000 seeds with secure-store faults (one read
  that throws, one deletion that throws, or a burst of eight deletions that throw, chosen by a
  generator of their own so the other seeds replay as before) and a check that a sign-out
  that reported success is not followed by a start that signs the person back in. Against the
  code before these fixes it counted REFRESH_TOKEN_PRESENTED_TWICE 1,
  NEXT_START_DISAGREES 1, SIGNED_OUT_WITH_TOKENS_STORED 1 and
  SIGN_OUT_REPORTED_OK_BUT_NEXT_START_SIGNED_IN 1; after them, none. (Its random schedules did
  not reach the narrow R1 interleaving; R36 pins that one.)
- Shared code, no change in behaviour without central login: the server-switch sequence
  moved from `OperatorServerSelection` to `src/store/operatorSwitch.ts`; the part of
  `verifyOTP` that stores a session or an enrollment token is `completeOperatorSignIn`, used
  by both sign-ins; the sign-in and code screens draw with
  `src/components/auth/PhoneSignInForm.tsx` and `CodeEntryForm.tsx`.
- **Also in a build without central login: one check per code on the facility's own code
  screen.** The facility's SMS sign-in (`app/otp.tsx`) arms a 300 ms submit at the sixth
  digit and "Verify code" did not cancel it, so pressing the button within 300 ms of the
  sixth digit started the check twice with the same code (the released app has the same
  fault in its own copy of the timer; this branch had moved it into the shared
  `CodeEntryForm.tsx`, which the linking step also uses). The button now cancels the timer.
  Nothing else on the screen changes: with no button press the sixth digit still starts the
  check 300 ms later, once.
- **Also in a build without central login: a second press of "Verify code" before the
  screen has redrawn starts no second check on the facility's own code screen
  (`app/otp.tsx`).** Two presses in one frame, or a press right after the 300 ms
  auto-submit fired, started two checks with the same code, because the screen had no
  guard of its own and relied on redux state that is redrawn later. It now uses a ref set
  at once and released when the check ends, as the central code step does; the linking step
  (`app/facility-link.tsx`, central login only) the same. A wrong code can still be tried
  again. Nothing else on the screen changes.
- **Sign-out's own refresh follows the one-refresh-at-a-time rule (backlog A20, central login
  only).** With an expired access token, sign-out read the stored pair and then sent its
  refresh token by itself: while a refresh was running it presented the same token a second
  time, and a pair stored between its read and its clear made it present a token already
  replaced. It now reads the pair in the queued step that removes it, waits for a running
  refresh, and uses that refresh's new pair for the revocation instead of sending the token
  again. Test: A20 to A20c in `centralSessionRace.test.ts` (before: two refresh requests with
  the same token).
- **A name the phone cannot store is not reported as saved (backlog A24, central login
  only).** When the secure store failed to write the profile the service answered with, memory
  and store kept the old name while "Save" (and the profile read on My facilities) answered
  success, so the account screen said "Name saved" and showed the new name until the next read. The
  call now answers `unavailable` ("Couldn't save the name" with its message) and nothing changes on the
  phone. Test: A24 to A24c in `centralSessionRace.test.ts`.
- Tests for six parts of the refresh rule that no test held (backlog A23, no change in
  behaviour): A23a (a refresh that wrote its pair after a sign-out began answers
  `session_ended`), A23c (a refresh waiting behind one that throws still runs), A23d (a waiting
  refresh runs under the epoch current when it begins), A23e (a refusal that arrives after a
  code check began ends nothing), A23f (a profile answer is not written over a user key left
  without a session) and A24 (memory takes the new name only after the store did). Each fails
  when its part is taken out of `centralSession.ts`.
- **A late correct code no longer removes a code step that is checking its own code (backlog
  A1, central login only).** After Back during a check and a new code step, the first check
  stores the session and then remembers the terms tick; if the shown code step checked a code
  of its own in that moment, the first check took that step off the stack under its check, or,
  when that code was wrong, the person stayed signed in on the code step with "wrong code". Now
  the first check leaves the shown step alone while that step is checking, and the shown step
  goes on to My facilities after a wrong code too when the person is signed in by then, without
  a message; `autoOpenSpent` is set before the terms wait, so nothing sets My facilities' one
  chance free again after it was spent. Test: "(A1)" in `CentralOpenRemount.test.tsx` (before:
  the wrong-code message over a signed-in person).
- **Also in a build without central login: no "Failed to set initial Realtime auth token"
  warning after a sign-in (backlog A19).** The live order updates (`src/services/order-live-updates.ts`)
  create a Supabase client whose constructor reads the token at once and logs a warning (the
  debug banner) when the read is refused. The read was refused with `SIGN_IN_REQUIRED` when the
  subscription had ended while it was on its way (its screen went, or the session changed),
  which is what was seen about 4 s after a facility sign-in by code on the phone (D20). That
  first read is now left unanswered for an ended subscription (the client is disconnected and
  gets no token; null would give it the public key); a current subscription without a session
  is refused as before. Test: the A19 cases in `order-live-updates.test.ts` (before: the
  warning was logged). Which remount ends the first subscription during the sign-in on the
  phone was not reproduced off the device.
- English and Gujarati text in the new area `central` (and five screen titles in `nav`); the
  Gujarati is a draft for the owner's wording review.
- Still open: passcode and biometrics, SMS auto-read, passkeys, shared devices, removing a
  facility from the list, a header that shows the facility's name inside it.
- Development setup: Metro no longer watches `.claude/` in the checkout. Agents keep git
  worktrees of the app in `.claude/worktrees/`, and Metro's file watcher and resolver could
  see those copies of the source tree. `metro.config.js` now adds a pattern to
  `resolver.blockList` (the defaults stay) that is built from the checkout's own path
  (`scripts/metro-block-list.js`), so a Metro started from inside such a worktree still sees
  that worktree's files. No change to the app.

## Unreleased — price history screen (2026-10-11)

Needs backend migration 48 (`get_item_price_history`), which is in backend
release v0.4.0. Against an older backend the screen shows "Couldn't load the
price history" with "This facility's server needs an update before the price
history is available." (the server's answer that it has no such function,
PGRST202, is recognised in `getItemPriceHistory`); trying again cannot help
until the facility's backend is updated.

- New read-only screen **Price history** (`app/item-price-history.tsx`) for
  administrators and supervisors, opened with the **History** action in the
  header of Item pricing. Staff and customer accounts are not offered the
  action, a link to the route sends them home (`itemPriceHistory` in
  `src/config/roles.ts`, `item-price-history` in
  `src/navigation/routeAccess.ts`), and the server refuses them.
- Newest first, 50 at a time, more on reaching the end of the list, pull to
  refresh. Each entry shows what happened (Price added, Price changed, Price
  deleted, All prices removed), the item, the customer or "Default price", the
  date and time, and who made the change with the role ("Not an app user" for
  a change made with the service key or in the database).
- A changed price lists only the values that differ, old then new; an added
  price lists its values and a deleted price the values it had; "All prices
  removed" says how many. Labels and formats are those of the price form and
  card. A price is shown once, read from `unit_price` (the column billing
  reads) under the label of its own type, "Monthly price" or "One-time price".
  The server's `unit_price_monthly` and `unit_price_one_time` are compatibility
  copies and the one of the other type is never shown as a price or as a
  change. When the price type itself changes, the old price is listed under
  the old type's label and the new price under the new one
  (`src/features/item-pricing/utils/priceHistory.ts`). An entry is shown by
  the values it holds: an update with only its old or only its new values
  lists them as a deleted or an added price does.
- Paging and refresh: a further page that holds only entries already shown
  (50 or more changes written since the page before) is followed by the next
  page at once, up to three in a row, then by a **Load more changes** button;
  a pull to refresh takes the place of a page that is still loading; an
  answer that arrives after the screen was left, or after the account stopped
  being an administrator or supervisor, is dropped without an alert.
- Tests: Jest now runs in the Asia/Kolkata time zone on every machine
  (`jest.global-setup.js`), so a test can write out the date and time a screen
  must show.
- `getItemPriceHistory` in `src/services/item-pricing-service.ts`. English and
  Gujarati text under `pricing.history`; the Gujarati is a draft for the
  owner's wording review.

## Unreleased — the Android artifact CI job can run on a self-hosted runner (2026-10-11)

CI only; the app does not change.

- `Android debug artifact audit` takes `runs-on` from the repository variable
  `ANDROID_ARTIFACT_RUNNER` and falls back to `ubuntu-latest` without it, so a
  fork is unaffected. In this repository the variable names the owner's
  runner machine, which keeps the Gradle caches: the job took 28.5 minutes on
  a hosted runner and 11.5 minutes there (second run in a row). Every other
  job, the two required checks among them, stays on hosted runners.
- `docs/DEVELOPER_HANDOFF.md`, "CI and releases", says what such a runner must
  provide and why it must be an isolated machine. `scripts/workflows.test.mjs`
  refuses a self-hosted label written into a workflow.

## Unreleased — date picker library 0.24, ESLint 10 (2026-10-11)

- `react-native-paper-dates` 0.22.57 to 0.24.0 (visual changes to the calendar
  dialog; the three forms use it as before), `eslint` and `@eslint/js` 9 to 10.
  Carries the Dependabot commit of pull request 25.
- ESLint 10 reports two new kinds of error. An unused first assignment was
  removed in `OrderItemCard.tsx` and in one test. The three "Failed to read
  image file" errors keep no `cause` on purpose (the caught error can name a
  local file path and is already logged); the rule is switched off on those
  three lines with that reason. No behaviour change. No backend change.

## Unreleased — hint under a typed invoice number (2026-10-11)

- New invoice, step 1: under a number the user typed over the suggestion the
  hint said "The next number is filled in. You can change it." It now says
  "You typed this number. Clear the field to get the next number." After a
  lookup that failed the hint still asks for a typed number. Under a field the
  user has emptied there is no hint until the field is left and the next
  number arrives (it said "The next number is filled in" under an empty field).
  `src/tests/components/InvoiceNumberHint.test.tsx`. No backend change.

## Unreleased — owner decisions of 2026-10-11

Needs backend migration 48 (owner decisions of 2026-10-11) for the invoice
number per financial year and for the zero charge with a reason; merge and
deploy the backend first. On a backend without it the app still suggests a
number (see below).

Racks (decision 1) — no backend change
- A rack is any text. The rule "Floor/Chamber or Rack/Floor/Chamber" is gone
  from the item form, from the Save button of a line and from the checks before
  the review and before saving, in a new GRN and in an edit. A GRN whose lines
  were stored with racks such as "C3" or "20B" can be edited and saved again;
  before, such a line held the whole edit back. Only the length is still
  checked (30 characters, what the server column holds).
- The Floor and Chamber chips are optional. Each chosen chip adds its own
  "/Floor" or "/Chamber" after the typed text, and a second tap on a chosen
  chip takes it off again. A chip that is shown as chosen is part of the rack:
  a floor chosen alone gives "20B/F1" (it used to be highlighted without being
  saved, once the format rule no longer forced the second chip). The value
  next to the "Rack" label is what will be saved.
- The text is kept exactly as it is typed. The chips never take characters out
  of the text field: "R5/F2/C21" typed key by key used to be saved as
  "R51/F2/C2", because "R5/F2/C2" ends in a floor and a chamber from the chip
  lists and the form moved "/F2/C2" into the chips before the last key. The
  rack is now split into text and chips only when a line is put into the form
  (a stored rack that ends in a listed floor and chamber is shown as text plus
  chips; every other rack is shown whole in the text field), never while it is
  typed. Opening another line no longer shows the chips of the line edited
  before.
- A space can be typed at the end of the rack text ("ROW 3" could not be typed
  in one go); spaces at the two ends are dropped when the line is saved.

Invoice number per financial year (decision 2) — backend migration 48
- New invoice: the suggested number is the next one of the financial year of
  the invoice date. The app sends that year to
  `get_next_invoice_number(p_fin_year)` as the calendar year it starts in
  (2026 for April 2026 to March 2027).
- When the invoice date is moved into another financial year the next number of
  that year is asked for and replaces the suggestion. A number the user typed
  is never replaced.
- While the number is being asked for (a new form, or after the date moved to
  another year) the field is empty with a spinner, the hint reads "Getting the
  next invoice number…" and "Next" waits. The suggestion of the year before
  leaves the field at once; it used to stay there, editable, until the answer
  came, and could be saved as a number of the new year. The field can still be
  typed in: a typed number is kept and ends the wait.
- An emptied field gets the suggestion of the form's financial year again when
  the field is left, or when "Next" is pressed with the field empty (the
  number is asked for first, instead of a message about a missing number).
  Nothing is put into the field while the user is in it: an answer arriving
  between two key presses would be typed into. After a lookup that failed the
  form does not ask again by itself; it asks for a typed number.
- When the server has no number for that year ("No invoice number is left in
  financial year ...") or cannot be reached, the field is emptied and the hint
  reads "Couldn't get the next number. Type the invoice number." A suggestion
  made for the year before does not stay in the field.
- An answer that arrives late is not used: not over a number typed meanwhile,
  not for a year the form has left, not in a form that was discarded.
- A server without migration 48 refuses the parameter (PostgREST `PGRST202`);
  the app then asks once more without it and gets that server's number, which
  is counted across all years as before.
- An answer that is not a number is treated as "could not get the next
  number"; it used to be shown as 1.

Zero charge with a reason (decision 3) — backend migration 48
- An invoice line may have a storage charge of 0. The items step of a new
  invoice and of an edit no longer refuses such a line. A duration of 0 is
  still refused, in a new invoice and in an edit, with a message that speaks
  of the duration only: "1 item has a duration of 0. The duration must be
  greater than 0."
- Edit, items step: every other failure of the items check is reported in its
  own words ("Duration must be at least 0.5 months", "Days cannot be
  negative", "Tax cannot exceed 100%", ...), each once, as the new-invoice
  form does. The edit form used to answer all of them with one fixed sentence
  about the duration, which named a rule the line already met. That sentence
  (`invoice.items.checkPricesMessage`) is removed.
- Review step (new invoice and edit): while a line has a charge of 0 the
  summary shows "Reason for zero charge" under the discount reason, built the
  same way (500 characters, several lines). Staff must fill it in: the label
  reads "Reason for zero charge (required)" with a red border, and Save answers
  "Enter a reason for the zero charge". Administrators and supervisors may
  leave it empty. Without such a line the field is not shown.
- Before saving, every role is told when something is free. The question
  "Save invoice N?" / "Update invoice N?" ends with one more line while lines
  have a charge of 0: "1 item has a charge of 0." or "3 items have a charge of
  0." ("૧ આઇટમનો ભાડાનો દર ૦ છે."). An item without a price in the price
  list arrives with a charge of 0 too, and an administrator or supervisor, who
  needs no reason, would otherwise save it as free without a word about it.
  Nothing new is refused: the reason stays optional for them.
- The reason goes to the server as `zero_charge_reason` in the header of
  `save_invoice` and `update_invoice`, only when a line has a charge of 0
  (trimmed; `null` when nothing was written). Without such a line the key is
  left out. Who gave the reason and when is recorded by the server.
- Edit: the stored reason is read from `get_invoice_detail`, shown in the
  field and sent back with the update as long as a line has a charge of 0,
  unless the user changes it. The server asks staff for a reason on every save
  of such an invoice, also when someone else made the line free, and takes an
  empty reason from an administrator or supervisor as "remove it". The app
  never clears the text itself; erasing it is the user's doing.
- "A charge of 0" is decided after rounding the charge to two decimals, as the
  server decides it: the reason field, the staff rule, the `zero_charge_reason`
  key, the line in the save question and the total of 0 all use the one test
  (`isZeroChargeLine`). A charge the money fields cannot produce, such as
  0.004, counts as 0 on both sides; 0.005 is 0.01 on both sides.
- New invoice: the reason belongs to the GRN it was written for. When another
  GRN is chosen in the same form the reason field starts empty again (it used
  to keep the text, which then met the staff rule for the new GRN's free lines
  with a reason about other goods). Choosing the same GRN again keeps it; so
  does an invoice that is being edited.
- The server's refusal "Enter a reason for the zero charge" is shown in
  Gujarati as its own sentence.
- Group rates no longer undo a free line. On the items step a group field
  ("Charge", "Labour", "Tax" above the lines of an item) sets that one rate on
  the lines of the group; the two other rates stay on each line as they are.
  Before, every group edit sent all three group fields, and for an invoice
  opened for editing those started as the average of the stored lines: with a
  free line beside a line at 5, changing the group tax made both lines 2.5,
  the reason field disappeared and the update dropped the stored reason. A
  group field now shows the rate its lines share, or stays empty with the
  placeholder "Mixed" ("જુદા જુદા") when they differ; it never shows an
  average. Typing a group charge still gives that charge to every line of the
  group (a line whose charge was typed on the line itself keeps it, as before).
- An invoice on which nothing is charged (every line has a charge of 0, no
  labour, no discount) may be saved with a total of 0. For every other invoice
  the total must still be more than 0: a discount that takes a charged invoice
  down to 0 is refused with "Total must be positive", also when one of its
  lines is free.

Android Back on the first step of a create form (decision 7) — no backend change
- New GRN, new dispatch, new invoice: the Back key on step 1 left the form
  without a word and kept what was typed out of sight. Once something was
  entered it now asks before discarding, with the question the X in the header
  ends in: "Discard this GRN?", "Discard this dispatch?", "Discard this
  invoice?". "Discard" does what it does after the X (the form is emptied, the
  list is shown); "Keep editing" stays. With nothing entered Back leaves for
  the list at once, as before.
- What counts as entered. GRN: a customer, a sender, a vehicle number, a note,
  a photo or a line. Dispatch: a customer, a vehicle number or a note (a typed
  vehicle number alone used to be dropped without a question). Invoice: a
  chosen GRN or a typed invoice number. What the form fills in itself (number,
  date, supervisor) does not count.
- New dispatch: the X asks once. It used to ask twice on every step: the
  header's "Cancel dispatch", then the step's own "Discard this dispatch?"
  dialog (on steps 1 and 2 once something was entered, on step 3 always). As
  in the GRN form since the fix above, the header asks the one question and
  the step discards: "Discard this dispatch?" with "The details you entered
  will be lost." on step 1, and with "The N items you added will be lost." on
  steps 2 and 3 once a line was added. The buttons are "Keep editing" and
  "Discard". Editing a dispatch already asked once and is unchanged.
- An open picker comes first. While a sheet is open on step 1 (sender,
  customer, supervisor, the GRN picker of an invoice), Back closes the sheet
  and nothing else: no question, and the form is not left. The form's Back
  listener used to be taken off and put on again each time the screen drew
  itself, which put it ahead of a sheet opened in between (React Native asks
  the listener added last first); Back then left the form, or asked to
  discard, with the sheet still open. `useBackHandler` now adds one listener
  when the screen comes into focus and keeps that one until the screen is
  left, on every step that uses it; what Back does is read when it is pressed.
  The sheets add theirs when they open (checked for `SearchableBottomSheet`
  and `CustomerSearchBottomSheet`); the date picker, the alerts and the
  confirm dialogs are native modals, which take Back themselves.
- Steps 2 and 3 are unchanged: Back goes to the step before. The edit forms
  are unchanged.
- One mechanism for the three forms: `useFirstStepBack`
  (`src/hooks/useFirstStepBack.ts`). The GRN, dispatch and invoice headers ask
  their own question through it (`backOnFirstStep` on the step header), so the
  X and Back cannot drift apart.

Found by the device check of these changes (2026-10-11)
- A dialog that only informs ("Enter a discount reason", "Enter a reason for the
  zero charge", "Check the discount" and the like) showed an empty outlined
  button beside "Close". `ConfirmDialog` drew its cancel button even when the
  screen passed an empty cancel text. It now shows one button.

## Unreleased — pickers that never opened (supervisor, dispatch item and lot, item catalogue, change log)

No backend change.

- Six bottom sheets that are shown by a flag asked the sheet library to dismiss
  them while they were still hidden, starting with their first render. With
  `@gorhom/bottom-sheet` 5.2 that leaves the sheet in its "dismissing" state,
  and a sheet in that state does not render when it is presented, so the tap did
  nothing and no error was shown. Affected: the supervisor picker on the GRN and
  dispatch forms and the customer pickers built on the same component
  (`SearchableBottomSheet`), the dispatch item picker, the dispatch lot picker,
  the item catalogue browser and the change log.
- They now go through `useModalSheet` (`src/hooks/useModalSheet.ts`), which
  dismisses a sheet only while it is on screen. A test keeps any
  `BottomSheetModal` from being dismissed through its ref directly.
- Seen on a phone on 2026-10-11: the supervisor picker opens with and without a
  chosen supervisor and opens again after a choice; the dispatch item and lot
  pickers open and list the lots of the chosen GRN; on an order, "Add items to
  order" and "View order history" open, the first of them twice in a row.

Also found by the same device checks
- Leaving a GRN form with the X in the header asked "Discard?" twice: the
  header asked, then the step asked again. The header now carries the step's
  own message (how many items would be lost) and the step no longer asks.
- New invoice: when the next invoice number could not be fetched and the user
  typed one, the hint under the field changed to "The next number is filled
  in. You can change it." It now keeps saying that the number could not be
  fetched.

## Unreleased — follow-ups to backend migration 47 (GRN edit retry key, supervisors and access, supervisor picker)

Needs backend migration `00000000000047_review_followups.sql`; merge and deploy
the backend first. On a backend without it the app still saves an edited GRN
(see the first point), and a supervisor is held to the same limits by the app
alone.

GRN
- Saving an edited GRN sends an idempotency key (`update_grn`,
  `p_idempotency_key`). A Save repeated after no answer came back carries the
  same key, and the server answers with the result of the first one and applies
  nothing a second time. The app takes that answer (`"idempotent": true`) as a
  normal save, so the photos of a line added in the edit still go up under the
  line's saved id. A key is used again only by a Save that repeats the request
  sent last: a new one is made when the edit form loads the GRN, after every
  save the server answered with success, and whenever the form differs from
  what was sent last, also when it is changed back to an earlier state.
- The check added before ("which lines does the server hold?") stays, before
  every Save that follows one with no answer. It covers a form that was changed
  in between, and a server without the parameter. The saved ids it finds go
  into the request; the key is still the one of the Save that got no answer.
- A server that has not applied migration 47 refuses the unknown parameter
  (PostgREST `PGRST202`) before running anything. The app then sends the same
  request once more without the key. This costs one extra request per save on
  such a server.

User management
- A supervisor is no longer offered to activate a user, or to change anything
  on a user who is not active: the role, the status switch and the customer
  assignments are locked, with the note "This user has no access. Only an
  administrator can give it back or change this user." The server now refuses
  these (`ENROLLMENT_NOT_APPROVED`). The user list and details carry `active`
  only, not the state of the access request, so "not active" is what the app
  goes by. An administrator sees no change.
- A supervisor who deactivates a user is told beforehand that only an
  administrator can activate them again.
- The two new refusals have their own sentences in English and Gujarati:
  `ENROLLMENT_NOT_APPROVED`, and `ENROLLMENT_PENDING` (a role change on an
  access request nobody has reviewed yet, refused for every caller).

Supervisor picker
- `get_supervisors` gives staff rows without a mobile number. No change was
  needed: the picker is the only reader, and it has kept the id and name only
  since the number was taken out of its rows. A test now reads rows of the new
  shape.

Not done here: an administrator who opens a pending access request in user
management can still try to change its role and gets the new sentence; the
screen cannot lock the role beforehand because `get_user_details` does not say
that a request is pending (backend).

## Unreleased — second review of the 2026-10-10 fix branch (session, reports, GRN, invoice)

No backend migration is needed for these changes. One follow-up was open on the
backend: `update_grn` had no idempotency key (see "Not done here"; done in
backend migration 47 and the entry above).

Session and requests
- Every request has a time limit, where requests are sent (`gatedFetch`): 30
  seconds for a read, 60 for a write, 120 for an upload and for the document and
  print functions. A request on a connection that never answers stayed in flight
  until the app was closed, and a hung save kept "Change facility" answering
  "busy". The earlier limit lived in `callRPC`, which no screen called; it is
  removed.
- A session renewal whose answer is lost to the network is sent again with the
  same token: at once, then 2, 5, 10 and 20 seconds later in the background.
  Only a renewal the app itself timed out was repeated, so a dropped connection
  could still end in a forced sign-out. The repeat after a timeout waits 5
  seconds (a start of the app waited 30 seconds on a server that hangs, now 20).
- A token is renewed a tenth of its lifetime before it expires, five minutes at
  most. With the fixed five minutes a facility with `access_seconds` of 300 or
  less had its session renewed on every check and every request.
- The start-up guard navigates only once the root navigator is ready.

Reports and lists
- Report customer picker (customer accounts with several customers): the rows
  show the customers' names. They all read "Customer", because the profile a
  sign-in stores carries ids only. If the names cannot be read the picker says
  so, with Try again.
- Dispatch list of a customer account: a long history is collected five pages at
  a time instead of one after another.
- Gujarati: the "history limited" notice says વેપારી like the rest of the app.

GRN
- Only the prepared copy of a photo is ever uploaded. A photo whose preparation
  was still running or had failed was sent at Save as the original camera or
  gallery file. Save is now held until every photo is ready, and a photo that
  could not be prepared has to be removed or added again.
- A photo from the in-app camera is limited by its longer side (its size was not
  known, so only the width was limited).
- Editing: when the photos of a GRN cannot be read, the form does not open
  (Try again). It opened without them, and the next Save deleted them. Only
  confirmed photos are loaded.
- Editing: when a Save gets no answer, the form says the GRN may or may not be
  saved. The next Save first asks the server which lines it holds, so a line
  added in the edit is not added a second time; it is refused while the server
  cannot be asked.
- Creating: a form that created its GRN cannot create it again; closing the
  print dialog returns to the success dialog.
- A GRN or dispatch number that is taken still stops step 1 after the step was
  left and reopened. The form hooks no longer log the typed number or the
  user's name.

Invoice
- Editing: a discount reason you typed is never cleared or replaced by the app.
  It was wiped whenever the amount passed through the saved amount, which for an
  invoice saved without a discount was every time the field was cleared.
- A rate cell that is closed while it holds a refused value no longer keeps Next
  from working.
- The group tax field starts with the tax as stored (2.5, not 3).
- Editing: an invoice does not open when its GRN's pricing mode cannot be read
  (Try again). It opened with every line priced as monthly.

Not done here: `update_grn` should accept an idempotency key as `save_grn` does
(backend); a group whose lines have different rates still gets the group's
average on every line when one group rate is changed; whether a charge of 0 is
allowed on an invoice line (both forms refuse it today) is the owner's decision.

## Unreleased — dependency gate, install check, workflow pins and search logs from the 2026-10-10 review

No backend migration is needed. No dependency version changed. The details
are in docs/DEPENDENCY_SECURITY.md, first section.

- `npm run audit:dependencies` fails on any advisory at moderate, high or
  critical that is not on its list of accepted advisories. It looked at high
  and critical only. The list is the three locally repaired advisories
  (node-forge, braces, sprintf-js), each with a review date of 2027-01-10.
  **From 2027-01-11 the command fails on every branch until the list is
  reviewed** and the dates are moved or the entries removed. Low and info
  advisories are listed in the output and do not fail it.
- `npm start`, `npm run android`, `npm run ios`, `npm run web` and `npm test`
  first check that the postinstall patches are in place
  (`scripts/check-install.mjs`). An install with `--ignore-scripts` left the
  packages unpatched without a word.
- Dependabot: the packages held back from weekly version updates now get
  security pull requests. Each ignore entry names its update types.
- Workflows: every action is referenced by commit, with the release in a
  comment.
- Over-the-air updates are off by an explicit setting
  (`"updates": { "enabled": false }` in `app.json`); the native configuration
  is unchanged. A test refuses turning them on without code signing.
- Device log: the search, customer and user-profile services no longer write
  what was typed into a search, the answer of the customer, item and dispatch
  searches, the first result, or whole error objects to the console. They log
  counts, identifiers and error codes through the redacting logger.

Not done here: the `overrides` in `package.json` stay exact pins that are
reviewed by hand (ranges would change what is installed).

## Unreleased — photos, GRN logs, racks, search and Android backup from the 2026-10-10 review (low-severity items)

No backend migration is needed. Build note: the next Android build is the
first with backup turned off, and `npm run audit:artifact` now fails for a
build that leaves it on (every APK built before this entry does).

- Photos keep their shape. GRN and dispatch photos were resized to exactly
  1280 x 1280, which stretched every photo that is not square and enlarged
  small ones. Only the longer side is limited now, and a photo that already
  fits is not resized.
- The original camera or gallery file is never uploaded. When a photo could
  not be re-encoded the original was sent as it was, with its EXIF block
  (which can hold the GPS position), named `.webp` whatever it was. A GRN photo
  that cannot be written as WebP is written as JPEG and sent under that name
  and type; a photo that cannot be re-encoded at all is refused with "Failed to
  process image file".
- Racks: any floor and chamber codes are accepted. The rule was one facility's
  list (BASE, F1-F4 and C4, C7, C2, Anti-Ch), so another facility could not
  record a rack. A rack is now empty, `Floor/Chamber` or `Rack/Floor/Chamber`
  with any text in each part. The floor and chamber chips still show the same
  fixed lists; a facility with other codes types them in the rack field.
- The supervisor picker of the GRN and dispatch forms shows names only. It
  showed every administrator's, supervisor's and staff member's mobile number.
- New invoice, GRN picker: the number typed is searched for whole (it was cut
  at the first `_`), and `%` and `_` are matched as characters.
- List search: "Only the first eight words are searched." is shown when more
  are typed; the server drops the rest.
- Sign-out and server switch empty the image cache (disk and memory), so
  photos seen under one account do not stay on the phone for the next.
- Android backup is off (`android.allowBackup: false` in `app.json`). It was
  left at the default, on; only the rules added by `expo-secure-store` kept the
  app's storage out of Google backup. See docs/TELEMETRY_AND_PRIVACY.md §4.
- Device log: the GRN form, photo and details code, the pickers and the user
  administration service no longer write GRN headers (names, note, signed
  photo addresses), the whole `update_grn` request and answer, search text, the
  user list or a user's mobile number to the console. What is left goes
  through the redacting logger as identifiers, counts and error codes
  (`loggableError` in `src/utils/logger.ts`).
- Removed: `CustomerAutocomplete` and `UserAutocomplete`, which no screen used.
- Tests added for the invoice save request (exact keys), customer pincode, GST
  and PAN, the create/read/update/delete table per role, a stored customer
  filter, and the sort control of every list.
- `npm run typecheck:tests` type-checks the test files (`tsconfig.test.json`).
  It is not part of `npm run typecheck` yet: it reports 66 errors in 28 test
  files.

Not done here: an offline sign-out still leaves the session valid on the
server until it expires (needs a decision on keeping the token for a later
revocation); floor and chamber lists per facility need a server setting; the
server's search does not fold Gujarati digits itself; `get_supervisors` still
returns mobile numbers that the app no longer reads.

## Unreleased — roles, reports per account, the sign-in guard and photo removal from the 2026-10-10 review

**Needs backend migration 45** (`00000000000045_role_allowlist_alignment.sql`,
"the server admits what the app offers"). Deploy the backend first: without it
staff are refused the reports, item pricing, sensors and photo removal that the
app now offers them, and supervisors are refused every change in Users.

- One meaning of "staff". The app had two flags called `isStaff` that meant
  opposite things (administrator or supervisor in one place, the staff role in
  another). They are replaced by `isWarehouseUser` (administrator, supervisor,
  staff), `isManager` (administrator, supervisor) and `isCustomerAccount`, in
  `src/config/roles.ts`, with one table of who is offered which screen.
- Reports for staff: Stock summary, Stock aging, Customer activity, Dispatch
  activity and Invoice history open with all customers for a staff account, as
  GRN activity already did. Before, they showed "No customer linked". The
  Operations dashboard stays with administrators and supervisors.
- Reports for a customer account with more than one customer: every report
  first asks which customer ("Choose a customer"), then shows that customer;
  Back returns to the choice. Before, these accounts were sent to the
  all-customers reports, which the server refuses, and saw an error on six
  reports. An account with one customer opens it directly, as before.
- Item-wise stock sends the customer for a customer account, on the list and
  on the GRNs under an item (the per-customer request). Before, it asked for
  every customer's stock and was refused.
- Settings: Item pricing and Sensors are shown to administrators, supervisors
  and staff. A customer account no longer sees them (both ended in a server
  refusal) and has no Features section.
- Item pricing: staff can add, change and delete prices, and get the price
  pencil beside an item group in the invoice form (the server allows it from
  migration 45). A customer account cannot open the price form.
- Users: a supervisor can change the role, status and customer assignments of
  users who are not administrators. For an administrator, and for the
  supervisor's own profile, the role, the status switch and the Add and Remove
  customer buttons are not offered; the role list never has Administrator for
  a supervisor. An administrator still cannot change the own role or status.
- Signed out: every screen except sign-in, the code step, facility choice,
  waiting for approval, Terms and Privacy now goes to sign-in, also when it was
  opened by a link (reports, Customers, Items, Users, Item pricing, Sensors,
  Sort and filter and the rest showed an error with no way to sign in). The
  check waits until the stored session has been read, so a signed-in person is
  not sent to sign-in on start.
- Signed in: opening the sign-in screen (for example with Back after signing
  in) goes to the home tabs. A screen that the role is not offered (Customers,
  Items, Users, Item pricing, Sensors, Operations dashboard, Enrollment review)
  goes to the home tabs when opened by a link, instead of showing the list with
  buttons the server refuses.
- Links: a web address (`https://…`) is no longer read as a screen of the app,
  and a link that arrives during sign-in does not replace the sign-in or code
  screen.
- Photos: removing an uploaded photo in the dispatch review step that the
  server refuses, or that fails, now says why and keeps the photo. Before, the
  photo disappeared from the form and was still on the dispatch. A refused
  removal names the reason ("You do not have permission…") instead of "check
  your connection".
- GRN and dispatch details: a supervisor without a mobile number in the answer
  (the server no longer sends it to customer accounts) is shown by name, with
  no Call action.
- Invoice details load again when the screen comes back into view, so Back
  after an edit shows the new amounts.
- Smaller: Edit and Delete in the detail screens are hidden unless the screen
  says the role may; a detail tab's badge is read as "Images, 3" (it said
  "3 items" for every tab); the photo filter chips of a GRN keep screen-reader
  focus when tapped; GRN and dispatch photos are no longer written to the
  device's image cache (their addresses change on every load, so the copies
  were never reused); a failed dispatch-history load on a GRN shows the app's
  words, not the database's; the profile, own-profile edit and item edit
  screens no longer write names, ids and whole records to the device log.

Not done here, each needs something outside this change: a signed-out or
wrong-role redirect has unit tests but was not run on a phone; the price form
still downloads up to 500 prices to show one (needs a server filter by price
id); photos cached by earlier versions stay in the image cache until the
system evicts them; the tabs still restore the session a second time on start.

## Unreleased — reports, dates, list filters, sign-in limits and the build audit from the 2026-10-10 review

Works against the same backend migrations as the entries below (up to 44). No
new migration is needed, but two things are only fully right after a backend
change that has not been made yet; they are listed at the end.

- Reports: a report the server refuses (no permission for the customer, or a
  fault inside the report function) now says so, with the reason. Before, every
  report showed "0 GRNs / 0 stock / 0 invoices" as if there were nothing. The
  same for the recently ordered items of a customer and the GRN picker of the
  dispatch form, which showed an empty list. The Operations Dashboard names the role refusal.
- GRN date: a date chosen in the date picker is saved as that day. Before, it
  was saved as 18:30 UTC of the day before, so the reports counted the GRN a
  day early and stock aging was a day high. A GRN saved that way is put right
  the next time it is edited and saved.
- New dispatch: the default date is today as a day, like a date chosen in the
  picker. A dispatch made between midnight and 05:30 was filed under the day
  before.
- Date filters on the GRN, dispatch and invoice lists cover the chosen days in
  Indian time whatever the phone's time zone is. For customer accounts, a GRN
  date filter with only "from" or only "to" now filters (the server ignored a
  range with one end).
- Reports: "Last 120 days" and the other periods cover the same days in every
  report (Customer Activity covered one day more).
- Orders queue: an order whose items cannot be loaded shows the reason and
  "Try again". Before, the card asked the server again without end while it
  was open.
- GRN details, Dispatches tab: a GRN line saved without a weight no longer
  breaks the tab. The Items tab no longer shows "0 kg" for such a line.
- Search and filters:
  - a number range typed in small letters ("a0010-a0020") or the wrong way
    round finds the documents; before, it found nothing while the chip showed
    the range as applied;
  - two dates ("01/04/2025 - 31/03/2026", "1 apr to 30 apr") are read as a
    range;
  - Gujarati, Devanagari and Arabic-Indic digits are read as 0-9 everywhere,
    also in the Package and GRN-number filters;
  - the invoice-number filter shows numbers as written (1200, not 1,200 or
    ૧,૨૦૦);
  - one letter in a search field shows "Type at least two letters to search";
  - "Today" follows the calendar when the app stays open past midnight, and
    the invoice Year filter has the new financial year from 1 April;
  - a customer taken away from a customer account is dropped from its stored
    filter;
  - the "Recent" searches are forgotten when a session ends.
- Sign-in (backend migration 44): when the server says how long to wait for
  another code, the countdown starts from that time (60 seconds, or 15 minutes
  for a number that has used up its hourly codes). "Too many codes requested"
  and "Too many new access requests today" have their own messages.
- Users: the last administrator cannot be deactivated, given another role or
  delete the account; each case has its own message (the role and status
  screens showed the code `LAST_ADMIN`).
- Messages from the server in Gujarati: an invoice whose dispatch lines
  changed, a discount above the invoice amount, a missing discount reason, a
  wrong mobile number and a missing customer assignment are named. An English
  sentence that contains a Gujarati item name is no longer shown as it is.
- A search answer that arrives late no longer replaces the results for what is
  typed now (shared pickers, report customer search). A dispatch card shows
  its changed lines after a reload. A request the server refused for the
  session or permission is not repeated three times before the message.
- Privacy: the report services no longer write the request, the answer or the
  token state to the device log; list load errors are logged in development
  only.
- Build check: `npm run audit:artifact` fails on any Android permission that
  is not on the reviewed list in `scripts/artifact-audit.mjs`
  (`EXPECTED_ANDROID_PERMISSIONS`), not only on the blocked ones. A dependency
  upgrade that adds a permission now needs a decision: block it in `app.json`
  or add it to the list.

Still open on the backend (the app cannot fix these):

- The report RPCs bucket dates with `::date` in the database's time zone,
  which nothing pins (migration 41 pinned only the invoice duration to
  Asia/Kolkata). GRNs that were saved with a picked date before this change
  are stored at 18:30 UTC of the previous day and stay one day early in the
  reports until they are edited, or until the report functions use the
  business date or a migration moves those rows.
- `get_customer_grn_items` and `get_customer_dispatch_items` ignore a date
  range that has one end; the app fills the other end in.
- The Package filter matches differently on the GRN list and the dispatch
  list (M4-13), and customer accounts' lists are still paged by offset (M9-7).

## Unreleased — sign-in session, profile, customer lists and crash reports from the 2026-10-10 review

Backend migrations that belong with this: 42 (`direct_write_guard`), 43
(`image_paths_and_document_expiry`) and 44 (`auth_hardening`). The app works
against a server without 44, but only with it does a lost refresh answer no
longer sign the user out. Customer accounts still cannot search or sort their
dispatches and invoices on the server: the list RPCs that can
(`get_dispatch_list_with_items`, `get_invoices_list`) are for warehouse roles,
so that part is done in the app until the backend offers it.

- Slow network: when the app stops waiting for a session renewal (15 seconds)
  it asks once more with the same token instead of keeping a token the server
  has already replaced. Before, the next renewal signed the user out.
- Wrong device clock: a phone whose clock is hours fast can sign in, and a
  phone whose clock is slow no longer gets a stretch of failing requests every
  hour. The app follows the server's clock for token expiry, and when the
  server says a token has expired it renews the session and repeats the
  request if it was a read. A save is not repeated by itself; it can be tried
  again at once.
- A session that the server refuses is also ended on the server. Signing in
  while another session is still stored ends that session on the server too.
- "Change facility" is no longer blocked by a list that is still loading or
  hanging: only a save in progress holds it back. A request the app has
  stopped waiting for is cancelled.
- After the app starts from its stored profile it checks the profile with the
  server, so a changed role or customer assignment shows without signing in
  again.
- Profile: changing your own name works (every save was refused by the
  server). A save that changes nothing is reported instead of called a success.
- Customer accounts, dispatches and invoices: the default dispatch list loads
  one page from the server. Sorting, searching, paging and the "Show N" count
  use one download of the customer's history for two minutes instead of one
  download each; pull down to read it again. A search reaches dispatches
  older than the newest 1000, and if a customer has more than 10000 the list
  says that only the newest are searched. Today's invoices are no longer
  hidden on a device whose date is behind.
- New invoice: going back to step 1, or looking at the GRN and returning, no
  longer resets rates typed on step 2.
- New dispatch: photos that do not upload after the dispatch is saved are
  named, with "Try again", instead of a clean "saved".
- GRN: the server's photo refusals (a photo that is not in the receipt's own
  folder, not in storage, already attached elsewhere) are shown in the app's
  language. A new GRN is saved without an image list; its photos follow.
- Searches: a comma, bracket, `%` or `_` typed into the customer list filter,
  the GRN number search or the price form's item search is searched for as
  typed.
- Customers, Items, Users and the change log now sign out when the server
  says the session was revoked, like the other screens.
- Server address: an address that forwards to another server is named as such.
- Privacy: crash reports (when a facility has turned them on) no longer carry
  the raw text of an error, which could include a phone number or a row from
  the server. Customer rows and search text are no longer written to the
  device log. The recent-customer, recent-sender and recent-item lists are
  removed whenever a session ends, not only on "Log out".

## Unreleased — invoice, pricing and customer fixes from the 2026-10-10 review

Needs backend migrations 39 (`dispatch_lot_ownership`) and 41
(`invoice_line_rules`); merge and deploy the backend first. Without 41 the
server does not yet refuse a second invoice for a GRN or a rate outside the
range, and the Line items tab shows a one-time GRN's lines with the old
monthly amounts.

- Invoice totals are the server's. After a save the dialog shows the total the
  server stored (read back when the save does not return it); if it differs
  from what the form showed, the dialog says so, and if it cannot be read no
  amount is shown. The form's own total is labelled "Estimated total", also in
  the confirmation.
- "One-time charge" is no longer a switch on the invoice. It is shown
  read-only and comes from the GRN's pricing mode, which is what the server
  charges by: a one-time GRN is charged once per unit, without duration and
  without labour. Change it on the GRN.
- Invoice details, Line items: each line shows the tax and total the server
  computed, so the groups add up to the invoice. A line whose GRN item is not
  known is no longer merged with another line of the same name and quantity.
  Breakdown: a billed dispatch opens by its id (the link never appeared before).
- Editing an invoice: viewing the GRN and coming back no longer replaces the
  saved line rates with the current price list or forgets the stored discount
  and its reason. When the discount is changed, the recorded reason is taken
  out of the field and a new one has to be written; typing the stored amount
  again puts it back. The reason field stays when a discount is set to 0.
- Rate fields (charge, labour rate, tax) keep what is typed, so "5.50" and a
  tax of "2.5" can be entered. A value that is not a number, is negative or is
  above the server's range (charge and labour rate 0 to 999999, tax 0 to 100)
  is reported under the field and not stored; "Next" waits until it is
  corrected. "1,500" is no longer read as 1.
- Discount field: a discount above the invoice amount, or text that is not a
  number, is reported and Save waits; on leaving the field it shows the
  discount the invoice really has. On Android it opens the number keyboard.
- Before a new invoice is saved the app checks the GRN again and says so when
  it was invoiced meanwhile or its dispatches changed. The server's refusals
  ("GRN is already invoiced", "A dispatch line is already on another invoice",
  the rate ranges, "Cannot delete an invoice that has payments", and the
  customer-ownership refusals of migration 39) are shown in the app's language.
- The default invoice date, financial year and the "not in the future" limit
  follow the current day when the app has been open past midnight or past
  1 April. The default dispatch date does the same.
- Opening the price form from an invoice line no longer creates a price: the
  customer's existing price opens for editing, otherwise an empty form filled
  from the line, and the price is created only by Save. The pencil is shown to
  administrators and supervisors only, and the price form itself refuses
  everyone else. The price form no longer accepts "1,250" as 1 or text that is
  not a number.
- Customers: a 10-digit mobile number that begins with 91 is accepted and
  shown in full. A failed deactivate or restore is reported; the app no longer
  writes the customers table directly when the server call fails.
- Logs: invoice service errors are logged as code and message only, the
  customer form no longer logs name and mobile, and the logger hides the
  12-digit phone form while leaving ordinary 4-6 digit numbers readable.

## Unreleased — GRN and dispatch form fixes from the 2026-10-10 review

- Dispatch: the GRN picker lists and searches only the GRNs of the dispatch's
  customer, and a GRN of another customer can no longer be added (it was only
  flagged with a warning). The server's refusal of such a lot is shown in the
  app's language. The backend change that rejects another customer's lots when a
  dispatch is saved belongs with this; until it is deployed the block is
  client-side only.
- GRN and dispatch number fields: a number that another document already holds
  is reported under the field ("GRN A0010 already exists") and the form cannot
  move on until it is changed. Typing a number no longer resets or reloads the
  form; in edit mode the document's own number is not a duplicate. The GRN
  number drops spaces and is limited to 8 characters.
- GRN photos are changed on the server only when the GRN is saved. A photo added
  or removed while editing is no longer applied at once, so "Discard changes"
  leaves the saved photos as they were.
- A photo on a line added while editing a GRN is uploaded with the saved line.
  Adding a line in GRN edit also needs the backend fix for `update_grn` (the
  `pricing_mode` insert); merge and deploy the backend first.
- When a photo does not upload after a GRN is saved, the app names the photos
  and offers "Try again" instead of reporting a clean save.
- GRN default date and the "not in the future" limit follow the current day when
  the app has been open past midnight.
- Dispatch quantity: text that is not a whole number ("12.5", "-5") is kept as
  typed with a message, not silently changed to another number.

## Unreleased — English and Gujarati (2026-10-10)

- The app can be used in English or Gujarati (ગુજરાતી). The language is chosen in
  Settings (Phone language, English, ગુજરાતી) and, before signing in, with the
  switch on the server and sign-in screens. The change shows at once, without a
  restart; a half-typed mobile number is kept.
- In Gujarati, counts, weights, amounts, dates and times are shown in ૦-૯.
  Identifiers stay as typed in 0-9: GRN, dispatch and invoice numbers, vehicle
  numbers, GST, PAN, phone numbers and login codes.
- Numbers typed in ૦-૯ are accepted wherever a number is entered or searched.
- Printed documents (GRN, dispatch and invoice PDFs and prints) and the login
  SMS stay in English. The terms of service and the privacy policy stay in
  English.
- Text typed by people (customer, item and package names, notes) is never
  translated.
- The words follow `docs/GUJARATI_GLOSSARY.md`; how to add or change text is in
  `docs/I18N.md`.
- Needs no backend change.

## Unreleased — list search and new filters (2026-10-10)

- GRNs, Dispatches, Invoices, Orders and the Queue have a search field. Every
  typed word must match; a date ("7 Oct"), a number range ("A0010-A0020") or a
  financial year ("FY 2026") typed there becomes a filter chip.
- Filters are one row of chips under the search field, with a full "Sort and
  filter" page for the rest. Each chip opens one short sheet whose button names
  the result ("Show 34 items"). The sort is the second chip; the separate sort
  bar is gone. Invoices can be sorted by date, number, customer or total.
- Filters that were shown but never applied now work (dispatch date range and
  package, invoice date range and several customers, item-pricing effective
  dates) or were removed (dispatch weight, invoice payment status and amount).
- Filters, search and sort last until the app is closed and are cleared on
  sign-out; "Clear all" affects the current list only.
- GRN and dispatch cards have an outline and a footer reading "Tap for item
  details".
- Removed: the customer dispatch history screen (nothing opened it) and the old
  filter sheet, sort bar and filter store.
- Needs backend migrations 31–37 (document number order, list search, invoice
  and dispatch filters). Deploy the backend first: on an older backend the
  search and the new filters are ignored or refused.

## Unreleased — invoice discount reason (2026-10-09)

- The invoice review step has a "Discount reason" field whenever there is a
  discount, and the reason is sent with the invoice (`discount_reason`). Staff
  must fill it before submitting a new or changed discount; an edit that keeps
  the saved discount does not ask again. Matches backend migration 30, which
  records the reason and who set the discount; older backends ignore the field.

## Unreleased — dispatch photos after submit, registration suggestions (2026-10-09)

- A submitted dispatch's Images tab has an Add Photo button for admin,
  supervisor and staff (testvm2 known issue 4). Photos could only be attached
  in the create flow's review step, below the item list, and a dispatch that
  went in without one could not get one later. It uses the existing
  register/upload/confirm dispatch photo flow, as GRN details already does.
- Vehicle registration suggestions appear only after you start typing (testvm2
  known issue 5). An empty dispatch or GRN form showed the server's most-used
  registration in full where the placeholder belongs, so it looked like a value
  left over from a previous session. Form drafts were already cleared on
  sign-out.

## Unreleased — revoked sessions after a key rotation (2026-10-09)

- After `rotate-keys.sh` the app now signs out and returns to the login screen
  instead of showing empty lists and raw errors (testvm2 finding 9). The
  gateway (Kong 3) rejects the old key with `401 {"message":"Unauthorized"}`,
  which the app did not recognize; a refresh refused that way was treated as a
  network failure, so even a cold start kept the dead session. Every request
  now passes through one check that ends the session once on a gateway key
  rejection; the existing forced sign-out reloads the server configuration, so
  the next login uses the new key. An expired access token still refreshes.
- Customers shows "Unable to load customers" with Retry when the list fails,
  instead of "No Customers / Create one to get started".

## Unreleased — orders screen review fixes (2026-10-09)

Requires backend migrations 28 and 29 (`supabase-warehouse-template`).

- The orders list, the order queue and the item catalog (browse and search) load
  more rows as you scroll, instead of stopping at 200 orders or 50 lots.
- A quantity shows SAVED only after the server stores it; a refused change
  reverts to the stored quantity.
- Removing a cart line uses the `remove_item_from_order` RPC, so removals appear
  in the order history.
- Staff accounts see the Queue tab and can work every customer's cart.
- Recent dispatches on the order screen are sorted by date (the sort key was
  ignored before). Catalog lot photos now appear.
- A refused item search shows as an error instead of "no items".
- Catalog submit no longer removes fulfilled lines it never showed.
- Removed unused order service methods (`createDispatchFromOrder`,
  `getOrderDispatches`, `getOrderSummary`, `isOrderEmpty`).

## Unreleased — gateway source-demo closure (2026-09-23)

- Recorded the reviewed mobile/backend merge checkpoint and successful exact-main
  CI in the handoff and native acceptance records.
- Kept the complete and affected iPhone observations tied to their tested SHAs;
  documented runtime equivalence and the separate production gates.

## Unreleased — iPhone USB Realtime transport (2026-09-23)

- Forward authenticated Realtime WebSocket upgrades through the checkout-owned
  USB relay without broadening its fixed loopback destination or USB binding.
- Cover bidirectional frames, gateway rejection, forbidden upgrade paths and
  socket cleanup. Previously HTTP worked but automatic updates could not cross
  the relay. Device acceptance is recorded in the archived native acceptance
  record (see `docs/HISTORY.md`).
- Add accessible Refresh actions to Orders and Order Queue, including empty
  states, so API fallback does not depend on a scroll gesture. Show busy state
  and suppress repeated presses during refresh.

## Unreleased — order/cart live updates

- Refetch order lists, supervisor queues and carts on authenticated order events
  and reconnect, with session cleanup and foreground/network lifecycle handling.
- Keep stock/invoice subscriptions and production capacity acceptance outside
  this change; see `docs/ORDER_LIVE_UPDATES.md`.

## Unreleased — local Android artifact readiness (2026-09-22)

- Added a native APK audit for forbidden archive paths and embedded material,
  Android permissions, public certificates, artifact hashing, and required
  third-party notices.
- Built and audited a fresh development APK, documented the separate exported
  icon-font inventory, and kept release signing/store review open.
- Extended CI with Expo Doctor and a native debug build/audit job; no APK is
  uploaded or published.
- Linked the companion backend's provider-independent readiness evidence and
  preserved the immutable source-demo release tags.

## Unreleased — iOS acceptance handoff (2026-09-21)

- Reconciled the final handoff records: all local source-demo acceptance and
  source-only attribution items are closed, while production distribution,
  deployed retention/telemetry and optional integrations remain separate gates.
- Closed the complete physical-iPhone source-demo matrix on the final merged pair:
  PR #18 / `9ba56ff122dc38dc57d6100de4c27599023d22b1` with backend PR #13 /
  `cf18f1e43ab613310b1b13339ab97e8533861f9b`; exact-main CI and affected
  iPhone reruns passed.
- Added tracked checkout-owned USB-only iPhone onboarding, definitive
  revoked-session logout, per-GRN customer dispatch history, invoice-to-GRN
  navigation, stable order targeting and focused regressions.
- Replaced the continuation handoff with durable acceptance evidence and recorded
  the end-user pricing, code-level billing-day and PDF/cold-storage branding
  customization boundaries.
- Repaired assigned-customer GRN and recent-dispatch history views without
  widening staff RPC grants. Customer responses are explicitly normalized,
  pagination works across multiple assignments, and visible errors replace
  misleading empty states. The companion backend adds the guarded customer
  dispatch-list contract and extends customer GRN filtering.
- Added customer-history regression coverage and recorded fresh migration, live
  API, and paired-contract evidence. The post-release repair passed paired PR
  review, CI and Android API-36 emulator smoke on the merged pair.
- Fixed Item Pricing customer search, duplicate dispatch-lot feedback, private
  PDF URL handling and native warm-link delivery, with physical-iPhone evidence.
- Made CLI bootstrap, doctor and postinstall entry checks work through symlinked
  checkout paths, with a regression that verifies failures are not silently skipped.
- Recorded the qualified iOS acceptance result, remaining customer-view/session
  defects, physical-USB onboarding gap and pricing/PDF customization contracts.
- Preserved all published source-release tags; the changes passed paired review
  and exact-main CI.

## 0.2.2-demo — source-only prerelease (2026-09-18)

- Added Android-first clean onboarding, ownership-aware emulator/Metro guidance,
  and source-demo versus production/physical-device boundaries.
- Hardened authentication restoration, account isolation, protected navigation,
  and GRN signed-image cache handling.
- Added dispatch-number mobile contract coverage, invoice detail compatibility,
  status-bar lifecycle tests, and development-client cold-start regression tests.
- Verified 20 suites / 165 tests, typecheck, setup/dependency gates, fresh native
  debug build/install, core emulator workflows, and paired backend CI.
- Reconciled public onboarding, acceptance scope, maintainer redistribution
  attestation, tracked artwork provenance, and third-party icon/font notices.
- Restricted the release workflow to the exact `v0.2.2-demo` tag with positive
  and negative regression coverage; publication contains source archives only.

## Unreleased — second-pass review

- Documented incomplete backend integration, inactive CI, and dependency findings.
- Removed Docker/private-key inspection from setup; added read-only bootstrap checks.
- Fixed SecureStore config authentication, legacy JWT decoding, and customer table
  queries, with regression tests and corrected native/device setup instructions.

## 0.1.0

Initial source preview; not verified as a working end-to-end application.
