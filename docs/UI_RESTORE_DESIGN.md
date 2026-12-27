# Restoring the original UI on the real system

The original prototype (commit `9d997ba`, 14 October 2026) was removed in `18bedce` because it ran on mock data and a client-side login that accepted anyone. Its design was not the reason. This document records that design, and maps every old screen and card to the real feature that will feed it.

**Never coming back:** `useAuthStore`, `usePatientStore`, `useRecordsStore`, `useBedBookingStore`, `useHospitalOpsStore`, `useUiStore`, the fake login, and `src/lib/mock-data.ts`.

## 1. How the old design was captured

- `9d997ba` was checked out in its own worktree and run on port 3100, with no database.
- At that commit the prototype's routes already redirected to the real login. In that throwaway worktree only, the redirecting layouts were replaced with pass-through ones, and a capture page filled the old stores with the old mock data. None of that is in this repository.
- **The hospital portal page was already gone at `9d997ba`** (only its tab components remained). Its page was taken from `cb193728`, the last commit that had it, and run with the `9d997ba` components. The `/admin` layout was likewise taken from its first version.
- Screenshots are outside the repository, in `aarogya-review/old-ui/`: 72 files, listed in section 8.

## 2. Design system

### Colour

The brand palette and its roles are still in `globals.css`. What changed since is contrast: the old secondary and tertiary text and the status colours failed WCAG 2.2 AA, and were darkened. **The restore keeps today's darker values.** It is the one deliberate difference from the old screens.

| Token | Light | Dark | Used for |
|---|---|---|---|
| `ink` | `#ffffff` | `#0c2b2e` | the page behind the cards; text on filled buttons |
| `surface` | `#f3ede6` | `#0c2b2e` | the document background |
| `card` | `#fbf7f1` | `#123f43` | every card |
| `card-raised` | `#ffffff` | `#17565b` | raised cards |
| `hairline` / `hairline-strong` | deep teal at 12% / 22% | warm white at 10% / 18% | borders, dividers |
| `text-primary` | 94% | 94% | |
| `text-secondary` | was 60%, now 72% | was 64%, now 78% | |
| `text-tertiary` | was 40%, now 66% | was 44%, now 70% | labels, dates |
| `cyan` (deep teal) | `#195a5f` | `#2fd4cc` | active tab, main button, links, icons |
| `emerald` | was `#15803d`, now `#11692f` | `#34d399` | good, on, signed |
| `amber` | was `#b45309`, now `#9a4308` | `#fbbf24` | needs attention |
| `red` | was `#dc2626`, now `#b91c1c` | `#f87171` | critical, remove |

Status colours are used as a tint: a 5 to 15% fill, a 20 to 30% border, and the full colour for text.

**Dark theme:** the old cards used black tints (`bg-black/[0.035]`), which nearly vanish on dark teal. The kit uses `fill-subtle` and `fill-muted`, which look the same in light and invert properly in dark.

### Type

Finlandica Text, with tabular numbers. Sizes in pixels:

| Role | Size and style |
|---|---|
| Eyebrow | 11, capitals, 0.14em spacing, tertiary |
| Page title | 22 to 24, semibold, tight |
| Card label | 11, capitals, spaced (`type-label`) |
| Large value | 26, semibold |
| Row title | 13.5, medium |
| Row detail | 12, tertiary |

Form fields and main buttons stay at 16 on a phone, so the browser doesn't zoom.

### Shape, spacing and depth

- Hero and statistic cards: 20px corners. Other cards: 12px (`rounded-surface`). Tiles inside a card: 16px. Buttons, tabs and pills: fully round.
- Card padding 16 to 20px; 16px between cards; 20px between sections; page padding 20px by 24px; page width up to 1500px (1160px in the hospital portal).
- Cards are flat: a hairline border and no shadow. Only floating things (the assistant, menus) have one.

### Motion

framer-motion did all of it. It was removed to meet the phone budget and is **not** coming back. Each effect is redone in CSS and turned off under reduced motion.

| Old motion | Restored as |
|---|---|
| Cards fade and rise 12px, 0.4 to 0.5s, one after another | `aarogya-rise`, with a delay per card |
| Active tab pill slides | colour transition only |
| Assistant panel pops in | `aarogya-pop` (already exists) |
| Range marker slides to its value | drawn in place |
| Loading screen: heartbeat line, particles, about 3 seconds | dropped (section 5) |

## 3. Components

