import { z } from "zod";
import type { Prisma } from "@prisma/client";

/**
 * Phase D6 — domain-event foundation: shared types.
 *
 * A DomainEvent is a fact emitted FROM a canonical state change ("PaymentReceived"),
 * distinct from an AuditEvent which records WHO did what. Events are written to the
 * transactional outbox in the SAME database transaction as the mutation they
 * describe (see emit.ts), so they can never be lost when the write commits nor exist
 * when it rolls back. Canonical state stays in the domain tables; events are never
 * the source of truth (no event sourcing).
 */

/** A transaction client OR the global prisma client — events are emitted in-tx. */
export type EventTxClient = Prisma.TransactionClient | { domainEventOutbox: { create: (args: unknown) => unknown } };

/** Outbox lifecycle. Stored as TEXT; values enforced here, not by a DB enum. */
export const OUTBOX_STATUS = ["PENDING", "PROCESSING", "PROCESSED", "RETRY", "DEAD_LETTER"] as const;
export type OutboxStatus = (typeof OUTBOX_STATUS)[number];

/** Per-consumer delivery lifecycle. */
export const DELIVERY_STATUS = ["PENDING", "PROCESSED", "FAILED", "DEAD_LETTER"] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUS)[number];

/** Canonical aggregate (entity) kinds an event can be about. */
export const AGGREGATE_TYPES = [
  // Platform console (docs/PLATFORM_CONSOLE_DESIGN.md): an action taken in the internal console.
  "PLATFORM_ACTION",
  "PATIENT",
  "APPOINTMENT",
  "ENCOUNTER",
  "ADMISSION",
  "ADMISSION_REQUEST",
  "DISCHARGE",
  "TASK",
  "CLINICAL_HANDOFF",
  "NURSING_ASSIGNMENT",
  "NURSING_ASSESSMENT",
  "LAB_ORDER",
  "IMAGING_ORDER",
  "SPECIMEN",
  "IMAGING_STUDY",
  "DISPENSING_RECORD",
  "MEDICATION_ADMINISTRATION",
  "MEDICATION_SAFETY_WARNING",
  "MEDICATION_RECALL",
  "MEDICATION_RECONCILIATION",
  "MEDICATION_SUBSTITUTION",
  "PHARMACY_COMPLIANCE",
  "OBSERVATION",
  "ICU_DEVICE",
  "ICU_INFUSION",
  "CARE_PLAN",
  "EXTERNAL_LAB_REFERRAL",
  "PROBLEM",
  "ITEM_LOT",
  "ITEM",
  "STOCK_DOCUMENT",
  "GOODS_RECEIPT",
  "PURCHASE_ORDER",
  "SUPPLIER_INVOICE",
  "SERIAL_UNIT",
  "SUPPLY_REQUEST",
  "DIAGNOSIS",
  "ALLERGY",
  "REFERRAL",
  "QUALITY_INCIDENT",
  "CAPA",
  "QUALITY_FINDING",
  "QUALITY_MEASURE",
  "DIET_ORDER",
  "EQUIPMENT",
  "INFECTION_INCIDENT",
  "LAB_QC",
  "MAINTENANCE_REQUEST",
  "BREAK_GLASS",
  "PRIVACY_REQUEST",
  "HEALTH_EXCHANGE",
  "EXTERNAL_IDENTIFIER",
  "IMPORTED_RESOURCE",
  "STAFF_AUTHORIZATION",
  "TRANSFER_REQUEST",
  "ED_RESUSCITATION",
  "SURGERY",
  "BLOOD_UNIT",
  "BLOOD_REQUEST",
  "BLOOD_ISSUE",
  "BLOOD_COMPATIBILITY",
  "TRANSFUSION",
  "CHARGE",
  "CLINICAL_DOCUMENT",
  "CLINICAL_NOTE",
  "PATIENT_DELEGATION",
  "PATIENT_ACCESS_SESSION",
  "MEDICATION_ORDER",
  "LAB_RESULT",
  "IMAGING_REPORT",
  "CONSENT",
  "SUBSCRIPTION",
  "INVOICE",
  "PAYMENT",
  "REFUND",
  "RECONCILIATION_EXCEPTION",
  "HOSPITAL_INVOICE",
  "HOSPITAL_PAYMENT",
  "HOSPITAL_REFUND",
  "BILLING_ADJUSTMENT",
  "COVERAGE",
  "PREAUTH",
  "CLAIM",
  "CLAIM_QUERY",
  "CLAIM_RECONCILIATION_EXCEPTION",
  "CREDIT",
  // Phase 0 — person identity.
  "PERSON",
  "PERSON_PATIENT_LINK",
  "PERSON_LINK_REQUEST",
  "PERSON_DOCUMENT",
  // Week 4a — the document pipeline.
  "DOCUMENT_PROCESSING",
  "PATIENT_PROVIDED_RECORD",
  "RECORD_CONFLICT",
  // Week 4b — the record-level allergy status (aggregate id: the patient).
  "ALLERGY_STATUS",
  // Week 4b — an embedding space of the AI index (platform).
  "RAG_EMBEDDING_SPACE",
  // Week 4c — consent sharing (person-owned).
  "RECORD_SHARE",
  "ACCESS_REQUEST",
  "PERSON_NOTIFICATION",
  // Week 5a — the doctor network (platform-scoped; a booking is the person's).
  "DOCTOR",
  "DOCTOR_VERIFICATION_CASE",
  "DOCTOR_STAFF_LINK",
  "PRACTICE_LOCATION",
  "DIRECTORY_BOOKING",
  // Week 5b — households (person-scoped).
  "HOUSEHOLD",
  "HOUSEHOLD_MEMBER",
  "PROXY_GRANT",
  "DEPENDENT_CONSENT",
  // Week 5c — patient insurance and check-in.
  "INSURANCE_CARD",
  "CARD_SHARE",
  "PRE_ARRIVAL_CHECKIN",
  "CLAIM_DOCUMENT_REQUEST",
  "FACILITY_PAYMENT_GATEWAY",
  "PATIENT_PAYMENT_ORDER",
  // Flagship 2, step 5 — offline nursing.
  "WARD_DEVICE",
  "WARD",
  "WARD_PACK",
  "DOSE_LEASE",
  "OFFLINE_COMMAND",
  "OFFLINE_CONFLICT",
  // Flagship 3a — the charge nurse per shift.
  "WARD_CHARGE_SHIFT",
  // Flagship 3b — a facility's time zone, and the requests to change it.
  "FACILITY",
  // Console 2 — the metrics rollup request (one per hour).
  "PLATFORM_METRICS",
  "FACILITY_TIME_ZONE_CHANGE",
  // Flagship 4e — the clinical advisor's sign-off of the offline rules.
  "CLINICAL_SIGN_OFF",
  "AI_LANGUAGE",
  // Flagship 2, step 6 — legacy import.
  "LEGACY_IMPORT_BATCH",
  // Flagship 3d — a re-imported patient's differing details, for review.
  "LEGACY_PATIENT_REVIEW",
  // Flagship 5 — an imported (HL7 ORU) result.
  "LEGACY_LAB_RESULT",
  // Flagship 6 — Scan and Share.
  "SCAN_SHARE_COUNTER",
  "SCAN_SHARE_CHECK_IN",
  // Flagship 4b — a staff member's chart preferences (show imported results).
  "CHART_PREFERENCE",
  // Flagship 5, step 5 — cashless insurance (mock NHCX).
  "CASHLESS_REQUEST",
  "CASHLESS_ELIGIBILITY",
  // RAG Phase 2 — a knowledge document (SOP, policy, formulary) and its versions.
  "KNOWLEDGE_DOCUMENT",
  // Clinic first (docs/CLINIC_DESIGN.md, docs/MESSAGING_DESIGN.md).
  "CLINIC",
  "CLINIC_TOKEN",
  "CLINIC_VISIT",
  "RX_FAVOURITE",
  "FOLLOW_UP",
  "CLINIC_RECEIPT",
  "CLINIC_DAY_CLOSE",
  "CLINIC_PHONE_CODE",
  "MESSAGING_PREFERENCE",
  "FACILITY_MESSAGING_CONSENT",
  "OUTBOUND_MESSAGE",
  "MESSAGE_LINK_TOKEN",
  // Patient experience (docs/PATIENT_EXPERIENCE_DESIGN.md).
  "ABDM_PULL",
  "EXTERNAL_RECORD",
  "REMINDER_PLAN",
  // Labs (docs/LAB_DESIGN.md).
  "LAB",
  "LAB_REQUISITION",
  "LAB_ACCESSION",
  "LAB_BOOKING",
  "SAMPLE_DISPATCH",
] as const;
export type AggregateType = (typeof AGGREGATE_TYPES)[number];

