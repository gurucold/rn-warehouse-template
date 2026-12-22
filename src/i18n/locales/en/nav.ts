/** English text: nav. English is the source; gu may lack a key (the app then shows the English text) but may not add extra keys; CONTRIBUTING.md, "Texts and languages". */
export const nav = {
  loading: 'Loading',
  // Bottom tabs
  tabs: {
    orders: 'Orders',
    grn: 'GRN',
    dispatch: 'Dispatches',
    invoices: 'Invoices',
    reports: 'Reports',
  },
  // The Orders | Queue switch on the Orders tab
  ordersView: {
    orders: 'Orders',
    queue: 'Queue',
  },
  // The GRN | Find goods switch on the GRN tab
  grnView: {
    grn: 'GRN',
    findGoods: 'Find goods',
  },
  // Stack screen titles
  screens: {
    signIn: 'Sign in',
    enterCode: 'Enter code',
    facilityCode: 'Facility code sign-in',
    waitingForApproval: 'Waiting for approval',
    facility: 'Facility',
    enrollmentReview: 'Access requests',
    editGrn: 'Edit GRN',
    // Central login (docs/CENTRAL_LOGIN.md)
    myFacilities: 'My facilities',
    addFacility: 'Add facility',
    facilityAddress: 'Facility address',
    account: 'Account',
    confirmNumber: 'Facility code',
  },
  // Starting the app against the chosen facility server
  bootstrap: {
    unreachable: "Couldn't reach the facility server. Check your connection and try again.",
    connectFailed: "Couldn't connect to the facility server. Try again, or choose another server.",
    verifyFailed: "Couldn't verify the selected server. Try again, or choose another server.",
  },
  // The Reports tab: the list of reports
  reports: {
    title: 'Reports',
    subtitleStaff: 'View operations and customer reports',
    subtitleCustomer: 'View your inventory reports',
    cardLabel: '{{title}}. {{description}}',
    // The titles are the report screens' own (`reports.titles`).
    descriptions: {
      customerActivity: 'Consolidated view of all customer operations',
      stockSummary: 'Stock by customer',
      itemStockSummary: 'Stock by item, across customers',
      dispatchActivity: 'Recent dispatches and outbound goods',
      grnActivity: 'Recent goods received with invoice status',
      invoiceHistory: 'Billing history with payment status',
      stockAging: 'Analyse how long stock has been stored',
      operationsDashboard: 'Daily KPIs and activity overview',
      customerDues: 'See what each customer owes',
      statement: 'Your goods in store and what you owe',
      temperatureReport: "A sensor's readings for a period, as a PDF",
      accountantPack: "Month's invoices, receipts and stock for your accountant",
      replacedEntries: "Changes that overwrote someone's newer entry",
      holdingList: 'Refused items waiting for a decision',
    },
  },
};