| Old component | What it looked like | In the restored kit |
|---|---|---|
| `TopBar` | Sticky translucent bar: glowing dot and name, pill tabs, search, theme, language, name and initials, sign out | Rebuilt in `PatientShell` and `ClinicShell` |
| `SectionHeader` | Eyebrow, title, subtitle, action at the end | `SectionHeader` |
| `Card`, `CardLabel` | Hairline card with a small capitals label | `KitCard`, `CardLabel` |
| `PatientCard` | Name, badges, five tiles, four outlined tiles | `PatientCard`, only the fields on record |
| `VitalCard`, `VitalsGrid` | Label, change arrow, large value, area chart (recharts) | `TrendCard`, an inline SVG. No recharts |
| `HealthScoreCard` | Ring with a score out of 100 | Hidden (section 5) |
| `SystemsCard` | Five body systems, each with a status | Hidden (section 5) |
| `ClinicalBrief` | S, O, A, P rows and an interaction warning | The row style is reused in the consultation |
| `HealthTimeline` | Horizontal line of round icons; tap for detail | `HealthTimeline` |
| `NotificationsList` | Round tinted icon, title, detail, time | `NoticeRow` |
| `Autocomplete` | Text field with a floating list | The medicine search keeps its own logic, in this style |
| `LoadingScreen` | Full-screen animated intro | Dropped (section 5) |
| `AiAssistantPanel`, `AiAssistantWidget` | Hero card with chat, suggestions and a round input; a floating button elsewhere | The same frame around the real, cited assistant |
| Hospital tabs | Large statistic cards; list cards with an icon, detail lines, a status pill and pill buttons | `StatCard`, `ListRow`, `PillTabs`, used by Clinic |

## 4. Layouts and navigation

- **Patient:** top bar, then a greeting, the assistant across the full width, a row of two cards, and a row of three.
- **Doctor:** top bar, a "Viewing chart" strip with the patient's name and consent, then the header, four vitals, and two-thirds / one-third rows.
- **Hospital portal:** name bar, title with pill tabs at the end, statistic cards, then lists.
- **Phone:** everything in one column. The old tabs scrolled sideways inside the top bar and were hard to reach, so today's bottom bar stays.

The old patient app had 6 tabs; today's has 15 destinations. The old six (minus Emergency, plus Records) are pills in the top bar, and the rest are under **More**. Every URL stays as it is.

## 5. What each old screen and card becomes

**Live** means a real feature feeds it now. The other marks are the ones the brief asked for.

### Patient app

| Old screen or card | Fed by | Mark |
|---|---|---|
| Greeting | `/api/patient/person/home` | Live |
| Assistant panel | `PatientAi`: answers from the person's own record, with citations, their AI consent, and the "not a diagnosis" label | Live |
| "Upload a record" | `/patient/documents` (the reviewed upload pipeline) | Live |
| Suggested questions | The assistant's real modes. "Remind me about my pills" becomes a link to Reminders | Live |
| Health score | Nothing. No clinically reviewed basis exists | **Build later**: a number people act on needs clinical sign-off. Not rendered |
| Body systems | Nothing. The same reason | **Build later.** Not rendered |
| Patient card | New read, `/api/patient/person/overview` (section 6) | Live |
| Height and weight tiles | Not recorded anywhere for a patient | **Drop** until there is a field |
| Aadhaar badge | A full Aadhaar number is never stored | **Drop** |
| ABHA badge | `/patient/hospital-records` handles ABHA | **Show only when real data exists** |
| Insurance and Ayushman tiles | `/patient/insurance` | **Show only when real data exists** |
| Vitals grid | `overview`: the person's recorded blood pressure, pulse, oxygen and temperature | Live. "Sleep" and "blood sugar" as a vital are **dropped**: never recorded |
| Lab trends | `overview`: verified, current results only | Live |
| Today's medicines | Reminders due today, with Taken and Skip | Live |
| "Order refill" | No pharmacy ordering exists | **Build later** |
| Next appointment | `/api/patient/home` | Live |
| "Get directions" | No reliable location for every facility | **Build later** |
| Notifications | "New for you" on `/api/patient/person/home` | Live |
| Timeline | `overview`: visits, hospital stays, prescriptions and verified results, in plain words. The feed behind today's Records page is written for staff | Live |
| Appointments | `/api/patient/appointments`, `/patient/doctors` | Live |
| Medicines | `/patient/medications`, `/patient/prescriptions` | Live |
| Printable prescription | The signed PDF, never a page built from screen data | Live |
| Reports | `/api/patient/reports`, `/patient/labs` | Live |
| Insurance: card, claims | `/api/patient/insurance` | Live |
| Insurance: TPA list and helplines | Mock directory | **Drop**: an unverified phone number is worse than none |
| Emergency: bed booking | No live bed feed from hospitals | **Build later**: a wrong bed count could cost a life |
| Emergency: contacts | `/api/patient/profile` has emergency contacts | **Show only when real data exists**, on Profile |
| Settings | `/patient/profile`; theme and language in the top bar | Live |
| Onboarding | Replaced by real sign-up and record linking | **Drop**: it collected self-typed clinical details |
| Loading screen | Nothing | **Drop**: a 3 second wait, over the phone budget, naming steps that never ran |

### Doctor and hospital portal, now Clinic

