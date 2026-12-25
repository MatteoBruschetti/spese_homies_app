import React, { useEffect, useState } from 'react';
import { Box, Button, Flex, Modal, ModalBody, ModalCloseButton, ModalContent,
  ModalHeader, ModalOverlay, Spinner, Text, VStack } from '@chakra-ui/react';
import { categoryMonths } from './lib/categoryMonths';
import { checkAccessError, supabase } from './lib/supabase';

const names = ['Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno',
  'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'];
const euros = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' });

type Props = {
  category: { name: string; emoji: string } | null;
  snapshot: object;
  onClose: () => void;
};

export function CategoryMonthsModal({ category, snapshot, onClose }: Props) {
  // Conserviamo solo gli aggregati finché lo storico rimane invariato.
  const [cache, setCache] = useState<{ snapshot: object; stats: ReturnType<typeof categoryMonths> }>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const stats = cache?.snapshot === snapshot ? cache.stats : null;

  useEffect(() => {
    setFailed(false);
    if (!category || stats) return;
    let active = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 15000);
    async function load() {
      try {
        const { data, error } = await supabase.rpc('export_history').abortSignal(controller.signal);
        if (!active) return;
        checkAccessError(error);
        if (error) throw error;
        setCache({ snapshot, stats: categoryMonths(data) });
      } catch {
        if (active) setFailed(true);
      } finally {
        clearTimeout(timer);
      }
    }
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [category, snapshot, stats, attempt]);

  const amounts = stats && category ? stats.average(category.name) : [];
  const max = Math.max(0, ...amounts.map(value => value ?? 0));
  const highlight = amounts.some(value => value !== null && value < max);
  return (
    <Modal isOpen={!!category} onClose={onClose} isCentered scrollBehavior="inside">
      <ModalOverlay />
      <ModalContent mx={4} borderRadius="3xl" maxH="90dvh">
        <ModalHeader pb={2}>{category?.emoji} {category?.name}</ModalHeader>
        <ModalCloseButton aria-label="Chiudi" />
        <ModalBody pb={6}>
          {failed ? (
            <VStack>
              <Text role="alert">Impossibile caricare le medie.</Text>
              <Button onClick={() => setAttempt(n => n + 1)}>Riprova</Button>
            </VStack>
          ) : !stats ? (
            <Flex justify="center" py={8}><Spinner label="Caricamento medie" color="blue.500" /></Flex>
          ) : (
            <>
              <Text fontSize="sm" color="gray.600" mb={3}>
                {stats.years.some(n => n > 1) ? 'Media di ogni mese negli anni coperti dallo storico.' : 'Totali mensili del primo anno di storico.'}
                {' '}Il mese in corso è parziale.
              </Text>
              {amounts.map((value, i) => {
                const peak = highlight && value === max;
                return (
                  <Flex key={names[i]} align="center" gap={2} minH="36px" fontSize="sm"
                    fontWeight={peak ? 'bold' : 'medium'} color={peak ? 'blue.700' : 'gray.700'}>
                    <Text minW="5.5em">{names[i]}</Text>
                    <Box flex={1} bg="gray.100" h={2} borderRadius="full" aria-hidden="true">
                      <Box h="full" borderRadius="full" bg={peak ? 'blue.600' : 'blue.300'}
                        w={max && value ? (100 * value / max) + '%' : '0%'} />
                    </Box>
                    <Text minW="6em" textAlign="right" whiteSpace="nowrap" fontVariantNumeric="tabular-nums">
                      {value === null ? '—' : euros.format(value)}
                    </Text>
                  </Flex>
                );
              })}
              {amounts.includes(null) && <Text mt={2} fontSize="xs" color="gray.600">— Mese non ancora coperto dallo storico</Text>}
            </>
          )}
        </ModalBody>
      </ModalContent>
    </Modal>
  );
}
