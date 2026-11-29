/** Gujarati text: nav. Follows docs/GUJARATI_GLOSSARY.md. */
import type { nav as source } from '../en/nav';
import type { Translation } from '@/i18n/types';

export const nav: Translation<typeof source> = {
  loading: 'લોડ થઈ રહ્યું છે',
  // The five tab labels are the owner's choice (glossary, "Bottom tabs").
  tabs: {
    orders: 'ઑર્ડર',
    grn: 'આવક',
    dispatch: 'જાવક',
    invoices: 'બિલ',
    reports: 'અહેવાલ',
  },
  ordersView: {
    orders: 'ઑર્ડર',
    queue: 'કતાર',
  },
  grnView: {
    grn: 'આવક',
    findGoods: 'માલ શોધો',
  },
  screens: {
    signIn: 'લૉગિન કરો',
    enterCode: 'OTP લખો',
    facilityCode: 'કોલ્ડ સ્ટોરેજના કોડથી લૉગિન',
    waitingForApproval: 'મંજૂરીની રાહ જોવાય છે',
    facility: 'કોલ્ડ સ્ટોરેજ',
    enrollmentReview: 'મંજૂરીની અરજીઓ',
    editGrn: 'આવક પાવતીમાં ફેરફાર કરો',
    // Central login (docs/CENTRAL_LOGIN.md)
    myFacilities: 'મારાં કોલ્ડ સ્ટોરેજ',
    addFacility: 'કોલ્ડ સ્ટોરેજ ઉમેરો',
    facilityAddress: 'કોલ્ડ સ્ટોરેજનું સરનામું',
    account: 'એકાઉન્ટ',
    confirmNumber: 'કોલ્ડ સ્ટોરેજનો OTP',
  },
  bootstrap: {
    unreachable: 'કોલ્ડ સ્ટોરેજના સર્વર સુધી પહોંચી શકાયું નથી. તમારું કનેક્શન તપાસો અને ફરી પ્રયાસ કરો.',
    connectFailed: 'કોલ્ડ સ્ટોરેજના સર્વર સાથે જોડાઈ શકાયું નથી. ફરી પ્રયાસ કરો, અથવા બીજું સર્વર પસંદ કરો.',
    verifyFailed: 'પસંદ કરેલા સર્વરની ચકાસણી થઈ શકી નથી. ફરી પ્રયાસ કરો, અથવા બીજું સર્વર પસંદ કરો.',
  },
  reports: {
    title: 'અહેવાલ',
    subtitleStaff: 'કામગીરી અને વેપારીના અહેવાલ જુઓ',
    subtitleCustomer: 'તમારા સ્ટોકના અહેવાલ જુઓ',
    cardLabel: '{{title}}. {{description}}',
    descriptions: {
      customerActivity: 'વેપારીની બધી કામગીરી એક જગ્યાએ જુઓ',
      stockSummary: 'વેપારી મુજબ સ્ટોક',
      itemStockSummary: 'આઇટમ મુજબ સ્ટોક, બધા વેપારીનો મળીને',
      dispatchActivity: 'તાજેતરની જાવક અને બહાર ગયેલો માલ',
      grnActivity: 'તાજેતરમાં આવેલો માલ અને તેના ઇન્વૉઇસની સ્થિતિ',
      invoiceHistory: 'બિલિંગનો ઇતિહાસ અને ચુકવણીની સ્થિતિ',
      stockAging: 'માલ કેટલા સમયથી રાખેલો છે તે જુઓ',
      operationsDashboard: 'રોજના આંકડા અને કામગીરીની ઝલક',
      customerDues: 'દરેક વેપારી પાસે કેટલું લેવાનું છે તે જુઓ',
      statement: 'સ્ટોરમાં તમારો માલ અને તમારી બાકી રકમ',
      temperatureReport: 'પસંદ કરેલા સમયગાળાની સેન્સર નોંધ, PDF તરીકે',
      accountantPack: 'મહિનાના ઇન્વૉઇસ, આવક અને સ્ટોક, તમારા હિસાબનીશ માટે',
      replacedEntries: 'કોઈની નવી એન્ટ્રી પર લખાયેલા ફેરફાર',
      holdingList: 'નિર્ણય બાકી હોય તેવી રોકેલી એન્ટ્રી',
    },
  },
};
