// The conversation's page with a demo conversation and no main: `conversation-demo.html`, or
// `?state=empty` for a tab with no turns yet. The renderer's tests drive it through
// `window.__convDemo`: what the page asked, and messages as main would send them.

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { emptyConversation } from '../core/conversation';
import type { ConversationBridge, ToPage } from '../core/conversation-page';
import { ConversationPage } from './ConversationPage';
import { demoConversation, demoHead, type ConversationDemo } from './demo/conversation-fixtures';
import './velvet.css';
import './conversation.css';

const listeners = new Set<(m: ToPage) => void>();
const empty = new URLSearchParams(location.search).get('state') === 'empty';
const demo: ConversationDemo = {
  asked: [],
  seq: 0,
  show: (m) => { for (const f of listeners) f(m); },
};
const bridge: ConversationBridge = {
  onShow: (f) => { listeners.add(f); return () => { listeners.delete(f); }; },
  ask: (m) => {
    demo.asked.push(m);
    // As main answers a page that is ready: the whole conversation.
    if (m.kind === 'ready') {
      const seq = demo.seq += 1;
      const conversation = empty ? emptyConversation : demoConversation();
      queueMicrotask(() => { demo.show({ kind: 'show', seq, head: empty ? { ...demoHead, title: '' } : demoHead, conversation }); });
    }
  },
};
window.__convDemo = demo;

const root = document.getElementById('root');
if (root !== null) createRoot(root).render(<StrictMode><ConversationPage bridge={bridge} /></StrictMode>);
