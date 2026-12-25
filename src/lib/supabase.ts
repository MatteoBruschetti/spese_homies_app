/// <reference types="vite/client" />
import { PostgrestClient } from '@supabase/postgrest-js';

import { parseToken, parseProfile } from './device';

export const DEVICE_TOKEN_KEY = 'device_token';

function readDeviceToken(): string | null {
  const hash = window.location.hash;
  if (/[#&]t=/.test(hash)) {
    history.replaceState(null, '', window.location.pathname + window.location.search);
    // Non sostituire una chiave funzionante finché Supabase non conferma la nuova.
    return parseToken(hash);
  }
  try {
    return parseToken(localStorage.getItem(DEVICE_TOKEN_KEY) || '');
  } catch {
    return null;
  }
}

export const deviceToken = readDeviceToken();

export function rememberToken(token: string): boolean {
  try {
    localStorage.setItem(DEVICE_TOKEN_KEY, token);
    return true;
  } catch {
    return false;
  }
}

function getRestUrl(url: string): string | null {
  try {
    const restUrl = new URL('rest/v1', url.endsWith('/') ? url : `${url}/`);
    return restUrl.protocol === 'https:' || restUrl.protocol === 'http:' ? restUrl.href : null;
  } catch {
    return null;
  }
}

function createSupabaseClient(token: string | null) {
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim();
  const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();

  if (!supabaseUrl || !supabaseAnonKey) {
    return {
      client: null,
      error: 'Imposta VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY.',
    };
  }

  const restUrl = getRestUrl(supabaseUrl);
  if (!restUrl) {
    return {
      client: null,
      error: 'VITE_SUPABASE_URL deve essere un URL HTTP o HTTPS valido.',
    };
  }

  return {
    client: new PostgrestClient(restUrl, {
      schema: 'public',
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${supabaseAnonKey}`,
        'X-Client-Info': 'postgrest-js/2.105.4',
        ...(token ? { 'x-device-token': token } : {}),
      },
    }),
    error: null,
  };
}

export const { client: supabase, error: supabaseConfigurationError } = createSupabaseClient(deviceToken);

export async function checkDevice(token: string, signal: AbortSignal) {
  const client = token === deviceToken ? supabase : createSupabaseClient(token).client;
  const { data, error } = await client.rpc('device_profile').abortSignal(signal);
  if (error) throw error;
  return parseProfile(data);
}

// Le RPC di lettura e scrittura verificano il token nella stessa transazione.
export function checkAccessError(error: { message: string } | null) {
  if (error?.message?.startsWith('Dispositivo non autorizzato')) {
    window.dispatchEvent(new Event('device-denied'));
  }
}

export interface Expense {
  automatic?: boolean;
  revision: string;
  settlement_id: string | null;
  id: string;
  amount: number;
  category: string;
  created_by: string;
  created_at: string;
  notes?: string;
}

export interface Settlement {
  creditor: string | null;
  id: string;
  amount: number;
  settled_at: string;
  settled_by: string;
}
