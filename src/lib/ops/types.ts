// Shapes the ops console renders. Dates are ISO strings so the same objects travel over JSON polling.

export interface QueueRow {
  id: string;
  awb: string;
  brand: string;
  reason: string;
  language: string | null;
  status: string;
  outcome: string | null;
  source: string;
  customerFirstName: string;
  lastMessage: { author: string; text: string; at: string } | null;
  lastActivityAt: string;
  startedAt: string;
  takeoverBy: string | null;
  handoffReason: string | null;
  needsAttention: boolean;
}

export interface QueuePage {
  rows: QueueRow[];
  nextCursor: string | null;
  counts: { all: number; attention: number };
  generatedAt: string;
}

export interface ChatMessage {
  id: number;
  direction: string;
  author: string;
  text: string;
  language: string | null;
  meta: Record<string, unknown>;
  createdAt: string;
}

export interface TimelineEvent {
  id: number;
  type: string;
  conversationId: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface TmsWriteRow {
  idempotencyKey: string;
  action: string;
  payload: Record<string, unknown>;
  status: string;
  attempts: number;
  lastHttpStatus: number | null;
  lastError: string | null;
  response: unknown;
  createdAt: string;
  updatedAt: string;
}

export interface ShipmentView {
  awb: string;
  ndrId: string;
  brand: string;
  reason: string;
  courierRemark: string | null;
  attemptNo: number | null;
  attemptedAt: string | null;
  paymentMode: string | null;
  codAmount: number | null;
  customerFirstName: string;
  maskedPhone: string;
  preferredLanguage: string | null;
  address: { line1?: string; landmark?: string | null; city?: string; pincode?: string } | null;
  items: { sku?: string; name?: string; qty?: number }[];
  tmsStatus: string | null;
}

export interface ConversationDetail {
  conversation: {
    id: string;
    awb: string;
    ndrId: string;
    brand: string;
    reason: string;
    language: string | null;
    status: string;
    outcome: string | null;
    state: Record<string, unknown>;
    source: string;
    takeoverBy: string | null;
    takeoverAt: string | null;
    startedAt: string;
    firstReplyAt: string | null;
    resolvedAt: string | null;
    handoffReason: string | null;
    reminderDueAt: string | null;
    reminderSentAt: string | null;
    updatedAt: string;
    needsAttention: boolean;
  };
  shipment: ShipmentView | null;
  messages: ChatMessage[];
  events: TimelineEvent[];
  tmsWrites: TmsWriteRow[];
  llm: { calls: number; inputTokens: number; outputTokens: number; costInr: number };
  generatedAt: string;
}

export interface Breakdown {
  key: string;
  total: number;
  contacted: number;
  resolved: number;
  rescued: number;
  rescuedPct: number | null;
}

export interface Metrics {
  range: { from: string | null; to: string };
  ndrs: number;
  conversations: number;
  contacted: number;
  replied: number;
  resolved: number;
  rescued: number;
  rescuedPct: number | null;
  rtoConfirmed: number;
  optOuts: number;
  handoffs: number;
  needsHuman: number;
  takeovers: number;
  medianResolveSec: number | null;
  p90ResolveSec: number | null;
  medianFirstReplySec: number | null;
  resolveBuckets: { label: string; count: number }[];
  byReason: Breakdown[];
  byLanguage: Breakdown[];
  byBrand: Breakdown[];
  outcomes: { outcome: string; count: number }[];
  cost: {
    llmCostInr: number;
    llmCalls: number;
    inputTokens: number;
    outputTokens: number;
    outboundMessages: number;
    messageCostInr: number;
    messagingCostInr: number;
    totalCostInr: number;
    costPerRescueInr: number | null;
    thresholdInr: number;
  };
  tms: {
    writes: { succeeded: number; failed: number; unknown: number; pending: number; total: number };
    totalAttempts: number;
    retries: number;
    calls: number;
    callsOk: number;
    calls429: number;
    calls5xx: number;
    calls4xx: number;
    callsNetwork: number;
    replayed: number;
    verifiedByRead: number;
    duplicatesPrevented: number;
    byAction: { action: string; succeeded: number; failed: number; other: number }[];
  };
  generatedAt: string;
}
