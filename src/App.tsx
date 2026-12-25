import { CategoryMonthsModal } from './CategoryMonthsModal';
import { RentCard } from './RentCard';
import { monthOf } from './lib/rent';
import { freeBytes, historyCsv, spaceWarning } from './lib/history';
import { parseToken, Person, Profile } from './lib/device';
import { cents, parseAmount } from './lib/money';
import { clearDraft, Draft, loadDraft, newDraft, storeDraft } from './lib/draft';
import { italianDay, editedTimestamp, monthsCovered, rome } from './lib/dates';
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  ChakraProvider,
  Box,
  VStack,
  HStack,
  Text,
  Button,
  Input,
  SimpleGrid,
  Container,
  Heading,
  Stat,
  StatLabel,
  StatNumber,
  List,
  ListItem,
  IconButton,
  Divider,
  useToast,
  Modal,
  ModalOverlay,
  ModalContent,
  ModalHeader,
  ModalFooter,
  ModalBody,
  ModalCloseButton,
  useDisclosure,
  Flex,
  Center,
  Avatar,
  Badge,
  AlertDialog,
  AlertDialogBody,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogContent,
  AlertDialogOverlay,
  Select,
  Textarea,
} from '@chakra-ui/react';
import { supabase, deviceToken, checkDevice, checkAccessError, DEVICE_TOKEN_KEY, rememberToken, Expense, Settlement } from './lib/supabase';
import confetti from 'canvas-confetti';

// --- Constants ---
const CATEGORIES = [
  { name: 'Spesa', emoji: '🛒' },
  { name: 'Ristorante', emoji: '🍴' },
  { name: 'Casa', emoji: '🏠' },
  { name: 'Utenze', emoji: '🔌' },
  { name: 'Svago', emoji: '🎮' },
  { name: 'Viaggio', emoji: '✈️' },
];

const HIDDEN_DEFAULT_CATEGORY = { name: 'Altro', emoji: '❓' };

// --- Types ---
type Tab = 'ADD' | 'HISTORY' | 'BALANCE';

// La RPC update_expense riscrive tutti e quattro i campi a ogni chiamata, quindi
// il payload li elenca esplicitamente: con un Partial<Expense> un campo omesso
// verrebbe azzerato in silenzio.
type ExpenseEdit = Pick<Expense, 'amount' | 'category' | 'created_at' | 'notes'>;

const historyMonth = new Intl.DateTimeFormat('it-IT', { ...rome, month: 'long', year: 'numeric' });
const historyDate = new Intl.DateTimeFormat('it-IT', rome);
const allPossibleCategories = [...CATEGORIES, HIDDEN_DEFAULT_CATEGORY];
const categoryEmoji = new Map(allPossibleCategories.map(c => [c.name, c.emoji]));

interface HistoryPage {
  expenses: Expense[];
  count: number;
  firstMonth: string | null;
  monthly: Record<string, number>;
  categories: Record<string, number>;
  total: number;
}

interface Balance {
  prepaid?: string[];
  rentMonth?: string;
  settlements: Settlement[];
  matteo: number;
  elena: number;
  diff: number;
}

function useExpenseData(tab: Tab) {
  const [balance, setBalance] = useState<Balance | null>(null);
  const visibleTab = useRef(tab);
  const running = useRef<AbortController | null>(null);
  const [snapshot, setSnapshot] = useState<HistoryPage | null>(null);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const request = useRef(0);
  const currentPage = useRef(0);

  const refresh = useCallback(async (target = currentPage.current, background = false) => {
    const view = visibleTab.current;
    if (!deviceToken || (background && running.current)) return;
    if (view === 'ADD') {
      currentPage.current = target;
      return;
    }
    running.current?.abort();
    const id = ++request.current;
    if (!background) setLoading(true);
    const abort = new AbortController();
    running.current = abort;
    const timeout = window.setTimeout(() => abort.abort(), 15000);
    try {
      const query = view === 'BALANCE' ? supabase.rpc('rent_balance') :
        supabase.rpc('household_page', { p_page: target });
      const { data, error } = await query.abortSignal(abort.signal);
      if (id !== request.current) return;
      checkAccessError(error);
      if (error || !data) throw error;
      if (view === 'BALANCE') {
        setBalance(data as Balance);
        setFailed(false);
        return;
      }
      const result = data as HistoryPage;
      if (target && target * 50 >= result.count) {
        void refresh(Math.max(0, Math.ceil(result.count / 50) - 1));
        return;
      }
      if (result.expenses.length !== Math.min(50, result.count - target * 50)) {
        throw new Error('Pagina incompleta');
      }
      currentPage.current = target;
      setPage(target);
      // Evita di ricreare le 50 righe su ogni aggiornamento senza modifiche.
      setSnapshot(previous => {
        if (previous && previous.count === result.count && previous.total === result.total &&
            previous.firstMonth === result.firstMonth && previous.expenses.length === result.expenses.length &&
            previous.expenses.every((row, i) => row.revision === result.expenses[i].revision) &&
            JSON.stringify(previous.monthly) === JSON.stringify(result.monthly) &&
            JSON.stringify(previous.categories) === JSON.stringify(result.categories)) return previous;
        return result;
      });
      setFailed(false);
    } catch {
      if (id === request.current) setFailed(true);
    } finally {
      clearTimeout(timeout);
      if (id === request.current) {
        running.current = null;
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    visibleTab.current = tab;
    setFailed(false);
    if (tab === 'ADD') return;
    void refresh();
    const onWake = () => {
      if (document.visibilityState === 'visible') void refresh(undefined, true);
    };
    const timer = window.setInterval(onWake, 45000);
    window.addEventListener('online', onWake);
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('focus', onWake);
    return () => {
      request.current++;
      running.current?.abort();
      running.current = null;
      window.clearInterval(timer);
      window.removeEventListener('online', onWake);
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('focus', onWake);
    };
  }, [refresh, tab]);

  return { snapshot, balance, page, loading, failed, refresh };
}

type Access = Profile | { status: 'checking' | 'offline' | 'missing' | 'storage' };

export default function App() {
  const [access, setAccess] = useState<Access>({ status: deviceToken ? 'checking' : 'missing' });
  const [temporary, setTemporary] = useState(false);
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const toast = useToast();

  const verify = useCallback(async (token: string, manual = false) => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    try {
      const result = await checkDevice(token, controller.signal);
      if (request.current !== controller) return;
      setOffline(false);
      if (result.status === 'active') {
        const saved = rememberToken(token);
        if (token !== deviceToken) {
          if (saved) window.location.reload();
          else setAccess({ status: 'storage' });
          return;
        }
        setTemporary(!saved);
      } else {
        toast.closeAll();
      }
      setAccess(result);
    } catch {
      if (request.current !== controller) return;
      setOffline(true);
      // Un guasto di rete non invalida il dispositivo né cancella le bozze.
      if (!manual) setAccess(prev => prev.status === 'active' ? prev : { status: 'offline' });
    } finally {
      clearTimeout(timeout);
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }, [toast]);

  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.key === null || (event.key === DEVICE_TOKEN_KEY && event.newValue !== deviceToken)) {
        window.location.reload();
      }
    };
    const activateLink = () => {
      if (/[#&]t=/.test(window.location.hash)) window.location.reload();
    };
    window.addEventListener('hashchange', activateLink);
    window.addEventListener('storage', changed);
    return () => {
      window.removeEventListener('hashchange', activateLink);
      window.removeEventListener('storage', changed);
    };
  }, []);

  useEffect(() => {
    if (!deviceToken) return;
    void verify(deviceToken);
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [verify]);

  useEffect(() => {
    if (!deviceToken || (access.status !== 'active' && access.status !== 'offline')) return;
    const wake = () => {
      if (document.visibilityState === 'visible') void verify(deviceToken);
    };
    const denied = () => {
      toast.closeAll();
      setAccess({ status: 'checking' });
      request.current?.abort();
      request.current = null;
      void verify(deviceToken);
    };
    const timer = window.setInterval(wake, 45000);
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    window.addEventListener('focus', wake);
    window.addEventListener('device-denied', denied);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
      window.removeEventListener('focus', wake);
      window.removeEventListener('device-denied', denied);
    };
  }, [access.status, verify, toast]);

  if (access.status === 'checking' || access.status === 'offline') {
    return <Center minH="100vh" px={6}>
      <VStack textAlign="center">
        {access.status === 'checking' ? <Text>Verifica dispositivo…</Text> : <>
          <Heading size="md">Verifica non riuscita</Heading>
          <Text>Controlla la connessione. La chiave e le bozze sono conservate sul dispositivo.</Text>
          <Button isLoading={busy} onClick={() => verify(deviceToken)}>Riprova</Button>
        </>}
      </VStack>
    </Center>;
  }
  if (access.status !== 'active') {
    return <DeviceNotEnrolled status={access.status} offline={offline} busy={busy}
      onActivate={token => verify(token, true)} />;
  }
  return (
    <React.Fragment key={access.person ?? 'shared'}>
      <HouseholdApp person={access.person} temporary={temporary} offline={offline} />
    </React.Fragment>
  );
}

