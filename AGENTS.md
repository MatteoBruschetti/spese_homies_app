# Regole di Spese Homies

- Spese Homies è un’applicazione in produzione utilizzata da Matteo ed Elena.
- Tutti i dati esistenti su Supabase sono dati reali degli utenti.
- Durante lo sviluppo e i test è vietato modificare, cancellare, sostituire o azzerare i dati di produzione.
- Nei test automatici usa esclusivamente mock e dati simulati, senza collegarti al database reale.
- Per eseguire migrazioni, reset o altre modifiche al database servono un’autorizzazione esplicita e un backup preventivo.
- Mantieni l’infrastruttura gratuita e lo stack attuale composto da React, TypeScript, Vite, Chakra UI, Supabase, GitHub e Vercel.
- Non esporre o committare credenziali private.
- Prima di ogni pubblicazione esegui `npm run lint` e `npm run build` con valori Supabase simulati.
