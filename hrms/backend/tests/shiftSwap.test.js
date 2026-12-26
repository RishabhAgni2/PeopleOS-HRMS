const test = require('node:test');
const assert = require('node:assert/strict');
const { AppError } = require('../src/utils/errors');
const { validateSwapWindow, overlapConditions, assertNoSwapOverlap, applyShiftSwap } = require('../src/services/shiftSwap.service');

test('shift swap requires two different future company dates within 90 days', () => {
  const today = new Date('2026-12-16T00:00:00.000Z');
  assert.doesNotThrow(() => validateSwapWindow(new Date('2026-12-17T00:00:00.000Z'), new Date('2026-12-20T00:00:00.000Z'), today));
  assert.throws(() => validateSwapWindow(today, new Date('2026-12-20T00:00:00.000Z'), today), AppError);
  assert.throws(() => validateSwapWindow(new Date('2026-12-20T00:00:00.000Z'), new Date('2026-12-20T00:00:00.000Z'), today), AppError);
  assert.throws(() => validateSwapWindow(new Date('2027-03-20T00:00:00.000Z'), new Date('2026-12-20T00:00:00.000Z'), today), AppError);
});

test('shift swap overlap query checks each employee and their own proposed date', () => {
  assert.deepEqual(overlapConditions([
    { employeeId: 'e1', date: new Date('2026-12-17T00:00:00Z') },
    { employeeId: 'e2', date: new Date('2026-12-20T00:00:00Z') },
  ]), [
    { requesterEmployeeId: 'e1', requesterDate: new Date('2026-12-17T00:00:00Z') },
    { partnerEmployeeId: 'e1', partnerDate: new Date('2026-12-17T00:00:00Z') },
    { requesterEmployeeId: 'e2', requesterDate: new Date('2026-12-20T00:00:00Z') },
    { partnerEmployeeId: 'e2', partnerDate: new Date('2026-12-20T00:00:00Z') },
  ]);
});

test('manager approval applies each employee’s partner shift to the correct roster date', async () => {
  const upserts = [];
  const tx = { rosterOverride: { upsert: async (input) => { upserts.push(input); } } };
  await applyShiftSwap(tx, 'c1', {
    requesterEmployeeId: 'e1', partnerEmployeeId: 'e2',
    requesterDate: new Date('2026-12-17T00:00:00Z'), partnerDate: new Date('2026-12-20T00:00:00Z'),
    requesterShiftId: 'day', partnerShiftId: 'night',
  });
  assert.equal(upserts.length, 2);
  assert.equal(upserts[0].create.shiftId, 'night');
  assert.equal(upserts[1].create.shiftId, 'day');
  assert.equal(upserts[0].create.isOff, false);
});

test('shift swap conflict detection rejects an already active request', async () => {
  const tx = { shiftSwapRequest: { findFirst: async () => ({ id: 'existing' }) } };
  await assert.rejects(() => assertNoSwapOverlap(tx, 'c1', [{ employeeId: 'e1', date: new Date('2026-12-17T00:00:00Z') }]), AppError);
});