function DatabaseStatus({ showDetails }: { showDetails: boolean }) {
  const [size, setSize] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let last = 0;
    let active = true;
    let pending = false;
    const check = async () => {
      if (pending || document.hidden || Date.now() - last < 6 * 3600000) return;
      pending = true;
      const abort = new AbortController();
      const timer = window.setTimeout(() => abort.abort(), 12000);
      try {
        const { data, error } = await supabase.rpc('database_usage_bytes').abortSignal(abort.signal);
        if (!active) return;
        checkAccessError(error);
        if (error || !Number.isSafeInteger(data) || data <= 0) throw error;
        last = Date.now();
        setSize(data as number);
        setFailed(false);
      } catch {
        if (active) setFailed(true);
      } finally {
        clearTimeout(timer);
        pending = false;
      }
    };
    void check();
    const timer = window.setInterval(check, 6 * 3600000);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('online', check);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('online', check);
    };
  }, []);
  const warning = spaceWarning(size ?? 0);
  if (!showDetails && !warning) return null;
  if (size === null) return failed ? <Text fontSize="sm" mb={3}>Spazio database non disponibile</Text> : null;
  return (
    <Box mb={3} fontSize="sm" color={warning ? warning + '.800' : 'gray.600'}
      bg={warning ? warning + '.50' : undefined} p={warning ? 3 : 0} borderRadius="xl">
      Database · {(size / 1e6).toLocaleString('it-IT', {maximumFractionDigits: 1})} MB su {freeBytes / 1e6} MB
      {warning && <Text role="alert">Spazio quasi esaurito. Esporta lo storico e controlla i consumi su Supabase.</Text>}
      {failed && <Text>Ultima misurazione non aggiornata.</Text>}
    </Box>
  );
}

function ExportHistory() {
  const [saving, setSaving] = useState(false);
  const toast = useToast();
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  const download = async () => {
    if (controller.current) return;
    const abort = new AbortController();
    controller.current = abort;
    const timer = window.setTimeout(() => abort.abort(), 30000);
    setSaving(true);
    try {
      const { data, error } = await supabase.rpc('export_history').abortSignal(abort.signal);
      checkAccessError(error);
      if (error || abort.signal.aborted) throw error;
      const csv = historyCsv(data);
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'spese-homies-' + italianDay(new Date().toISOString()) + '.csv';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      toast({ title: 'Esportazione non riuscita', description: 'Controlla la connessione e riprova.', status: 'error' });
    } finally {
      clearTimeout(timer);
      controller.current = null;
      setSaving(false);
    }
  };
  return <Button w="full" mt={4} size="sm" variant="outline" colorScheme="blue"
    isLoading={saving} onClick={download}>Esporta tutto in CSV</Button>;
}

