const USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * A USD amount for display (bw-hred): every dollar figure a view renders goes through here, so money reads as
 * `$3.47` / `$1,234.50` everywhere. Rounds only at display; callers keep and sum full-precision values. A positive
 * amount that would round to `$0.00` reads `< $0.01`, so a real cost never looks free.
 */
export function usd(n: number): string {
  return n > 0 && n < 0.005 ? '< $0.01' : USD.format(n);
}
