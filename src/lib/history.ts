import { italianDay } from './dates';

interface HistoryRow {
  id: string;
  kind: 'Spesa' | 'Conguaglio';
  event_at: string;
  amount: number;
  person: string;
  category: string | null;
  notes: string | null;
  settlement_id: string | null;
  creditor: string | null;
}

function field(value: string | null) {
  const text = value ?? '';
  // Impedisce ai fogli di calcolo di interpretare una nota come formula.
  const safe = /^[\s\u0000-\u001f]*[=+@\-＝＋＠－]/u.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function historyCsv(data: {count: number; rows: HistoryRow[]}) {
  if (!Array.isArray(data?.rows) || data.count !== data.rows.length) {
    throw new Error('Storico incompleto');
  }
  const lines = ['Tipo;Data italiana;Importo EUR;Registrato da;Categoria;Note;Creditore;ID;ID conguaglio;Data e ora ISO'];
  for (const row of data.rows) {
    if (!row.id || !Number.isFinite(row.amount)) throw new Error('Movimento incompleto');
    lines.push([row.kind, italianDay(row.event_at), row.amount.toFixed(2).replace('.', ','),
      row.person, row.category, row.notes, row.creditor, row.id, row.settlement_id, row.event_at]
      .map(field).join(';'));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

// Quota di riferimento del piano Free, in MB decimali.
export const freeBytes = 500_000_000;
export function spaceWarning(bytes: number) {
  if (bytes >= freeBytes * 0.95) return 'red';
  if (bytes >= freeBytes * 0.8) return 'orange';
  return null;
}
