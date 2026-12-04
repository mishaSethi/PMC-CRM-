/**
 * The parts of Xelion API responses the CRM reads. Shapes come from the Xelion
 * API documentation (portal.xelion.com/nl/apidocs) and were checked against
 * real responses from the clinic's tenant. Every field is optional: Xelion
 * leaves fields out when they do not apply.
 */

export type XelionRef = { oid?: string; commonName?: string; objectType?: string };

export type XelionParticipant = {
  role?: "rtFrom" | "rtTo" | string;
  address?: string;
  commonName?: string;
  addressable?: XelionRef;
};

export type XelionCommunication = {
  oid: string;
  objectType: string; // "CallLog" for phone calls; also chats, e-mails, SMS
  /** Naive UTC timestamp, "YYYY-MM-DD HH:mm:ss". */
  date?: string;
  durationSec?: number;
  status?: string; // "Answer" | "NoAnswer" | "Voicemail" | absent on outgoing calls
  incoming?: boolean;
  external?: boolean;
  voicemail?: boolean;
  voicemailDuration?: number;
  isConferenceCall?: boolean;
  participants?: XelionParticipant[];
  callId?: string;
  callFlowId?: string;
  callAnswerTime?: string;
  callAnswerTimeSec?: number;
  callEndTime?: string;
  onHoldDuration?: number;
  wrapUpTime?: number;
  trunk?: string;
  phoneLine?: XelionRef;
  userProfile?: XelionRef;
  recordingStatus?: string; // "recorded" | "unknown" | …
  transferredFromName?: string;
  transferredToName?: string;
  afterCallType?: string;
  callbackPhoneNumber?: string;
  lastModified?: string;
};

export type XelionListResponse<T> = {
  data: { object: T }[];
  meta?: { paging?: { previousId?: string; nextId?: string } };
};

export type XelionLoginResponse = {
  authentication: string;
  renewalToken?: string;
  validUntil?: string;
  serverVersion?: string;
};

export type XelionErrorBody = { errorCode?: string | number; message?: string };
