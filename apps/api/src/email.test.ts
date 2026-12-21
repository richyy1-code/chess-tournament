import { describe, it, expect, vi } from 'vitest';
import { brevoTransport, deliverable, renderAnnouncement } from './modules/notifications/email.ts';

describe('email notifications', () => {
  it('skips test and dev addresses', () => {
    expect(deliverable('player@gmail.com')).toBe(true);
    expect(deliverable('n_a@test.local')).toBe(false);
    expect(deliverable('x@example.com')).toBe(false);
    expect(deliverable('dev_bob@dev.test')).toBe(false);
    expect(deliverable('not-an-email')).toBe(false);
  });

  it('renders the announcement escaped, with paragraphs and a plain-text version', () => {
    const m = renderAnnouncement({ username: 'a<b', subject: 'S', message: 'Turn on <notifications>.\n\nSecond paragraph', siteUrl: 'https://x.io/app/' });
    expect(m.html).toContain('a&lt;b');
    expect(m.html).toContain('Turn on &lt;notifications&gt;.');
    expect(m.html.match(/<p style="margin:0 0 14px;font-size:16px/g)).toHaveLength(2);
    expect(m.html).toContain('href="https://x.io/app/"');
    expect(m.text).toContain('Open Chess Tournament: https://x.io/app/');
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
