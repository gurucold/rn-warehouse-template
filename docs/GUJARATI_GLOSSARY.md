# Gujarati glossary

The words the app uses in Gujarati. Every Gujarati text in `src/i18n/locales/gu` follows
this list, so one thing has one name on every screen. Change a word here first, then in the
text files.

- **Owner's choice** rows were decided by the owner on 2026-10-10.
- **Checked** rows were confirmed against real Gujarati usage on the web (Android and Chrome
  Gujarati text, the Gujarati GST guide and e-invoice portal, Gujarati news on cold storages
  and market yards). The evidence and its limits are in the project notes
  (`gujarati-glossary-web-check.md`).
- **Draft** rows are neither; they need a second look from someone in the trade.

Treatment: **translate** = a Gujarati word; **Gujarati letters** = the English word written
in Gujarati script; **English** = left in English letters.

## Rules

1. **Typed data is never translated**: customer, item and package names, notes.
2. **Digits**: in Gujarati mode counts, weights, amounts, dates and times use ૦-૯.
   Identifiers stay as typed in 0-9: receipt, dispatch and invoice numbers, vehicle, GST,
   PAN, phone numbers, login codes.
3. **A noun does not change after a number**: ૧ નંગ, ૫ નંગ; ૧ આઇટમ, ૩ આઇટમ.
4. **Whole sentences**: "…થી … સુધી" follows its values, so a date or number range uses
   noun labels (શરૂઆતની તારીખ, છેલ્લી તારીખ), never "From:" and "To:" word for word.
5. **Spelling**: ઑ in ઑર્ડર, ઑગસ્ટ, ઑક્ટોબર; પહેલાં with its dot; plural વિગતો, પરિણામો.
6. **Kept in English letters**: GRN (where the code itself is meant), GST, PAN, OTP, kg in
   narrow columns.
   UPI, GSTIN, SAC and SMS are not on this list: they are written in Gujarati script (see Trade words).

## Trade words

