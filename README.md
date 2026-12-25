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

## Telefono perso o sostituito

Usa un dispositivo fidato e il progetto **Spese Homies** nella dashboard
Supabase. Prima delle modifiche amministrative prepara una copia aggiornata
secondo le regole del progetto. Per una copia rapida dei movimenti usa
**Storico → Esporta tutto in CSV** da un altro dispositivo attivo.

### In caso di perdita o furto

1. Blocca il telefono da remoto tramite il servizio Apple o Google.
2. In **Table Editor → public.devices** individua il telefono tramite
   `label`. Seleziona solo quella riga, imposta `revoked_at` alla data e ora
   correnti e salva. Conserva la riga per lo storico. Se hai copiato la stessa
   chiave su altri dispositivi, la revoca vale per tutti quelli che la usano.
3. Verifica che `revoked_at` contenga l'orario. Le richieste successive con
   quella chiave saranno respinte. L'app controlla anche al ritorno in primo
   piano e ogni 45 secondi durante l'uso online. Per proteggere bozze e file
   già salvati sul telefono usa le funzioni di sicurezza del sistema operativo.
4. Controlla il registro sotto indicato e lo storico. Puoi recuperare le
   eliminazioni recenti dal cestino entro 30 giorni.

### Attivare il nuovo dispositivo

Se hai ancora il vecchio telefono, completa le bozze e verifica le spese prima
del passaggio. Per una sostituzione programmata revoca la vecchia chiave
appena verificato l'accesso sul nuovo telefono.

1. In Supabase apri **SQL Editor → New query**. Scegli un'etichetta nuova e
   univoca che finisca con `-matteo` oppure `-elena`. Sostituisci l'etichetta
   nell'esempio e avvia la query una volta.

```sql
WITH nuovo AS MATERIALIZED (
  SELECT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') AS chiave
), registrato AS (
  INSERT INTO public.devices(label, token_hash)
  SELECT 'telefono-2-matteo', encode(sha256(convert_to(chiave, 'UTF8')), 'hex')
  FROM nuovo RETURNING label
)
SELECT label, chiave FROM registrato CROSS JOIN nuovo;
```

2. Salva subito la chiave nel gestore password. La tabella conserva solo
   l'hash. Apri l'app sul nuovo telefono, anche dalla schermata Home se la usi,
   incolla la chiave e premi **Attiva**. Se il telefono ha ereditato una chiave
   ancora valida, revoca quella vecchia e riapri l'app per vedere l'attivazione.
3. Controlla il nome predefinito e le ultime spese in **Storico**. In caso di
   chiave smarrita o divulgata, revoca la riga e ripeti con una nuova etichetta.
   Per una semplice perdita di connessione usa **Riprova**.

## Registro delle modifiche

In **SQL Editor** puoi consultare le operazioni registrate dall'attivazione
del registro. Il dispositivo identifica la chiave usata, anche quando si cambia
manualmente la persona che ha pagato. Le operazioni amministrative prive di
chiave hanno dispositivo vuoto. Il registro conserva gli identificativi e
l'azione, senza copiare chiavi, importi o note.

```sql
SELECT happened_at AT TIME ZONE 'Europe/Rome' AS ora_italiana,
       device_label, entity, action, record_id
FROM public.device_activity
ORDER BY event_id DESC LIMIT 50;
```

In 10 minuti ogni dispositivo può inserire 30 nuove spese e 10 conguagli.
Un conguaglio genera anche le righe di collegamento alle spese coinvolte.
I ripristini e i tentativi ripetuti con lo stesso ID sono esclusi dai limiti
di inserimento. Attendi qualche minuto prima di riprovare con la stessa bozza.

Per aggiornare il database applica solo le nuove migrazioni verificate in
`supabase/migrations/`. Evita di rieseguire gli script storici di inizializzazione
su un database esistente.
