// Sample shop data, so every screen and every voice example works on first open.
//
// Opening stock is worked out backwards from the history below, so that after
// the sample sales the shop lands exactly on the stock levels listed here.
// Customers start at zero; their balances come only from the sample history.
// Sample customers have no phone numbers on purpose: a demo click on
// "WhatsApp reminder" must never message a real person.

import { emptyState, addItem, addCustomer, record, quoteSale, quotePayment, quoteStockIn, lineAmount, Q } from './ledger.js';

const paise = (rupees) => Math.round(rupees * 100);

// price is rupees per unit; stock and reorderAt are in units.
export const SAMPLE_ITEMS = [
  { key: 'cheeni', names: { hi: 'चीनी', mr: 'साखर', en: 'Sugar', roman: 'cheeni' }, unit: 'kg', price: 45, stock: 40, reorderAt: 10,
    aliases: ['cheeni', 'chini', 'sugar', 'shakkar', 'shakar', 'sakhar', 'sakkar'] },
  { key: 'tel', names: { hi: 'तेल', mr: 'तेल', en: 'Oil (1 L)', roman: 'tel' }, unit: 'packet', price: 250, stock: 12, reorderAt: 4,
    aliases: ['tel', 'tail', 'oil', 'sunflower', 'tel packet'] },
  { key: 'doodh', names: { hi: 'दूध', mr: 'दूध', en: 'Milk', roman: 'doodh' }, unit: 'litre', price: 60, stock: 20, reorderAt: 5,
    aliases: ['doodh', 'dudh', 'dood', 'milk'] },
  { key: 'dal', names: { hi: 'तूर दाल', mr: 'तूर डाळ', en: 'Toor dal', roman: 'toor dal' }, unit: 'kg', price: 140, stock: 15, reorderAt: 5,
    aliases: ['toor dal', 'tur dal', 'arhar dal', 'dal', 'daal', 'toor', 'tur', 'arhar'] },
  { key: 'chai', names: { hi: 'चाय पत्ती', mr: 'चहा पावडर', en: 'Tea', roman: 'chai patti' }, unit: 'kg', price: 400, stock: 6, reorderAt: 2,
    aliases: ['chai patti', 'chaipatti', 'chai ki patti', 'chai', 'chay', 'chaha', 'chaha powder', 'tea', 'tea powder', 'patti'] },
  { key: 'atta', names: { hi: 'आटा', mr: 'कणिक', en: 'Atta', roman: 'atta' }, unit: 'kg', price: 45, stock: 4, reorderAt: 10,
    aliases: ['atta', 'aata', 'gehu atta', 'gehun ka atta', 'kanik', 'peeth', 'flour'] },
  { key: 'namak', names: { hi: 'नमक', mr: 'मीठ', en: 'Salt', roman: 'namak' }, unit: 'packet', price: 25, stock: 3, reorderAt: 5,
    aliases: ['namak', 'nimak', 'salt', 'meeth', 'mith'] },
  { key: 'chawal', names: { hi: 'चावल', mr: 'तांदूळ', en: 'Rice', roman: 'chawal' }, unit: 'kg', price: 60, stock: 30, reorderAt: 10,
    aliases: ['chawal', 'chaval', 'rice', 'tandul', 'tandool'] },
  { key: 'biscuit', names: { hi: 'बिस्किट', mr: 'बिस्किट', en: 'Biscuit', roman: 'biscuit' }, unit: 'packet', price: 10, stock: 50, reorderAt: 15,
    aliases: ['biscuit', 'biskit', 'biskut', 'biscut', 'parle', 'parle g'] },
  { key: 'sabun', names: { hi: 'साबुन', mr: 'साबण', en: 'Soap', roman: 'sabun' }, unit: 'piece', price: 40, stock: 20, reorderAt: 6,
    aliases: ['sabun', 'saboon', 'saban', 'soap'] },
  { key: 'anda', names: { hi: 'अंडा', mr: 'अंडी', en: 'Eggs', roman: 'anda' }, unit: 'piece', price: 7, stock: 60, reorderAt: 24,
    aliases: ['anda', 'ande', 'andi', 'egg', 'eggs'] },
  { key: 'maggi', names: { hi: 'मैगी', mr: 'मॅगी', en: 'Maggi', roman: 'maggi' }, unit: 'packet', price: 14, stock: 40, reorderAt: 10,
    aliases: ['maggi', 'magi', 'maggie', 'noodles'] },
  { key: 'poha', names: { hi: 'पोहा', mr: 'पोहे', en: 'Poha', roman: 'poha' }, unit: 'kg', price: 60, stock: 15, reorderAt: 5,
    aliases: ['poha', 'pohe'] },
  { key: 'besan', names: { hi: 'बेसन', mr: 'बेसन', en: 'Gram flour', roman: 'besan' }, unit: 'kg', price: 100, stock: 10, reorderAt: 3,
    aliases: ['besan', 'besun', 'gram flour'] },
  { key: 'bread', names: { hi: 'ब्रेड', mr: 'ब्रेड', en: 'Bread', roman: 'bread' }, unit: 'packet', price: 45, stock: 8, reorderAt: 5,
    aliases: ['bread', 'bred', 'double roti'] },
];