| English | Gujarati | Treatment | Basis |
|---|---|---|---|
| Goods received note (GRN) | આવક પાવતી | translate | Owner's choice |
| Receipt of goods, inward | આવક | translate | Checked |
| Register (the paper book of GRNs) | ચોપડો | translate | Draft |
| Page (of the register) | પાનું | translate | Draft |
| Dispatch, outward | જાવક | translate | Owner's choice |
| Invoice | ઇન્વૉઇસ | Gujarati letters | Owner's choice |
| Order | ઑર્ડર | Gujarati letters | Checked |
| Order queue | ઑર્ડરની કતાર | translate | Checked |
| Customer | વેપારી | translate | Owner's choice |
| Sender | મોકલનાર | translate | Checked |
| Supervisor | સુપરવાઇઝર | Gujarati letters | Draft |
| Staff | સ્ટાફ | Gujarati letters | Draft |
| Admin | એડમિન | Gujarati letters | Checked |
| Owner | માલિક | translate | Checked |
| Item (a commodity line) | આઇટમ | Gujarati letters | Owner's choice |
| Goods (not counted) | માલ | translate | Checked |
| Stock | સ્ટોક | Gujarati letters | Owner's choice |
| In stock | સ્ટોકમાં છે | translate | Owner's choice |
| Low stock | ઓછો સ્ટોક | translate | Owner's choice |
| Out of stock | સ્ટોક નથી | translate | Owner's choice |
| Bag, bags (as a count) | નંગ (બોરી only as a kind of packing) | translate | Owner's choice (wording review) |
| Package mark | માર્કો | translate | Owner's choice |
| Packaging | પેકિંગ | Gujarati letters | Draft |
| Chamber | ચેમ્બર | Gujarati letters | Owner's choice |
| Rack | રેક | Gujarati letters | Owner's choice |
| Weight | વજન | translate | Checked |
| kg | કિલો (kg in narrow columns) | translate | Checked |
| each (weight of one package) | દરેક | translate | Draft |
| Weight each | દરેકનું વજન | translate | Draft |
| Kg each (heading of a narrow weight column) | દરેકના kg | translate, kg in English letters | Owner's choice (2026-10-14), shorter than the first choice નંગ દીઠ kg, which wrapped onto two lines; the draft દરેક kg could be read as "per kg" |
| Quantity (a count of bags) | નંગ | translate | Checked |
| Quantity (a general amount) | નંગ | translate | Follows from the owner's "નંગ everywhere"; જથ્થો now means a lot |
| Lot (one GRN line that stock is taken from) | જથ્થો | translate | Owner's choice (wording review) |
| Vehicle number | વાહન નંબર | translate | Checked |
| Driver | ડ્રાઇવર | Gujarati letters | Checked |
| Rent, storage charge | ભાડું | translate | Checked |
| Rate of a charge | દર | translate | Checked |
| Price of goods | ભાવ | translate | Checked |
| Monthly | માસિક | translate | Checked |
| One-time | એક વખત | translate | Checked |
| Labour (loading and unloading) | મજૂરી | translate | Owner's choice |
| Discount | છૂટ | translate | Owner's choice (wording review) |
| Discount reason | છૂટનું કારણ | translate | Owner's choice (wording review) |
| Tax | ટેક્સ | Gujarati letters | Owner's choice |
| GST | GST | English | Checked |
| UPI (payment mode) | યુપીઆઈ | Gujarati letters | Owner's choice (2026-11-11) |
| GSTIN (the 15-character GST number) | જીએસટીઆઈએન | Gujarati letters | Owner's choice (2026-11-11) |
| SAC (service accounting code) | એસએસી | Gujarati letters | Owner's choice (2026-11-11) |
| SMS | એસએમએસ | Gujarati letters | Owner's choice (2026-11-11) |
| Total | કુલ | translate | Checked |
| Net before tax | ટેક્સ પહેલાંની રકમ | translate | Checked |
| Amount | રકમ | translate | Checked |
| Financial year | નાણાકીય વર્ષ | translate | Checked |
| Date | તારીખ | translate | Checked |
| Start date, end date (a range) | શરૂઆતની તારીખ, છેલ્લી તારીખ | translate | Checked |
| Notes, remarks | નોંધ | translate | Checked |
| Print (button) | પ્રિન્ટ કરો | Gujarati letters | Checked |
| Report | અહેવાલ | translate | Owner's choice |
| Stock summary | સ્ટોકનો સારાંશ | translate | Checked |
| Stock aging | માલ કેટલા દિવસથી પડ્યો છે | translate | Owner's choice |
| Facility (one cold storage) | કોલ્ડ સ્ટોરેજ | Gujarati letters | Owner's choice |
| District | જિલ્લો | translate | Draft |
| Standard (rate every new item gets) | પ્રમાણભૂત | translate | Draft |
| Weight band (a range of bag weights with one rate; English "weight band", not "tier", in the rate editor) | વજન મર્યાદા | translate | Draft |
| Warehouse, godown | વખાર | translate | Owner's choice |
| Warehouse network (the LAN fallback to the server) | વખારનું નેટવર્ક | translate | Draft (2026-10-26) |
| Warehouse network key (the secret that signs requests on the warehouse network) | વખારના નેટવર્કની ચાવી | translate | Draft (2026-11-07) |
| Photo | ફોટો | Gujarati letters | Checked |
| Unsent or held item (a record or change saved on the phone, not yet accepted by the server) | એન્ટ્રી | Gujarati letters | Draft (2026-11-25); not વસ્તુ, which reads as a stock item |
| Order status: open | બાકી | translate | Owner's choice |
| Order status: closed | પૂર્ણ | translate | Owner's choice |
| Fully dispatched | પૂરી જાવક થઈ | translate | Owner's choice (wording review) |
| Partly dispatched | થોડી જાવક થઈ | translate | Follows from the row above |
| Dispatched (order status) | જાવક થઈ | translate | Owner's choice (wording review) |
| Similar names | મળતાં આવતાં નામ | translate | Draft |

## Bottom tabs

| English | Gujarati | Basis |
|---|---|---|
| Orders | ઑર્ડર | Owner's choice |
| GRN | આવક | Owner's choice |
| Dispatch | જાવક | Owner's choice |
| Invoices | બિલ (the tab only; ઇન્વૉઇસ everywhere else) | Owner's choice |
| Reports | અહેવાલ | Owner's choice |

## Interface words

