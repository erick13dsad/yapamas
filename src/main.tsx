import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';

// Tier 1 Google Maps Platform global quota & auth failure guard (must register before React renders)
declare global {
  interface Window {
    gm_authFailure?: () => void;
    __gmpQuotaExceeded?: boolean;
    __gmpMapUnavailable?: boolean;
  }
}

window.gm_authFailure = () => {
  window.__gmpQuotaExceeded = true;
  window.__gmpMapUnavailable = true;
  window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  window.dispatchEvent(new CustomEvent('gmp-map-unavailable'));
};

const originalConsoleError = console.error.bind(console);
console.error = (...args: unknown[]) => {
  originalConsoleError(...args);
  const text = args
    .map((a) => (typeof a === 'string' ? a : a instanceof Error ? a.message : ''))
    .join(' ');
  if (
    text.includes('OverQuotaMapError') ||
    text.includes('QuotaExceededError') ||
    text.includes('OVER_QUERY_LIMIT') ||
    text.includes('RESOURCE_EXHAUSTED')
  ) {
    window.__gmpQuotaExceeded = true;
    window.__gmpMapUnavailable = true;
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    window.dispatchEvent(new CustomEvent('gmp-map-unavailable'));
  } else if (
    text.includes('InvalidKeyMapError') ||
    text.includes('ApiNotActivatedMapError') ||
    text.includes('RefererNotAllowedMapError') ||
    text.includes('MissingKeyMapError')
  ) {
    window.__gmpMapUnavailable = true;
    window.dispatchEvent(new CustomEvent('gmp-map-unavailable'));
  }
};

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