function HouseholdApp({ person, temporary, offline }: {
  person: Person | null;
  temporary: boolean;
  offline: boolean;
}) {
  const [userName, setUserName] = useState<Person | null>(person);
  const [activeTab, setActiveTab] = useState<Tab>('ADD');
  const toast = useToast({
    position: 'top',
    isClosable: true,
    duration: 3000,
  });
  const data = useExpenseData(activeTab);

  if (!userName) return (
    <Center minH="100vh"><VStack spacing={4}>
      <Heading size="md">Chi usa questo dispositivo?</Heading>
      <HStack>{(['Matteo','Elena'] as const).map(name =>
        <Button key={name} onClick={() => setUserName(name)}>{name}</Button>)}</HStack>
    </VStack></Center>
  );

  return (
    <ChakraProvider>
      <Box bg="gray.50" minH="100vh" pb="120px">
        <Container maxW="container.sm" pt={8} px={6}>
          {/* Header */}
          <Flex justify="space-between" align="center" mb={10}>
            <VStack align="start" spacing={0}>
              <Heading size="lg" fontWeight="bold" letterSpacing="tight">
                Spese di Coppia 💖
              </Heading>
              <Text color="gray.500" fontSize="sm">
                Stai usando l’app come{' '}
                <Button size="sm" variant="link" colorScheme="blue"
                  title="Cambia persona" onClick={() => setUserName(userName === 'Matteo' ? 'Elena' : 'Matteo')}>
                  {userName} ⇄
                </Button>
              </Text>
            </VStack>
          </Flex>

          {/* Main Content */}
          <Box key={userName} minH="60vh">
            {temporary && <Text mb={3}>Memoria locale non disponibile. L’attivazione vale per questa sessione.</Text>}
            {offline && <Text color="orange.700" mb={3}>Verifica dispositivo sospesa. Controlla la connessione.</Text>}
            {data.failed && (
              <Box bg="orange.50" p={3} mb={3} borderRadius="xl">
                Dati non aggiornati. Controlla la connessione e l’attivazione.
                <Button size="sm" onClick={() => data.refresh()} isLoading={data.loading}>Riprova</Button>
              </Box>
            )}
            <Box display={activeTab === 'ADD' ? 'block' : 'none'}>
              <TabAdd userName={userName} toast={toast} onAdded={() => data.refresh(0)} />
            </Box>
            {activeTab === 'ADD' ? null : !(activeTab === 'HISTORY' ? data.snapshot : data.balance) ? (
              data.loading && <Center py={10}>Caricamento…</Center>
            ) : activeTab === 'HISTORY' ? (
              <TabHistory snapshot={data.snapshot} loading={data.loading}
                page={data.page} refresh={data.refresh} />
            ) : (
              <VStack spacing={6} align="stretch">
                <TabBalance userName={userName} toast={toast} snapshot={data.balance}
                  disabled={data.failed || data.loading} refresh={data.refresh} />
                <RentCard current={monthOf(new Date(data.balance.rentMonth))} loading={data.failed || data.loading}
                  lastSettlement={data.balance.settlements[0]?.settled_at}
                  prepaid={data.balance.prepaid ?? null} refresh={data.refresh} />
              </VStack>
            )}
          </Box>
          <Box as="footer" mt={6}>
            <DatabaseStatus showDetails={activeTab === 'HISTORY'} />
            {activeTab === 'HISTORY' && <ExportHistory />}
          </Box>
        </Container>

        {/* Bottom Navigation */}
        <Box 
          position="fixed" 
          bottom={6} 
          left={6} 
          right={6} 
          bg="rgba(255, 255, 255, 0.9)" 
          backdropFilter="blur(10px)"
          borderWidth="1px" 
          borderColor="gray.100"
          borderRadius="3xl"
          boxShadow="0 10px 25px -5px rgba(0, 0, 0, 0.1)"
          zIndex={10}
        >
          <HStack spacing={0} justify="space-around" height="80px">
            <NavButton 
              isActive={activeTab === 'ADD'} 
              label="Aggiungi" 
              emoji="⚡" 
              onClick={() => setActiveTab('ADD')} 
            />
            <NavButton 
              isActive={activeTab === 'HISTORY'} 
              label="Storico" 
              emoji="📊" 
              onClick={() => setActiveTab('HISTORY')} 
            />
            <NavButton 
              isActive={activeTab === 'BALANCE'} 
              label="Bilancio" 
              emoji="⚖️" 
              onClick={() => setActiveTab('BALANCE')} 
            />
          </HStack>
        </Box>
      </Box>
    </ChakraProvider>
  );
}

// --- Sub-components (Tabs) ---

function DeviceNotEnrolled({ status, offline, busy, onActivate }: {
  status: string;
  offline: boolean;
  busy: boolean;
  onActivate: (token: string) => void;
}) {
  const [value, setValue] = useState('');
  const [failed, setFailed] = useState(false);

  const activate = () => {
    const token = parseToken(value);
    if (!token) setFailed(true);
    else onActivate(token);
  };

  return (
    <ChakraProvider>
      <Center bg="gray.50" minH="100vh" px={6}>
        <VStack
          as="form"
          onSubmit={(e) => { e.preventDefault(); activate(); }}
          spacing={5}
          bg="white"
          p={10}
          borderRadius="3xl"
          shadow="sm"
          border="1px solid"
          borderColor="gray.100"
          maxW="sm"
          textAlign="center"
        >
          <Text fontSize="5xl">🔒</Text>
          <Heading size="md" fontWeight="bold">
            {status === 'revoked' ? 'Accesso revocato' : status === 'invalid' ? 'Chiave non riconosciuta' : 'Dispositivo da attivare'}
          </Heading>
          <Text fontSize="sm" color="gray.600">
            {status === 'revoked' && 'Questa chiave è stata disattivata. Per rientrare serve una nuova chiave. '}
            Incolla la chiave valida di questo dispositivo o il link di attivazione completo.
          </Text>
          {offline && <Text role="alert">Verifica non riuscita. Controlla la connessione e riprova.</Text>}
          {status === 'storage' && <Text role="alert">Abilita la memoria del browser per salvare la chiave.</Text>}
          <Input
            type="password"
            autoComplete="off"
            isDisabled={busy}
            value={value}
            onChange={(e) => { setValue(e.target.value); setFailed(false); }}
            placeholder="chiave o link di attivazione"
            bg="gray.50"
            borderRadius="xl"
            fontSize="sm"
            fontFamily="mono"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
          {failed && (
            <Text fontSize="xs" color="red.500" fontWeight="bold">
              Chiave non valida. Devono essere 64 caratteri esadecimali.
            </Text>
          )}
          <Button type="submit" colorScheme="blue" borderRadius="xl" w="full" isLoading={busy} isDisabled={!value.trim()}>
            Attiva
          </Button>
          <Text fontSize="xs" color="gray.400">
            Se hai svuotato i dati del browser la chiave è stata cancellata: reincollala.
          </Text>
        </VStack>
      </Center>
    </ChakraProvider>
  );
}

