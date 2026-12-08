import type { Role } from "@prisma/client";

/**
 * Explicit permission strings, checked server-side on every route (see rbac.ts).
 * Navigation may also hide affordances a role can't use, but that is a UX
 * courtesy, never the authorization boundary — see
 * docs/STUDENT_PLATFORM_THREAT_MODEL.md T-02.
 */
export const PERMISSIONS = [
  "student:case:view",
  "student:case:attempt",
  "student:case:submit",
  "student:rx:simulate",
  "student:ai:tutor",
  "student:notes:create",
  "student:progress:view",
  "student:verification:submit",

  "educator:case:create",
  "educator:case:review",
  "educator:cohort:view",

  "institution:student:verify",
  "institution:cohort:manage",

  "admin:student:review",
  "admin:verification:manage",

  // Hospital OS (see docs/ENTERPRISE_HOSPITAL_ARCHITECTURE.md §4).
  // These are the real, server-checked implementations of the
  // OPERATIONAL_ONLY_ACTIONS placeholders declared below when Scholar was
  // built — STUDENT/PATIENT are never granted any of these.
  "hospital:command-center:view",
  "hospital:admin:manage",
  // Clinic first (docs/CLINIC_DESIGN.md): checked only by the /clinic routes, so no Hospital OS permission changes.
  //   clinic:manage  — settings, rooms, staff, letterhead, AI and pharmacy switches (the clinic's admin also checked);
  //   clinic:run     — the day's tokens, walk-ins and receipts;
  //   clinic:closing — closing the day and the clinic's simple reports.
  "clinic:manage",
  "clinic:run",
  "clinic:closing",
  // Labs (docs/LAB_DESIGN.md): checked only by the /lab routes, at a facility of kind LAB, so no Hospital OS changes.
  //   lab:manage — set-up, the catalogue and prices, settings (the lab's admin also checked);
  //   lab:run    — the inbox, accessions, collection, result entry, receipts, critical calls;
  //   lab:verify — a pathologist's verification and release (a verified DOCTOR at the lab).
  "lab:manage",
  "lab:run",
  "lab:verify",
  "patient:read",
  // Phase 4 Milestone E hardening — patient:read was being reused as the
  // read gate for the ENTIRE clinical chart (notes, diagnoses, medication
  // orders, lab/imaging results including critical values), which also
  // over-granted it to BILLING_STAFF/FRONT_DESK (who legitimately need
  // patient:read for demographics/check-in, but never held any other
  // clinical permission). clinical:chart:read is the narrower gate for
  // routes that expose actual clinical content; patient:read itself is
  // untouched everywhere else.
  "clinical:chart:read",
  "patient:write",
  "encounter:create",
  "encounter:read",
  "encounter:triage",
  "vital:record",
  "clinical:note:create",
  "clinical:note:sign",
  "clinical:order:medication",
  "clinical:order:lab",
  "clinical:order:imaging",
  "medication:administer",
  // Flagship 2, step 5 — registering and revoking shared ward tablets, and naming a ward's charge nurse.
  "nursing:offline:manage",
  // Flagship 2, step 6 — importing a hospital's old HIMS records (dry run and confirmed run).
  "legacy-import:run",
  // Flagship 3b — a facility's time zone: the hospital admin requests in writing; only platform staff decide.
  "facility:time-zone:request",
  "platform:facility:time-zone",
  // Flagship 4e — recording (or revoking) the clinical advisor's sign-off of the offline rules: platform staff only.
  "platform:clinical-sign-off:record",
  // RAG Phase 7 (3b) — recording a language's AI evaluation and switching its AI Q&A on or off: platform staff only.
  "platform:ai-language:manage",
  "medication:verify",
  "lab:result:enter",
  "lab:result:release",
  "lab:result:acknowledge",
  "imaging:report:enter",
  "imaging:report:verify",
  "bed:manage",
  "admission:create",
  "admission:transfer",
  "admission:discharge:initiate",
  "admission:discharge:finalize",
  "billing:view",
  "billing:charge:create",

  // Phase 1 — Unified Clinical Core additions.
  "diagnosis:manage",
  "problem:manage",
  "allergy:manage",
  "episode:manage",
  "task:manage",
  "task:view",
  "document:manage",
  "consent:manage",
  "referral:create",
  "referral:respond",
  "patient:merge",
  "patient:duplicate:review",
  // Phase 0 — person identity: verify a person's ID in person at the front
  // desk (one staff member records, a different one approves), and ask for /
  // approve a facility unlink (two staff members). Never granted to clinical
  // roles, patients or Scholar.
  "patient:identity:verify",
  "patient:identity:unlink",
  "patient:self:read",
  // Phase D11 — Patient Experience. The patient's own self-service action gate
  // (book/cancel an appointment, grant/revoke consent, initiate a payment,
  // invite/revoke a family delegate). Deliberately distinct from patient:self:read
  // so a read-only surface can never mutate, and NEVER granted to staff roles —
  // it authorizes actions ONLY over the caller's own (or delegated) record, with
  // the actual patient/scope boundary enforced in src/lib/patient/context.ts.
  "patient:self:manage",

  // Phase 2 — Patient Flow + Access + OPD + Emergency + ADT (brief §57).
  "patient:checkin",
  "appointment:create",
  "appointment:update",
  "appointment:cancel",
  "queue:manage",
  "triage:record",
  "encounter:assign",
  "admission:request",
  "admission:approve",
  "admission:allocate",
  "transfer:request",
  "transfer:approve",
  "transfer:execute",
  "discharge:approve",
  "bed:reserve",

  // Phase 3 — Doctor OS / Nursing OS / Medication Lifecycle / Pharmacy
  // (brief §33). Only genuinely new capabilities — verifying/dispensing a
  // medication, running a care plan, a structured handoff, a nursing
  // assignment, and I/O documentation have no existing permission that
  // already covers them. Ordering/administering/signing/vitals/tasks
  // reuse the existing clinical:order:medication / medication:administer /
  // clinical:note:* / vital:record / task:* permissions unchanged.
  // "medication:verify" already existed (Phase 0) granted to PHARMACIST but
  // had zero enforcement point until this phase's pharmacy workflow — see
  // below, not re-declared here.
  "carePlan:manage",
  "handoff:manage",
  "nursing:assignment:manage",
  "medication:dispense",
  "medication:discontinue",
  "io:record",

  // Phase 4 Milestone B — Laboratory core workflow (specimen lifecycle +
  // result verification/amendment). "lab:result:enter"/"acknowledge" and
  // "clinical:order:lab" already existed and are reused unchanged.
  "lab:specimen:collect",
  "lab:specimen:receive",
  "lab:specimen:accept",
  "lab:specimen:reject",
  "lab:result:verify",
  "lab:result:amend",
  "lab:catalog:manage",

  // Phase 4 Milestone C — Radiology core workflow (study scheduling/
  // execution + report verification/acknowledgement/amendment).
  // "imaging:report:enter" and "clinical:order:imaging" already existed
  // and are reused unchanged. "imaging:report:verify" already existed too
  // but had zero enforcement point until this milestone's verify route —
  // see below, not re-declared here.
  "radiology:schedule",
  "radiology:study:execute",
  "imaging:report:acknowledge",
  "imaging:report:amend",
  "radiology:catalog:manage",
  "radiology:resource:manage",

  // Phase 5 — Billing + Insurance + Revenue Cycle. "billing:view" and
  // "billing:charge:create" already existed (Phase 0/4) and are reused
  // unchanged. Maker/checker split across the two existing roles rather
  // than a new "Finance" Role enum value — see docs/PHASE_5_BILLING_ARCHITECTURE.md.
  "billing:charge:void",
  "billing:tariff:manage",
  "billing:package:manage",
  "billing:invoice:create",
  "billing:invoice:issue",
  "billing:invoice:void",
  "billing:payment:record",
  "billing:payment:void",
  "billing:refund:request",
  "billing:refund:approve",
  "billing:adjustment:create",
  "billing:adjustment:approve",
  "billing:reconciliation:view",
  // Security wave 2: request or approve an admin-assisted reset of a staff member's second factor (two admins).
  "security:mfa:reset",
  "insurance:coverage:manage",
  "insurance:preauth:manage",
  "insurance:claim:create",
  "insurance:claim:submit",
  "insurance:claim:review",

  // Phase 6A — Inventory + Procurement Foundation.
  "inventory:item:view",
  "inventory:item:manage",
  "inventory:location:manage",
  "inventory:stock:view",
  "inventory:stock:receive",
  "inventory:stock:issue",
  "inventory:stock:reserve",
  "inventory:stock:transfer",
  "inventory:stock:adjust",
  "inventory:stock:waste",
  "inventory:lot:quarantine",
  "inventory:stocktake:manage",
  "inventory:report:view",
  "procurement:supplier:view",
  "procurement:supplier:manage",
  "procurement:requisition:create",
  "procurement:requisition:approve",
  "procurement:po:view",
  "procurement:po:create",
  "procurement:po:approve",
  "procurement:po:cancel",
  "procurement:goodsReceipt:create",
  "procurement:goodsReceipt:approve",

  // Phase 6.7 — Nursing Core (see docs/PHASE_6_7_NURSING.md). The
  // NursingAssessment lifecycle has no existing permission that covers it;
  // flowsheet/vitals/I-O/handoff/tasks/care-plan reuse clinical:chart:read/
  // vital:record/io:record/handoff:manage/task:*/carePlan:manage unchanged.
  "nursing:assessment:create",
  "nursing:assessment:sign",

  // Phase B1 — ICU Foundation. Unit configuration is an admin action;
  // admission/transfer reuse the existing admission:* permissions;
  // flowsheet observations / devices / infusions are clinical recording
  // actions for DOCTOR/NURSE.
  "icu:unit:manage",
  "icu:flowsheet:record",
  "icu:device:manage",
  "icu:infusion:manage",

  // Phase B3 — Operating Theatre & Surgical Workflow. Theatre/procedure-
  // catalog config is an admin action; surgical clinical actions are
  // DOCTOR/NURSE per least privilege (see role grants below).
  "ot:theatre:manage",
  "ot:procedure:create",
  "ot:procedure:review",
  "ot:procedure:schedule",
  "ot:procedure:manage",
  "ot:checklist:record",
  "ot:anesthesia:record",
  "ot:procedure:document",
  "ot:implant:record",
  "ot:specimen:record",
  "ot:recovery:manage",

  // Phase B4 — Blood Bank & Transfusion Management. Config (products/units/
  // inventory disposition) is HOSPITAL_ADMIN; blood typing/crossmatch is the
  // LAB_TECHNICIAN's authorized lab workflow; request/clinical review is
  // DOCTOR; bedside verification/transfusion/observation/reaction reporting is
  // NURSE. See role grants below for the least-privilege split.
  "blood:configuration:manage",
  "blood:unit:manage",
  "blood:inventory:manage",
  "blood:typing:record",
  "blood:compatibility:record",
  "blood:compatibility:verify",
  "blood:request:create",
  "blood:request:review",
  "blood:reservation:manage",
  "blood:issue",
  "blood:transport:manage",
  "blood:transfusion:record",
  "blood:reaction:record",
  "blood:reaction:manage",

  // Phase B5 — Emergency Department. Arrival/registration is an operational
  // action (FRONT_DESK/NURSE/DOCTOR/ADMIN); reassessment/resuscitation/location
  // are ED clinical-operational (DOCTOR/NURSE); disposition is a clinician
  // decision (DOCTOR/ADMIN only — never NURSE/LAB/RADIOLOGY/FRONT_DESK/BILLING/
  // PHARMACIST); recording a death is further restricted (ed:disposition:death).
  // Triage reuses the existing triage:record; ED clinical notes reuse
  // clinical:note:create/sign; orders/meds/labs/imaging/blood reuse their
  // existing permissions unchanged.
  "ed:encounter:create",
  "ed:reassessment:record",
  "ed:resuscitation:manage",
  "ed:location:manage",
  "ed:disposition:manage",
  "ed:disposition:death",

  // Phase B6 — Enterprise Pharmacy & Medication Supply Chain. Verification/
  // hold/reject reuse the existing medication:verify; ordering reuses
  // clinical:order:medication; administration reuses medication:administer.
  // These are the genuinely-new pharmacy-operational capabilities. Master/
  // formulary/recall are HOSPITAL_ADMIN configuration; dispense/return/
  // quarantine/controlled/transfer/trace are the PHARMACIST's operational
  // scope; request:create is available to the clinical roles that raise ward
  // requests; substitution:authorize is an explicit clinician/pharmacist action.
  "pharmacy:master:manage",
  "pharmacy:formulary:manage",
  "pharmacy:dispense",
  "pharmacy:return",
  "pharmacy:quarantine",
  "pharmacy:recall",
  "pharmacy:controlled:manage",
  "pharmacy:request:create",
  "pharmacy:request:fulfill",
  "pharmacy:transfer",
  "pharmacy:trace:view",
  "pharmacy:command:view",
  "pharmacy:storage:record",
  "pharmacy:substitution:authorize",

  // Phase B7 — Advanced Diagnostics. The full specimen/result/study/report
  // lifecycle reuses the existing lab:* / imaging:* / radiology:* permissions
  // unchanged (collect/receive/accept/reject/result:enter/verify/release/amend/
  // acknowledge, report:enter/verify/amend/acknowledge, schedule/study:execute).
  // These three are the genuinely-new LIS quality-management capabilities. PACS
  // acquisition reuses radiology:study:execute; barcode lookup + specimen
  // identity reuse lab:specimen:collect. `lab:result:release` remains the
  // authorized-reviewer (pathologist) gate — no new production role invented.
  "lab:qc:manage",
  "lab:calibration:manage",
  "lab:external:manage",

  // Phase B8 — Enterprise Inventory + Procurement Depth. Existing Phase 6A
  // inventory/procurement permissions (inventory:stock:*, inventory:lot:*,
  // procurement:requisition/po/goodsReceipt:*) are reused unchanged. These are
  // the genuinely-new enterprise capabilities: RFQ/contract/invoice procurement
  // depth (PROCUREMENT_OFFICER + HOSPITAL_ADMIN), sensitive supplier data
  // (GST/PAN/bank), inventory valuation, and generic department supply requests.
  "procurement:rfq:manage",
  "procurement:contract:manage",
  "procurement:invoice:manage",
  "procurement:supplier:sensitive:view",
  "inventory:valuation:view",
  "inventory:request:create",
  "inventory:request:fulfill",
  "inventory:serial:manage",

  // Phase B9 — Hospital Operations Layer. Clinical roles RAISE operational
  // requests (housekeeping/transport/maintenance/infection) and order diets;
  // operational MANAGEMENT (assign/execute/inspect, ambulance dispatch,
  // biomedical/facilities) maps to HOSPITAL_ADMIN as the operations manager in
  // this closed role set — dedicated housekeeping/facilities/biomedical roles
  // are deferred to B10 (workforce/credentialing). Nurses coordinate ward-level
  // housekeeping/transport/meal execution.
  "operations:command:view",
  "housekeeping:request:create",
  "housekeeping:request:manage",
  "dietary:order:manage",
  "dietary:meal:manage",
  "transport:request:create",
  "transport:request:manage",
  "ambulance:manage",
  "ambulance:dispatch",
  "maintenance:request:create",
  "maintenance:manage",
  "biomedical:manage",
  "biomedical:calibration:manage",
  "infection:incident:create",
  "infection:manage",

  // Phase B10 — Quality, Patient Safety, Workforce, Credentialing & Authorization
  // Foundation. Clinical roles RAISE quality incidents and read relevant quality
  // information; investigation/RCA/CAPA/standards/audit MANAGEMENT and the entire
  // workforce/credential/privilege administration map to HOSPITAL_ADMIN (the
  // quality/workforce manager in this closed role set). credential:verify/
  // privilege:grant are separated from plain management so a maker/checker split
  // is possible. There is deliberately no giant new role hierarchy (brief §29).
  "quality:command:view",
  "quality:incident:create",
  "quality:incident:read",
  "quality:incident:investigate",
  "quality:incident:close",
  "quality:rca:create",
  "quality:rca:review",
  "quality:capa:create",
  "quality:capa:manage",
  "quality:standard:manage",
  "quality:evidence:manage",
  "quality:audit:manage",
  "workforce:command:view",
  "workforce:staff:read",
  "workforce:assignment:manage",
  "workforce:availability:manage",
  "workforce:shift:manage",
  "workforce:requirement:manage",
  "credential:read",
  "credential:manage",
  "credential:verify",
  "credential:suspend",
  "privilege:read",
  "privilege:manage",
  "privilege:grant",
  "privilege:revoke",

  // Phase C1 — India digital health interoperability. Read/manage are split so a
  // clinician can see that a patient has an ABHA link or a consent on file
  // without being able to create registry mappings or authorise a transfer.
  // Exchange authorisation is deliberately separate from exchange request:
  // requesting a transfer and approving it are different acts.
  "interop:overview:view",
  "interop:identifier:read",
  "interop:identifier:manage",
  "interop:identifier:verify",
  "interop:consent:read",
  "interop:consent:manage",
  "interop:consent:grant",
  "interop:consent:revoke",
  "interop:exchange:read",
  "interop:exchange:request",
  "interop:exchange:authorize",
  "interop:fhir:export",
  "interop:fhir:import",
  "interop:import:review",
  "interop:terminology:read",
  "interop:terminology:manage",
  "interop:connection:manage",

  // Phase C6 — interoperability control plane. Deliberately few additions:
  // configuration reuses interop:connection:manage. What is genuinely new is
  // the CHECKER half of production enablement, which must be a separate
  // permission or maker/checker collapses into one act, plus participant
  // trust and operator-driven retry.
  "interop:integration:approve",
  "interop:participant:manage",
  "interop:participant:verify",
  "interop:exchange:retry",

  // Phase D1 — enterprise control plane. These are the COARSE gate ("may this
  // role touch the enterprise control plane at all"); the FINE gate — which
  // organization/facility, and whether as an administrator — is enforced by
  // membership in src/lib/auth/tenantContext.ts (assertOrganizationAdmin /
  // assertFacilityAdmin). A HOSPITAL_ADMIN who is only a facility administrator
  // holds enterprise:organization:manage here yet is still refused organization
  // administration by the membership check — deny by default holds.
  // Creating/lifecycling organizations and provisioning new tenants is
  // platform-only and gated separately (enterprise:platform:manage).
  "enterprise:platform:manage",
  "enterprise:organization:read",
  "enterprise:organization:manage",
  "enterprise:facility:manage",
  "enterprise:membership:manage",
  "enterprise:config:read",
  "enterprise:config:manage",

  // Phase D2 — SaaS commercial layer. Plans, entitlement definitions,
  // subscriptions, lifecycle transitions and overrides are all PLATFORM-managed
  // (commercial:platform:manage) — an organization administrator can never
  // upgrade their own plan or grant themselves an override. commercial:read lets
  // an org/facility administrator VIEW their own commercial state and usage,
  // tenant-scoped by D1 membership.
  "commercial:platform:manage",
  "commercial:read",

  // Phase D6 — domain-event operations. Inspecting the cross-tenant event stream,
  // dead letters, metrics and (above all) REPLAY are PLATFORM-only: an
  // organization administrator can never replay events or read another tenant's
  // stream. A tenant reads only its OWN events, gated by commercial:read + D1
  // membership, not by this permission.
  "platform:events:operate",

  // Phase D7 — workflow engine. `workflow:read` lets an org/hospital admin VIEW
  // workflow definitions/instances within their permitted tenant scope (D1
  // membership still applies). `workflow:manage` (author/publish/retire) and
  // `workflow:operate` (cancel/retry/recover instances, run engine ticks) are
  // PLATFORM-only — an org admin can never publish a workflow or drive execution.
  "workflow:read",
  "workflow:manage",
  "workflow:operate",

  // Phase D8 — configuration engine. `configuration:read` views effective config +
  // provenance within a permitted scope; `configuration:manage` edits DRAFT
  // overrides; `configuration:publish` makes a draft live; `configuration:reset`
  // removes an override so it inherits; `configuration:operate` is platform-only
  // engine operation (cache, platform-only keys). Scope is always enforced by D1
  // membership at the service layer, and platform-only keys stay platform-only.
  "configuration:read",
  "configuration:manage",
  "configuration:publish",
  "configuration:reset",
  "configuration:operate",

  // Week 4b — the AI assistant over the record (docs/RAG_DESIGN.md §1, §4.3).
  // `ai:record:ask` opens the staff modes (which mode and which patient are
  // decided again by role, assignment and access path); the review
  // permissions are held only by the platform reviewer roles: listing
  // interaction metadata, and decrypting retained text (every read audited).
  // `ai:embedding:manage` switches the active embedding space (platform).
  "ai:record:ask",
  // RAG Phase 3, step 3.4 — knowledge Q&A over the organisation's approved
  // documents in force; which documents is decided by the role's access
  // classes (src/lib/rag/knowledgeAccess.ts). Every facility staff role.
  "ai:knowledge:ask",
  "ai:interaction:review",
  "ai:interaction:text:read",
  "ai:embedding:manage",
  // RAG Phase 4, step 4.5 — the AI usage report (tokens, estimated cost, cache
  // hits, latency; metadata only). Hospital administrators; the membership then
  // decides the organisation or facility (src/lib/rag/usage.ts).
  "ai:usage:read",
  // RAG Phase 8b, decision 2d — turn AI off (or back on) for the hospital admin's own facility.
  "ai:facility:switch",
  // Week 5a — the doctor network: the platform team verifies doctors against
  // the medical register (and suspends them). Platform admin only; never a
  // facility admin.
  "doctor:verify",
  // …and a doctor manages their own directory profile, verification case and locations.
  "doctor:profile:manage",
  // RAG Phase 2 (docs/RAG_IMPLEMENTATION_PLAN.md §13.3 A) — knowledge documents:
  // upload, supersede, withdraw and re-run ingestion (hospital administrator);
  // approve or reject a version (medical superintendent, quality lead). Two
  // people publish: the approver is never the uploader (a database CHECK).
  "knowledge:manage",
  "knowledge:approve",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

/**
 * Roles explicitly EXCLUDED from any clinical-operational permission — a
 * STUDENT (or anyone else) must never reach these regardless of future
 * permission-table edits. Enforced again, redundantly, in rbac.ts.
 */
export const OPERATIONAL_ONLY_ACTIONS = [
  "patient:identity",
  "patient:write",
  "patient:prescribe",
  "doctor:sign",
  "clinical:order",
  "clinical:record:update",
] as const;

export const ROLE_PERMISSIONS: Record<Role, ReadonlyArray<Permission>> = {
  PATIENT: ["patient:self:read", "patient:self:manage"],
  DOCTOR: [
    "ai:knowledge:ask",
    // Clinic first — a doctor runs their own clinic (docs/CLINIC_DESIGN.md).
    "clinic:manage",
    "clinic:run",
    "clinic:closing",
    // Labs — a pathologist runs and signs for a lab (docs/LAB_DESIGN.md §1).
    "lab:manage",
    "lab:run",
    "lab:verify",
    // Week 5a — their own directory profile, verification and practice locations.
    "doctor:profile:manage",
    // Phase C1 — a treating clinician sees interoperability state for their
    // patients and can initiate a referral/second-opinion transfer, but cannot
    // create registry mappings, grant consent on the patient's behalf, or
    // authorise the transfer they themselves requested.
    "interop:overview:view",
    "interop:identifier:read",
    "interop:consent:read",
    "interop:exchange:read",
    "interop:exchange:request",
    "interop:fhir:export",
    "interop:terminology:read",
    "hospital:command-center:view",
    "patient:read",
    "clinical:chart:read",
    "patient:write",
    "encounter:create",
    "encounter:read",
    "encounter:triage",
    "vital:record",
    "clinical:note:create",
    "clinical:note:sign",
    "clinical:order:medication",
    "clinical:order:lab",
    "clinical:order:imaging",
    "admission:create",
    "admission:transfer",
    "admission:discharge:initiate",
    "admission:discharge:finalize",
    "lab:result:acknowledge",
    "imaging:report:verify",
    "imaging:report:acknowledge",
    "imaging:report:amend",
    "billing:view",
    "diagnosis:manage",
    "problem:manage",
    "allergy:manage",
    "ai:record:ask",
    "episode:manage",
    "task:manage",
    "task:view",
    "document:manage",
    "consent:manage",
    "referral:create",
    "referral:respond",
    "patient:merge",
    "patient:duplicate:review",
    "patient:checkin",
    "appointment:update",
    "queue:manage",
    "triage:record",
    "encounter:assign",
    "admission:request",
    "transfer:request",
    "carePlan:manage",
    "handoff:manage",
    "medication:discontinue",
    // Phase 6A — narrow view-only, per the brief's explicit instruction.
    "inventory:item:view",
    // Phase B8 — clinicians may raise a department supply request (consume-side only).
    "inventory:request:create",
    // Phase B9 — clinicians order diets, report infections, raise operational requests.
    "operations:command:view",
    "dietary:order:manage",
    "housekeeping:request:create",
    "transport:request:create",
    "maintenance:request:create",
    "infection:incident:create",
    "infection:manage",
    // Phase B1 — ICU clinical recording.
    "icu:flowsheet:record",
    "icu:device:manage",
    "icu:infusion:manage",
    // Phase B3 — surgeon-side surgical workflow.
    "ot:procedure:create",
    "ot:procedure:review",
    "ot:procedure:schedule",
    "ot:procedure:manage",
    "ot:checklist:record",
    "ot:anesthesia:record",
    "ot:procedure:document",
    "ot:implant:record",
    "ot:specimen:record",
    "ot:recovery:manage",
    // Phase B4 — request blood, clinical review/authorization (incl. emergency
    // release), bedside transfusion oversight, reaction reporting + management.
    "blood:request:create",
    "blood:request:review",
    "blood:transfusion:record",
    "blood:reaction:record",
    "blood:reaction:manage",
    // Phase B5 — full ED clinical workflow incl. disposition and death.
    "ed:encounter:create",
    "ed:reassessment:record",
    "ed:resuscitation:manage",
    "ed:location:manage",
    "ed:disposition:manage",
    "ed:disposition:death",
    // Phase B6 — clinician pharmacy touchpoints: raise ward requests, authorize
    // an explicit substitution, and view medication traceability. NO pharmacy
    // master/formulary/dispense/verify administration.
    "pharmacy:request:create",
    "pharmacy:substitution:authorize",
    "pharmacy:trace:view",
    // Phase B10 — clinicians report quality incidents, own/assigned
    // investigations, author RCA/CAPA, and read their own credentials/
    // privileges. NO workforce/credential/privilege administration.
    "quality:command:view",
    "quality:incident:create",
    "quality:incident:read",
    "quality:incident:investigate",
    "quality:rca:create",
    "quality:capa:create",
    "credential:read",
    "privilege:read",
  ],
  NURSE: [
    "ai:knowledge:ask",
    "hospital:command-center:view",
    "patient:read",
    "clinical:chart:read",
    "encounter:read",
    "vital:record",
    "clinical:note:create",
    "clinical:note:sign",
    "medication:administer",
    "bed:manage",
    "allergy:manage",
    "ai:record:ask",
    "task:manage",
    "task:view",
    "document:manage",
    "patient:checkin",
    "queue:manage",
    "triage:record",
    "transfer:request",
    "encounter:assign",
    "carePlan:manage",
    "handoff:manage",
    "nursing:assignment:manage",
    "nursing:assessment:create",
    "nursing:assessment:sign",
    "io:record",
    "lab:specimen:collect",
    // Phase 6A — ward-level consumption + witnessing breakage/loss.
    "inventory:item:view",
    "inventory:stock:view",
    "inventory:stock:issue",
    "inventory:stock:reserve",
    "inventory:stock:waste",
    "procurement:requisition:create",
    "inventory:request:create", // Phase B8 — ward supply requests
    // Phase B9 — ward-level operations: raise + coordinate housekeeping/transport,
    // manage meal delivery, report infections. NO ambulance/biomedical/facilities.
    "operations:command:view",
    "housekeeping:request:create",
    "housekeeping:request:manage",
    "transport:request:create",
    "transport:request:manage",
    "dietary:meal:manage",
    "maintenance:request:create",
    "infection:incident:create",
    // Phase B1 — ICU clinical recording.
    "icu:flowsheet:record",
    "icu:device:manage",
    "icu:infusion:manage",
    // Phase B3 — nursing surgical workflow (checklist, specimens, implants, recovery).
    "ot:checklist:record",
    "ot:specimen:record",
    "ot:implant:record",
    "ot:recovery:manage",
    // Phase B4 — bedside receipt, bedside verification + transfusion recording,
    // observations, and reaction REPORTING (not reaction management/follow-up).
    "blood:transport:manage",
    "blood:transfusion:record",
    "blood:reaction:record",
    // Phase B5 — ED arrival/registration, reassessment, resuscitation activation,
    // and location assignment; NO disposition (a clinician decision).
    "ed:encounter:create",
    "ed:reassessment:record",
    "ed:resuscitation:manage",
    "ed:location:manage",
    // Phase B6 — ward medication requests only. NO pharmacy verification/
    // dispense/master/formulary (nursing never bypasses pharmacy verification).
    "pharmacy:request:create",
    // Phase B10 — nurses report safety incidents (falls, pressure injuries,
    // medication near-misses) and read their own credentials/privileges.
    "quality:command:view",
    "quality:incident:create",
    "quality:incident:read",
    "credential:read",
    "privilege:read",
  ],
  LAB_TECHNICIAN: [
    "ai:knowledge:ask",
    // Labs — a standalone lab's technician or phlebotomist (only at a LAB facility).
    "lab:run",
    "hospital:command-center:view",
    "patient:read",
    "clinical:chart:read",
    "encounter:read",
    "lab:result:enter",
    "lab:result:release",
    "lab:specimen:collect",
    "lab:specimen:receive",
    "lab:specimen:accept",
    "lab:specimen:reject",
    "lab:result:verify",
    "lab:result:amend",
    // Phase B7 — LIS quality management + external-lab boundary.
    "lab:qc:manage",
    "lab:calibration:manage",
    "lab:external:manage",
    // Phase 6A — reagent/consumable consumption boundary (no dedicated UI yet).
    "inventory:item:view",
    "inventory:stock:view",
    "inventory:stock:issue",
    "inventory:stock:waste",
    "procurement:requisition:create",
    // Phase B4 — the blood-bank operator: authorized typing/crossmatch +
    // recording/verifying results, and physical unit custody (register/release/
    // quarantine/waste), reservation, issue, and dispatch.
    "blood:typing:record",
    "blood:compatibility:record",
    "blood:compatibility:verify",
    "blood:unit:manage",
    "blood:reservation:manage",
    "blood:issue",
    "blood:transport:manage",
    // Phase B10 — report diagnostic/specimen safety incidents; read own
    // credentials/privileges (lab result verification is privilege-gated).
    "quality:incident:create",
    "quality:incident:read",
    "credential:read",
    "privilege:read",
  ],
  RADIOLOGY_TECH: [
    "ai:knowledge:ask",
    "hospital:command-center:view",
    "patient:read",
    "clinical:chart:read",
    "encounter:read",
    "imaging:report:enter",
    "radiology:schedule",
    "radiology:study:execute",
    // Phase B10 — report imaging safety incidents; read own credentials/privileges.
    "quality:incident:create",
    "quality:incident:read",
    "credential:read",
    "privilege:read",
    // Phase 6A — contrast/disposable consumption boundary (no dedicated UI yet).
    "inventory:item:view",
    "inventory:stock:view",
    "inventory:stock:issue",
    "inventory:stock:waste",
    "procurement:requisition:create",
  ],
  PHARMACIST: [
    "ai:knowledge:ask",
    // RAG Phase 6a (Part 1d): medication history through the AI, chart Q&A only, over the patient's medicines only, and only
    // inside the dispensing window the access resolver checks (src/lib/rag/access.ts, path PHARMACY).
    "ai:record:ask",
    "hospital:command-center:view",
    "patient:read",
    "clinical:chart:read",
    "encounter:read",
    "medication:verify",
    "medication:dispense",
    // Phase 6A — pharmacy is the one fully wired-up inventory consumer this phase.
    "inventory:item:view",
    "inventory:stock:view",
    "inventory:stock:issue",
    "inventory:stock:reserve",
    "inventory:stock:transfer",
    "inventory:lot:quarantine",
    "procurement:goodsReceipt:create",
    "procurement:supplier:view",
    "inventory:report:view",
    // Phase B6 — the pharmacist operational scope. Master/formulary/recall are
    // deliberately NOT here (they are HOSPITAL_ADMIN configuration).
    "pharmacy:dispense",
    "pharmacy:return",
    "pharmacy:quarantine",
    "pharmacy:controlled:manage",
    "pharmacy:request:create",
    "pharmacy:request:fulfill",
    "pharmacy:transfer",
    "pharmacy:trace:view",
    "pharmacy:command:view",
    "pharmacy:storage:record",
    "pharmacy:substitution:authorize",
    // Phase B8 — pharmacy store also raises/fulfils generic supply requests and manages serials.
    "inventory:request:create",
    "inventory:request:fulfill",
    "inventory:serial:manage",
    "inventory:valuation:view",
    // Phase B10 — report medication safety incidents; read own credentials/
    // privileges (controlled-drug handling is privilege-gated in the foundation).
    "quality:incident:create",
    "quality:incident:read",
    "credential:read",
    "privilege:read",
  ],
  BILLING_STAFF: [
    "ai:knowledge:ask",
    "hospital:command-center:view",
    "patient:read",
    "encounter:read",
    "billing:view",
    "billing:charge:create",
    // Phase 5 — maker tier: create/request, never approve/void/manage pricing.
    "billing:charge:void",
    "billing:invoice:create",
    "billing:invoice:issue",
    "billing:payment:record",
    "billing:refund:request",
    "billing:adjustment:create",
    "insurance:coverage:manage",
    "insurance:preauth:manage",
    "insurance:claim:create",
    "insurance:claim:submit",
    // Phase 6A — finance visibility only, no operational inventory permission.
    "procurement:supplier:view",
    "procurement:po:view",
    "inventory:report:view",
    // Phase B8 — finance can read inventory valuation + review supplier invoices.
    "inventory:valuation:view",
    "procurement:invoice:manage",
  ],
  // Phase B8 — the dedicated procurement role Phase 6A flagged as missing. Owns
  // the RFQ->PO->receipt procurement pipeline + supplier/contract/invoice depth.
  // Separation of duties is preserved by the existing same-actor approval guards.
  PROCUREMENT_OFFICER: [
    "ai:knowledge:ask",
    "hospital:command-center:view",
    "inventory:item:view",
    "inventory:stock:view",
    "inventory:report:view",
    "inventory:valuation:view",
    "procurement:supplier:view",
    "procurement:supplier:manage",
    "procurement:supplier:sensitive:view",
    "procurement:requisition:approve",
    "procurement:po:view",
    "procurement:po:create",
    "procurement:po:approve",
    "procurement:po:cancel",
    "procurement:goodsReceipt:create",
    "procurement:goodsReceipt:approve",
    "procurement:rfq:manage",
    "procurement:contract:manage",
    "procurement:invoice:manage",
    "inventory:request:fulfill",
  ],
  HOSPITAL_ADMIN: [
    "ai:knowledge:ask",
    // Security wave 2: a staff member's second-factor reset needs two hospital admins (src/lib/auth/mfaReset.ts).
    "security:mfa:reset",
    // RAG Phase 8b, decision 2d — the facility's AI switch.
    "ai:facility:switch",
    // RAG Phase 2 — uploads, supersedes and withdraws knowledge documents; never approves them.
    "knowledge:manage",
    "ai:usage:read",
    // Flagship 2, step 5 — the facility's ward devices and charge nurses.
    "nursing:offline:manage",
    // Flagship 2, step 6 — the legacy import, behind the hospital admin role.
    "legacy-import:run",
    // Flagship 3b — asking platform staff, in writing, to change the facility's time zone.
    "facility:time-zone:request",
    // Phase C1 — the facility interoperability administrator: registry
    // mappings, consent lifecycle, exchange authorisation, import review,
    // terminology and connection configuration.
    "interop:overview:view",
    "interop:identifier:read",
    "interop:identifier:manage",
    "interop:identifier:verify",
    "interop:consent:read",
    "interop:consent:manage",
    "interop:consent:grant",
    "interop:consent:revoke",
    "interop:exchange:read",
    "interop:exchange:request",
    "interop:exchange:authorize",
    "interop:fhir:export",
    "interop:fhir:import",
    "interop:import:review",
    "interop:terminology:read",
    "interop:terminology:manage",
    "interop:connection:manage",
    // Phase C6 — facility control plane. The facility admin configures and may
    // retry, and manages its own participants. It deliberately does NOT hold
    // interop:integration:approve: a facility cannot approve its own move to a
    // live national environment.
    "interop:participant:manage",
    "interop:participant:verify",
    "interop:exchange:retry",
    // Phase D1 — the facility administrator's enterprise scope. Coarse gate
    // only: the membership check still limits a plain facility admin to their
    // own facility/facilities and refuses organization administration unless
    // they additionally hold an org-admin membership. It intentionally does NOT
    // hold enterprise:platform:manage — a facility/org admin cannot create or
    // deactivate organizations or provision new tenants.
    "enterprise:organization:read",
    "enterprise:organization:manage",
    "enterprise:facility:manage",
    "enterprise:membership:manage",
    "enterprise:config:read",
    "enterprise:config:manage",
    // Phase D2 — a facility/org administrator may VIEW commercial state + usage,
    // but never mutate it (no self-upgrade). Platform holds the manage grant.
    "commercial:read",
    // Phase D7 — an org/hospital admin may VIEW workflows/instances in their own
    // scope (D1 membership still applies). Phase D9 lets them AUTHOR/publish
    // workflows for their OWN organization via the Workflow Builder — the service
    // (assertCanAuthorWorkflow) still confines them to org-scoped workflows and keeps
    // global templates + execution operation (workflow:operate) platform-only.
    "workflow:read",
    "workflow:manage",
    // Phase D8 — an org/hospital admin configures the scopes they administer
    // (read/manage/publish/reset), enforced by D1 membership + platform-only keys
    // remaining platform-only. configuration:operate stays platform-only.
    "configuration:read",
    "configuration:manage",
    "configuration:publish",
    "configuration:reset",
    "hospital:command-center:view",
    "hospital:admin:manage",
    "patient:read",
    "clinical:chart:read",
    "encounter:read",
    "bed:manage",
    "admission:create",
    "admission:transfer",
    "admission:discharge:initiate",
    "admission:discharge:finalize",
    "billing:view",
    "billing:charge:create", // pre-existing Phase 0 permission — the checker tier needs this too for the amount-override path (billing:adjustment:approve alone isn't the route's base gate).
    "task:view",
    "task:manage",
    "document:manage",
    "patient:merge",
    "patient:duplicate:review",
    "patient:identity:verify",
    "patient:identity:unlink",
    "patient:checkin",
    "appointment:create",
    "appointment:update",
    "appointment:cancel",
    "queue:manage",
    "admission:approve",
    "admission:allocate",
    "transfer:approve",
    "transfer:execute",
    "discharge:approve",
    "bed:reserve",
    "nursing:assignment:manage",
    "lab:catalog:manage",
    "radiology:catalog:manage",
    "radiology:resource:manage",
    // Phase B7 — diagnostic quality-management oversight.
    "lab:qc:manage",
    "lab:calibration:manage",
    "lab:external:manage",
    // Phase B1 — ICU unit configuration (admin action).
    "icu:unit:manage",
    // Phase B3 — OT/procedure-catalog configuration + operational scheduling/review.
    "ot:theatre:manage",
    "ot:procedure:review",
    "ot:procedure:schedule",
    // Phase B4 — blood-bank configuration + operational management.
    "blood:configuration:manage",
    "blood:unit:manage",
    "blood:inventory:manage",
    "blood:request:review",
    "blood:reservation:manage",
    "blood:issue",
    "blood:transport:manage",
    "blood:reaction:manage",
    // Phase B5 — ED operational + administrative oversight incl. disposition.
    "ed:encounter:create",
    "ed:reassessment:record",
    "ed:resuscitation:manage",
    "ed:location:manage",
    "ed:disposition:manage",
    "ed:disposition:death",
    // Phase B6 — pharmacy configuration + policy: medication master, formulary,
    // recall management, plus operational quarantine/fulfil/transfer/trace/command.
    "pharmacy:master:manage",
    "pharmacy:formulary:manage",
    "pharmacy:recall",
    "pharmacy:quarantine",
    "pharmacy:request:fulfill",
    "pharmacy:transfer",
    "pharmacy:trace:view",
    "pharmacy:command:view",
    // Phase 5 — checker/approval tier: void/approve/manage pricing, plus reconciliation visibility.
    "billing:tariff:manage",
    "billing:package:manage",
    "billing:invoice:void",
    "billing:payment:void",
    "billing:refund:approve",
    "billing:adjustment:approve",
    "billing:reconciliation:view",
    "insurance:claim:review",
    // Checker tier also holds the maker-tier permissions (an admin can do
    // everything billing staff can, plus approve) — least-privilege still
    // holds since DOCTOR/NURSE/etc. get none of this.
    "billing:charge:void",
    "billing:invoice:create",
    "billing:invoice:issue",
    "billing:payment:record",
    "billing:refund:request",
    "billing:adjustment:create",
    "insurance:coverage:manage",
    "insurance:preauth:manage",
    "insurance:claim:create",
    "insurance:claim:submit",
    // Phase 6A — the full checker/store-manager/procurement tier. See
    // docs/PHASE_6A_PROCUREMENT.md for the documented limitation that this
    // maps every approval permission onto HOSPITAL_ADMIN alone (no
    // dedicated "Procurement Officer" role exists) — separation of duties
    // is enforced at the service layer via a same-actor guard instead.
    "inventory:item:manage",
    "inventory:location:manage",
    "inventory:stock:view",
    "inventory:stock:receive",
    "inventory:stock:transfer",
    "inventory:stock:adjust",
    "inventory:stock:waste",
    "inventory:lot:quarantine",
    "inventory:stocktake:manage",
    "inventory:report:view",
    "procurement:supplier:view",
    "procurement:supplier:manage",
    "procurement:requisition:approve",
    "procurement:po:view",
    "procurement:po:create",
    "procurement:po:approve",
    "procurement:po:cancel",
    "procurement:goodsReceipt:create",
    "procurement:goodsReceipt:approve",
    // Phase B8 — enterprise procurement + inventory oversight.
    "procurement:rfq:manage",
    "procurement:contract:manage",
    "procurement:invoice:manage",
    "procurement:supplier:sensitive:view",
    "inventory:valuation:view",
    "inventory:request:fulfill",
    "inventory:serial:manage",
    // Phase B9 — the operations manager: full housekeeping/dietary/transport/
    // ambulance/maintenance/biomedical/infection management (dedicated
    // operational sub-roles deferred to B10).
    "operations:command:view",
    "housekeeping:request:create",
    "housekeeping:request:manage",
    "dietary:order:manage",
    "dietary:meal:manage",
    "transport:request:create",
    "transport:request:manage",
    "ambulance:manage",
    "ambulance:dispatch",
    "maintenance:request:create",
    "maintenance:manage",
    "biomedical:manage",
    "biomedical:calibration:manage",
    "infection:incident:create",
    "infection:manage",
    // Phase B10 — the quality + workforce manager. Full quality lifecycle
    // (investigate/close/RCA review/CAPA/standards/evidence/audit) plus the
    // entire workforce/credential/privilege administration. Dedicated Quality
    // Manager / Credentialing Officer roles are intentionally NOT invented here
    // (brief §29 — no large new role hierarchy).
    "quality:command:view",
    "quality:incident:create",
    "quality:incident:read",
    "quality:incident:investigate",
    "quality:incident:close",
    "quality:rca:create",
    "quality:rca:review",
    "quality:capa:create",
    "quality:capa:manage",
    "quality:standard:manage",
    "quality:evidence:manage",
    "quality:audit:manage",
    "workforce:command:view",
    "workforce:staff:read",
    "workforce:assignment:manage",
    "workforce:availability:manage",
    "workforce:shift:manage",
    "workforce:requirement:manage",
    "credential:read",
    "credential:manage",
    "credential:verify",
    "credential:suspend",
    "privilege:read",
    "privilege:manage",
    "privilege:grant",
    "privilege:revoke",
  ],
  FRONT_DESK: [
    "ai:knowledge:ask",
    // Clinic first — a clinic's assistant: tokens, walk-ins and receipts, and closing the day (docs/PROVIDER_MODEL_DESIGN.md §8).
    "clinic:run",
    "clinic:closing",
    // Labs — a lab's front desk: the inbox, accessions and receipts.
    "lab:run",
    // Phase C1 — the registration desk is where an ABHA is captured and a
    // sharing consent is recorded. No export, no exchange authorisation.
    "interop:overview:view",
    "interop:identifier:read",
    "interop:identifier:manage",
    "interop:consent:read",
    "interop:consent:manage",
    "hospital:command-center:view",
    "patient:read",
    "patient:write",
    "patient:checkin",
    "patient:duplicate:review",
    "patient:identity:verify",
    "patient:identity:unlink",
    "encounter:create",
    "encounter:read",
    "appointment:create",
    "appointment:update",
    "appointment:cancel",
    "queue:manage",
    // Phase B5 — ED arrival/registration only (an operational front-desk action).
    // FRONT_DESK holds NO ED clinical mutation (triage/reassessment/resuscitation/
    // location/disposition) permission.
    "ed:encounter:create",
    // Phase B9 — front office raises transport/housekeeping requests + views the
    // operations board. NO operational management, dispatch, or biomedical.
    "operations:command:view",
    "transport:request:create",
    "housekeeping:request:create",
    // Phase B10 — front office may report a safety event (e.g. a fall in the
    // waiting area). No quality management, no workforce/credential access.
    "quality:incident:create",
  ],
  STUDENT: [
    "student:case:view",
    "student:case:attempt",
    "student:case:submit",
    "student:rx:simulate",
    "student:ai:tutor",
    "student:notes:create",
    "student:progress:view",
    "student:verification:submit",
  ],
  EDUCATOR: [
    "student:case:view",
    "educator:case:create",
    "educator:case:review",
    "educator:cohort:view",
  ],
  INSTITUTION_ADMIN: [
    "student:case:view",
    "educator:cohort:view",
    "institution:student:verify",
    "institution:cohort:manage",
  ],
  // Platform staff read no clinical or patient-level data: no patient, chart, encounter, claim, incident or bill reads
  // (CLINICAL_READ_PERMISSIONS, refused for platform admins in tenantContext.ts as well). Their oversight is aggregates.
  AAROGYA_ADMIN: [
    "student:case:view",
    "educator:case:review",
    "admin:student:review",
    "admin:verification:manage",
    "hospital:admin:manage",
    // Security wave 2: no hospital billing permission (tariffs, reconciliation). Platform revenue is the console's REVENUE
    // capability: aggregates only (src/lib/platform/revenue.ts).
    // Phase 6A — view-only oversight, matching its existing narrow billing footprint.
    "inventory:item:view",
    "inventory:report:view",
    "procurement:po:view",
    // Phase B10 — cross-facility read-only oversight of quality + workforce
    // (matching its existing narrow, view-only footprint). No mutation.
    "quality:command:view",
    "workforce:command:view",
    "workforce:staff:read",
    "credential:read",
    "privilege:read",
    // Phase C6 — the CHECKER half of production enablement, and nothing else
    // from the control plane. AAROGYA_ADMIN can approve a facility's move to a
    // live national environment; it cannot configure that facility's
    // integration or disable it unilaterally outside the audited emergency path.
    "interop:integration:approve",
    "interop:overview:view",
    // Phase D1 — the platform administrator operates the enterprise control
    // plane: create organizations, provision tenants, and administer any
    // organization/facility for support and recovery. This is platform
    // operation, NOT a clinical superuser grant — every C4 clinical check still
    // applies on top (AAROGYA_ADMIN holds no clinical write permission and, since security wave 1, no clinical or
    // patient-level read either: see CLINICAL_READ_PERMISSIONS; one record only through audited break-glass).
    "enterprise:platform:manage",
    "enterprise:organization:read",
    "enterprise:organization:manage",
    "enterprise:facility:manage",
    "enterprise:membership:manage",
    "enterprise:config:read",
    "enterprise:config:manage",
    // Phase D2 — the platform operates the commercial control plane: plans,
    // entitlement definitions, subscriptions, lifecycle and overrides.
    "commercial:platform:manage",
    "commercial:read",
    // Flagship 3b — only platform staff change a facility's time zone (at the hospital admin's written request).
    "platform:facility:time-zone",
    // Flagship 4e — the clinical advisor's sign-off of the offline rules is recorded by platform staff.
    "platform:clinical-sign-off:record",
    // RAG Phase 7 (3b) — the per-language AI switches, each turned on only with a recorded evaluation.
    "platform:ai-language:manage",
    // Phase D6 — the platform operates the domain-event stream: inspect metrics,
    // dead letters, and perform controlled replay / dead-letter retry.
    "platform:events:operate",
    // Phase D7 — the platform authors, publishes and operates workflows.
    "workflow:read",
    "workflow:manage",
    "workflow:operate",
    // Phase D8 — the platform operates the configuration engine across all scopes.
    "configuration:read",
    "configuration:manage",
    "configuration:publish",
    "configuration:reset",
    "configuration:operate",
    "ai:embedding:manage",
    "doctor:verify",
  ],
  // Week 4b — platform reviewers of retained AI text (decision 7): nothing clinical, no facility.
  CLINICAL_ADVISOR: ["ai:interaction:review", "ai:interaction:text:read"],
  SAFETY_OFFICER: ["ai:interaction:review", "ai:interaction:text:read"],
  // RAG Phase 2 — facility staff who approve knowledge documents; nothing clinical.
  MEDICAL_SUPERINTENDENT: ["knowledge:approve", "ai:knowledge:ask"],
  QUALITY_LEAD: ["knowledge:approve", "ai:knowledge:ask"],
};

/** Reads of patient-level or clinical data: never granted to, and refused for, platform staff (AAROGYA_ADMIN). */
export const CLINICAL_READ_PERMISSIONS: readonly Permission[] = ["patient:read", "clinical:chart:read", "encounter:read", "insurance:claim:review", "quality:incident:read", "billing:view", "hospital:command-center:view", "clinic:run", "clinic:manage", "lab:run", "lab:manage", "lab:verify"];

export function roleHasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}