/**
 * Tenant scope of an event. ORGANIZATION/FACILITY events MUST carry an
 * organizationId (server-derived, never client-supplied); PLATFORM events are
 * explicitly cross-tenant operational facts and carry none. PERSON events
 * (Phase 0) are about a platform-level Person the patient owns: they carry a
 * personId and no organization or facility.
 */
export type EventScope = "ORGANIZATION" | "FACILITY" | "PLATFORM" | "PERSON";

/**
 * Data-sensitivity classification. No event payload ever carries secrets, card
 * data, tokens, or free clinical text — see catalogue.ts and sensitiveGuard.ts.
 *   LOW       — operational/commercial identifiers + amounts, no PHI.
 *   INTERNAL  — references a patient by id only (not the record contents).
 *   SENSITIVE — references a privacy-relevant act (consent) by id only.
 */
export type EventSensitivity = "LOW" | "INTERNAL" | "SENSITIVE";

/** A versioned event contract: one row of the catalogue. */
export interface EventContract<P extends z.ZodTypeAny = z.ZodTypeAny> {
  type: string;
  version: number;
  aggregateType: AggregateType;
  /**
   * Other aggregates the event may be about, chosen per emit with
   * `EmitEventInput.aggregateType` (e.g. a critical-result acknowledgement is
   * about a LAB_RESULT or an IMAGING_REPORT, and must be ordered behind that
   * aggregate's release). Omitted: always `aggregateType`.
   */
  alternateAggregateTypes?: readonly AggregateType[];
  scope: EventScope;
  sensitivity: EventSensitivity;
  /** Human label of the domain service that produces this event. */
  producer: string;
  /** Zod schema for the payload — `.strict()` so unknown keys are rejected. */
  payload: P;
  /**
   * A retired type: nothing emits it any more (emit refuses it), but events
   * already in the outbox still dispatch and replay against this contract.
   */
  retired?: { since: string; replacedBy?: string };
  /**
   * Flagship 3d: an event emitted in bulk (a legacy import's rows). It is
   * dispatched in the bulk lane: after every waiting live event, so 50,000
   * imported rows never hold back a critical result's notification. Order
   * within an aggregate is unchanged.
   */
  bulk?: boolean;
}