function NavButton({ isActive, label, emoji, onClick }: { isActive: boolean, label: string, emoji: string, onClick: () => void }) {
  return (
    <VStack 
      as="button" 
      onClick={onClick} 
      spacing={1} 
      flex={1} 
      color={isActive ? 'blue.600' : 'gray.400'}
      transition="all 0.2s"
      transform={isActive ? 'scale(1.1)' : 'scale(1)'}
    >
      <Text fontSize="2xl">{emoji}</Text>
      <Text fontSize="xs" fontWeight={isActive ? '800' : 'bold'}>{label}</Text>
    </VStack>
  );
}

function TabAdd({ userName, toast, onAdded }: {
  userName: string,
  toast: ReturnType<typeof useToast>,
  onAdded: () => void,
}) {
  const [draft, setDraft] = useState(() => loadDraft(userName));
  const { amount, selectedCategory, notes, pending } = draft;
  const [loading, setLoading] = useState(false);
  const [localError, setLocalError] = useState(false);
  const sending = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const change = (patch: Partial<Draft>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    setLocalError(!storeDraft(userName, next));
  };

  const reset = () => {
    clearDraft(userName, draft.id);
    setDraft(newDraft());
    setLocalError(false);
  };

  const handleAdd = async () => {
    if (sending.current) return;
    const numAmount = parseAmount(amount);
    if (numAmount === null) {
      toast({ title: 'Inserisci un importo valido con al massimo due decimali', status: 'error' });
      return;
    }

    sending.current = true;
    setLoading(true);
    change({ pending: true });
    const abort = new AbortController();
    const timeout = window.setTimeout(() => abort.abort(), 15000);
    try {
      const { data, error } = await supabase.rpc('save_expense', {
        p_id: draft.id,
        p_amount: numAmount,
        p_category: selectedCategory || 'Altro',
        p_user: userName,
        p_notes: notes.trim() || null,
      }).abortSignal(abort.signal);
      checkAccessError(error);
      if (error || data !== draft.id) throw error;
      reset();
      onAdded();
      toast({ title: 'Spesa salvata! ⚡', status: 'success', duration: 2000 });
    } catch (error: any) {
      toast({
        title: error?.code === 'PT429' ? 'Limite temporaneo raggiunto' : 'Salvataggio non confermato',
        description: ['P0001', 'PT429'].includes(error?.code) ? error.message : 'Puoi riprovare senza duplicare la spesa.',
        status: 'warning',
      });
    } finally {
      clearTimeout(timeout);
      sending.current = false;
      setLoading(false);
    }
  };

  return (
    <VStack 
      as="form" 
      onSubmit={(e) => { e.preventDefault(); handleAdd(); }} 
      spacing={6} 
      align="stretch" 
      bg="white" 
      p={8} 
      borderRadius="3xl" 
      shadow="sm" 
      border="1px solid" 
      borderColor="gray.100"
    >
      <HStack spacing={3} mb={2}>
        <Text fontSize="xl">⚡</Text>
        <Heading size="md" fontWeight="bold">Aggiungi Spesa</Heading>
      </HStack>

      {localError && <Text color="red.600" fontSize="sm">Memoria locale non disponibile. Se chiudi l’app puoi perdere la bozza.</Text>}
      {(amount || selectedCategory || notes) && !loading && (
        <Box bg="gray.50" p={3} borderRadius="xl">
          <Text fontSize="sm">{pending
            ? 'Salvataggio da verificare. Riprova con gli stessi dati senza creare duplicati.'
            : localError ? 'Bozza in memoria' : 'Bozza salvata su questo dispositivo'}</Text>
          <Button size="sm" type="button" mt={1} variant="link" onClick={() => {
            if (window.confirm('Scartare la bozza? Le spese già registrate resteranno nello storico.')) reset();
          }}>Scarta bozza</Button>
        </Box>
      )}

      <VStack align="stretch" spacing={2}>
        <Text fontSize="xs" fontWeight="bold" color="gray.400" textTransform="uppercase">Importo</Text>
        <Box position="relative">
          <Text position="absolute" left={5} top="50%" transform="translateY(-50%)" fontSize="3xl" fontWeight="bold" color="gray.400" fontFamily="mono">
            €
          </Text>
          <Input
            ref={inputRef}
            value={amount}
            isDisabled={pending}
            onChange={(e) => change({ amount: e.target.value })}
            placeholder="0,00"
            variant="unstyled"
            bg="gray.50"
            p={8}
            pl={12}
            borderRadius="2xl"
            fontSize="4xl"
            fontFamily="mono"
            fontWeight="bold"
            color="blue.600"
            type="text"
            inputMode="decimal"
            _placeholder={{ color: 'gray.300' }}
          />
        </Box>
      </VStack>

      <VStack align="stretch" spacing={3}>
        <Text fontSize="xs" fontWeight="bold" color="gray.400" textTransform="uppercase">Categoria</Text>
        <SimpleGrid columns={2} spacing={3}>
          {CATEGORIES.map((cat) => (
            <Button
              key={cat.name}
              type="button"
              height="80px"
              variant="outline"
              borderRadius="2xl"
              isDisabled={pending}
              onClick={() => change({ selectedCategory: selectedCategory === cat.name ? null : cat.name })}
              border="2px solid"
              borderColor={selectedCategory === cat.name ? 'blue.100' : 'gray.100'}
              bg={selectedCategory === cat.name ? 'blue.50' : 'white'}
              color={selectedCategory === cat.name ? 'blue.700' : 'gray.600'}
              transition="all 0.2s"
              _hover={{ bg: selectedCategory === cat.name ? 'blue.100' : 'gray.50' }}
              flexDirection="column"
            >
              <Text fontSize="2xl" mb={1}>{cat.emoji}</Text>
              <Text fontSize="sm" fontWeight={selectedCategory === cat.name ? 'bold' : 'medium'}>{cat.name}</Text>
            </Button>
          ))}
        </SimpleGrid>
      </VStack>

      <VStack align="stretch" spacing={2}>
        <Text fontSize="xs" fontWeight="bold" color="gray.400" textTransform="uppercase">Nota</Text>
        <Input
          value={notes}
          isDisabled={pending}
          maxLength={2000}
          onChange={(e) => change({ notes: e.target.value })}
          placeholder="Inserisci una nota"
          variant="unstyled"
          bg="gray.50"
          p={5}
          borderRadius="2xl"
          fontSize="md"
          color="gray.700"
          _placeholder={{ color: 'gray.400' }}
          _focus={{ bg: 'white', border: '1px solid', borderColor: 'blue.100' }}
        />
      </VStack>

      <Button
        type="submit"
        size="lg"
        colorScheme="blue"
        height="70px"
        fontSize="lg"
        fontWeight="bold"
        borderRadius="2xl"
        isLoading={loading}
        boxShadow="0 10px 20px -5px rgba(66, 153, 225, 0.4)"
        mt={4}
      >
        {pending ? 'Riprova il salvataggio' : 'Aggiungi Ora'}
      </Button>
    </VStack>
  );
}

