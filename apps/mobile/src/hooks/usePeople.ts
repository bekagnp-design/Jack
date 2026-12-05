import { useCallback } from 'react';
import { shortAddr } from '@/lib/format';
import { useChain } from '@/state/chain';
import { useSettings } from '@/state/settings';
import { useWallet } from '@/state/wallet';

export interface Person {
  name: string;
  handle: string;
  hue: number;
  me: boolean;
}

/** Display name for an address (demo people have names; everyone else is their short address). */
export function usePeople(): (address: string) => Person {
  const { backend } = useChain();
  const { lang } = useSettings();
  const { address: me } = useWallet();
  return useCallback(
    (address: string) => {
      if (address === me) return { name: lang === 'ka' ? 'შენ' : 'You', handle: shortAddr(address), hue: 45, me: true };
      const bot = backend.demo?.botName(address);
      if (bot) return { name: bot.name[lang], handle: '@' + bot.handle, hue: bot.hue, me: false };
      let h = 0;
      for (let i = 4; i < address.length; i++) h = (h * 31 + address.charCodeAt(i)) % 360;
      return { name: shortAddr(address, 8, 4), handle: shortAddr(address), hue: h, me: false };
    },
    [backend, lang, me],
  );
}
