import { describe, expect, it, vi } from 'vitest';
import type { LyricsLookupService } from '../../src/lyrics/LyricsLookupService.js';
import {
  InMemoryGuestRepository,
  InMemoryGuestSlotRepository,
} from '../../src/repositories/in-memory/index.js';
import { lyricsRoutes, sessionLyricsRoutes } from '../../src/routes/lyrics.js';

function fakeLookup() {
  const lookup = vi.fn(async () => null);
  return { lookup, service: { lookup } as unknown as LyricsLookupService };
}

describe('public lyrics routes', () => {
  it('GET /lookup never fans out to the upgrade tier', async () => {
    const { lookup, service } = fakeLookup();
    const app = lyricsRoutes({
      lyricsLookup: service,
      guestSlots: new InMemoryGuestSlotRepository(),
      guests: new InMemoryGuestRepository(),
    });
    const res = await app.request('/lookup?trackName=Everywhere&artistName=Fleetwood%20Mac');
    expect(res.status).toBe(200);
    expect(lookup).toHaveBeenCalledWith(
      expect.objectContaining({ trackName: 'Everywhere', artistName: 'Fleetwood Mac' }),
      { upgrade: false },
    );
  });

  it('GET /current never fans out to the upgrade tier', async () => {
    const { lookup, service } = fakeLookup();
    const app = sessionLyricsRoutes({
      lyricsLookup: service,
      guestSlots: new InMemoryGuestSlotRepository(),
      guests: new InMemoryGuestRepository(),
    });
    await app.request('/current?trackName=Everywhere&artistName=Fleetwood%20Mac');
    expect(lookup).toHaveBeenCalledWith(
      { trackName: 'Everywhere', artistName: 'Fleetwood Mac' },
      { upgrade: false },
    );
  });
});
