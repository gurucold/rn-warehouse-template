/**
 * The role table of the app. Each row is checked against the server's table
 * (backend docs/STAFF_GRN_POLICY.md, "Roles after migration 45").
 */
import {
  canOpenScreen,
  isCustomerAccount,
  isManager,
  isWarehouseUser,
  normalizeRole,
  reportScopeFor,
  settingsFeatureRows,
  userManagementActions,
  type RoleGatedScreen,
} from '../roles';
import { resetFacilityRelease, setFacilityRelease } from '../backendFeatures';

const mockServer = { origin: 'https://warehouse.example.test', instanceId: 'instance-0001', displayName: 'One', companyName: 'Example' };
jest.mock('@/config/operatorServer', () => ({ getActiveOperatorServer: () => mockServer }));

afterEach(() => resetFacilityRelease());

describe('adding a customer (WH-643)', () => {
  const ROLES = ['admin', 'supervisor', 'staff', 'Staff', 'customer', null];

  it.each([
    // server, admin, supervisor, staff, Staff, customer, no role
    ['has not said its release', null, [true, true, false, false, false, false]],
    ['is at migration 279', '00000000000279_x', [true, true, false, false, false, false]],
    ['is at migration 280', '00000000000280_staff_add_customer.sql', [true, true, true, true, false, false]],
    ['is newer than 280', '00000000000281_x', [true, true, true, true, false, false]],
  ])('a server that %s', (_server, schemaHead, expected) => {
    setFacilityRelease(mockServer, { schemaHead });
    expect(ROLES.map((role) => canOpenScreen(role, 'customerAdd'))).toEqual(expected);
  });

  it('gives staff no Customers or Items, in Settings or as master data', () => {
    setFacilityRelease(mockServer, { schemaHead: '00000000000280_staff_add_customer.sql' });
    expect(canOpenScreen('staff', 'masterData')).toBe(false);
    expect(settingsFeatureRows('staff')).toEqual(['sensors']);
  });
});

describe('role groups', () => {
  it.each([
    // role, isWarehouseUser, isManager, isCustomerAccount
    ['admin', true, true, false],
    ['supervisor', true, true, false],
    ['staff', true, false, false],
    ['customer', false, false, true],
    ['Staff', true, false, false],
    [' ADMIN ', true, true, false],
    ['owner', false, false, false],
    ['', false, false, false],
    [null, false, false, false],
    [undefined, false, false, false],
  ])('%s: warehouse user %s, manager %s, customer account %s', (role, warehouse, manager, customer) => {
    expect(isWarehouseUser(role)).toBe(warehouse);
    expect(isManager(role)).toBe(manager);
    expect(isCustomerAccount(role)).toBe(customer);
  });

  it('reads a role in any letter case and refuses an unknown one', () => {
    expect(normalizeRole('Supervisor')).toBe('supervisor');
    expect(normalizeRole('toString')).toBeNull();
    expect(normalizeRole('constructor')).toBeNull();
  });
});

describe('role by screen', () => {
  const SCREENS: RoleGatedScreen[] = [
    'operationsDashboard',
    'itemPricing',
    'itemPricingWrite',
    'sensors',
    'userManagement',
    'enrollmentReview',
    'masterData',
    'itemPriceHistory',
    'standardRate',
    'sensorWrite',
    'documentNumbering',
    'rackPresets',
  ];
  it.each([
    ['admin', [true, true, true, true, true, true, true, true, true, true, true, true]],
    ['supervisor', [true, true, true, true, true, false, true, true, true, false, false, true]],
    // Item pricing, its writing, the price history and the standard rate are for administrators and supervisors (owner, 2026-10-16; server migration 90).
    // Editing a sensor (its name, place, threshold and temperature limits) is for administrators only.
    ['staff', [false, false, false, true, false, false, false, false, false, false, false, false]],
    ['customer', [false, false, false, false, false, false, false, false, false, false, false, false]],
    [null, [false, false, false, false, false, false, false, false, false, false, false, false]],
  ])('%s', (role, expected) => {
    expect(SCREENS.map((screen) => canOpenScreen(role, screen))).toEqual(expected);
  });
});

const SCREENS_WITHOUT_SENSORS: RoleGatedScreen[] = [
  'operationsDashboard',
  'itemPricing',
  'itemPricingWrite',
  'userManagement',
  'enrollmentReview',
  'masterData',
  'itemPriceHistory',
  'standardRate',
];

