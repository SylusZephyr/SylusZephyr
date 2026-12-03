# Revive engineering plan

The standard: every screen should hold up next to the best apps in its category
(Apple Health, Oura, Yazio, Headspace) on a cheap Android phone, in Chinese and Urdu,
offline. Work goes top to bottom. An item is done only when its check passes, and it ships in a
release with signed builds.

## How work is done

1. Pick the first unchecked item below.
2. Measure before changing: a screenshot, a test, or a number.
3. Make the change in the smallest coherent commit.
4. Verify:
   - `npm test`
   - `npm run test:e2e`
   - `npm run lint` and `npm run typecheck`, once phase 1 adds them
   - screenshots at phone and desktop width, in English, 中文 and اردو
5. Tick the item here in the same commit, then open a PR. Merge when CI is green, and build signed installers for each minor version.

## Phase 1 — Engineering gates

Mistakes should be caught by machines, not by the user.

- [x] Type-check all JavaScript with `tsc --checkJs` (JSDoc types for the state shape). CI fails on any error.
- [x] ESLint with a strict rule set (no unused variables, no implicit globals, eqeqeq). CI fails on any warning.
- [x] Visual regression: baseline screenshots of every screen and sheet, at phone and desktop width, in 3 languages. CI fails when a pixel diff goes over the threshold without an updated baseline. (`npm run test:visual`: 69 screenshots covering 15 phone screens, 5 desktop screens and 3 sheets, in EN/ZH/UR. The clock, data, randomness and motion are fixed, and the fonts are named explicitly, so two machines render the same. A screen fails above 0.2% changed pixels; a 2 px padding change fails 20 screens. Accept an intended change with `npm run test:visual -- --update`.)
- [x] Computed-style snapshot tool (`scripts/style-snapshot.mjs`) committed, for safe CSS refactors.
- [x] Check that every UI string has a translation (no English left in zh/ur on any screen or sheet, not only main screens).

## Phase 2 — Design system

One way to build each thing.

- [x] Token scales documented in `css/app.css`:
  - spacing (4/8/12/16/24/32)
  - type (12/13/15/17/22/28/34)
  - radius (8/12/16)
  - colour roles

  No raw pixel values outside the scales.
- [x] Remove every inline `style="…"` from views in favour of named classes. (Only data-driven values, SVG stops and the standalone print document stay inline.)
- [x] Component inventory with one implementation each: card, list row, stats strip, button (primary/secondary/ghost/sm), chip, segmented control, sheet, empty state, field. Delete duplicates (`.macro` → `.stat`, `.grid3` tiles). (See `docs/COMPONENTS.md`. 75 selectors that were defined two or three times, as later "override" copies, are now one rule each. Component rules that had drifted outside the cascade layer are back inside it. Dead variants are gone: glow and cool cards, the green button, and the mobile tab pill. There is one empty state. `npm test` fails on a duplicate selector or an unused class. A computed-style snapshot of 32 screen states showed no visible change.)
- [x] Empty and zero states for every list and chart: an explanation and one action, never a bare "0" or "No data yet".
- [x] Motion spec: tokens `--dur-fast` 150 ms, `--dur` 250 ms, `--dur-slow` 400 ms (progress fills), one `--ease`; reduce-motion makes them instant. (23 durations / 10 easings → 3 / 1; content-timed breathing and timers keep their own.)

## Phase 3 — The daily loop

What people open the app for every day.

- [x] Log a meal in ≤2 taps from Today (recents first, one-tap re-log).
- [x] Log water and coffee in 1 tap, with undo. (Coffee repeats the last drink; the toast offers Change.)
- [x] Morning check: last night's sleep pre-filled from the plan, confirmed with one tap.
- [ ] Reminders: verify that each scheduled notification fires on Android and iOS. Show the next reminder on Today.
  - Done: Today shows the next notification the phone holds (tapping it opens Reminders). The scheduler and Today read one plan (`js/reminders.js`), and notifications are now sent in the app's language (unit-tested for every reminder, prayer and fasting alert in zh/ur).
  - To do: confirm on a real Android phone and iPhone that each one fires.
- [x] Training session: resume after interruption, and screen-off safe timing.
- [x] Weekly summary that says what changed and what to do next week, in one screen.

## Phase 4 — Scale and reliability

