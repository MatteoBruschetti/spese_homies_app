import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {Alert, AlertDescription, AlertTitle, ChakraProvider, Container} from '@chakra-ui/react';
import App from './App.tsx';
import {supabaseConfigurationError} from './lib/supabase';
// Il grosso dello stile lo inietta Chakra a runtime con emotion, CSSReset
// incluso: qui restano solo le poche regole che il preflight di Tailwind
// copriva e Chakra no.
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {supabaseConfigurationError ? (
      <ChakraProvider>
        <Container as="main" maxW="container.sm" py={8}>
          <Alert status="error" flexDirection="column" alignItems="start">
            <AlertTitle>Configurazione Supabase non valida</AlertTitle>
            <AlertDescription>{supabaseConfigurationError}</AlertDescription>
          </Alert>
        </Container>
      </ChakraProvider>
    ) : (
      <App />
    )}
  </StrictMode>,
);
