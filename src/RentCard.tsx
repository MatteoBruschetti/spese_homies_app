import React, { useState } from 'react';
import { Box, Button, Flex, Text, Select, VStack, useToast } from '@chakra-ui/react';
import { checkAccessError, supabase } from './lib/supabase';
import { firstOpen, monthOf, monthKey, monthLabel, RENT, SHARE } from './lib/rent';

export type RentProps = {
  current: number;
  loading: boolean;
  prepaid: string[] | null;
  refresh: () => void;
};

export function RentCard({ current, prepaid, refresh, loading }: RentProps) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [count, setCount] = useState(1);
  const start = Math.max(firstOpen, current + 1);
  let next = start;
  while (prepaid?.includes(monthKey(next))) next++;
  const future = prepaid?.filter(key => key >= monthKey(start)) ?? [];
  const last = future.at(-1);
  const covered = current < firstOpen || prepaid?.includes(monthKey(current));
  const months = Array.from({ length: 24 }, (_, i) => next + i)
    .filter(m => !prepaid?.includes(monthKey(m)));

  async function save(undo: boolean) {
    setBusy(true);
    try {
      const table = supabase.from('rent_advances');
      const result = undo
        ? await table.delete().eq('month_start', last).select('month_start')
        : await table.insert(months.slice(0, count).map(m => ({ month_start: monthKey(m) }))).select('month_start');
      checkAccessError(result.error);
      if (result.error || !result.data?.length) throw new Error();
      setEditing(false);
      setCount(1);
      toast({ status: 'success', title: undo ? 'Ultimo mese rimosso' : 'Anticipo registrato' });
    } catch {
      toast({ status: 'error', title: 'Modifica non confermata. Controlla i mesi prima di riprovare.' });
    } finally {
      await refresh();
      setBusy(false);
    }
  }

  return (
    <VStack align="stretch" bg="blue.50" p={4} spacing={2} borderRadius="2xl">
      <Flex justify="space-between" wrap="wrap" fontWeight="bold">
        <Text>🏠 Affitto mensile</Text><Text>{RENT} €</Text>
      </Flex>
      <Text fontSize="sm">Casa · {SHARE} € a testa</Text>
      {loading ? <Text>Caricamento…</Text> : prepaid === null ? (
        <>
          <Text color="red.700" fontSize="sm">Anticipi non disponibili. Verifica il saldo prima di pagare.</Text>
          <Button size="sm" onClick={refresh}>Riprova</Button>
        </>
      ) : (
        <>
          <Text fontSize="sm" color="blue.800">
            {monthLabel(current)} · {current < firstOpen ? 'Già saldato' : covered
              ? 'Quota di Elena anticipata' : 'Quota di Elena inclusa nei conteggi'}
          </Text>
          {current < firstOpen && <Text fontSize="sm">Elena ha anticipato fino ad agosto 2026. Le quote da settembre a dicembre sono già saldate.</Text>}
          {future.length > 0 && <Text fontSize="sm">
            {future.length === next - start
              ? 'Elena ha anticipato fino a ' + monthLabel(next - 1) + ' incluso.'
              : 'Mesi anticipati: ' + future.map(key => monthLabel(monthOf(new Date(key)))).join(', ')}
          </Text>}
          <Text fontSize="sm">Prossima quota da conteggiare a {monthLabel(next)}.</Text>
          {!editing ? (
            <Button size="sm" colorScheme="blue" onClick={() => setEditing(true)}>Gestisci anticipi</Button>
          ) : (
            <>
              <Text as="label" htmlFor="rent-end" fontSize="sm" fontWeight="bold">Elena ha pagato fino a</Text>
              <Select id="rent-end" bg="white" value={count} isDisabled={busy}
                onChange={e => setCount(Number(e.target.value))}>
                {months.map((m, i) => <option key={m} value={i + 1}>{monthLabel(m)} · {(i+1)*SHARE} €</option>)}
              </Select>
              <Button size="sm" colorScheme="blue" isLoading={busy} onClick={() => save(false)}>
                Registra {count * SHARE} € di anticipo
              </Button>
              {last && <Button size="sm" variant="outline" colorScheme="red" isDisabled={busy}
                onClick={() => save(true)}>Rimuovi {monthLabel(monthOf(new Date(last)))}</Button>}
              <Button size="sm" variant="ghost" isDisabled={busy} onClick={() => setEditing(false)}>Chiudi</Button>
            </>
          )}
        </>
      )}
    </VStack>
  );
}