| Old screen or card | Fed by | Mark |
|---|---|---|
| "Viewing chart" strip and consent | The visit's patient and consent state | Live |
| Clinical summary header | The visit: name, age, sex, ID, allergies | Live |
| "Risk: Low" pill | Nothing | **Drop**: it was a constant |
| Vitals grid | The visit's latest vitals | Live |
| AI clinical brief | Clinic AI is off by default | **Build later** for Clinic; the S/O/A/P row style is used for past visits |
| Interaction warning | The prescription safety check | Live |
| History, labs, reports | The shared record, within consent, logged | Live |
| Prescriptions | The prescription editor and signed PDF | Live |
| Appointments | Today board and follow-ups | Live |
| Doctor's insurance and emergency tabs | No Clinic feature | **Drop** |
| Overview: statistic cards | Waiting and seen today | Live |
| Overview: beds, critical patients | A clinic has no beds | **Drop** for Clinic; Hospital OS has its own |
| Patients: list cards with actions | Token rows: Call, Start visit, Skip | Live |
| Doctors and Staff tabs | Settings, Team | Live |
| Departments tab | Rooms in Settings | Live |
| Analytics tab | Day close and the daily report | Live |
| Lab and admin pages | `/lab` and the console have their own designs | Not in this brief. `/lab` shares Clinic's building blocks, so its buttons and cards change too |

### Features with no old screen

| Feature | Where it goes |
|---|---|
| Family (household) | A row of pills under the greeting; the full screen under More |
| Consent, visit code, scan and share | A "Privacy" card on the home; full screens under More |
| "Who looked at my record" | The same card, with the latest entries |
| Lab bookings | A home card beside Next appointment |
| Medicine reminders | "Today's medicines" |
| Records from other hospitals, billing, queue, check-in, messages, documents | More, and home links |
| Offline prescriptions | Same switch and banner, in the kit's style |
| 11 languages, theme | Top bar |
| Demo mode banner, set-up checklist, feedback | Above and in the Clinic top bar |
| Clinic place switcher | Beside the name, where the hospital's name was |
| Lab orders, lab alerts | In the consultation, and above the Today list |

## 6. The one new read

Nothing served a patient their own vitals or lab trends, or a plain-language timeline across every clinic and hospital they are linked to. `GET /api/patient/person/overview` will, and follows the existing rules:

- **Whose:** the signed-in person's own `Person`, resolved on the server. No ID is accepted from the browser.
- **Which records:** that person's active links only, with the filter inside the query.
- **Lab results:** verified and current only, the same rule as Reports. An unreleased result can't appear.
- **Conditions and allergies:** active entries from the record. Nothing is inferred.
- **No verdicts:** values, dates and the direction of change. The old "risk" colours are not used.

No schema change and no migration.

## 7. Rules for the build

- Routes, sessions, MFA, access checks, access logging, consent and the prescription strength rules don't change.
- Clinic action budgets don't change: a repeat prescription is still 3 taps.
- New text comes in all 11 languages; machine translations are marked pending native review. Urdu is right to left.
- A card with no data says so. It never shows a sample number.
- Phone budget: 3.5 seconds and 200 KB of JavaScript per route. No framer-motion or recharts on these screens.

## 8. Screenshots

In `aarogya-review/old-ui/`. Each name exists as `-desktop.png` (1440 wide) and `-phone.png` (390 wide):

- **Public:** landing, login, patient-login, admin-login, loading
- **Patient:** patient-home, patient-appointments, patient-medicines, patient-reports, patient-insurance, patient-emergency, ai-panel-patient, settings-patient, onboarding
- **Doctor:** doctor-overview, doctor-history, doctor-labs, doctor-reports, doctor-prescriptions, doctor-appointments, doctor-insurance, doctor-emergency, ai-panel-doctor, prescription-print, settings-doctor
- **Hospital portal:** hospital-overview, hospital-beds, hospital-patients, hospital-doctors, hospital-staff, hospital-departments, hospital-analytics
- **Other:** lab, admin
- **Dark theme, desktop only:** patient-home, doctor-home, hospital-home, search

## 9. What was built

- **Kit:** `src/components/kit`. The two older building-block files (`clinic/ui.tsx`, `patient-portal/ui.tsx`) take its shapes, so screens not rebuilt by hand changed with it.
- **Two requests feed the home:** "New for you", today's doses and the family now also come in the overview, because a browser on HTTP/1.1 opens six connections and extra requests held back the scripts.
- **Data starts with the page:** `src/lib/preload.ts` preloads what a screen waits for.
- **Typeface:** the same Finlandica Text, as a 53 KB Latin file with the full 118 KB one on demand (`src/app/fonts/README.md`).
- **Navigation:** six tabs and More on a desktop; four and More on a phone, instead of fifteen links in a scrolling strip.
- **Known limit:** "Conditions on your record" lists the problem list only. A diagnosis made at a visit is in the timeline, because a one-off illness is not a lasting condition.

Local measurement of the phone budget (3.5 s, 200 KB), with perf:mobile's own probe against a production build on the development machine. CI does not run perf:mobile or perf:gate, so this is the only measurement so far.

| Screen | Interactive | JS |
|---|---|---|
| Patient home | 3,268 ms | 183 KB |
| Records | 3,217 ms | 180 KB |
| Household | 3,314 ms | 188 KB |
| Insurance | 3,297 ms | 179 KB |
| Clinic Today | 2,909 ms | 176 KB |
| Clinic day close | 3,123 ms | 173 KB |
