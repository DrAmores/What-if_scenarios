import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/index.css';
import App from './App.jsx';
import LangProvider from './i18n/LangProvider.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';

// El sitio guarda el tema elegido en localStorage["theme"]. Se aplica antes de montar
// para que la herramienta abra con el mismo aspecto que la web.
try {
  const stored = localStorage.getItem('theme');
  if (stored === 'light' || stored === 'dark') document.documentElement.setAttribute('data-theme', stored);
} catch { /* localStorage puede estar bloqueado */ }

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <LangProvider>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </LangProvider>
  </StrictMode>,
);
