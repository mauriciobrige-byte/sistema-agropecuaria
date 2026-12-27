import '@fontsource-variable/figtree';
import './estilo.css';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { App } from './App.tsx';
import { Avisos } from './componentes/base.tsx';
import { ErroApi } from './lib/api.ts';

const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 10_000, networkMode: 'always', retry: (n, e) => n < 2 && e instanceof ErroApi && e.status === 0 }, mutations: { networkMode: 'always' } } });
createRoot(document.getElementById('raiz')!).render(<QueryClientProvider client={qc}><BrowserRouter><App /></BrowserRouter><Avisos /></QueryClientProvider>);
