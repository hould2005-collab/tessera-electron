import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './velvet.css';

const root = document.getElementById('root');
const bridge = window.tessera;
if (root !== null && bridge !== undefined) createRoot(root).render(<StrictMode><App bridge={bridge} /></StrictMode>);
