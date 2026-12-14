/** Keep the optional income remarks step before the amount step in every income path. */
export function ensureRemarksBeforeAmount<T extends string>(steps: readonly T[]): T[] {
  const ordered = [...steps];
  const amountIndex = ordered.indexOf('amount' as T);
  const remarksIndex = ordered.indexOf('remarks' as T);

  if (amountIndex < 0 || remarksIndex < 0 || remarksIndex < amountIndex) return ordered;

  const [remarksStep] = ordered.splice(remarksIndex, 1);
  const nextAmountIndex = ordered.indexOf('amount' as T);
  ordered.splice(nextAmountIndex, 0, remarksStep);
  return ordered;
}
