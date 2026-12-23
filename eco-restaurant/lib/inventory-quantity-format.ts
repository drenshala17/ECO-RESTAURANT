export type FormattableInventoryUnit = "kg" | "g" | "L" | "piece";

function incrementDigits(digits: string): string {
  const result = digits.split("");

  for (let index = result.length - 1; index >= 0; index -= 1) {
    if (result[index] !== "9") {
      result[index] = String(Number(result[index]) + 1);
      return result.join("");
    }

    result[index] = "0";
  }

  return `1${result.join("")}`;
}

export function formatInventoryQuantity(
  quantity: string,
  unit: FormattableInventoryUnit,
): string {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(quantity);
  if (!match) {
    return quantity;
  }

  const integer = match[1]!.replace(/^0+(?=\d)/, "");
  const fraction = match[2] ?? "";
  const decimalPlaces = unit === "piece" ? 0 : 3;
  const retainedFraction = fraction.padEnd(decimalPlaces, "0").slice(0, decimalPlaces);
  let roundedDigits = `${integer}${retainedFraction}`;

  if (
    fraction[decimalPlaces] !== undefined &&
    fraction[decimalPlaces]! >= "5"
  ) {
    roundedDigits = incrementDigits(roundedDigits);
  }

  if (decimalPlaces === 0) {
    return roundedDigits;
  }

  return `${roundedDigits.slice(0, -decimalPlaces)}.${roundedDigits.slice(-decimalPlaces)}`;
}
