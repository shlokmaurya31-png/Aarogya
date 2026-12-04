# Breach response

What to do when personal data may have been exposed, altered or lost: who to tell, by when, and what to say. It sits beside the incident runbook (docs/RUNBOOK.md §4), which covers containing the incident. **Deadlines start when the team becomes aware**, not when the investigation ends. The legal steps below are the team's working understanding: confirm each deadline, the commencement dates of the DPDP Rules, and every notice's wording with counsel before launch (pre-launch checklist).

## 1. The first hour

1. **Declare an incident** in the console (Incidents), severity SEV1 if patient data may be involved. Note the time the team became aware: every deadline below counts from it.
2. **Contain**: the kill switches (RUNBOOK §7), rotate any exposed key (RUNBOOK §5), revoke sessions (sign out everywhere for affected accounts), block the path used.
3. **Preserve evidence**: don't delete logs. The audit trail and access logs are append-only (RUNBOOK §11); export the relevant rows and the platform's own logs. CERT-In expects logs kept for 180 days, in India.
4. **Name an owner** for each notice below, and a single person who speaks for the company.

## 2. Who to tell, and by when

| Who | When | How |
|---|---|---|
| **CERT-In** (Indian Computer Emergency Response Team) | **Within 6 hours** of becoming aware of a reportable cyber incident (CERT-In Directions under §70B of the IT Act, 28 April 2022: data breaches and leaks, unauthorised access to systems and data, and the other listed types) | The incident reporting form and email published on cert-in.org.in. Send what is known at 6 hours; follow up as it becomes known. |
| **Data Protection Board of India** | Without delay, and a detailed report within the time the DPDP Rules set (72 hours in the Rules as published, extendable on request); check the Rules' commencement with counsel | The Board's online process, once it is in operation. Where Aarogya acts as the hospital's processor, the hospital (the data fiduciary) reports; Aarogya tells the hospital at once (below) and supports its report. |
| **Each affected person** | Without delay, in their language | In-app notification and SMS or email to their verified contact (the same channels as account messages), with what happened, what data, what we've done, what they can do, and a contact. |
| **Affected hospitals** | As the hospital's contract (DPA) says, and never later than the CERT-In report | Their administrator and their named privacy contact, by email and phone. For records Aarogya processes for them, the hospital decides and sends the person-level notices with Aarogya's help. |
| **Processors involved** (Supabase, Vercel, Anthropic, Voyage, Resend, MSG91) | As soon as their systems may be involved | Their security contact, under each DPA. |

## 3. Templates

Fill every `[ ]`, keep the facts precise, never guess, and never include more personal data than the notice needs.

### 3.1 CERT-In (first report)

> **Subject:** Incident report: [type, e.g. unauthorised access to data], Aarogya, detected [date time IST]
>
> Organisation: [legal name], [address]. Point of contact: [name, role, phone, email].
> Time of detection: [date time IST]. Time of occurrence (if known): [ ].
> Type of incident: [from the CERT-In list]. Systems affected: [web application / database / storage], hosted on [Vercel / Supabase], region [ ].
> Description: [what was observed, how it was detected].
> Data involved (categories, approximate number of records or people): [ ].
> Actions taken so far: [containment, key rotation, sessions revoked].
> Indicators (addresses, accounts, times): [ ].
> We will send updates as the investigation progresses.

### 3.2 Data Protection Board (detailed report)

> **Subject:** Personal data breach report: Aarogya, [reference]
>
> Data fiduciary: [ ] (or: on behalf of [hospital], for whom Aarogya processes the data). Contact: [DPO or grievance officer].
> Nature, extent, timing and location of the breach: [ ].
> Personal data and people affected: [categories; approximate numbers; children's data: yes or no].
> Likely consequences for the people affected: [ ].
> Measures taken and proposed to reduce harm, and to prevent a repeat: [ ].
> Steps the people affected can take: [ ]. Notices sent to them: [date, channel].
> The cause, once known; the evidence kept: [ ].

### 3.3 The person affected

> **Aarogya: about your health record.** On [date], [what happened, in one plain sentence]. It may have involved your [categories: e.g. name and phone number / a lab report]. [It did not involve …]. We have [what we did]. You can [what they can do: e.g. change your password, check your access log in the app under Sharing → Who looked at my record]. Questions: [contact], or your hospital's front desk. We're sorry.

Send it in the person's app language (texts pending native-speaker review, like every message), to their verified contact only.

### 3.4 The hospital

> **Subject:** Security incident affecting [hospital]: action needed
>
> On [date time IST] we detected [what]. Your facility's data involved: [categories, approximate numbers, date range]. Status: [contained / ongoing]. We reported to CERT-In at [time] (reference [ ]). Under our agreement, please [decide on notices to your patients / notify the Data Protection Board as the data fiduciary]; we will help with [records, drafts, the person-level notices]. Your contact here: [name, phone]. Next update: [time].

## 4. Afterwards

- A written review within 7 days: timeline, cause, what worked and what didn't, and the fixes, each with an owner and a date.
- Keep the notices, the reports and the evidence with the incident record (Incidents in the console).
- If records were restored from a backup, replay the deletion ledger before the restored database serves traffic (docs/BACKUP_AND_RECOVERY.md §5a), so erased accounts stay erased.
