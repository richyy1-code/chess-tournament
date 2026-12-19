import { describe, it, expect } from 'vitest';
import { parseMsg, newGameId, isGameId } from './protocol';

describe('protocol', () => {
  it('accepts well-formed messages', () => {
    expect(parseMsg({ type: 'move', from: 'e2', to: 'e4' })).toEqual({ type: 'move', from: 'e2', to: 'e4', promotion: undefined });
    expect(parseMsg({ type: 'move', from: 'a7', to: 'a8', promotion: 'q' })?.type).toBe('move');
    expect(parseMsg({ type: 'sync', pgn: '1. e4' })).toEqual({ type: 'sync', pgn: '1. e4' });
    expect(parseMsg({ type: 'reset' })).toEqual({ type: 'reset' });
    expect(parseMsg({ type: 'bye' })).toEqual({ type: 'bye' });
  });

  it('drops malformed messages', () => {
    for (const bad of [null, 'x', 42, {}, { type: 'move', from: 'z9', to: 'e4' }, { type: 'move', from: 'e2', to: 'e4', promotion: 'k' }, { type: 'sync', pgn: 5 }, { type: 'hack' }]) {
      expect(parseMsg(bad)).toBeNull();
    }
  });

  it('makes valid game ids', () => {
    const ids = new Set(Array.from({ length: 50 }, newGameId));
    expect(ids.size).toBe(50);
    for (const id of ids) expect(isGameId(id)).toBe(true);
    expect(isGameId('../evil')).toBe(false);
    expect(isGameId(null)).toBe(false);
  });
});
