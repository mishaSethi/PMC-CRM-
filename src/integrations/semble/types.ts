/**
 * The parts of Semble's GraphQL API the CRM reads (docs.semble.io). Every
 * field is optional or nullable: Semble leaves out what does not apply.
 */

export type SemblePageInfo = { page?: number | null; pageSize?: number | null; hasMore?: boolean | null };

export type SembleApiPatient = {
  id: string;
  title?: string | null;
  status?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  fullName?: string | null;
  dob?: string | null;
  gender?: string | null;
  sex?: string | null;
  email?: string | null;
  phones?: ({ phoneType?: string | null; phoneNumber?: string | null } | null)[] | null;
  address?: { address?: string | null; city?: string | null; postcode?: string | null; country?: string | null } | null;
  archived?: boolean | null;
  deceased?: boolean | null;
  createdAt?: string | null;
  updatedAt?: string | null;
};

export type SembleApiBooking = {
  id: string;
  deleted?: boolean | null;
  cancellationReason?: string | null;
  doctorName?: string | null;
  location?: { name?: string | null } | null;
  appointment?: { title?: string | null; duration?: number | null; price?: number | null } | null;
  start?: string | null;
  end?: string | null;
  patientId?: string | null;
  patient?: { id?: string | null; firstName?: string | null; lastName?: string | null } | null;
  reference?: string | null;
  billed?: boolean | null;
  status?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  onlineBookingPaymentStatus?: string | null;
  patientPortalCancellationNoticeHours?: number | null;
};

export type SembleList<T> = { data: T[]; pageInfo?: SemblePageInfo | null };

export type GraphQLResponse<T> = {
  data?: T | null;
  errors?: { message?: string; extensions?: { code?: string } }[];
};
