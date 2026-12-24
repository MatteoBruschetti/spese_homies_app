# Spese Homies

Spese Homies è l’app che Matteo ed Elena usano per registrare le spese di coppia, consultare lo storico e calcolare il saldo da conguagliare.

Il frontend usa React, TypeScript, Vite e Chakra UI. L’app accede ai dati tramite l’API PostgREST di Supabase e autorizza l’accesso tramite token di attivazione del dispositivo. Il codice è su GitHub e l’app è pubblicata su Vercel.

## Sviluppo locale

Usa Node.js 22 (dalla versione 22.12) e npm. Esegui questi comandi dalla radice del repository.

```sh
npm ci
test -e .env.local || cp .env.example .env.local
```

Spese Homies usa un unico database Supabase, quello di produzione. Per accedere all’app in locale con i dati reali, imposta entrambe le variabili in `.env.local`.

| Variabile | Valore |
| --- | --- |
| `VITE_SUPABASE_URL` | URL del progetto Supabase di produzione. |
| `VITE_SUPABASE_ANON_KEY` | Chiave pubblicabile del progetto di produzione o chiave legacy `anon`. |

I valori in `.env.example` sono segnaposto. Se una variabile manca, è vuota o l’URL è invalido, l’app mostra un errore di configurazione prima di avviare il client Supabase, senza inviare richieste al database.

Imposta entrambe le variabili anche nell’ambiente **Production** di Vercel prima della build. Vite include le variabili `VITE_` nel bundle del browser, quindi usa solo valori pubblicabili e tieni chiavi private e token di attivazione fuori dal repository. Git ignora `.env.local`.

```sh
npm run dev
```

Il server di sviluppo ascolta solo in locale. Apri `http://localhost:3000`. L’accesso ai dati reali richiede un token di attivazione del dispositivo.

## Verifiche locali

Le verifiche automatiche devono usare dati simulati e sostituire le chiamate a Supabase con mock. Escludi qualsiasi operazione sul database di produzione, comprese le letture. Per la build di verifica, imposta valori fittizi per entrambe le variabili Supabase.

```sh
npm run lint
VITE_SUPABASE_URL=https://supabase.example.invalid \
  VITE_SUPABASE_ANON_KEY=placeholder npm run build
```

## Backup mensile e aggiornamento del bilancio

Il workflow «Backup mensile» parte il primo del mese alle 03:17 UTC sul ramo
predefinito. Ogni esecuzione salva un archivio cifrato di tutto lo schema
`public` su GitHub Actions per 90 giorni (o meno se imposto dal repository).
Include spese, conguagli, archivi e registro dei dispositivi. Una perdita
totale di Supabase può quindi costare fino a un mese di dati se i backup
riescono regolarmente. Abilitare le notifiche Actions per gli errori.

1. In GitHub → Settings → Secrets and variables → Actions aggiungere
   `SUPABASE_DB_URL` (URI Postgres Supabase del **Session pooler**, porta
   5432, con password codificata per URL e SSL richiesto) e `BACKUP_PASSWORD`
   (password casuale lunga su una riga, salvata anche nel gestore password).
   Nessuno dei due valori va inserito in Vite o nel repository.
2. Dopo aver configurato i segreti, avviare «Run workflow» e verificare la copia scaricabile.
3. La migrazione household è già applicata. Non rieseguire le migrazioni storiche.
4. Le vecchie spese vengono collegate al primo conguaglio successivo o
   simultaneo secondo la data attuale. Eventuali date già alterate in passato
   richiedono un confronto con l'archivio. Le nuove spese restano aperte
   anche se retrodatate. Per correggere una cifra saldata annullare l'ultimo
   conguaglio o aggiungere una spesa compensativa.

Per recuperare la copia scaricare ed estrarre l'artefatto da Actions e usare
GnuPG e i client PostgreSQL 18 in una cartella privata. Usare un database
isolato vuoto con i ruoli Supabase necessari, senza collegarsi alla produzione.

```sh
gpg --output spese.dump --decrypt spese.dump.gpg
pg_restore --list spese.dump
pg_restore --no-owner --exit-on-error --single-transaction --dbname="${DB_ISOLATO:?}" spese.dump
```

Controllare conteggi e totali prima di qualunque recupero. Configurazioni di
Vercel, ruoli globali e segreti esterni non fanno parte del dump.
Per i test locali usare `npm test` con dati simulati in PGlite.

## Dispositivi e persona predefinita

La funzione `device_profile` verifica la chiave presente sul dispositivo. Una
chiave revocata richiede una nuova attivazione. Un problema di connessione
permette di riprovare senza cancellare la chiave o le bozze.

Per i nuovi dispositivi usare etichette con suffisso `-matteo` o `-elena`.
Se manca il suffisso, l’app chiede di scegliere una persona all’apertura.
Toccando il nome si cambia persona fino al prossimo caricamento della pagina.
Il nome identifica chi ha pagato. L’accesso al bilancio condiviso dipende
sempre dalla chiave del dispositivo.

## Storico, esportazione e spazio

In **Storico** il pulsante **Esporta tutto in CSV** scarica in una sola
lettura le spese e i conguagli di tutte le pagine. Il file usa UTF-8, separatore
punto e virgola, decimali con virgola e data italiana. Contiene anche la data
ISO e gli identificativi per collegare le spese ai conguagli. Le note che
potrebbero essere interpretate come formule ricevono un apostrofo iniziale.
Il CSV è in chiaro e va custodito privatamente. Non include il cestino,
le versioni precedenti, le bozze locali o le chiavi dei dispositivi.

Lo spazio indicato in **Storico** somma le dimensioni dei database PostgreSQL
del progetto. L’app controlla il valore all’apertura e ogni sei ore durante
l’uso, con avvisi in tutte le schede all’80% e al 95% di 500 MB. È una stima
della quota database del piano Free. Il disco, il traffico e le altre quote
si consultano nella dashboard Supabase.
