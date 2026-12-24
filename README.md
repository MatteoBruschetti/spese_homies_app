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
