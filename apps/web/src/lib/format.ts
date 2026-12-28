export const formatDateTime = (iso: string): string =>
  new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

/** The end of the id: sequential ids share their beginning. */
export const shortId = (id: string): string => id.slice(-6).toUpperCase();

/** Total units across all lines of a request. */
export const totalQuantity = (r: { lines: { quantity: number }[] }) => r.lines.reduce((n, l) => n + l.quantity, 0);