export const SAMPLE_CUSTOMERS = [
  { key: 'ramesh_gupta', name: 'Ramesh Gupta', nameLocal: 'रमेश गुप्ता', area: 'Shivaji Nagar', areaLocal: 'शिवाजी नगर' },
  { key: 'ramesh_yadav', name: 'Ramesh Yadav', nameLocal: 'रमेश यादव', area: 'Station Road', areaLocal: 'स्टेशन रोड' },
  { key: 'sunil_patil', name: 'Sunil Patil', nameLocal: 'सुनील पाटील', area: 'Ganesh Peth', areaLocal: 'गणेश पेठ' },
  { key: 'sunita_deshmukh', name: 'Sunita Deshmukh', nameLocal: 'सुनीता देशमुख', area: 'Shivaji Nagar', areaLocal: 'शिवाजी नगर' },
  { key: 'suresh_jain', name: 'Suresh Jain', nameLocal: 'सुरेश जैन', area: 'Market Road', areaLocal: 'मार्केट रोड' },
  { key: 'anil_shinde', name: 'Anil Shinde', nameLocal: 'अनिल शिंदे', area: 'Gandhi Chowk', areaLocal: 'गांधी चौक' },
  { key: 'meena_joshi', name: 'Meena Joshi', nameLocal: 'मीना जोशी', area: 'Station Road', areaLocal: 'स्टेशन रोड' },
  { key: 'vikas_pawar', name: 'Vikas Pawar', nameLocal: 'विकास पवार', area: 'Ganesh Peth', areaLocal: 'गणेश पेठ' },
];

// day: 0 is today, -1 yesterday. For today, frac places the entry between
// midnight and the moment the shop is first opened, so it is never in the future.
// paid: rupees, or 'all' for a fully paid sale.
const HISTORY = [
  // Deliveries with their cost (rupees), so purchase price and margin show from the start.
  // expiryDays: days from today, so the sample always has one item close to expiry.
  { day: -9, type: 'stock_in', lines: [['cheeni', 30]], cost: 1170, supplier: 'Sharma Traders', expiryDays: 300, heard: 'Sharma Traders se tees kilo cheeni aayi, 1170 rupaye ki' },
  { day: -9, type: 'stock_in', lines: [['tel', 10]], cost: 2250, supplier: 'Gupta Agency', expiryDays: 20, heard: 'Gupta Agency se das packet tel aaya, 2250 rupaye ka' },
  { day: -9, type: 'stock_in', lines: [['dal', 10]], cost: 1250, supplier: 'Sharma Traders', expiryDays: 150, heard: 'Sharma Traders se das kilo dal aayi, 1250 rupaye ki' },
  { day: -9, type: 'stock_in', lines: [['chawal', 25]], cost: 1250, supplier: 'Patil Rice Mill', expiryDays: 200, heard: 'Patil Rice Mill se pachchis kilo chawal aaya, 1250 rupaye ka' },
  { day: -9, customer: 'suresh_jain', lines: [['chawal', 10], ['tel', 2]], paid: 300,
    heard: 'Suresh ne das kilo chawal aur do tel liye, teen sau diye, baaki udhaar' },
  { day: -8, customer: 'meena_joshi', lines: [['besan', 1], ['sabun', 1]], paid: 50,
    heard: 'Meena ne ek kilo besan aur ek sabun liya, pachas diye' },
  { day: -7, customer: 'sunita_deshmukh', lines: [['dal', 2], ['namak', 1], ['cheeni', 1]], paid: 0,
    heard: 'Sunita ko do kilo dal, ek namak aur ek kilo cheeni, sab udhaar' },
  { day: -6, customer: 'ramesh_yadav', lines: [['atta', 5], ['tel', 1], ['chai', 1]], paid: 375,
    heard: 'Ramesh Yadav ne paanch kilo atta, ek tel aur ek kilo chai patti li, 375 diye' },
  { day: -5, customer: 'ramesh_gupta', lines: [['cheeni', 1], ['chai', 0.5]], paid: 125,
    heard: 'Ramesh Gupta ne ek kilo cheeni aur aadha kilo chai patti li, 125 diye' },
  { day: -4, customer: 'anil_shinde', lines: [['poha', 2], ['biscuit', 1], ['anda', 12]], paid: 0,
    heard: 'Anil ne do kilo poha, ek biscuit aur barah ande liye, udhaar' },
  { day: -3, customer: null, lines: [['maggi', 4], ['biscuit', 3]], paid: 'all', heard: 'char maggi aur teen biscuit, cash' },
  { day: -2, customer: 'vikas_pawar', lines: [['doodh', 2], ['bread', 1]], paid: 'all', heard: 'Vikas ne do litre doodh aur ek bread liya, paise de diye' },
  { day: -1, customer: null, lines: [['atta', 2], ['namak', 1]], paid: 'all', heard: 'do kilo atta aur ek namak, cash' },
  { day: 0, frac: 0.3, customer: null, lines: [['chawal', 2], ['doodh', 1]], paid: 'all', heard: 'do kilo chawal aur ek litre doodh, cash' },
  { day: 0, frac: 0.55, customer: 'vikas_pawar', lines: [['tel', 1], ['cheeni', 1]], paid: 'all', heard: 'Vikas ne ek tel aur ek kilo cheeni li, poore paise diye' },
  { day: 0, frac: 0.75, customer: 'anil_shinde', lines: [['anda', 6], ['bread', 1]], paid: 0, heard: 'Anil ko chhe ande aur ek bread, udhaar' },
  { day: 0, frac: 0.9, type: 'payment', customer: 'meena_joshi', amount: 50, heard: 'Meena ne pachas rupaye diye' },
];

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function timeFor(now, { day, frac }, index) {
  if (day === 0) {
    const start = startOfDay(now).getTime();
    return new Date(start + Math.floor((now.getTime() - start) * frac));
  }
  const d = startOfDay(now);
  d.setDate(d.getDate() + day);
  d.setHours(10, index, 0, 0);
  return d;
}