| English | Gujarati | Treatment | Basis |
|---|---|---|---|
| Search | શોધો | translate | Checked |
| Filter, Filters | ફિલ્ટર | Gujarati letters | Checked |
| Sort | સૉર્ટ કરો | Gujarati letters | Checked |
| Sort by | આ મુજબ સૉર્ટ કરો | Gujarati letters | Checked |
| Newest first, Oldest first | સૌથી નવા પહેલાં, સૌથી જૂના પહેલાં | translate | Checked |
| Highest number first, Lowest number first | નંબર: ઉતરતા ક્રમમાં, નંબર: ચઢતા ક્રમમાં | translate | Checked |
| Clear all | બધું સાફ કરો | translate | Checked |
| Reset | રીસેટ કરો | Gujarati letters | Checked |
| Apply | લાગુ કરો | translate | Checked |
| Show results | પરિણામો બતાવો | translate | Checked |
| Show N items | N આઇટમ બતાવો | translate | Checked |
| No results | કોઈ પરિણામ મળ્યું નથી | translate | Checked |
| Tap for item details | આઇટમની વિગતો માટે ટૅપ કરો | translate | Checked |
| Hide item details | વિગતો છુપાવો | translate | Checked |
| Save | સાચવો | translate | Checked |
| Cancel | રદ કરો | translate | Checked |
| Delete | ડિલીટ કરો | Gujarati letters | Checked |
| Edit | ફેરફાર કરો | translate | Checked |
| Add | ઉમેરો | translate | Checked |
| Create | બનાવો | translate | Checked |
| Done | થઈ ગયું | translate | Checked |
| Back | પાછળ | translate | Checked |
| Next, Previous | આગળ, પાછલું | translate | Checked |
| Submit | સબમિટ કરો | Gujarati letters | Checked |
| Confirm | કન્ફર્મ કરો | Gujarati letters | Checked |
| Settings | સેટિંગ | Gujarati letters | Checked |
| Profile | પ્રોફાઇલ | Gujarati letters | Checked |
| People and goods (Settings group) | લોકો અને માલ | translate | Draft (WH-431) |
| Facility set-up (Settings group) | કોલ્ડ સ્ટોરેજની ગોઠવણ | translate | Draft (WH-431) |
| Rates and invoices (section) | દર અને ઇન્વૉઇસ | translate | Draft (WH-431) |
| Numbers and forms (section) | નંબર અને ફૉર્મ | Gujarati letters | Draft (WH-431) |
| Legal (section) | કાનૂની | translate | Draft (WH-431) |
| Language | ભાષા | translate | Checked |
| Sign in, Sign out | લૉગિન કરો, લૉગઆઉટ કરો (no word "સેશન" in messages) | Gujarati letters | Owner's choice (wording review); લૉગઆઉટ follows from it |
| Mobile number | મોબાઇલ નંબર | Gujarati letters | Checked |
| Login code | OTP | English | Checked |
| Refresh | રિફ્રેશ કરો | Gujarati letters | Checked |
| Loading… | લોડ થઈ રહ્યું છે… | translate | Checked |
| Try again | ફરી પ્રયાસ કરો | translate | Checked |
| Check now (test whether an address answers) | હમણાં તપાસો | translate | Draft (2026-10-26) |
| Reachable / Not reachable (the answer of a check) | પહોંચી શકાય છે / પહોંચી શકાતું નથી | translate | Draft (2026-10-26) |
| Required | જરૂરી | translate | Checked |
| Today, Yesterday | આજે, ગઈકાલે | translate | Checked |
| Last 7 days | છેલ્લા ૭ દિવસ | translate | Checked |
| This month, Last month | આ મહિને, ગયા મહિને | translate | Checked |
| All | બધા (agrees with its noun) | translate | Checked |
| Active, Inactive | સક્રિય, નિષ્ક્રિય | translate | Checked |
| Pending | બાકી | translate | Checked |
| Dark mode, Light mode | ડાર્ક મોડ, લાઇટ મોડ | Gujarati letters | Checked |
| Draft (a refused GRN kept on the phone) | ડ્રાફ્ટ | Gujarati letters | Draft |
| Sync | સિંક | Gujarati letters | Draft |

## Months and weekdays

From the Unicode locale data that Android uses.

| | Short | Full |
|---|---|---|
| Months | જાન્યુ, ફેબ્રુ, માર્ચ, એપ્રિલ, મે, જૂન, જુલાઈ, ઑગસ્ટ, સપ્ટે, ઑક્ટો, નવે, ડિસે | જાન્યુઆરી, ફેબ્રુઆરી, માર્ચ, એપ્રિલ, મે, જૂન, જુલાઈ, ઑગસ્ટ, સપ્ટેમ્બર, ઑક્ટોબર, નવેમ્બર, ડિસેમ્બર |
| Weekdays (Sunday first) | રવિ, સોમ, મંગળ, બુધ, ગુરુ, શુક્ર, શનિ | રવિવાર, સોમવાર, મંગળવાર, બુધવાર, ગુરુવાર, શુક્રવાર, શનિવાર |
| Time of day | AM, PM | સવારે, બપોરે, સાંજે, રાત્રે where a sentence needs a word |

## State names

The customer's State is shown in Gujarati in Gujarati mode. The saved value is always the English name, which is the backend's list (migration 173), because the server derives the GST state code from it. All rows are **Draft**, to be reviewed with the other drafts before release (WH-149).

