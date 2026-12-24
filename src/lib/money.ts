// Accetta sia il separatore italiano sia il punto della tastiera numerica.
export function parseAmount(input: string): number | null {
  const clean = input.trim().replace(',', '.');
  if (!/^(?:\d+|\d*\.\d{1,2})$/.test(clean)) return null;
  const amount = Number(clean);
  return amount > 0 && amount <= 100000 ? amount : null;
}

export const cents = (euros: number) => Math.round(euros * 100);
