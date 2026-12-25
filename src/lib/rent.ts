
export const RENT = 600;
export const SHARE = RENT / 2;
const rome = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit',
});

// Indici consecutivi anche al cambio d'anno.
export const monthOf = (date: Date) => {
  const [year, month] = rome.format(date).split('-').map(Number);
  return year * 12 + month - 1;
};
export const monthKey = (m: number) =>
  Math.floor(m / 12) + '-' + String(m % 12 + 1).padStart(2, '0') + '-01';
export const monthLabel = (m: number) =>
  new Date(monthKey(m)).toLocaleDateString('it-IT', { timeZone: 'Europe/Rome', month: 'long', year: 'numeric' });

export const firstOpen = 2027 * 12;