| Code | English (saved) | Gujarati (shown) |
|---|---|---|
| 01 | Jammu and Kashmir | જમ્મુ અને કાશ્મીર |
| 02 | Himachal Pradesh | હિમાચલ પ્રદેશ |
| 03 | Punjab | પંજાબ |
| 04 | Chandigarh | ચંડીગઢ |
| 05 | Uttarakhand | ઉત્તરાખંડ |
| 06 | Haryana | હરિયાણા |
| 07 | Delhi | દિલ્હી |
| 08 | Rajasthan | રાજસ્થાન |
| 09 | Uttar Pradesh | ઉત્તર પ્રદેશ |
| 10 | Bihar | બિહાર |
| 11 | Sikkim | સિક્કિમ |
| 12 | Arunachal Pradesh | અરુણાચલ પ્રદેશ |
| 13 | Nagaland | નાગાલેન્ડ |
| 14 | Manipur | મણિપુર |
| 15 | Mizoram | મિઝોરમ |
| 16 | Tripura | ત્રિપુરા |
| 17 | Meghalaya | મેઘાલય |
| 18 | Assam | આસામ |
| 19 | West Bengal | પશ્ચિમ બંગાળ |
| 20 | Jharkhand | ઝારખંડ |
| 21 | Odisha | ઓડિશા |
| 22 | Chhattisgarh | છત્તીસગઢ |
| 23 | Madhya Pradesh | મધ્ય પ્રદેશ |
| 24 | Gujarat | ગુજરાત |
| 26 | Dadra and Nagar Haveli and Daman and Diu | દાદરા અને નગર હવેલી અને દમણ અને દીવ |
| 27 | Maharashtra | મહારાષ્ટ્ર |
| 29 | Karnataka | કર્ણાટક |
| 30 | Goa | ગોવા |
| 31 | Lakshadweep | લક્ષદ્વીપ |
| 32 | Kerala | કેરળ |
| 33 | Tamil Nadu | તમિલનાડુ |
| 34 | Puducherry | પુડુચેરી |
| 35 | Andaman and Nicobar Islands | આંદામાન અને નિકોબાર ટાપુઓ |
| 36 | Telangana | તેલંગાણા |
| 37 | Andhra Pradesh | આંધ્ર પ્રદેશ |
| 38 | Ladakh | લદ્દાખ |
| 97 | Other Territory | અન્ય પ્રદેશ |

## Open points

- સુપરવાઇઝર, સ્ટાફ and પેકિંગ are drafts with no source found.
- દરેક for "each" after the weight of one package (દરેક ૫૦ કિલો) and દરેકનું વજન ("Weight each")
  are drafts (2026-10-14).
- Whether "૧ નંગ" reads naturally with the number one was not seen in a source.
- The web check found Gujarati business text mostly writes amounts in 0-9. The owner chose
  ૦-૯; the receipt-list pilot is where that choice is looked at again on a real screen.

## Wording review with the owner (2026-10-10)

Confirmed by the owner on 2026-10-10 (these five followed from the review answers and were asked separately):
લૉગઆઉટ; નંગ for a general quantity, so જથ્થો means only a lot; થોડી જાવક થઈ and પૂરી જાવક થઈ; મુદત only on invoices,
while a report period stays સમયગાળો.

The owner chose these one by one after seeing the converted app. They override earlier rows where they differ.

| English | Gujarati | Replaces |
|---|---|---|
| Bag as a count, quantity | નંગ | બોરી, જથ્થો |
| User | યુઝર | વપરાશકર્તા |
| Sign in, sign out | લૉગિન, લૉગઆઉટ; no word for "session" in messages | સાઇન ઇન, સાઇન આઉટ, સેશન |
| Access | મંજૂરી | ઍક્સેસ |
| Enrollment (asking to join a facility) | અરજી | નોંધણી |
| Role | હોદ્દો | ભૂમિકા |
| Lot | જથ્થો | લોટ |
| Sensor reading | નોંધ | રીડિંગ |
| Dashboard | ઝલક | ડેશબોર્ડ |
| Duration on an invoice | મુદત (a report period stays સમયગાળો) | સમયગાળો |
| Round off | પૂરા રૂપિયા | રાઉન્ડ ઑફ |
| Default price | મૂળ દર | સામાન્ય દર |
| Discount | છૂટ | ડિસ્કાઉન્ટ |
| Dispatched (status) | જાવક થઈ | માલ ગયો |
| With items (order filter) | આઇટમ સાથે | આઇટમવાળા |
| GRN in a narrow column or chip | આવક, આવક નં. | પાવતી, પાવતી નં. |
| Lien (GRN switch; English label was misspelled "Leon") | બેંક લિયન | લિયોન |

Kept as they were: કામગીરી (activity), પ્રિન્ટ જૉબ, વધારાનો ચાર્જ, સુપરવાઇઝર, સંપર્ક, કેટલોગ, અહીં મળ્યું.
