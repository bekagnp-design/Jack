// Explorer entry. Data source: ?rpc=<url> (a real node) or the in-browser simulator (default).
import './styles.css';
import { mountApp } from './app.js';
import { parseConfig, rpcRejected } from './config.js';
import { createHttpApi } from './api/rpc.js';
import { createDemoApi } from './api/demo.js';
import { t, setLang, type Lang } from './i18n.js';

const LANG_KEY = 'ste-explorer-lang';

function storedLang(): Lang | null {
  try {
    const v = localStorage.getItem(LANG_KEY);
    return v === 'ka' || v === 'en' ? v : null;
  } catch {
    return null;
  }
}

const cfg = parseConfig(location.search);
const lang: Lang = cfg.lang ?? storedLang() ?? 'ka';
setLang(lang);
const api = cfg.mode === 'rpc' && cfg.rpcUrl ? createHttpApi(cfg.rpcUrl) : createDemoApi({ seed: cfg.seed });
const root = document.querySelector<HTMLElement>('#app');
if (root) {
  mountApp({
    root,
    api,
    lang,
    notice: rpcRejected(location.search) ? t('rpcRejected') : null,
    onLangChange: (l) => {
      try {
        localStorage.setItem(LANG_KEY, l);
      } catch {
        // private mode
      }
    },
  });
}
