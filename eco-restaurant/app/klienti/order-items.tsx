export type ClientOrderItem = {
  dishName: string;
  quantity: number;
  unitPrice: string;
};

function formatCurrency(amount: string): string {
  const numericAmount = Number(amount);
  return Number.isFinite(numericAmount)
    ? new Intl.NumberFormat("sq-AL", {
        style: "currency",
        currency: "EUR",
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(numericAmount)
    : `${amount} €`;
}

function formatSubtotal(unitPrice: string, quantity: number): string {
  const unitPriceCents = Math.round(Number(unitPrice) * 100);
  if (!Number.isFinite(unitPriceCents)) {
    return unitPrice;
  }

  return (unitPriceCents * quantity / 100).toFixed(2);
}

export function ClientOrderItems({
  items,
}: {
  items: ClientOrderItem[];
}) {
  if (items.length === 0) {
    return (
      <p className="text-sm text-[#a9a39a]">
        Nuk ka artikuj në këtë porosi.
      </p>
    );
  }

  return (
    <ul className="space-y-2 text-sm text-[#f5efe4]">
      {items.map((item, index) => (
        <li
          key={`${item.dishName}-${index}`}
          className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
        >
          <span>
            {item.dishName} × {item.quantity}
          </span>
          <span className="text-xs text-[#a9a39a] sm:text-right">
            {formatCurrency(item.unitPrice)} / njësi · Nëntotal{" "}
            {formatCurrency(formatSubtotal(item.unitPrice, item.quantity))}
          </span>
        </li>
      ))}
    </ul>
  );
}
