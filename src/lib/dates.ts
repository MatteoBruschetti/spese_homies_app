export const rome = { timeZone: 'Europe/Rome' };
const calendar = new Intl.DateTimeFormat('sv-SE', rome);
export const italianDay = (timestamp: string) => calendar.format(new Date(timestamp));

export function editedTimestamp(original: string, day: string) {
  // Conserva anche i microsecondi restituiti da Postgres.
  if (day === italianDay(original)) return original;
  // Mezzogiorno italiano evita le ore ambigue dei cambi di ora legale.
  const noon = new Date(day + 'T12:00:00Z');
  const hour = Number(noon.toLocaleString('it-IT', { ...rome, hour: '2-digit', hourCycle: 'h23' }));
  noon.setUTCHours(24 - hour);
  return noon.toISOString();
}

export function monthsCovered(first: string | null) {
  const index = (ym: string) => Number(ym.slice(0,4))*12 + Number(ym.slice(5,7));
  return first ? Math.max(1, index(italianDay(new Date().toISOString())) - index(first) + 1) : 1;
}
