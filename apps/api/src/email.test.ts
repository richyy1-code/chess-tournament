import { describe, it, expect, vi } from 'vitest';
import { brevoTransport, deliverable, renderEmail, subjectFor } from './modules/notifications/email.ts';

describe('email notifications', () => {
  it('emails only the important notices', () => {
    expect(subjectFor('reg:abc')).toBe("You're registered");
    expect(subjectFor('game:1:scheduled')).toBe('Your next game is scheduled');
    expect(subjectFor('game:1:soon')).toMatch(/few minutes/);
    expect(subjectFor('t:1:champion')).toMatch(/won/);
    expect(subjectFor('game:1:live')).toBeNull();
    expect(subjectFor('game:1:result')).toBeNull();
    expect(subjectFor(null)).toBeNull();
  });

  it('skips test and dev addresses', () => {
    expect(deliverable('player@gmail.com')).toBe(true);
    expect(deliverable('n_a@test.local')).toBe(false);
    expect(deliverable('x@example.com')).toBe(false);
    expect(deliverable('dev_bob@dev.test')).toBe(false);
    expect(deliverable('not-an-email')).toBe(false);
  });

  it('renders escaped html and a plain-text version with the link', () => {
    const m = renderEmail({ username: 'a<b', subject: 'S', message: 'You play <White>', url: 'https://x.io/games/1', at: '2027-01-02T15:30:00.000Z', settingsUrl: 'https://x.io' });
    expect(m.html).toContain('a&lt;b');
    expect(m.html).toContain('You play &lt;White&gt;');
    expect(m.html).toContain('href="https://x.io/games/1"');
    expect(m.text).toContain('Open: https://x.io/games/1');
    expect(m.text).toContain('Sat, 02 Jan 2027 15:30 UTC');
  });

  it('posts to Brevo with the api key and verified sender', async () => {
    const f = vi.fn(async () => new Response('{"messageId":"1"}', { status: 201 }));
    const send = brevoTransport({ apiKey: 'xkeysib-test', from: 'me@gmail.com', fromName: 'Chess', fetch: f as unknown as typeof fetch });
    await send({ to: { email: 'p@gmail.com', name: 'p' }, subject: 'Hi', html: '<p>x</p>', text: 'x' });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect((init.headers as Record<string, string>)['api-key']).toBe('xkeysib-test');
    expect(JSON.parse(init.body as string)).toMatchObject({ sender: { email: 'me@gmail.com', name: 'Chess' }, to: [{ email: 'p@gmail.com' }], subject: 'Hi' });

    const bad = brevoTransport({ apiKey: 'k', from: 'me@gmail.com', fromName: 'C', fetch: (async () => new Response('{"code":"unauthorized"}', { status: 401 })) as unknown as typeof fetch });
    await expect(bad({ to: { email: 'p@gmail.com' }, subject: 'Hi', html: '', text: '' })).rejects.toThrow(/Brevo 401/);
  });
});
