// Pure helpers for first-open onboarding and adding a customer with an old udhaar balance.

import * as L from './ledger.js';
import { buildSampleState } from './seed.js';
import { itemName, personName, UNIT_LABEL } from './format.js';
import { transliterate, hasDevanagari, tidyName } from './text.js';

export const ONBOARD_KEY = 'bolkhata.onboarded';
// The setup step reached so far, kept while setup is running, so a reload (or Android closing the
// app while a file is picked) carries on from there instead of ending setup.
export const ONBOARD_STEP_KEY = 'bolkhata.onboardStep';
// The last setup screen (the first sale). Screens: start, language, shop, Drive, items, old udhaar, replies, sale.
export const SETUP_LAST = 7;
export const VOICE_STOCK_EXAMPLE = '50 kilo cheeni aayi, 40 rupaye kilo';

// Reference snapshot for matching an untouched sample khata regardless of the day it was seeded.
const SAMPLE_REF = buildSampleState(new Date(2026, 0, 15, 12, 0, 0));

const SKIP_FLAGS = ['demo', 'tour', 'screen'];

// True only while the khata still matches the freshly built sample shop (ignoring dates/timestamps).
export function isUntouchedSample(state) {
  if (!state || !Array.isArray(state.items) || !Array.isArray(state.customers) || !Array.isArray(state.entries)) {
    return false;
  }
  if (state.seq !== SAMPLE_REF.seq) return false;
  if (state.items.length !== SAMPLE_REF.items.length) return false;
  if (state.customers.length !== SAMPLE_REF.customers.length) return false;
  if (state.entries.length !== SAMPLE_REF.entries.length) return false;

  for (let i = 0; i < SAMPLE_REF.items.length; i += 1) {
    const a = state.items[i];
    const b = SAMPLE_REF.items[i];
    if (a.id !== b.id || a.key !== b.key || a.price !== b.price || a.unit !== b.unit || a.reorderAt !== b.reorderAt) {
      return false;
    }
  }
  for (let i = 0; i < SAMPLE_REF.customers.length; i += 1) {
    const a = state.customers[i];
    const b = SAMPLE_REF.customers[i];
    if (a.id !== b.id || a.name !== b.name || a.area !== b.area || (a.phone || '') !== (b.phone || '')) {
      return false;
    }
  }
  for (let i = 0; i < SAMPLE_REF.entries.length; i += 1) {
    const a = state.entries[i];
    const b = SAMPLE_REF.entries[i];
    if (a.id !== b.id || a.type !== b.type || (a.heard || '') !== (b.heard || '')) {
      return false;
    }
  }
  return true;
}

// Show onboarding only when bolkhata.onboarded is missing, no skip URL flag is set,
// and the khata is still the untouched sample shop.
export function shouldOnboard(state, saved, search = '') {
  const flag = saved && typeof saved === 'object' ? saved.onboarded : saved;
  const query = saved && typeof saved === 'object' && saved.search != null ? saved.search : search;
  if (flag === true || flag === '1' || flag === 'true') return false;
  if (hasSkipFlag(query)) return false;
  return isUntouchedSample(state);
}

// ?demo, ?tour and ?screen never show setup.
export function hasSkipFlag(search = '') {
  if (!search) return false;
  const params = new URLSearchParams(search);
  return SKIP_FLAGS.some((k) => params.has(k));
}

// The saved progress of a setup that was not finished, or null. `raw` is the stored JSON text.
export function readSetupProgress(raw) {
  try {
    const p = JSON.parse(raw || 'null');
    if (!p || !Number.isInteger(p.step) || p.step < 0 || p.step > SETUP_LAST) return null;
    return { step: p.step, firstCustomerId: typeof p.firstCustomerId === 'string' ? p.firstCustomerId : null };
  } catch {
    return null;
  }
}

// Add a customer and, when an old udhaar balance in rupees (> 0) is supplied, record an
// opening_balance entry (without `added: true`, so it updates the balance at once without
// counting old bahi debt as today's new udhaar). If the name already exists, returns it untouched.
export function addCustomerWithOpening(state, { name: rawName, area: rawArea = '', phone: rawPhone = '', oldUdhaar = null }, { now = new Date() } = {}) {
  const raw = String(rawName || '').trim().replace(/\s+/g, ' ');
  if (!raw) return null;
  const local = hasDevanagari(raw) ? raw : '';
  const name = tidyName(local ? transliterate(raw) : raw);
  const same = state.customers.find((c) => c.name.toLowerCase() === name.toLowerCase() || (local && c.nameLocal === local));
  if (same) return { state, id: same.id, existing: true };

  const areaRaw = String(rawArea || '').trim().replace(/\s+/g, ' ');
  const areaLocal = hasDevanagari(areaRaw) ? areaRaw : '';
  const area = areaLocal ? tidyName(transliterate(areaRaw)) : areaRaw;
  const phone = String(rawPhone || '').replace(/\D/g, '').slice(-10);

  let res = L.addCustomer(state, { name, nameLocal: local, area, areaLocal, phone });
  let next = res.state;
  const rupees = oldUdhaar == null || oldUdhaar === '' ? 0 : Number(oldUdhaar);
  const paise = Number.isFinite(rupees) ? Math.round(rupees * 100) : 0;
  if (paise > 0) {
    next = L.record(next, { type: 'opening_balance', customerId: res.id, amount: paise }, { now, heard: '' }).state;
  }
  return { state: next, id: res.id, existing: false, openingPaise: paise > 0 ? paise : 0 };
}

// Example sentence for the last onboarding screen, built from the first customer added and an item.
export function firstSaleExample(state, lang = 'hi', firstCustomerId = null) {
  const customer = (firstCustomerId && L.findCustomer(state, firstCustomerId)) || state?.customers?.[0] || null;
  const who = customer ? personName(customer, lang) : (lang === 'en' ? 'Sunita' : 'सुनीता');
  const item = state?.items?.find((i) => i.key === 'cheeni') || state?.items?.[0] || null;
  const unit = item?.unit || 'kg';
  const count = unit === 'g' || unit === 'ml' ? 500 : (unit === 'litre' || unit === 'dozen' ? 1 : 2);
  const baseUnit = UNIT_LABEL[unit]?.[lang] || unit;
  const plural = { packet: 'packets', litre: 'litres', pc: 'pcs' };
  const unitWord = lang === 'en' && count !== 1 && plural[baseUnit] ? plural[baseUnit] : baseUnit;
  const label = item ? itemName(item, lang) : (lang === 'mr' ? 'साखर' : lang === 'en' ? 'sugar' : 'चीनी');
  if (lang === 'mr') return `${hasDevanagari(who) ? `${who}ने` : `${who} ne`} ${count} ${unitWord} ${label} घेतले, उधारी`;
  if (lang === 'en') return `${who} took ${count} ${unitWord} ${label} on udhaar`;
  return `${who} ने ${count} ${unitWord} ${label} लिया, उधार`;
}
