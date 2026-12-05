// Explorer entry. OWNER: explorer agent. Placeholder.
import { STE_TICKER } from '@ste/core';

const app = document.querySelector<HTMLDivElement>('#app');
if (app) {
  app.textContent = `Scroll to Earn explorer: ${STE_TICKER} (ტესტნეტი / testnet). Coming soon.`;
}
