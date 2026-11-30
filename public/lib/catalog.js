// Common kirana items the sample shop does not carry, in Hindi, Marathi and English.
// When a shopkeeper adds a new item by any one of its names ("wheat", "gehu", "गहू"),
// it gets all of them, so later it is understood however it is said.
// Pure data and one lookup: no browser code, tested in Node.
//
// Left out on purpose: spellings that clash with words the app already uses, such as
// Marathi "आले" (ginger), which is also "arrived".

import { tokenize } from './text.js';
import { SAMPLE_ITEMS } from './seed.js';

const item = (key, hi, mr, en, unit, aliases = []) => ({ key, names: { hi, mr, en, roman: key.replace(/_/g, ' ') }, unit, aliases });

export const COMMON_ITEMS = [
  item('gehu', 'गेहूँ', 'गहू', 'Wheat', 'kg', ['gehu', 'gehun', 'gehoon', 'gahu', 'wheat', 'गेहूं', 'gavha', 'गव्हाचा', 'गव्हाची', 'गव्हाचे', 'गव्हाला']),
  item('jowar', 'ज्वार', 'ज्वारी', 'Jowar', 'kg', ['jowar', 'jwar', 'jwari', 'sorghum']),
  item('bajra', 'बाजरा', 'बाजरी', 'Bajra', 'kg', ['bajra', 'bajri', 'millet']),
  item('maida', 'मैदा', 'मैदा', 'Maida', 'kg', ['maida', 'refined flour']),
  item('rava', 'सूजी', 'रवा', 'Rava', 'kg', ['rava', 'rawa', 'suji', 'sooji', 'semolina']),
  item('sabudana', 'साबूदाना', 'साबुदाणा', 'Sabudana', 'kg', ['sabudana', 'sago']),
  item('moong_dal', 'मूंग दाल', 'मूग डाळ', 'Moong dal', 'kg', ['moong dal', 'mung dal', 'moong', 'mug dal']),
  item('chana_dal', 'चना दाल', 'चणा डाळ', 'Chana dal', 'kg', ['chana dal', 'chana', 'chane', 'harbhara dal']),
  item('urad_dal', 'उड़द दाल', 'उडीद डाळ', 'Urad dal', 'kg', ['urad dal', 'urad', 'udid dal', 'udid']),
  item('masoor_dal', 'मसूर दाल', 'मसूर डाळ', 'Masoor dal', 'kg', ['masoor dal', 'masoor', 'masur']),
  item('rajma', 'राजमा', 'राजमा', 'Rajma', 'kg', ['rajma', 'kidney beans']),
  item('moongphali', 'मूंगफली', 'शेंगदाणे', 'Peanuts', 'kg', ['moongphali', 'mungfali', 'shengdana', 'shengdane', 'peanut', 'peanuts']),
  item('ghee', 'घी', 'तूप', 'Ghee', 'kg', ['ghee', 'ghi', 'tup', 'toop']),
  item('makkhan', 'मक्खन', 'लोणी', 'Butter', 'packet', ['makkhan', 'butter', 'loni']),
  item('paneer', 'पनीर', 'पनीर', 'Paneer', 'kg', ['paneer', 'panir', 'cottage cheese']),
  item('dahi', 'दही', 'दही', 'Curd', 'packet', ['dahi', 'curd', 'yogurt']),
  item('gud', 'गुड़', 'गूळ', 'Jaggery', 'kg', ['gud', 'gur', 'gul', 'jaggery']),
  item('coffee', 'कॉफ़ी', 'कॉफी', 'Coffee', 'packet', ['coffee', 'kafi']),
  item('haldi', 'हल्दी', 'हळद', 'Turmeric', 'kg', ['haldi', 'halad', 'turmeric']),
  item('mirchi', 'मिर्च पाउडर', 'तिखट', 'Chilli powder', 'kg', ['mirchi', 'mirch', 'lal mirch', 'tikhat', 'chilli powder', 'chili powder']),
  item('dhaniya', 'धनिया पाउडर', 'धणे पूड', 'Coriander powder', 'kg', ['dhaniya', 'dhania', 'dhane', 'coriander']),
  item('jeera', 'जीरा', 'जिरे', 'Cumin', 'kg', ['jeera', 'jira', 'jire', 'cumin']),
  item('rai', 'राई', 'मोहरी', 'Mustard seeds', 'kg', ['rai', 'mohri', 'mustard seeds', 'mustard']),
  item('pyaz', 'प्याज़', 'कांदा', 'Onion', 'kg', ['pyaz', 'pyaaz', 'kanda', 'onion', 'onions']),
  item('aloo', 'आलू', 'बटाटा', 'Potato', 'kg', ['aloo', 'alu', 'batata', 'potato', 'potatoes']),
  item('tamatar', 'टमाटर', 'टोमॅटो', 'Tomato', 'kg', ['tamatar', 'tomato', 'tomatoes']),
  item('lahsun', 'लहसुन', 'लसूण', 'Garlic', 'kg', ['lahsun', 'lehsun', 'lasun', 'garlic']),
  item('adrak', 'अदरक', 'आलं', 'Ginger', 'kg', ['adrak', 'ginger']),
  item('detergent', 'कपड़े धोने का पाउडर', 'कपडे धुण्याची पावडर', 'Detergent', 'packet', ['detergent', 'washing powder', 'surf', 'nirma']),
  item('toothpaste', 'टूथपेस्ट', 'टूथपेस्ट', 'Toothpaste', 'piece', ['toothpaste', 'colgate', 'paste']),
  item('machis', 'माचिस', 'काडेपेटी', 'Matchbox', 'piece', ['machis', 'matchbox', 'kadepeti', 'matches']),
  item('mombatti', 'मोमबत्ती', 'मेणबत्ती', 'Candle', 'piece', ['mombatti', 'menbatti', 'candle', 'candles']),
];

// Everything BolKhata knows by name: the common items above and the sample shop's items.
// A khata started empty still gets every name of "चीनी" (साखर, sugar, cheeni) when it is added.
export const KNOWN_ITEMS = [
  ...COMMON_ITEMS,
  ...SAMPLE_ITEMS.map((it) => ({ key: it.key, names: it.names, unit: it.unit, aliases: it.aliases || [] })),
];

const keyOf = (text) => tokenize(text).map((t) => t.key).join(' ');

// The common item a typed or spoken name refers to, by any of its names, or null.
export function findCommonItem(name) {
  const want = keyOf(name);
  if (!want) return null;
  return KNOWN_ITEMS.find((it) => [it.names.hi, it.names.mr, it.names.en, it.names.roman, ...it.aliases].some((w) => keyOf(w) === want)) || null;
}
