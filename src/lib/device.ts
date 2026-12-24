export type Person = 'Matteo' | 'Elena';
export type Profile = {status: 'active', person: Person | null} | {status: 'revoked' | 'invalid'};

export function parseToken(input: string): string | null {
  const value = input.trim();
  const token = value.includes('#') ? new URLSearchParams(value.slice(value.indexOf('#') + 1)).get('t') : value;
  return token && /^[0-9a-f]{64}$/i.test(token) ? token.toLowerCase() : null;
}

export function parseProfile(value: unknown): Profile {
  if (value && typeof value === 'object' && 'status' in value) {
    if (value.status === 'revoked' || value.status === 'invalid') return { status: value.status };
    if (value.status === 'active' && 'person' in value &&
        (value.person === 'Matteo' || value.person === 'Elena' || value.person === null)) {
      return { status: 'active', person: value.person as Person | null };
    }
  }
  throw new Error('Risposta di attivazione non valida');
}
