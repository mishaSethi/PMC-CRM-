/** Formats a +44 number the way UK staff read it (020 7946 0000 / 01632 960000); other numbers unchanged. */
export function ukNumber(n: string): string {
  const uk = /^\+44(\d{10})$/.exec(n);
  if (!uk) return n;
  const d = `0${uk[1]}`;
  return d.startsWith("02") ? `${d.slice(0, 3)} ${d.slice(3, 7)} ${d.slice(7)}` : `${d.slice(0, 5)} ${d.slice(5)}`;
}
