import { StrictMode, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import PracticeMatch from './PracticeMatch';

function subscribeHash(change: () => void) {
  window.addEventListener('hashchange', change);
  return () => window.removeEventListener('hashchange', change);
}

function Root() {
  const practice = useSyncExternalStore(subscribeHash, () => window.location.hash === '#practice');
  return practice ? <PracticeMatch /> : <App />;
}

const root = document.getElementById('root');
if (!root) throw new Error('Application root not found');
createRoot(root).render(<StrictMode><Root /></StrictMode>);
