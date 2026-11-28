import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

function App(): React.JSX.Element {
  return <main style={{ color: '#f8f8f2', fontFamily: 'system-ui', padding: 24 }}>Tessera</main>;
}

const root = document.getElementById('root');
if (root !== null) createRoot(root).render(<StrictMode><App /></StrictMode>);
