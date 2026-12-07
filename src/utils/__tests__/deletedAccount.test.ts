/**
 * WH-489, WH-493: a deleted account is told by the server's `is_deleted` flag (every role, a customer account too, which
 * gets no mobile) and, as old rows and older servers have no flag, by a mobile placeholder that starts 'DEL' (the
 * server writes 'DEL' + 12 hex characters; Temp1 holds 'DEL5546e23990d', 11). A real number never starts with a letter.
 */
import { shownParticipant } from '../deletedAccount';

const DELETED = { name: 'Deleted user', phone: undefined };

describe('shownParticipant: a deleted account', () => {
  it.each([
    ['the flag is true and the mobile looks live', { name: 'Old Name', mobile: '9000000102', is_deleted: true }],
    ['the flag is true and there is no mobile (a customer account)', { name: 'Deleted User', is_deleted: true }],
    ['the flag is true and the mobile is null', { name: 'Old Name', mobile: null, is_deleted: true }],
    ['the flag is false but the mobile is a DEL code (old rows)', { name: 'Old Name', mobile: 'DEL5546e23990d', is_deleted: false }],
    ['the flag is absent (older server) and the mobile is a DEL code of 11 characters', { name: 'Old Name', mobile: 'DEL5546e23990d' }],
    ['the flag is absent and the mobile is a DEL code of 12 hex characters', { name: 'Old Name', mobile: 'DEL0123456789ab' }],
    ['the DEL code is padded with spaces', { name: 'Old Name', mobile: ' DEL5546e23990d ' }],
  ])('is shown as Deleted user, with no number, when %s', (_name, person) => {
    expect(shownParticipant(person)).toEqual(DELETED);
  });
});

describe('shownParticipant: a live account', () => {
  it.each([
    ['the flag is false and the number is live', { name: 'Live Person', mobile: '9000000102', is_deleted: false }],
    ['the flag is absent and the number is live', { name: 'Live Person', mobile: '9000000102' }],
    ['a number with the country code', { name: 'Live Person', mobile: '+919000000102' }],
  ])('keeps the name and number when %s', (_name, person) => {
    expect(shownParticipant(person)).toEqual({ name: 'Live Person', phone: person.mobile });
  });

  it.each<[string, Parameters<typeof shownParticipant>[0]]>([
    ['the flag is false and the mobile is null', { name: 'Live Person', mobile: null, is_deleted: false }],
    ['the flag is absent and there is no mobile', { name: 'Live Person' }],
    ['the mobile is empty', { name: 'Live Person', mobile: '' }],
  ])('keeps the name, with no number to call, when %s', (_name, person) => {
    const shown = shownParticipant(person);
    expect(shown.name).toBe('Live Person');
    expect(shown.phone ?? null).toBe(person.mobile === '' ? '' : null);
  });
});
