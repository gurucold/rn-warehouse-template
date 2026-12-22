import fs from 'fs';
import path from 'path';
import { decideRoute, isPublicRoute, PUBLIC_ROUTES } from '../routeAccess';
import { resetFacilityRelease, setFacilityRelease } from '@/config/backendFeatures';

const mockServer = { origin: 'https://warehouse.example.test', instanceId: 'instance-0001', displayName: 'One', companyName: 'Example' };
jest.mock('@/config/operatorServer', () => ({ getActiveOperatorServer: () => mockServer }));

const signedOut = { isSignedIn: false };
const as = (role: string) => ({ isSignedIn: true, role });

afterEach(() => resetFacilityRelease());

describe('staff where the server lets them add a customer (WH-643)', () => {
  beforeEach(() => setFacilityRelease(mockServer, { schemaHead: '00000000000280_staff_add_customer.sql' }));

  it('opens Add customer', () => {
    expect(decideRoute('customer-form', as('staff'))).toBe('allow');
  });

  it.each(['customers', 'customer/[id]', 'customer-edit/[id]', 'items', 'item/[id]', 'item-form', 'item-edit/[id]'])(
    'still sends %s home',
    (route) => {
      expect(decideRoute(route, as('staff'))).toBe('home');
    }
  );

  it('does not open Add customer to a customer account', () => {
    expect(decideRoute('customer-form', as('customer'))).toBe('home');
  });
});

/** The first path part of every route file under app/ (layouts are not routes). */
function topLevelRoutes(): string[] {
  const appDir = path.resolve(__dirname, '../../../app');
  return fs
    .readdirSync(appDir, { withFileTypes: true })
    .filter((entry) => entry.name !== '__tests__' && entry.name !== '_layout.tsx')
    .map((entry) => entry.name.replace(/\.tsx$/, ''));
}

describe('signed out', () => {
  it('every route under app/ except the listed public ones goes to sign-in', () => {
    const routes = topLevelRoutes();
    // The list is read from the folder, so a new route is covered without touching this test.
    expect(routes.length).toBeGreaterThan(30);
    const allowed = routes.filter((route) => decideRoute(route, signedOut) === 'allow').sort();
    expect(allowed).toEqual([...PUBLIC_ROUTES].sort());
    const refused = routes.filter((route) => !PUBLIC_ROUTES.includes(route));
    expect(refused.map((route) => decideRoute(route, signedOut))).toEqual(refused.map(() => 'login'));
  });

  it.each([
    [['reports', 'stock-summary']],
    [['customers']],
    [['users']],
    [['user-edit', 'user-1']],
    [['item-price-history']],
    [['standard-rate']],
    [['document-numbering']],
    [['sensors']],
    [['list-filters']],
    [['settings']],
    // Help names the facility and its server: signed-in only.
    [['help']],
    [['grn-details', 'grn-1']],
    [['(tabs)']],
    [['(tabs)', 'reports']],
    [[]],
    [['+not-found']],
  ])('%j goes to sign-in', (segments) => {
    expect(decideRoute(segments, signedOut)).toBe('login');
  });

  it.each(['login', 'otp', 'operator-server', 'pending-enrollment', 'terms-of-service', 'privacy-policy'])(
    '%s stays open',
    (route) => {
      expect(isPublicRoute(route)).toBe(true);
      expect(decideRoute(route, signedOut)).toBe('allow');
    }
  );

  it('Help needs a facility session with central login too', () => {
    expect(isPublicRoute('help')).toBe(false);
    expect(decideRoute(['help'], { isSignedIn: false, central: { signedIn: false, facilitySms: false } })).toBe('centralLogin');
    expect(decideRoute(['help'], { isSignedIn: false, central: { signedIn: true, facilitySms: false } })).toBe('facilities');
    expect(decideRoute(['help'], { isSignedIn: true, role: 'customer', central: { signedIn: true, facilitySms: false } })).toBe('allow');
  });

  it('a route that only begins like a public one is not public', () => {
    expect(isPublicRoute('login-help')).toBe(false);
    expect(isPublicRoute(['otp2'])).toBe(false);
    expect(isPublicRoute('constructor')).toBe(false);
  });
});

