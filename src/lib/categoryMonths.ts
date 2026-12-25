import { italianDay } from './dates';
import { cents } from './money';

type Entry = { kind: string; event_at: string; category: string | null; amount: number };
const index = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;

// Per esempio, la media di marzo divide la spesa per il numero di marzi
// nello storico della coppia, anche se in uno di essi la categoria vale zero.
export function categoryMonths(data: { count: number; rows: Entry[] }, now = new Date()) {
  if (!Array.isArray(data?.rows) || data.rows.length !== data.count) throw new Error('Storico incompleto');
  const current = index(italianDay(now.toISOString()));
  let first = Infinity;
  const totals = new Map<string, number[]>();
  for (const row of data.rows) {
    if (row.kind !== 'Spesa' || !row.category) continue;
    const month = index(italianDay(row.event_at));
    if (month > current) continue;
    if (!Number.isFinite(row.amount)) throw new Error('Importo non valido');
    first = Math.min(first, month);
    const values = totals.get(row.category) ?? Array(12).fill(0);
    values[month % 12] += cents(row.amount);
    totals.set(row.category, values);
  }
  const years: number[] = Array(12).fill(0);
  for (let m = first; m <= current; m++) years[m % 12]++;
  return {
    years,
    average(category: string): (number | null)[] {
      const values = totals.get(category);
      return years.map((n, i) => n ? Math.round((values?.[i] ?? 0) / n) / 100 : null);
    },
  };
}
