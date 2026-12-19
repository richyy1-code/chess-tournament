import { useSession } from '../authentication/auth.tsx';

const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Formats UTC instants in the player's chosen zone (profile), else the browser's. */
export function useTimeFormat() {
  const zone = useSession().me?.timeZone ?? browserZone;
  const dateTime = new Intl.DateTimeFormat(undefined, { timeZone: zone, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const time = new Intl.DateTimeFormat(undefined, { timeZone: zone, hour: 'numeric', minute: '2-digit' });
  const date = new Intl.DateTimeFormat(undefined, { timeZone: zone, year: 'numeric', month: 'short', day: 'numeric' });
  return {
    zone,
    dateTime: (iso: string) => dateTime.format(new Date(iso)),
    time: (iso: string) => time.format(new Date(iso)),
    date: (iso: string) => date.format(new Date(iso)),
  };
}
