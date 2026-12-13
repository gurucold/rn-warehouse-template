/**
 * WH-543, slice 1 (contract product/tech/wh-543-keep-facility-records.md sections 0, 10, 11): the slot id that names a
 * facility's files and keys. Import: `facilitySlotId` from `@/features/kept-facilities/facilitySlot` (section 10).
 */
import { facilitySlotId } from '@/features/kept-facilities/facilitySlot';
import { digestOf } from '@/utils/tokenDigest';

const NORTH = { origin: 'https://north-cold.example.test', instanceId: 'instance-north' };
const SOUTH = { origin: 'https://south-cold.example.test', instanceId: 'instance-south' };

describe('§10 facilitySlotId', () => {
  it('§0 is the first 16 hex characters of digestOf(origin|instanceId)', () => {
    expect(facilitySlotId(NORTH)).toBe(digestOf(`${NORTH.origin}|${NORTH.instanceId}`).slice(0, 16));
  });

  it('§10 is 16 lower-case hex characters, safe in a file name', () => {
    expect(facilitySlotId(NORTH)).toMatch(/^[0-9a-f]{16}$/);
    expect(facilitySlotId(SOUTH)).toMatch(/^[0-9a-f]{16}$/);
  });

  it('§0 is the same for the same facility every time', () => {
    expect(facilitySlotId({ ...NORTH })).toBe(facilitySlotId(NORTH));
  });

  it('§0 differs for two facilities at different addresses', () => {
    expect(facilitySlotId(NORTH)).not.toBe(facilitySlotId(SOUTH));
  });

  it('§13 differs for the same address with a new instanceId (a replaced facility is a different slot)', () => {
    expect(facilitySlotId({ origin: NORTH.origin, instanceId: 'instance-replaced' })).not.toBe(facilitySlotId(NORTH));
  });

  // Real values only: an origin is a validated http(s) origin and an instanceId matches /^[a-zA-Z0-9_-]{8,128}$/
  // (src/config/operatorServer.ts:130), so neither can hold the '|' that joins them.
  it('§0 the same instanceId at two origins gives two ids', () => {
    expect(facilitySlotId({ origin: NORTH.origin, instanceId: 'shared-instance-1' })).not.toBe(
      facilitySlotId({ origin: SOUTH.origin, instanceId: 'shared-instance-1' })
    );
  });

  it('§0 two instanceIds at one origin give two ids', () => {
    expect(facilitySlotId({ origin: NORTH.origin, instanceId: 'instance-north-1' })).not.toBe(
      facilitySlotId({ origin: NORTH.origin, instanceId: 'instance-north-2' })
    );
  });

  it('§0 an origin that is a prefix of another gives a different id', () => {
    expect(facilitySlotId({ origin: 'https://cold.example.test', instanceId: 'instance-prefix' })).not.toBe(
      facilitySlotId({ origin: 'https://cold.example.test:8443', instanceId: 'instance-prefix' })
    );
  });
});