- [x] State size and render time stay within budget with 3 years of data (already tested), and with 10 years. (10 years of full logging: 2.4 MB, unit-tested < 4 MB; first paint 270–440 ms and tab switches 13–43 ms at 4× slowdown.)
- [x] Storage quota errors are handled, with export offered.
- [x] Crash and error log viewer in Settings (local only).
- [ ] Accessibility: screen-reader pass of every flow; text size 200% without overlap.
  - Text at 200%: done. At 2× on a 360 px phone (180 px of layout), nothing on 15 screens runs off screen or is clipped by a card (e2e enforced). Data tables in the doctor summary scroll sideways. The desktop app in a narrow window drops the sidebar's keyboard hints from the tab bar.
  - Screen reader (automated): every control on 13 screens and 6 sheets has a name, each screen has one h1, and sheets announce their title as a modal dialog (fixed; e2e enforced). A manual VoiceOver pass on a real iPhone is still to do.
  - axe-core WCAG 2.1 A/AA is clean on all 21 routes and the main sheets in English, and on the five tabs in Chinese and Urdu (e2e enforced; a contrast drop on `.muted` fails it).
- [x] Low-end Android: first paint < 1.5 s and tab switch < 100 ms at 4× CPU slowdown. (Measured: first paint 150–260 ms; tab switches 10–50 ms, with 3 years of history too. e2e enforces it with 2× headroom.)

## Phase 5 — Release engineering

- [x] CHANGELOG.md generated from releases.
- [x] Version bump script that updates every place the version lives.
- [ ] Signed release builds published on version tags.
  - Done: a `v*` tag builds all apps and publishes a GitHub Release with the signed APK. The CI step that restores the signing key never ran (its `if` read an env var it could not see); that is fixed. A tag without the key now fails loudly instead of publishing an uninstallable APK.
  - To do: the owner adds the four `ANDROID_*` secrets (docs/SETUP.md, "Signed releases"); then tag v7.6.0 to confirm.

## Phase 6 — Continuous improvement

Each item comes from an audit of the running app: phone and desktop, EN/ZH/UR, compared with
the best apps in each category. Items are ordered by user impact.