export function buildSampleState(now = new Date()) {
  let state = emptyState();
  const itemIds = {};
  const customerIds = {};

  for (const it of SAMPLE_ITEMS) {
    const res = addItem(state, { key: it.key, names: it.names, aliases: it.aliases, unit: it.unit, price: paise(it.price), reorderAt: it.reorderAt });
    state = res.state;
    itemIds[it.key] = res.id;
  }
  for (const c of SAMPLE_CUSTOMERS) {
    const res = addCustomer(state, { name: c.name, area: c.area, nameLocal: c.nameLocal, areaLocal: c.areaLocal });
    state = res.state;
    customerIds[c.key] = res.id;
  }

  // Opening stock = target stock + everything the sample history sells - everything it buys.
  const sold = {};
  for (const h of HISTORY) {
    const sign = h.type === 'stock_in' ? -1 : 1;
    for (const [key, qty] of h.lines || []) sold[key] = (sold[key] || 0) + sign * qty;
  }
  const opening = startOfDay(now);
  opening.setDate(opening.getDate() - 10);
  opening.setHours(9, 0, 0, 0);
  for (const it of SAMPLE_ITEMS) {
    const q = Math.round((it.stock + (sold[it.key] || 0)) * Q);
    state = record(state, { type: 'opening_stock', itemId: itemIds[it.key], q }, { now: opening, heard: '' }).state;
  }

  HISTORY.forEach((h, index) => {
    const at = timeFor(now, h, index);
    const customerId = h.customer ? customerIds[h.customer] : null;
    let draft;
    if (h.type === 'payment') {
      draft = quotePayment(state, { customerId, amount: paise(h.amount) });
    } else if (h.type === 'stock_in') {
      draft = quoteStockIn(state, { lines: h.lines.map(([key, qty]) => ({ itemId: itemIds[key], q: Math.round(qty * Q) })), cost: paise(h.cost) });
      const expires = startOfDay(now);
      expires.setDate(expires.getDate() + h.expiryDays);
      const iso = `${expires.getFullYear()}-${String(expires.getMonth() + 1).padStart(2, '0')}-${String(expires.getDate()).padStart(2, '0')}`;
      draft = { ...draft, supplier: h.supplier, expiry: iso };
    } else {
      const lines = h.lines.map(([key, qty]) => ({ itemId: itemIds[key], q: Math.round(qty * Q) }));
      const total = lines.reduce((sum, l) => sum + lineAmount(l.q, state.items.find((i) => i.id === l.itemId).price), 0);
      draft = quoteSale(state, { customerId, lines, paid: h.paid === 'all' ? total : paise(h.paid) });
    }
    state = record(state, draft, { now: at, heard: h.heard }).state;
  });

  return state;
}
