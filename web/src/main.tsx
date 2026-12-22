import '@lichess-org/chessground/assets/chessground.base.css';
import '@lichess-org/chessground/assets/chessground.cburnett.css';
import { createRoot } from 'react-dom/client';

import { App } from './App.tsx';
import './style.css';

createRoot(document.getElementById('root')!).render(<App />);