describe('role and facility capabilities by screen', () => {
  const ON = { printing: false, sensors: true, realtime: true, customerDocuments: false, payments: false, sync: false, registerPhoto: false };
  const OFF = { ...ON, sensors: false };

  it.each([
    // role, sensors with the capability on, with it off
    ['admin', true, false],
    ['supervisor', true, false],
    ['staff', true, false],
    ['customer', false, false],
    [null, false, false],
  ])('sensors for %s: capability on %s, off %s', (role, on, off) => {
    expect(canOpenScreen(role, 'sensors', ON)).toBe(on);
    expect(canOpenScreen(role, 'sensors', OFF)).toBe(off);
  });

  it.each([
    ['admin', true, false],
    ['supervisor', false, false],
    ['staff', false, false],
    ['customer', false, false],
    [null, false, false],
  ])('editing a sensor for %s: capability on %s, off %s', (role, on, off) => {
    expect(canOpenScreen(role, 'sensorWrite', ON)).toBe(on);
    expect(canOpenScreen(role, 'sensorWrite', OFF)).toBe(off);
  });

  it('a capability changes no other screen', () => {
    for (const role of ['admin', 'supervisor', 'staff', 'customer']) {
      expect(SCREENS_WITHOUT_SENSORS.map((screen) => canOpenScreen(role, screen, OFF))).toEqual(
        SCREENS_WITHOUT_SENSORS.map((screen) => canOpenScreen(role, screen))
      );
    }
  });
});

describe('report routing', () => {
  it.each([
    ['admin', [], 'all-customers'],
    ['supervisor', [], 'all-customers'],
    ['staff', [], 'all-customers'],
    // A warehouse user is never narrowed to assignments left on the profile.
    ['staff', ['c1'], 'all-customers'],
    ['customer', ['c1'], 'one-customer'],
    ['customer', ['c1', 'c2'], 'choose-customer'],
    ['customer', ['c1', 'c2', 'c3'], 'choose-customer'],
    ['customer', [], 'none'],
    [null, ['c1'], 'none'],
    ['owner', ['c1', 'c2'], 'none'],
  ])('%s with customers %j: %s', (role, customers, scope) => {
    expect(reportScopeFor(role, customers)).toBe(scope);
  });
});

describe('connection history screen (WH-177)', () => {
  it.each([
    ['admin', true],
    ['supervisor', false],
    ['staff', false],
    ['customer', false],
    [undefined, false],
  ])('%s: %s', (role, allowed) => {
    expect(canOpenScreen(role, 'connectionHistory')).toBe(allowed);
  });
});

describe('settings feature rows', () => {
  it.each([
    ['admin', ['customers', 'enrollmentReview', 'items', 'users', 'standardRate', 'documentNumbering', 'charging', 'gstDetails', 'accountantExport', 'rackPresets', 'sensors', 'connectionHistory']],
    ['supervisor', ['customers', 'items', 'users', 'standardRate', 'rackPresets', 'sensors']],
    ['staff', ['sensors']],
    ['customer', []],
    [undefined, []],
  ])('%s sees %j', (role, rows) => {
    expect(settingsFeatureRows(role)).toEqual(rows);
  });

  it.each([
    ['admin', ['customers', 'enrollmentReview', 'items', 'users', 'standardRate', 'documentNumbering', 'charging', 'gstDetails', 'accountantExport', 'rackPresets', 'connectionHistory']],
    ['supervisor', ['customers', 'items', 'users', 'standardRate', 'rackPresets']],
    ['staff', []],
    ['customer', []],
  ])('%s at a facility without sensors sees %j', (role, rows) => {
    expect(settingsFeatureRows(role, { printing: true, sensors: false, realtime: true, customerDocuments: true, payments: false, sync: false, registerPhoto: false })).toEqual(rows);
  });

  it('a facility with sensors keeps the Sensors row of the role', () => {
    const on = { printing: false, sensors: true, realtime: false, customerDocuments: false, payments: false, sync: false, registerPhoto: false };
    expect(settingsFeatureRows('staff', on)).toEqual(['sensors']);
    expect(settingsFeatureRows('customer', on)).toEqual([]);
  });
});

