import { formatINR } from "@/i18n/format";
import { cn } from "@/lib/utils";
import type { DecimalInput } from "@/shared/decimal/money";

interface MoneyDisplayProps {
  amount: DecimalInput;
  className?: string;
}

export function MoneyDisplay({ amount, className }: MoneyDisplayProps) {
  return <span className={cn("tabular-nums font-medium", className)}>{formatINR(amount)}</span>;
}