type TrashItem = Pick<Expense, 'amount' | 'category' | 'notes' | 'created_by' | 'created_at'> & {
  archive_id: string;
  archived_at: string;
};

const TabHistory = React.memo(function TabHistory({ snapshot, loading, page, refresh }: {
  snapshot: HistoryPage,
  loading: boolean,
  page: number,
  refresh: (page?: number) => void,
}) {
  const { expenses } = snapshot;
  const [category, setCategory] = useState<{ name: string; emoji: string } | null>(null);
  const { isOpen, onOpen, onClose } = useDisclosure();
  const [conflict, setConflict] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const toast = useToast();

  const handleClose = () => {
    onClose();
    setConflict(false);
    setEditingExpense(null);
  };

  const [trash, setTrash] = useState<TrashItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  const run = async (action: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      await action();
    } catch (error: any) {
      refresh();
      toast({ title: 'Operazione non confermata', status: 'error',
        description: ['PT409', 'P0001'].includes(error?.code) ? error.message : 'Controlla la connessione e riapri il cestino.' });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const openTrash = () => run(async () => {
    const { data, error } = await supabase.rpc('expense_trash');
    checkAccessError(error);
    if (error || !Array.isArray(data)) throw error;
    setTrash(data);
  });

  const restore = (ticket: string) => run(async () => {
    const { data, error } = await supabase.rpc('restore_expense', { p_archive_id: ticket });
    checkAccessError(error);
    if (error || !data) throw error;
    setTrash(prev => prev?.filter(item => item.archive_id !== ticket) ?? null);
    refresh();
    toast({ title: 'Spesa ripristinata', status: 'success', duration: 2000 });
  });

  const deleteExpense = (exp: Expense) => {
    if (!window.confirm(`Spostare nel cestino "${exp.notes || exp.category}" di €${exp.amount.toFixed(2)}? Potrai recuperarla per 30 giorni.`)) return;
    void run(async () => {
      const { data: ticket, error } = await supabase.rpc('trash_expense', { p_id: exp.id, p_revision: exp.revision });
      checkAccessError(error);
      if (error || !ticket) throw error;
      refresh();
      toast({ duration: 7000, position: 'top', render: ({ onClose }) => (
        <HStack bg="gray.800" color="white" p={4} borderRadius="xl" justify="space-between">
          <Text>Spesa nel cestino</Text>
          <Button size="sm" colorScheme="whiteAlpha" onClick={() => {
            onClose();
            void restore(ticket);
          }}>Annulla</Button>
        </HStack>
      ) });
    });
  };

  const handleUpdateExpense = async (updatedExpense: ExpenseEdit) => {
    if (!editingExpense) return;
    // handleClose() azzera editingExpense, quindi l'id va preso prima.
    const { id } = editingExpense;
    try {
      const { error } = await supabase.rpc('update_expense', {
        p_id: id,
        p_revision: editingExpense.revision,
        p_amount: updatedExpense.amount,
        p_category: updatedExpense.category,
        p_created_at: updatedExpense.created_at,
        p_notes: updatedExpense.notes ?? null,
      });

      checkAccessError(error);
      if (error) throw error;

      toast({ title: 'Spesa aggiornata! ✅', status: 'success', duration: 2000 });
      handleClose();
      refresh();
    } catch (error: any) {
      refresh();
      if (error.code === 'PT409') {
        setConflict(true);
        return;
      }
      toast({ title: 'Errore durante l\'aggiornamento', description: error.message, status: 'error' });
    }
  };

  const coveredMonths = monthsCovered(snapshot.firstMonth);
  // Le medie sono visualizzate in euro interi come prima.
  const monthlyAvg = cents(snapshot.total) / (100 * coveredMonths);
  const yearlyAvg = cents(snapshot.total) * 12 / (100 * coveredMonths);

  // Stats by category (including "Altro")
  const catStats = React.useMemo(() => allPossibleCategories.map(cat => {
    const total = snapshot.categories?.[cat.name] ?? 0;
    const monthlyAvg = cents(total) / (100 * coveredMonths);
    return { ...cat, total, monthlyAvg };
  })
  .filter(c => c.total > 0)
  .sort((a, b) => b.monthlyAvg - a.monthlyAvg), [snapshot.categories, coveredMonths]);

  return (
    <VStack spacing={6} align="stretch">
      {/* Stats Section */}
      <Box bg="white" p={6} borderRadius="3xl" shadow="sm" border="1px solid" borderColor="gray.100">
        <Heading size="md" mb={4} fontWeight="bold">Riepilogo spese di coppia</Heading>
        <SimpleGrid columns={2} spacing={4}>
          <Box p={4} bg="gray.50" borderRadius="2xl">
            <Text fontSize="10px" fontWeight="black" color="gray.600" textTransform="uppercase" mb={1}>Media mensile</Text>
            <Text fontSize="2xl" fontWeight="bold">€{Math.floor(monthlyAvg)}</Text>
          </Box>
          <Box p={4} bg="gray.50" borderRadius="2xl">
            <Text fontSize="10px" fontWeight="black" color="gray.600" textTransform="uppercase" mb={1}>Media annuale</Text>
            <Text fontSize="2xl" fontWeight="bold">€{Math.floor(yearlyAvg)}</Text>
          </Box>
        </SimpleGrid>

        <Text fontSize="xs" fontWeight="bold" color="gray.400" textTransform="uppercase" mb={3} mt={6}>Media mensile per categoria</Text>
        <HStack overflowX="auto" pb={2} spacing={4}>
          {catStats.length > 0 ? catStats.map(cat => (
            <VStack as="button" type="button" key={cat.name} align="start" minW="120px" bg="gray.50" p={3}
              borderRadius="xl" aria-haspopup="dialog" onClick={() => setCategory(cat)}
              _hover={{ bg: 'blue.50' }} _focusVisible={{ boxShadow: 'inset 0 0 0 2px #3182ce' }}>
              <Text fontSize="xs" color="gray.500" fontWeight="medium">{cat.emoji} {cat.name}</Text>
              <Flex w="full" align="center" justify="space-between">
                <Text fontWeight="bold" fontSize="lg">€{Math.floor(cat.monthlyAvg)}</Text>
                <Text aria-hidden="true" color="blue.600" fontSize="xl">›</Text>
              </Flex>
            </VStack>
          )) : <Text fontSize="xs" color="gray.400">Nessuna categoria.</Text>}
        </HStack>
      </Box>

      <CategoryMonthsModal category={category} snapshot={snapshot} onClose={() => setCategory(null)} />

      {/* Timeline Section */}
      <Box bg="white" p={6} borderRadius="3xl" shadow="sm" border="1px solid" borderColor="gray.100" flex={1}>
        <Flex justify="space-between" align="center" mb={6}>
          <Heading size="md" fontWeight="bold">Timeline</Heading>
          <Button size="sm" variant="ghost" isDisabled={busy} onClick={openTrash}>Cestino</Button>
        </Flex>

        {loading ? (
          <Center py={10}><Text color="gray.400">Caricamento...</Text></Center>
        ) : expenses.length === 0 ? (
          <Center py={10}><Text color="gray.400">Ancora nessuna spesa.</Text></Center>
        ) : (
          <VStack spacing={3} align="stretch">
            {(() => {
              let lastMonthLabel = '';
              return expenses.map((exp, index) => {
                const expDate = new Date(exp.created_at);
                const currentMonthLabel = historyMonth.format(expDate).toUpperCase();
                const showMonthLabel = currentMonthLabel !== lastMonthLabel;
                lastMonthLabel = currentMonthLabel;

                return (
                  <React.Fragment key={exp.id}>
                    {showMonthLabel && (
                      <Flex pt={index === 0 ? 0 : 6} pb={2} justify="space-between" align="center">
                        <Badge colorScheme="gray" variant="subtle" px={3} py={1} borderRadius="lg" fontSize="10px" fontWeight="black">
                          {currentMonthLabel}
                        </Badge>
                        <Text fontSize="10px" fontWeight="black" color="gray.400" textTransform="uppercase">
                          Totale: €{snapshot.monthly[italianDay(exp.created_at).slice(0,7)]?.toFixed(2)}
                        </Text>
                      </Flex>
                    )}
                    <Flex 
                      bg="gray.50" 
                      p={4} 
                      borderRadius="2xl" 
                      align="start" 
                      justify="space-between"
                    >
                      <HStack spacing={4} flex={1} minW="0" align="start">
                        <Center 
                          w={12} 
                          h={12} 
                          bg="white" 
                          borderRadius="xl" 
                          shadow="sm" 
                          cursor={exp.automatic ? "default" : "pointer"}
                          _hover={exp.automatic ? undefined : { bg: 'blue.50', transform: 'scale(1.05)' }}
                          transition="all 0.2s"
                          flexShrink={0}
                          onClick={() => {
                            if (exp.automatic) return;
                            setEditingExpense(exp);
                            onOpen();
                          }}
                        >
                          {categoryEmoji.get(exp.category) || '❓'}
                        </Center>
                        <VStack align="start" spacing={0} flex={1} minW="0">
                          <Text fontWeight="bold" fontSize="sm" isTruncated w="full">{exp.notes || exp.category}</Text>
                          <VStack align="start" spacing={0} w="full">
                            <Text fontSize="10px" color="gray.400" fontWeight="bold" textTransform="uppercase" whiteSpace="nowrap">
                              {exp.automatic ? 'Casa · Automatico' : historyDate.format(expDate) + ' • ' + exp.created_by}
                            </Text>
                          </VStack>
                        </VStack>
                      </HStack>
                      <HStack spacing={3} flexShrink={0} ml={2}>
                        <Text fontWeight="bold" fontFamily="mono" color="red.500" fontSize="sm">
                          -{exp.amount.toFixed(2)}€
                        </Text>
                        {!exp.automatic && <IconButton
                          aria-label="Elimina"
                          icon={<span>🗑️</span>}
                          size="xs"
                          variant="ghost"
                          colorScheme="red"
                          isDisabled={busy || !!exp.settlement_id}
                          onClick={() => deleteExpense(exp)}
                        />}
                      </HStack>
                    </Flex>
                  </React.Fragment>
                );
              });
            })()}
          </VStack>
        )}
      </Box>

      {snapshot.count > 50 && (
        <HStack justify="space-between">
          <Button isDisabled={loading || !page} onClick={() => refresh(page-1)}>Recenti</Button>
          <Text>{page+1} / {Math.ceil(snapshot.count/50)}</Text>
          <Button isDisabled={loading || (page+1)*50 >= snapshot.count} onClick={() => refresh(page+1)}>Precedenti</Button>
        </HStack>
      )}

      <Modal isOpen={trash !== null} onClose={() => setTrash(null)} scrollBehavior="inside" isCentered>
        <ModalOverlay />
        <ModalContent mx={3} borderRadius="2xl">
          <ModalHeader>Cestino</ModalHeader>
          <ModalCloseButton />
          <ModalBody pb={6}>
            <Text fontSize="sm" color="gray.600" mb={4}>
              Puoi recuperare le spese per 30 giorni. Torneranno nel bilancio corrente con la data originale.
            </Text>
            {trash?.length === 0 && <Text>Cestino vuoto.</Text>}
            {trash?.map(item => (
              <Box key={item.archive_id} py={3} borderTopWidth="1px">
                <Text fontWeight="bold" overflowWrap="anywhere">{item.notes || item.category} · €{item.amount.toFixed(2)}</Text>
                <Text fontSize="sm">{item.created_by} · {new Date(item.created_at).toLocaleDateString('it-IT', rome)}</Text>
                <Flex mt={2} align="center" justify="space-between">
                  <Text fontSize="xs">Eliminata il {new Date(item.archived_at).toLocaleDateString('it-IT', rome)}</Text>
                  <Button size="sm" colorScheme="blue" isDisabled={busy} onClick={() => restore(item.archive_id)}>Ripristina</Button>
                </Flex>
              </Box>
            ))}
          </ModalBody>
        </ModalContent>
      </Modal>

      {/* Edit Modal */}
      {editingExpense && (
        <EditExpenseModal 
          isOpen={isOpen} 
          onClose={handleClose} 
          conflict={conflict}
          expense={editingExpense} 
          onSave={handleUpdateExpense} 
        />
      )}
    </VStack>
  );
});

interface EditExpenseModalProps {
  isOpen: boolean;
  onClose: () => void;
  conflict: boolean;
  expense: Expense;
  onSave: (updated: ExpenseEdit) => Promise<void>;
}

function EditExpenseModal({ conflict, isOpen, onClose, expense, onSave }: EditExpenseModalProps) {
  const [amount, setAmount] = useState(expense.amount.toString());
  const [category, setCategory] = useState(expense.category);
  const [createdAt, setCreatedAt] = useState(italianDay(expense.created_at));
  const [notes, setNotes] = useState(expense.notes || '');
  const [loading, setLoading] = useState(false);

  const parsed = parseAmount(amount);
  const handleSave = async () => {
    if (conflict || parsed === null || loading) return;
    setLoading(true);
    await onSave({
      amount: parsed,
      category,
      created_at: editedTimestamp(expense.created_at, createdAt),
      notes
    });
    setLoading(false);
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} isCentered>
      <ModalOverlay backdropFilter="blur(4px)" />
      <ModalContent borderRadius="3xl" mx={4} p={2}>
        <ModalHeader fontWeight="bold">Modifica Spesa</ModalHeader>
        {conflict && (
          <Box role="alert" mx={6} p={3} bg="orange.50" borderRadius="lg" fontSize="sm">
            La spesa è cambiata o è stata eliminata. Le tue modifiche non sono state salvate.
            Puoi copiarle qui prima di chiudere e riaprire la spesa dallo storico.
          </Box>
        )}
        {expense.settlement_id && <Text px={6} fontSize="sm">Spesa già saldata. Per cambiare l’importo annulla il conguaglio o registra la differenza.</Text>}
        <ModalCloseButton />
        <ModalBody>
          <VStack spacing={4} align="stretch">
            <Box>
              <Text fontSize="xs" fontWeight="bold" color="gray.400" mb={1} textTransform="uppercase">Data</Text>
              <Input 
                type="date" 
                value={createdAt} 
                onChange={(e) => setCreatedAt(e.target.value)}
                borderRadius="xl"
              />
            </Box>
            <Box>
              <Text fontSize="xs" fontWeight="bold" color="gray.400" mb={1} textTransform="uppercase">Importo</Text>
              <Input 
                type="text"
                inputMode="decimal"
                isInvalid={parsed === null}
                title={expense.settlement_id ? "Importo già saldato" : undefined}
                isReadOnly={!!expense.settlement_id}
                value={amount} 
                onChange={(e) => setAmount(e.target.value)}
                borderRadius="xl"
              />
              {parsed === null && <Text fontSize="sm" color="red.600">Inserisci da 0,01 a 100.000 € con al massimo due decimali.</Text>}
            </Box>
            <Box>
              <Text fontSize="xs" fontWeight="bold" color="gray.400" mb={1} textTransform="uppercase">Categoria</Text>
              <Select 
                value={category} 
                onChange={(e) => setCategory(e.target.value)}
                borderRadius="xl"
              >
                {CATEGORIES.map(c => <option key={c.name} value={c.name}>{c.emoji} {c.name}</option>)}
                <option value="Altro">❓ Altro</option>
              </Select>
            </Box>
            <Box>
              <Text fontSize="xs" fontWeight="bold" color="gray.400" mb={1} textTransform="uppercase">Note</Text>
              <Textarea 
                value={notes} 
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Aggiungi una nota..."
                borderRadius="xl"
                rows={3}
              />
            </Box>
          </VStack>
        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" mr={3} onClick={onClose} borderRadius="xl">
            Annulla
          </Button>
          <Button 
            colorScheme="blue" 
            isDisabled={conflict || parsed === null || !createdAt || !Number.isFinite(Date.parse(createdAt))}
            onClick={handleSave} 
            isLoading={loading}
            borderRadius="xl"
            px={8}
          >
            Salva
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

function TabBalance({ userName, toast, snapshot, disabled, refresh }: {
  userName: string,
  toast: ReturnType<typeof useToast>,
  snapshot: Balance,
  disabled: boolean,
  refresh: () => void,
}) {
  const settlementInFlight = useRef(false);
  const [saving, setSaving] = useState(false);
  const [confirmation, setConfirmation] = useState<Balance | null>(null);
  const { isOpen: isSettleOpen, onOpen: onSettleOpen, onClose: onSettleClose } = useDisclosure();
  const { isOpen: isUndoOpen, onOpen: onUndoOpen, onClose: onUndoClose } = useDisclosure();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  const balance = snapshot;
  const { diff, settlements: recentSettlements } = snapshot;
  const settlementColor = (index: number) => {
    const { creditor } = recentSettlements[index];
    return !creditor ? 'gray.500' : creditor === userName ? 'green.600' : 'red.500';
  };

  const handleSettle = async () => {
    if (disabled || settlementInFlight.current || !confirmation) return;
    settlementInFlight.current = true;
    setSaving(true);
    try {
      const { data: newSettlementId, error } = await supabase.rpc('settle_household', {
        p_user: userName,
        p_matteo: confirmation.matteo,
        p_elena: confirmation.elena,
        p_last: confirmation.settlements[0]?.id ?? null,
      });
      checkAccessError(error);
      if (error) throw error;

      // Trigger confetti celebration
      try {
        confetti({
          particleCount: 150,
          spread: 80,
          origin: { y: 0.6 }
        });
      } catch (err) {
        console.error('Confetti error:', err);
      }

      toast({
        duration: 5000,
        render: ({ onClose }) => (
          <Box m={3} color="white" p={4} bg="green.600" borderRadius="2xl" shadow="2xl">
            <VStack align="stretch" spacing={3}>
              <HStack justify="space-between">
                <HStack>
                  <Text fontSize="lg">🤝</Text>
                  <Text fontWeight="bold">Conto saldato!</Text>
                </HStack>
                <Button 
                  size="sm" 
                  variant="solid" 
                  colorScheme="whiteAlpha" 
                  onClick={async () => {
                    if (newSettlementId) {
                      await deleteSettlement(newSettlementId, true);
                    }
                    onClose();
                  }}
                >
                  Annulla
                </Button>
              </HStack>
            </VStack>
          </Box>
        ),
        position: 'top',
      });
    } catch (error: any) {
      console.error('Error settling debt:', error);
      toast({ title: 'Errore durante il saldo', description: error.message, status: 'error' });
    } finally {
      refresh();
      settlementInFlight.current = false;
      setSaving(false);
      onSettleClose();
    }
  };

  const deleteSettlement = async (id: string, isUndo: boolean = false) => {
    try {
      const { error } = await supabase.rpc('delete_settlement', { p_id: id });
      checkAccessError(error);
      if (error) throw error;
      refresh();
      toast({
        title: isUndo ? 'Saldo annullato ↩️' : 'Conguaglio eliminato 🗑️', 
        status: 'info', 
        duration: 2000,
      });
    } catch (error: any) {
      console.error('Error deleting settlement:', error);
      toast({ title: 'Errore durante l\'eliminazione', description: error.message, status: 'error' });
    }
  };

  return (
    <VStack spacing={6} align="stretch" bg="white" p={8} borderRadius="3xl" shadow="sm" border="1px solid" borderColor="gray.100">
      <HStack spacing={3} mb={2}>
        <Text fontSize="xl">⚖️</Text>
        <Heading size="md" fontWeight="bold">Il Bilancio</Heading>
      </HStack>

      <VStack py={8} bg="gray.50" borderRadius="3xl" spacing={1}>
        <Text fontSize="sm" color="gray.500" fontWeight="medium">
          {diff > 0 ? 'Elena deve dare a Matteo' : diff < 0 ? 'Matteo deve dare a Elena' : 'Siete pari!'}
        </Text>
        <Text fontSize="5xl" fontFamily="mono" fontWeight="black" color="gray.900">
          €{Math.abs(diff).toFixed(2)}
        </Text>
      </VStack>

      <VStack spacing={4} align="stretch" my={2}>
        <Flex justify="space-between" align="center" fontSize="sm">
          <Text color="gray.500" fontWeight="medium">Pagato da Matteo</Text>
          <Text fontWeight="bold">€{balance.matteo.toFixed(2)}</Text>
        </Flex>
        <Flex justify="space-between" align="center" fontSize="sm">
          <Text color="gray.500" fontWeight="medium">Pagato da Elena</Text>
          <Text fontWeight="bold" color="pink.600">€{balance.elena.toFixed(2)}</Text>
        </Flex>
        <Divider />
        <Flex justify="space-between" align="center">
          <Text fontSize="xs" fontWeight="black" color="gray.400" textTransform="uppercase">Differenza Totale</Text>
          <Text fontSize="lg" fontWeight="bold">€{(Math.abs(cents(balance.matteo) - cents(balance.elena)) / 100).toFixed(2)}</Text>
        </Flex>
      </VStack>

      <Button 
        colorScheme="blackAlpha" 
        bg="black" 
        color="white"
        size="lg" 
        height="60px"
        borderRadius="2xl"
        onClick={() => { setConfirmation(snapshot); onSettleOpen(); }}
        isDisabled={disabled || saving || diff === 0}
        _hover={{ bg: 'gray.800' }}
      >
        Salda Debito 🤝
      </Button>

      {/* Popup di conferma per Saldo Debito */}
      <AlertDialog
        isOpen={isSettleOpen}
        leastDestructiveRef={cancelRef}
        onClose={onSettleClose}
        isCentered
      >
        <AlertDialogOverlay>
          <AlertDialogContent borderRadius="2xl" mx={4}>
            <AlertDialogHeader fontSize="lg" fontWeight="bold">
              Conferma Saldo
            </AlertDialogHeader>

            <AlertDialogBody>
              Sei sicuro di voler segnare il debito di <Text as="span" fontWeight="bold">€{Math.abs(confirmation?.diff ?? 0).toFixed(2)}</Text> come saldato?
              Verrà creato un nuovo conguaglio e il bilancio verrà azzerato.
            </AlertDialogBody>

            <AlertDialogFooter>
              <Button ref={cancelRef} onClick={onSettleClose} variant="ghost" borderRadius="xl">
                Annulla
              </Button>
              <Button colorScheme="green" isLoading={saving} isDisabled={disabled} onClick={handleSettle} ml={3} borderRadius="xl">
                Sì, Salda
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialogOverlay>
      </AlertDialog>

      <Box pt={4}>
        <Text fontSize="xs" fontWeight="black" color="gray.400" textTransform="uppercase" mb={4}>Ultimi Conguagli</Text>
        <VStack spacing={3} align="stretch">
          {recentSettlements.map((s, index) => (
            <Flex key={s.id} justify="space-between" align="center" fontSize="xs" fontWeight="bold" w="full">
              <HStack spacing={4}>
                <Text color="gray.500">{new Date(s.settled_at).toLocaleDateString('it-IT', { ...rome, day: '2-digit', month: 'short', year: 'numeric' })}</Text>
                <Text fontFamily="mono" color={settlementColor(index)}>€{s.amount.toFixed(2)}</Text>
              </HStack>
              {index === 0 && (
                <>
                  <Button
                    size="xs"
                    variant="link"
                    colorScheme="blue"
                    onClick={() => {
                      setPendingDeleteId(s.id);
                      onUndoOpen();
                    }}
                    fontWeight="bold"
                    textTransform="lowercase"
                  >
                    annulla
                  </Button>

                  {/* Popup di conferma per Annulla Conguaglio */}
                  <AlertDialog
                    isOpen={isUndoOpen}
                    leastDestructiveRef={cancelRef}
                    onClose={onUndoClose}
                    isCentered
                  >
                    <AlertDialogOverlay>
                      <AlertDialogContent borderRadius="2xl" mx={4}>
                        <AlertDialogHeader fontSize="lg" fontWeight="bold">
                          Annulla Conguaglio
                        </AlertDialogHeader>

                        <AlertDialogBody>
                          Sei sicuro di voler annullare questo conguaglio? 
                          Il debito relativo tornerà visibile nel bilancio.
                        </AlertDialogBody>

                        <AlertDialogFooter>
                          <Button ref={cancelRef} onClick={onUndoClose} variant="ghost" borderRadius="xl">
                            No
                          </Button>
                          <Button colorScheme="red" onClick={() => { if (pendingDeleteId) deleteSettlement(pendingDeleteId); onUndoClose(); }} ml={3} borderRadius="xl">
                            Sì, Annulla
                          </Button>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialogOverlay>
                  </AlertDialog>
                </>
              )}
            </Flex>
          ))}
        </VStack>
      </Box>
    </VStack>
  );
}
