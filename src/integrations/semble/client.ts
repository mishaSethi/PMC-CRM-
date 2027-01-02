import { assertProcessorApproved } from "@/integrations/processor-gate";
import { getEnv } from "@/lib/env";
import type { GraphQLResponse, SembleApiBooking, SembleApiPatient, SembleList } from "./types";

/**
 * Read-only Semble API client.
 *
 * The CRM only READS from Semble. Every request is one of the fixed GraphQL
 * *queries* below; assertReadOnly() refuses anything else, so no mutation can
 * ever be sent, whatever the caller passes. Nothing in Semble is changed.
 *
 * Authentication: the API token from SEMBLE_API_TOKEN in the "x-token" header.
 */

export type SembleErrorKind = "config" | "auth" | "rate_limited" | "server" | "network" | "bad_response";

export class SembleError extends Error {
  constructor(
    public readonly kind: SembleErrorKind,
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "SembleError";
  }
}

/** Throws unless the document is a single GraphQL query with no mutation or subscription. */
export function assertReadOnly(document: string): void {
  const body = document.replace(/#[^\n]*/g, "").trim();
  if (!/^query\b/.test(body) || /\b(mutation|subscription)\b/i.test(body)) {
    throw new SembleError("config", "Refused: the CRM only sends read-only queries to Semble.");
  }
}

const PATIENT_FIELDS = `
  id title status firstName lastName fullName dob gender sex email
  phones { phoneType phoneNumber }
  address { address city postcode country }
  archived deceased createdAt updatedAt`;

const BOOKING_FIELDS = `
  id deleted cancellationReason doctorName
  location { name }
  appointment { title duration price }
  start end patientId
  patient { id firstName lastName }
  reference billed status createdAt updatedAt
  onlineBookingPaymentStatus patientPortalCancellationNoticeHours`;

export const PATIENTS_QUERY = `query CrmPatients($cursorPagination: CursorPagination, $options: QueryOptions) {
  patients(cursorPagination: $cursorPagination, options: $options) {
    data { ${PATIENT_FIELDS} }
    pageInfo { pageSize hasMore }
  }
}`;

/** One patient by Semble Patient ID (docs.semble.io: patient(id: ID!): Patient). */
export const PATIENT_QUERY = `query CrmPatient($id: ID!) {
  patient(id: $id) { ${PATIENT_FIELDS} }
}`;

export const BOOKINGS_QUERY = `query CrmBookings($dateRange: DateRange, $pagination: Pagination, $options: QueryOptions) {
  bookings(dateRange: $dateRange, pagination: $pagination, options: $options) {
    data { ${BOOKING_FIELDS} }
    pageInfo { page pageSize hasMore }
  }
}`;

const REQUEST_TIMEOUT_MS = 60_000;
const RETRY_DELAYS_MS = [2_000, 8_000, 20_000];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type DateRange = { start?: Date; end?: Date };
const range = (r?: DateRange) => (r ? { start: r.start?.toISOString(), end: r.end?.toISOString() } : undefined);

export class SembleClient {
  private async request<T>(document: string, variables: Record<string, unknown>): Promise<T> {
    assertReadOnly(document);
    await assertProcessorApproved("semble");
    const env = getEnv();
    if (!env.SEMBLE_API_TOKEN) throw new SembleError("config", "SEMBLE_API_TOKEN is not set in the server configuration.");

    for (let attempt = 0; ; attempt++) {
      let res: Response | null = null;
      let networkError: unknown = null;
      try {
        res = await fetch(env.SEMBLE_API_URL, {
          method: "POST", // GraphQL sends queries as POST; the document above is a read-only query.
          headers: { "Content-Type": "application/json", Accept: "application/json", "x-token": env.SEMBLE_API_TOKEN },
          body: JSON.stringify({ query: document, variables }),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          cache: "no-store",
        });
      } catch (err) {
        networkError = err;
      }
      const retryable = networkError !== null || (res !== null && [429, 500, 502, 503, 504].includes(res.status));
      if (retryable && attempt < RETRY_DELAYS_MS.length) {
        const retryAfter = Number(res?.headers.get("retry-after"));
        await res?.body?.cancel().catch(() => undefined);
        await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 120) * 1000 : RETRY_DELAYS_MS[attempt]!);
        continue;
      }
      if (!res) {
        const reason = networkError instanceof Error ? networkError.message : String(networkError);
        throw new SembleError("network", `Could not reach Semble: ${reason}`);
      }
      return this.readBody<T>(res);
    }
  }

  private async readBody<T>(res: Response): Promise<T> {
    let body: GraphQLResponse<T> | null = null;
    try {
      body = (await res.json()) as GraphQLResponse<T>;
    } catch {
      /* not JSON */
    }
    const firstError = body?.errors?.[0];
    const authLike = res.status === 401 || res.status === 403 || /unauth|forbidden|token/i.test(firstError?.message ?? "") || firstError?.extensions?.code === "UNAUTHENTICATED";
    if (!res.ok || !body?.data) {
      // A 401/403 that is not a GraphQL reply (a plain web page) comes from Semble's front door, before the
      // token is read: Semble is refusing the connection (an outage or a block), not rejecting the token.
      if ((res.status === 401 || res.status === 403) && body === null) {
        throw new SembleError(
          "server",
          `Semble refused the connection (HTTP ${res.status}) before checking the API token. This is usually a Semble API outage or block: see status.semble.io or contact support@semble.io. The CRM keeps retrying by itself.`,
          res.status,
        );
      }
      const detail = firstError?.message ? `: ${firstError.message}` : "";
      const kind: SembleErrorKind = authLike ? "auth" : res.status === 429 ? "rate_limited" : res.status >= 500 ? "server" : "bad_response";
      const hint = kind === "auth" ? " Check SEMBLE_API_TOKEN and that the token's role can view patients and bookings." : "";
      throw new SembleError(kind, `Semble request failed (HTTP ${res.status})${detail}.${hint}`, res.status);
    }
    return body.data;
  }

  /** Patients in Semble id order. Pass the last patient's id as cursor for the next page. */
  async listPatients(params: { pageSize: number; cursor?: string | null; updatedSince?: Date }): Promise<SembleList<SembleApiPatient>> {
    const data = await this.request<{ patients: SembleList<SembleApiPatient> | null }>(PATIENTS_QUERY, {
      cursorPagination: { pageSize: params.pageSize, direction: "NEXT", ...(params.cursor ? { cursor: params.cursor } : {}) },
      options: params.updatedSince ? { updatedAt: range({ start: params.updatedSince, end: new Date() }) } : undefined,
    });
    if (!Array.isArray(data.patients?.data)) throw new SembleError("bad_response", "Semble patients response had no data list.");
    return data.patients;
  }

  /** One patient by Semble Patient ID; null when Semble has no such patient (e.g. deleted or merged). */
  async getPatient(id: string): Promise<SembleApiPatient | null> {
    const data = await this.request<{ patient: SembleApiPatient | null }>(PATIENT_QUERY, { id });
    return data.patient ?? null;
  }

  /** Bookings starting or ending inside dateRange, and/or changed since updatedSince. Cancelled (deleted) ones included. */
  async listBookings(params: { page: number; pageSize: number; dateRange?: DateRange; updatedSince?: Date }): Promise<SembleList<SembleApiBooking>> {
    const data = await this.request<{ bookings: SembleList<SembleApiBooking> | null }>(BOOKINGS_QUERY, {
      dateRange: range(params.dateRange),
      pagination: { page: params.page, pageSize: params.pageSize },
      options: {
        includeDeleted: true,
        ...(params.updatedSince ? { updatedAt: range({ start: params.updatedSince, end: new Date() }) } : {}),
      },
    });
    if (!Array.isArray(data.bookings?.data)) throw new SembleError("bad_response", "Semble bookings response had no data list.");
    return data.bookings;
  }
}
