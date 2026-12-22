import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { initLook } from './lib/look';
import './styles.css';

initLook();
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
