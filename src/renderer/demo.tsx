// The window's page with 0.2's demo data and no main: `demo.html?state=empty&select=~/notes&viewer=1`,
// or the overlay's and the corner's with `&page=overlay`.
// The renderer's tests and pictures use it in plain Chromium.

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import type { PageKind } from '../core/app-page';
import { App } from './App';
import { fakeBackend } from './demo/fake-backend';
import { demoSnapshot, demoViewer, emptySnapshot } from './demo/fixtures';
import './velvet.css';

const q = new URLSearchParams(location.search);
const pages: readonly PageKind[] = ['window', 'overlay', 'corner'];
const page = pages.find((p) => p === q.get('page')) ?? 'window';
const base = q.get('state') === 'empty' ? emptySnapshot() : demoSnapshot(Date.now(), q.get('select') ?? undefined);
const first = q.get('viewer') === null ? base : { ...base, viewer: demoViewer() };
const backend = fakeBackend(first, page);
window.__zmDemo = backend.demo;
// Without the window under them, the overlay and the corner show on the window's colour.
if (page !== 'window') document.documentElement.classList.add('demo-under');

const root = document.getElementById('root');
if (root !== null) createRoot(root).render(<StrictMode><App bridge={backend} /></StrictMode>);