describe('user management actions', () => {
  const ALL = ['customer', 'staff', 'supervisor', 'admin'];
  const NOT_ADMIN = ['customer', 'staff', 'supervisor'];
  it.each([
    // caller role, target role, same person, role and status, assignments, roles on offer
    ['admin', 'customer', false, true, true, ALL],
    ['admin', 'staff', false, true, true, ALL],
    ['admin', 'supervisor', false, true, true, ALL],
    ['admin', 'admin', false, true, true, ALL],
    // Nobody changes the own role or status; an administrator may assign customers to itself.
    ['admin', 'admin', true, false, true, []],
    ['supervisor', 'customer', false, true, true, NOT_ADMIN],
    ['supervisor', 'staff', false, true, true, NOT_ADMIN],
    ['supervisor', 'supervisor', false, true, true, NOT_ADMIN],
    // The server refuses a supervisor on an administrator and on the own profile.
    ['supervisor', 'admin', false, false, false, []],
    ['supervisor', 'supervisor', true, false, false, []],
    ['staff', 'customer', false, false, false, []],
    ['customer', 'customer', false, false, false, []],
    [null, 'customer', false, false, false, []],
  ])(
    '%s on a %s (self: %s): role and status %s, assignments %s, roles %j',
    (callerRole, targetRole, self, canEdit, canChangeAssignments, roles) => {
      // The same for a target known to be active and for one whose status is not known yet.
      for (const active of [true, undefined]) {
        const actions = userManagementActions(
          { id: 'caller', role: callerRole },
          { id: self ? 'caller' : 'target', role: targetRole, active }
        );
        // Assignments belong to the Customer role only (migration 113).
        expect(actions).toEqual({
          canEdit,
          canChangeAssignments: canChangeAssignments && targetRole === 'customer',
          assignableRoles: roles,
          needsAdministrator: false,
          assignmentsApply: targetRole === 'customer',
          assignmentsNeedActivation: false,
        });
      }
    }
  );

  // Backend migration 47: giving access back is an administrator's decision. A profile that
  // is not active is one whose access is not approved (deactivated, rejected or pending), and
  // the server refuses a supervisor everything on it (ENROLLMENT_NOT_APPROVED).
  describe('a user who is not active', () => {
    const NOTHING = { canEdit: false, canChangeAssignments: false, assignableRoles: [] };

    it.each(['customer', 'staff', 'supervisor'])('a supervisor is offered nothing on an inactive %s, and is told to ask an administrator', (targetRole) => {
      expect(userManagementActions({ id: 'caller', role: 'supervisor' }, { id: 'target', role: targetRole, active: false }))
        .toMatchObject({ ...NOTHING, needsAdministrator: true });
    });

    it('a supervisor is offered nothing on an active user whose access is not approved', () => {
      // A pending or rejected request has its own page with no controls (userPageKind), so nothing is offered and nothing is asked of an administrator.
      for (const enrollmentStatus of ['pending', 'rejected']) {
        expect(userManagementActions({ id: 'caller', role: 'supervisor' }, { id: 'target', role: 'customer', active: true, enrollmentStatus }))
          .toMatchObject({ ...NOTHING, needsAdministrator: false });
      }
      expect(userManagementActions({ id: 'caller', role: 'supervisor' }, { id: 'target', role: 'customer', active: true, enrollmentStatus: 'disabled' }))
        .toMatchObject({ ...NOTHING, needsAdministrator: true });
      expect(userManagementActions({ id: 'caller', role: 'supervisor' }, { id: 'target', role: 'customer', active: true, enrollmentStatus: 'approved' }).canEdit)
        .toBe(true);
    });

    it('an inactive administrator is still simply out of a supervisor\'s reach', () => {
      expect(userManagementActions({ id: 'caller', role: 'supervisor' }, { id: 'target', role: 'admin', active: false }))
        .toMatchObject({ ...NOTHING, needsAdministrator: false });
    });

    it.each(['customer', 'staff', 'supervisor', 'admin'])('an administrator can still activate an inactive %s', (targetRole) => {
      expect(userManagementActions({ id: 'caller', role: 'admin' }, { id: 'target', role: targetRole, active: false }))
        .toMatchObject({ canEdit: true, canChangeAssignments: false, assignmentsNeedActivation: targetRole === 'customer', assignableRoles: ALL, needsAdministrator: false });
    });
  });

  it('offers nothing while the caller or the target is unknown', () => {
    expect(userManagementActions({ id: undefined, role: 'admin' }, { id: 'target', role: 'staff' }).canEdit).toBe(false);
    expect(userManagementActions({ id: 'caller', role: 'admin' }, { id: '', role: 'staff' }).canEdit).toBe(false);
  });
});