/** Input to emitDomainEvent — the caller supplies the business fields only. */
export interface EmitEventInput {
  type: string;
  version?: number; // defaults to the catalogue's current version for `type`
  aggregateId: string;
  /** Only for a contract with alternateAggregateTypes; defaults to its aggregateType. */
  aggregateType?: AggregateType;
  organizationId?: string | null;
  facilityId?: string | null;
  /** Required for PERSON-scoped events; optional on FACILITY events about a linked patient. */
  personId?: string | null;
  actorUserId?: string | null;
  /** Groups events of one business operation; auto-generated if omitted. */
  correlationId?: string | null;
  /** The event/command that caused this one. */
  causationId?: string | null;
  /** Business-event time; defaults to now. */
  occurredAt?: Date;
  payload: Record<string, unknown>;
}

/** The delivered shape a consumer receives (immutable business fields). */
export interface DomainEventEnvelope {
  eventId: string;
  eventType: string;
  eventVersion: number;
  aggregateType: string;
  aggregateId: string;
  organizationId: string | null;
  facilityId: string | null;
  personId: string | null;
  actorUserId: string | null;
  correlationId: string;
  causationId: string | null;
  occurredAt: Date;
  payload: Record<string, unknown>;
}

/** Errors a consumer may throw to control retry classification. */
export class RetryableEventError extends Error {
  readonly retryable = true as const;
  code: string;
  constructor(message: string, code = "TRANSIENT") {
    super(message);
    this.name = "RetryableEventError";
    this.code = code;
  }
}
export class PermanentEventError extends Error {
  readonly retryable = false as const;
  code: string;
  constructor(message: string, code = "PERMANENT") {
    super(message);
    this.name = "PermanentEventError";
    this.code = code;
  }
}

/**
 * Prisma errors that mean the data a consumer needs is missing or inconsistent:
 * a foreign key with no parent (P2003), a required related record not found
 * (P2018, P2025), a required relation violated (P2014). Rarely transient (a
 * row not yet visible), so they get a short budget, DATA_ERROR_ATTEMPTS, and
 * then dead-letter instead of using every attempt with backoff up to an hour.
 */
const DATA_INTEGRITY_CODES = new Set(["P2003", "P2014", "P2018", "P2025"]);
export const DATA_ERROR_ATTEMPTS = 3;
export const isDataIntegrityCode = (code: string) => code.startsWith("DATA_");

/**
 * Classify an arbitrary thrown value. Explicit Permanent/Retryable markers win.
 * A validation/authorization/bad-request shaped error is permanent (retrying a
 * malformed or forbidden event never succeeds). Everything else is treated as a
 * transient failure and retried up to the event's maxAttempts, then dead-lettered.
 */
export function classifyEventError(err: unknown): { retryable: boolean; code: string; message: string } {
  if (err instanceof PermanentEventError) return { retryable: false, code: err.code, message: err.message };
  if (err instanceof RetryableEventError) return { retryable: true, code: err.code, message: err.message };
  const prismaCode = (err as { code?: unknown }).code;
  if (typeof prismaCode === "string" && DATA_INTEGRITY_CODES.has(prismaCode)) return { retryable: true, code: `DATA_${prismaCode}`, message: safeMessage(err) };
  const status = (err as { status?: number }).status;
  if (status === 400 || status === 401 || status === 403 || status === 422) {
    return { retryable: false, code: `HTTP_${status}`, message: safeMessage(err) };
  }
  return { retryable: true, code: "UNHANDLED", message: safeMessage(err) };
}

/** Never surface stack traces or payloads through error text. */
export function safeMessage(err: unknown): string {
  const m = err instanceof Error ? err.message : String(err);
  return m.length > 500 ? m.slice(0, 500) : m;
}