describe('signed in', () => {
  it('the sign-in screen sends a signed-in person home; the code step does not', () => {
    expect(decideRoute(['login'], as('staff'))).toBe('home');
    // The code step sets the profile and then navigates itself.
    expect(decideRoute(['otp'], as('staff'))).toBe('allow');
    // Opened from Settings while signed in.
    expect(decideRoute(['operator-server'], as('admin'))).toBe('allow');
    expect(decideRoute(['terms-of-service'], as('customer'))).toBe('allow');
  });

  it.each([
    // route, admin, supervisor, staff, customer
    ['(tabs)', 'allow', 'allow', 'allow', 'allow'],
    ['settings', 'allow', 'allow', 'allow', 'allow'],
    ['profile', 'allow', 'allow', 'allow', 'allow'],
    ['help', 'allow', 'allow', 'allow', 'allow'],
    ['reports/stock-summary', 'allow', 'allow', 'allow', 'allow'],
    ['reports/stock-aging', 'allow', 'allow', 'allow', 'allow'],
    ['reports/item-stock-summary', 'allow', 'allow', 'allow', 'allow'],
    ['reports/operations-dashboard', 'allow', 'allow', 'home', 'home'],
    // Item pricing is for administrators and supervisors (owner, 2026-10-16).
    ['item-rates', 'allow', 'allow', 'home', 'home'],
    ['item-rates/[itemId]', 'allow', 'allow', 'home', 'home'],
    ['item-rates/[itemId]/customer/[customerId]', 'allow', 'allow', 'home', 'home'],
    ['item-rates/[itemId]/customers', 'allow', 'allow', 'home', 'home'],
    ['item-rates/[itemId]/grns', 'allow', 'allow', 'home', 'home'],
    ['item-rates/stop', 'allow', 'allow', 'home', 'home'],
    ['item-price-history', 'allow', 'allow', 'home', 'home'],
    ['standard-rate', 'allow', 'allow', 'home', 'home'],
    // How document numbers are written: administrators only (set_document_numbering, migration 127).
    ['document-numbering', 'allow', 'home', 'home', 'home'],
    ['sensors', 'allow', 'allow', 'allow', 'home'],
    ['sensor-detail/[id]', 'allow', 'allow', 'allow', 'home'],
    // Editing a sensor is for administrators only.
    ['sensor-edit/[id]', 'allow', 'home', 'home', 'home'],
    ['users', 'allow', 'allow', 'home', 'home'],
    ['user-edit/[id]', 'allow', 'allow', 'home', 'home'],
    ['enrollment-review', 'allow', 'home', 'home', 'home'],
    ['customers', 'allow', 'allow', 'home', 'home'],
    ['customer/[id]', 'allow', 'allow', 'home', 'home'],
    ['customer-form', 'allow', 'allow', 'home', 'home'],
    ['customer-edit/[id]', 'allow', 'allow', 'home', 'home'],
    ['items', 'allow', 'allow', 'home', 'home'],
    ['item-form', 'allow', 'allow', 'home', 'home'],
    ['item-edit/[id]', 'allow', 'allow', 'home', 'home'],
    // A number clash of the Holding list (WH-693): for the roles the list is for.
    ['number-clash/[id]', 'allow', 'allow', 'home', 'home'],
    // The own-profile edit is for every role.
    ['user/edit/[userId]', 'allow', 'allow', 'allow', 'allow'],
  ])('%s: admin %s, supervisor %s, staff %s, customer %s', (route, admin, supervisor, staff, customer) => {
    expect(['admin', 'supervisor', 'staff', 'customer'].map((role) => decideRoute(route, as(role)))).toEqual([
      admin,
      supervisor,
      staff,
      customer,
    ]);
  });

  it('a session without a profile is not judged by role', () => {
    expect(decideRoute('users', { isSignedIn: true, role: undefined })).toBe('allow');
  });
});

describe('by facility capability', () => {
  const ON = { printing: false, sensors: true, realtime: true, customerDocuments: false, payments: false, sync: false, registerPhoto: false };
  const OFF = { ...ON, sensors: false };
  const withCapabilities = (role: string, capabilities: typeof ON) => ({ isSignedIn: true, role, capabilities });

  it.each([['sensors'], ['sensor-detail/[id]'], [['sensor-detail', 'device-1']]])(
    '%j: home for every role when the facility has no sensors, the role decides when it has',
    (route) => {
      const roles = ['admin', 'supervisor', 'staff', 'customer'];
      expect(roles.map((role) => decideRoute(route, withCapabilities(role, OFF)))).toEqual(['home', 'home', 'home', 'home']);
      expect(roles.map((role) => decideRoute(route, withCapabilities(role, ON)))).toEqual(['allow', 'allow', 'allow', 'home']);
    }
  );

  it('the sensor edit route needs the capability too, and an administrator', () => {
    const roles = ['admin', 'supervisor', 'staff', 'customer'];
    expect(roles.map((role) => decideRoute('sensor-edit/[id]', withCapabilities(role, OFF)))).toEqual(['home', 'home', 'home', 'home']);
    expect(roles.map((role) => decideRoute(['sensor-edit', 'device-1'], withCapabilities(role, ON)))).toEqual(['allow', 'home', 'home', 'home']);
  });

  it('a capability gates only its own routes', () => {
    expect(decideRoute('item-rates', withCapabilities('supervisor', OFF))).toBe('allow');
    expect(decideRoute('users', withCapabilities('admin', OFF))).toBe('allow');
    expect(decideRoute('settings', withCapabilities('staff', OFF))).toBe('allow');
  });
});