- [x] Bar charts with nothing logged drew bare axes (Track: essentials, calories, protein). They now say how to fill them, like the other charts.
- [x] Week strips used English day initials (S M T…) in Urdu, because Unicode's narrow day names for Urdu are Latin letters. They now use the native short day name. The zh/ur crawl also flags lone Latin capitals, so this can't return.
- [x] Recipe page order: rating and variations came before the steps, so you scrolled past "Your verdict" before cooking. The order is now Ingredients → Steps (with the safety note) → Switch it up → Your verdict.
- [x] Train: the pelvic-floor strip showed the last 7 days (it started on Sunday on a Saturday), while the walking strip below it showed Monday to Sunday. Both now show this calendar week, the one the program counts, with days still to come dimmed.
- [x] Offline is a core promise, now that the iPhone web app is live, but no test covered it. A new e2e test opens the app once, goes offline, then loads every tab, a recipe and settings, checking that no request fails and no photo in view is broken. It fails when a recipe photo is missing from the offline cache. The live site passes the same check.
- [x] Track's calorie and protein bars had no numbers, so a day could not be read without guessing, and screen readers got nothing from any bar chart. Each bar now shows its value, and named charts (calories, protein, essentials) give screen readers a one-line summary in the app's language. Unnamed charts are hidden from screen readers.
- [x] Track overview said "0% of days active" under a heatmap full of green days whenever the logged days came before the install date: last night's sleep logged on day one, a restored backup, or sync into a fresh install. The count now starts at the first day with an essential done, if that is earlier. e2e enforced.
- [x] Weekly check-in and weight charts said "Log a few days to see the trend here", but both are recorded weekly. lineChart takes an `empty` message: check-ins say to do this week's check-in, and weight says to weigh in once a week (translated).
- [x] The Reminders list was in definition order, not time order: water at 1 PM came before the pelvic-floor session at 12 PM. The list, the calendar file and native scheduling now all follow the app's day, so 2 AM reminders come last. Unit tested.
- [x] Meal plan: "To buy" and the Shopping list button counted the whole week, so on a Tuesday you were sent to buy Monday's ingredients. Both now cover today onward. The button said "Shopping list" but silently added items; it now says "Add 35 to list", skips items already on the list, and becomes a plain link once everything is there.
- [x] Seven toasts were English in Chinese and Urdu (items added, reminders scheduled, meal logged, removed, walking level, barcode length, level-up), because a name inside a toast can't match a catalog entry. They are now in the catalog or built from translated parts, and a unit test fails on any toast that is neither.
- [x] Train week strips faded whole days still to come, so their day labels fell below 4.5:1 contrast (axe flagged it in Urdu on CI). Only the ring or bar fades now. Axe failures in e2e now name the elements.
- [x] 13 of the 16 weekly-challenge strings and 6 essential names (shown as the weekly review's focus) were English in Chinese and Urdu. The language crawl sees one challenge a week, so it passed until the week of 30 November picked an untranslated one. All are translated, and a unit test checks every challenge, essential, level title, badge and tip whatever the date.
- [x] Doctor summary: "Days logged" counted every day the app was opened, so a doctor saw "1 day logged" with nothing in it, and averages over empty days. It now counts days with something recorded. Empty Weight and Questions sections said nothing under their headings, and fluids read "— L". They now say "None yet" / "None" and drop the unit. e2e enforced.
- [x] Track: "Your patterns" asked you to log energy and mood but didn't say where (it's a Today card that only appears 4 hours after waking). It now has a "Log how you feel" button until today is logged. The week-1 goal "Book your follow-up doctor visit (Me → Medical)" gave directions instead of a link; it now opens Medical.
- [x] Urdu on desktop: the sidebar stayed on the left, the recipe's back and favourite buttons sat on the wrong sides, and switches slid the wrong way, because the layout used physical left/right. It now uses logical properties throughout, so the whole app mirrors in right-to-left. A stylesheet test fails on any one-sided left/right.
- [x] "How are you right now?": tapping Save with nothing chosen (or only a journal line) still gave the energy-log points and celebration while recording nothing. The points now need an energy, mood or appetite rating. e2e enforced.
- [x] Meal search in Chinese and Urdu listed results in English ("Chicken breast, cooked · 198 kcal · 1 breast") under a translated sheet, with an empty box where each food's picture would be. All 92 built-in foods and their portions are now in the catalog (so meals logged from search are translated on Today and Track too), calories and portion translate separately, and foods without a photo show the meal icon. App-wide search had the same gap (Recipes/Foods/Tips/Screens headings, "20 min · 650 kcal" lines, the placeholder). A new e2e test searches both sheets in both languages.
- [x] Searching in Urdu found nothing at all, and three of the five words the Chinese search hint suggests ("早餐", "睡眠", "医生") found nothing, because search only matched English (and Chinese food names). Both searches now also match names, tags, screens and tips in the app's language. e2e enforced.
- [x] Numbers weren't checked: a custom meal with blank calories logged 500 kcal silently, "-300" logged negative calories, and profile fields took any value (age -5, a 50 L water goal), which then drove the calorie, protein and fluid targets. Custom meals need 1–5000 kcal, portions are capped at 3 kg, and each profile number has a sensible range; an out-of-range value is named and not saved. Onboarding no longer continues with an impossible start weight (it becomes the first weigh-in). e2e enforced.
- [x] A logged meal could only be deleted, so fixing a portion, the time or the slot meant deleting and logging it again (Yazio and Apple Health let you edit an entry). Tapping a meal on Track now opens an edit sheet for name, calories, protein, time and slot, with the same limits as logging; moving it to a main slot ticks that essential. Built-in names show translated and stay as stored unless changed. e2e enforced.
- [x] A meal forgotten yesterday couldn't be added: logging, the meal list and editing only worked on today. Track › Food now steps back up to a week; logging, editing and deleting apply to the day shown, a past meal gets the slot's usual time, and it ticks that day's essential. e2e enforced.
- [x] Night hours: at 5 AM (after the 4 AM day change, before the planned 10 AM wake) Today offered "Log last night · 3:30–10:00 as planned?", so one tap could record a night still in progress, and the wind-down card still said "Bed at 3:30am". The prompt now appears from 2 h before the planned wake-up, and after bedtime the card says "Past your bedtime". e2e enforced with a fixed clock.
- [x] Meal search with no match was a dead end: it said "use a quick size or custom below", but those are hidden while there's a search term, and offline it didn't say that packaged foods need a connection. Now the quick sizes and custom entry show under the message, the search text fills the custom name, and the message says when the reason is being offline. e2e enforced (offline).
- [x] Track › Body showed two different weight rates on one card ("At 0.28 kg/week you reach 66 kg…" and "+0.32 kg/week · right on track"), and called anything from 0.05 to 0.4 kg/week "right on track (0.1–0.25 target)". Both lines now use the 6-week trend, and the label follows the target: on track, a bit above, faster than planned, climbing slowly or flat. e2e enforced.
- [x] The monthly recap scored every month out of its full length, so someone who started on the 24th and stayed on track every day after read "7 days on track of 30" on the 1st. It now counts from the first day used that month ("7 of 7"). Unit tested.
- [x] Weekly check-in: after each part (weigh-in, erection, mood, energy) the app dropped back to Today, so finishing all four meant reopening the card four times. The list now comes back with what's left after each save, except when a safety note (low mood or exertion symptoms) is showing. e2e enforced.
- [x] On a 320 px phone Track's five tabs don't fit, so the strip scrolls sideways. Coming back to Track drew it scrolled to the start, hiding the selected tab ("Check-ins"), so you couldn't see where you were. Any segmented control that overflows now keeps its selected segment in view after rendering, without moving the page, left to right and right to left. e2e enforced at 320 px.
- [x] A dark custom accent (navy, maroon) made links unreadable on the dark surfaces (axe: colour contrast on Today and Track). A custom accent is now lightened, keeping its hue, until it reaches 4.5:1 against the lightest surface; readable picks are untouched. axe passes for every preset and for dark, light and white custom accents. Unit tested.
- [x] The doctor summary could only be in the app's language, so an English-speaking user couldn't hand a Beijing doctor a Chinese one, and Print/Share always sent English: the print copy lived in a <template>, which translation never reached. The summary now has a "Doctor's language" choice (remembered, defaulting to the app's language) that sets the card, the printed and shared copies, the date format and the text direction; Urdu gets a taller line height for Nastaliq. e2e enforced.
- [x] Lab results showed a "typical" range but never said when a value fell outside it, so a low vitamin D or high blood pressure looked like any other line (Apple Health flags out-of-range labs). Results in the test's usual unit are now tagged "Below / Above typical range" in Medical and marked in the doctor summary (blood pressure compares both numbers; other units aren't judged). Lab names are translated. An empty doctor visit can't be saved (it used to earn points), and visit and lab dates can't be in the future. e2e enforced.
- [x] Cook mode's timer counted down one tick at a time, so in a background tab or with the phone locked (where ticks slow down or stop) a 5-minute air-fryer timer ran late, showing 4:59 after five real minutes. It now counts from an end time, catches up when the app comes back, and in the native app schedules a notification for the moment it ends (cancelled on pause, reset or close). e2e enforced with a throttled clock.
- [x] Train's program-week stepper pinned the week for good: one tap (to move ahead or back a week) and the 12-week pelvic-floor plan never advanced again, so weeks later it still prescribed the same holds. The stepper now stores a shift from the automatic week, and a week pinned by an older version is converted the same way. e2e enforced across a two-week clock jump.
- [x] Walking undo only took the minutes back: the points, the outdoors tick and a level-up that tap caused all stayed. Undo now restores each of them. e2e enforced.
- [x] A mistaken walk tap couldn't be removed once the 4-second undo toast was gone. Each day of the walking week up to today is now a button that opens a minutes editor (0–600, validated); screen readers hear each day's minutes. e2e enforced.
- [x] With sync on, a day's walking minutes and water merged as the larger of two devices' values, so a correction downwards on one device was undone by the other. Each change now records when it was made, and sync keeps the later value; copies from older versions (no time) still take the larger. Unit tested both ways.
- [x] Control practice saved with nothing chosen and still awarded points. It now asks for the number of cycles first. e2e enforced.
- [x] Undo on Today left things behind: water and a one-tap usual meal kept the points the tap earned, and a coffee logged after the cutoff stayed unticked from "No coffee after cutoff" after it was undone. Each undo now reverses its points and ticks. e2e enforced.
- [x] Track › Food: removing the only breakfast, lunch or dinner left its essential ticked, so the day counted a meal that wasn't there. It is now unticked (undo restores both). Track › Sleep's "Shift 30 min earlier" moved the whole schedule with one tap and no way back; it now has undo, which also takes back the points. e2e enforced.
- [x] Weigh-in could only be logged for today, so a forgotten weekly weigh-in was lost (Apple Health and Yazio take a date). It now has a date (up to today); picking a day that already has a weight shows it for correction. Re-weighing the same day used to compare with that day's first entry ("−0.2 kg since last time" after a typo fix); the change is now always against the weight before that day. The "Date" label on lab and visit entries was English in Chinese and Urdu; translated. e2e enforced.
- [x] Shopping list: "Move bought to pantry" showed with nothing ticked and still gave points ("0 items added to pantry"); "Clear bought" deleted items with no undo; and a single unwanted item couldn't be removed. The bought actions now appear only once something is ticked, each item has a remove button, and removing or clearing can be undone. "1 of 3 bought" was English in Chinese and Urdu (the translation check only ever saw an empty list); translated, and the visual baselines now show a list with items. e2e enforced.
- [x] Prices, the weekly budget and the grocery tips assumed China (¥, Hema, Meituan) for everyone, including Pakistan. Prices were researched for mainland China only, so outside it they are left out rather than converted: recipe and shopping prices, the budget filter and field, Chinese ingredient names, the Hema/Meituan tips and the delivery picks. Region also follows the device time zone when no prayer city is set (Karachi, Hong Kong, Shanghai). e2e enforced, and checked failing on the old code.
- [x] Chevrons on list rows (Today's weekly check-in, its sheet, Cook's plan and delivery rows, Me's recap) had no size and collapsed to nothing, so rows didn't look tappable. In Urdu, list rows, recipe rows and recipe cards aligned their text to the left, away from the icon on the right. Chevrons now have one size everywhere, and rows align to the reading start. e2e enforced in English and Urdu, checked failing on the old stylesheet.
- [x] Urdu counts read backwards: Urdu names the whole first ("5 میں سے 3" is "3 of 5"), but ten strings filled the numbers in English order, so "3 of 5 days" showed as "5 of 3" (essentials, ingredients you have, milestones, days on track, check-ins left, pantry, nights in the doctor summary), and the level card said "to level 50, 2 XP" for "50 XP to level 2". A duplicate Chinese entry for the level line is gone. Unit tested on every "# of #" string, checked failing on the old translations.
- [x] Editing a logged meal: moving the only breakfast, lunch or dinner to another slot left that meal ticked, and eating half (or double) meant working out the calories by hand. Moving now unticks the old meal when nothing else is in it, and the sheet has portion buttons (½, ¾, 1×, 1½, 2×) that scale calories and protein, as in Yazio. In Urdu the portion labels keep their reading order ("1½", not "½1"). e2e enforced, checked failing on the old code for both.
- [x] Logging a food: the running total under the grams field ("234 kcal · 5 g") stayed in English in Chinese and Urdu, and in Urdu its numbers and units came out scrambled; the translation check allowed "kcal" everywhere, so it never noticed. Portion chips read "0.5 × 1 bowl"; they now show the portion once and plain multipliers (½×, 1×, 1½×, 2×), matching the edit sheet. "kcal" is no longer exempt, and the translation check now opens a food's portion step. e2e enforced, checked failing on the old code.
- [x] Today's prayer times in Urdu: "طلوع آفتاب" (sunrise) wraps to two lines on a phone and pushed its time 24 px below the others. Each column now keeps its time on a common baseline whatever the name's length. e2e enforced in all three languages, checked failing on the old stylesheet.
- [ ] Pakistan has no price data or local delivery picks yet (Foodpanda halal options, local grocery costs in rupees).
- [x] Ingredient units ("10 pcs", "500 g", "jar") were English in Chinese and Urdu, and in Urdu the number jumped to the Chinese name. Units are translated and set in their own direction, so Urdu reads "鸡蛋 · 10 عدد". The translation check now fills the shopping list with every ingredient; that also caught the untranslated over-budget notice. e2e enforced.
- [x] Choosing 简体中文 (or اردو) on the first screen did nothing: the language was written to storage, but the app saves its in-memory state as the page unloads, and that state still said English, so the reload wrote English back. The choice now goes into the app's state before the reload, as Settings already did. e2e enforced (failed on the old code).
- [x] Ten Chinese and Urdu lines put numbers with the wrong unit, so onboarding told a Chinese user to move bedtime "3 minutes earlier every 15 days" instead of 15 minutes every 3 days (found walking through the live site in Chinese). The same swap hit the sleep pace, the wake-anchor challenge, the fluids challenge, the liquid-calories tip and two "x of y" counts. Fixed with positional numbers; a unit test now checks that every translated number keeps its English unit (it flags all ten on the old files).
- [x] Urdu text was set at 1.75 line height, tight for Nastaliq: on the live onboarding the lines of a paragraph crowded each other and the step title nearly touched the progress bar. Urdu body text is now 2 and headings 1.8; every Urdu screen re-checked by eye and the 200% text-size checks still pass.
- [x] Track's 6-month calendar was headed "6 months of showing up" (Chinese: 坚持了 6 个月, "kept at it for 6 months") on a new user's first day, above six months of grey squares that looked like missed days. Found on the live site in Chinese. The heading is now "Last 6 months", and days before the person started are faded like future days. e2e enforced.
- [x] Several Urdu text blocks still crowded after the line-height change, because their own styles set a tighter line height (notices such as the privacy and delivery notes, step lists, Learn answers, goals, recipe card names, the desktop sidebar footer). Found on the live Settings screen in Urdu. They now get 1.9 in Urdu; only Urdu baselines changed.
- [x] Searching 鸡蛋 (egg) in Chinese found only the plain egg, while "egg" in English also found the omelette: its Chinese name 煎蛋卷 has no 鸡蛋 in it. Found logging a meal on the live site in Chinese. The name now reads 煎蛋卷（2 个鸡蛋）, matching the English; a unit test checks 鸡蛋 and "egg" find the same foods. (Also measured the live first load: first screen in ~2.1 s, 622 KB before compression.)
- [x] Logging sleep late at night pre-filled "woke up" with the time now: at 00:21 the sheet offered "slept 03:30, woke 00:21", which saves as a 20 h 51 min night (found on the live site in Urdu). "Woke up" now starts at the time now only in the morning window Today uses for "Log last night", and otherwise at the planned wake-up time; a night under 1 h or over 16 h isn't saved and the sheet says how long it would be. e2e enforced (fails on the old code).
- [x] On a Chinese recipe page the green "All in pantry" label was English, and every ingredient, shopping item and delivery dish showed its Chinese name twice (the name, then the same name again as the "Chinese name for shopping" line). Found on the live site. The label is translated and the extra line shows only when the app isn't in Chinese. The translation test now also runs with a full pantry and checks no name is doubled; it failed on the old code.
- [x] In Urdu cook mode, "مرحلہ 4 از 5" sat at the left edge, away from the right-aligned step it labels: the counter reused a `.num` class whose right-to-left rule forces numbers left to right. It has its own class now and the unused rule is gone. Found on the live site; e2e enforced (fails on the old code).
- [x] On the web, Reminders always said "Free daily alerts via iPhone Calendar" with an "Add to iPhone Calendar" button and Safari steps, so on a Windows PC or Android phone the instructions were wrong. Found on the live site. Non-iPhone browsers now get "Save calendar file" and steps for Outlook, Windows Calendar and Google Calendar; iPhones keep the Safari steps. e2e enforced.
- [x] Install page: the PC steps read "a monitor with ), or menu" because the emoji pass stripped the ⬇ in "(a monitor with ⬇)", Android had no steps at all, and the PC came first even on a phone. Found on the live site. The arrow is spelled out, an Android card (Chrome → Install app) is added, and the card for the device in hand comes first. e2e enforced.
- [x] The Urdu line-height fix never reached text using the `.lh16` utility (Reminders "How it works", Medical supplements, Install, saved-meal notes) or the prayer tips list, so their wrapped lines still collided. The stylesheet lives in an `@layer`, while the utilities sit outside it, and an unlayered rule beats a layered one whatever its specificity. The Urdu override now sits after the utilities, outside the layer, and also covers `.plain-list`. An e2e check walks every wrapped Urdu line on those screens and fails below 1.75; it failed on the old code.
