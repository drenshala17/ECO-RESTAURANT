type OrderItemFingerprint = {
  dishId: string;
  quantity: number;
};

export type PendingOrderRequest = {
  fingerprint: string;
  idempotencyKey: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function matchesLegacySingleItemFingerprint(
  fingerprint: string,
  item: OrderItemFingerprint,
  fulfillmentType: string,
): boolean {
  try {
    const parsed: unknown = JSON.parse(fingerprint);
    return (
      isRecord(parsed) &&
      Object.keys(parsed).length === 3 &&
      typeof parsed.dishId === "string" &&
      parsed.dishId.toLowerCase() === item.dishId.toLowerCase() &&
      parsed.quantity === item.quantity &&
      parsed.fulfillmentType === fulfillmentType
    );
  } catch {
    return false;
  }
}

export function getPendingOrderRequest(
  fingerprint: string,
  currentRequest: PendingOrderRequest | null,
  storedRequest: PendingOrderRequest | null,
  items: OrderItemFingerprint[],
  fulfillmentType: string,
  createIdempotencyKey: () => string,
): PendingOrderRequest {
  if (currentRequest?.fingerprint === fingerprint) {
    return currentRequest;
  }

  if (storedRequest?.fingerprint === fingerprint) {
    return storedRequest;
  }

  const [singleItem] = items;
  if (
    storedRequest &&
    items.length === 1 &&
    singleItem &&
    matchesLegacySingleItemFingerprint(
      storedRequest.fingerprint,
      singleItem,
      fulfillmentType,
    )
  ) {
    return {
      fingerprint,
      idempotencyKey: storedRequest.idempotencyKey,
    };
  }

  return {
    fingerprint,
    idempotencyKey: createIdempotencyKey(),
  };
}
