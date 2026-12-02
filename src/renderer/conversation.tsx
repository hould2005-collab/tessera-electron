// The conversation's page in the app: `window.conversation` comes from its own preload.

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import type { ConversationBridge } from '../core/conversation-page';
import { ConversationPage } from './ConversationPage';
import './velvet.css';
import './conversation.css';

declare global {
  interface Window { conversation?: ConversationBridge }
}

const root = document.getElementById('root');
const bridge = window.conversation;
if (root !== null && bridge !== undefined) createRoot(root).render(<StrictMode><ConversationPage bridge={bridge} /></StrictMode>);
