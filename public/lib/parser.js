// BolKhata parser: turns one spoken sentence into a structured request, with no
// API key and no network. It never guesses: anything it cannot pin down is listed
// in `missing`, and the conversation layer asks one short question about it.
//
// Result shape:
//   { intent, lang, customer, lines, paidMode, paid, amount, cost, correction, missing }
//   intent:   sale | payment | stock_in | ask_balance | ask_today | ask_day_summary |
//             ask_low_stock | ask_reorder | ask_top_item | ask_top_debtor | ask_debtors | ask_price | ask_stock |
//             correct_last | remind | set_limit | show_khata | ask_udhaar_age | ask_udhaar_given | not_given |
//             ask_profit | note_given | unknown
//             (ask_top_item, ask_udhaar_given and ask_profit carry period: today | yesterday | week | month;
//              any result may carry tendered: the note handed over, in paise)
//   customer: null | { status: 'matched', id } | { status: 'ambiguous', ids, spoken }
//             | { status: 'new', name }
//   lines:    [{ itemId, spoken, q, amount }]   q in thousandths of the item's unit
//   paidMode: 'amount' | 'all' | 'none' | null  ('none' = everything on udhaar)

import { tokenize, phoneticKey, levenshtein, hasDevanagari, transliterateWord, tidyName } from './text.js';
import { Q } from './ledger.js';
import { KNOWN_ITEMS, findCommonItem } from './catalog.js';

// A shop item that came from the catalog also understands any names added to the catalog
// later (for shops saved before), like Marathi "गव्हाचा" for wheat.
const CATALOG_BY_KEY = new Map(KNOWN_ITEMS.map((c) => [c.key, c]));

// A word list entry may be Devanagari (loanwords as Chrome writes them): it is keyed like speech is.
const wordKey = (w) => phoneticKey(hasDevanagari(w) ? transliterateWord(w) : w);
const keySet = (words) => new Set(words.flatMap((w) => w.split(' ')).map(wordKey));
const keyMap = (groups) => {
  const map = new Map();
  for (const [value, words] of groups) for (const w of words) map.set(wordKey(w), value);
  return map;
};

// ---------- vocabulary (Hindi, Marathi and English, as spoken or as Chrome writes it) ----------

const NUMBERS = keyMap([
  [1, ['ek', 'one']], [2, ['do', 'don', 'two', 'टू']], [3, ['teen', 'tin', 'three']],
  [4, ['char', 'chaar', 'four']], [5, ['paanch', 'panch', 'paach', 'pach', 'five']],
  [6, ['chhe', 'chhah', 'chah', 'chha', 'saha', 'six']], [7, ['saat', 'seven']],
  [8, ['aath', 'eight']], [9, ['nau', 'nine']], [10, ['das', 'dus', 'daha', 'ten']],
  [11, ['gyarah', 'gyara', 'akra', 'eleven']], [12, ['barah', 'bara', 'twelve']],
  [13, ['terah', 'tera', 'thirteen']], [14, ['chaudah', 'chauda', 'fourteen']],
  [15, ['pandrah', 'pandra', 'pandhra', 'fifteen']], [16, ['solah', 'sola', 'sixteen']],
  [17, ['satrah', 'satra', 'seventeen']], [18, ['atharah', 'athara', 'athra', 'eighteen']],
  [19, ['unnis', 'unees', 'ekonis', 'nineteen']], [20, ['bees', 'bis', 'vees', 'twenty']],
  [21, ['ikkis', 'ikkees', 'ekvis']], [22, ['bais', 'baees', 'bavis']], [23, ['teis', 'teyis', 'tevis']],
  [24, ['chaubis', 'chaubees', 'chovis']], [25, ['pachchis', 'pachis', 'pachees', 'panchvis', 'panchvees']],
  [26, ['chhabbis', 'chabbis', 'savvis']], [27, ['sattais', 'sattaees', 'sattavis']], [28, ['atthais', 'athaees', 'atthavis']],
  [29, ['untis', 'unatis', 'ekonatis']], [30, ['tees', 'tis', 'thirty']],
  [31, ['iktis', 'ikattis', 'ekatis']], [32, ['battis', 'battees']], [33, ['taintis', 'tetis']], [34, ['chautis', 'chautees']],
  [35, ['paintis', 'pastis']], [36, ['chhattis', 'chattis', 'chhattees']], [37, ['saintis', 'sadtis']],
  [38, ['adtis', 'artis', 'adatis']], [39, ['untalis', 'ekonchalis']], [40, ['chalis', 'chaalis', 'chalees', 'chaalees', 'forty']],
  [41, ['iktalis', 'ekchalis']], [42, ['bayalis', 'beyalis', 'betalis']], [43, ['taintalis', 'tretalis']], [44, ['chavalis', 'chauvalis']],
  [45, ['paintalis', 'pantalis', 'pastalis']], [46, ['chhiyalis', 'shehechalis']], [47, ['saintalis', 'sattechalis']],
  [48, ['adtalis', 'artalis', 'athechalis']], [49, ['unchas', 'ekonpannas']],
  [50, ['pachas', 'pachaas', 'pannas', 'pannaas', 'fifty']], [55, ['pachpan', 'panchavan']], [60, ['saath', 'sixty']],
  [65, ['painsath', 'pasath']], [70, ['sattar', 'seventy']], [75, ['pachattar', 'pachhattar', 'panchyahattar']],
  [80, ['assi', 'ainshi', 'eighty']], [85, ['pachasi', 'panchyaenshi']], [90, ['nabbe', 'navvad', 'ninety']],
  [95, ['pachanve', 'panchyannav']], [99, ['ninyanve', 'navvyannav']],
]);
// English says 21-99 as two words: "twenty five".
const EN_TENS = new Set(['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'].map(phoneticKey));
const EN_ONES = keyMap([[1, ['one']], [2, ['two']], [3, ['three']], [4, ['four']], [5, ['five']], [6, ['six']], [7, ['seven']], [8, ['eight']], [9, ['nine']]]);
const MULTIPLIERS = keyMap([[100, ['sau', 'sao', 'shambhar', 'shanbhar', 'hundred']], [1000, ['hazaar', 'hazar', 'hajar', 'thousand']]]);
const FRACTIONS = keyMap([
  [0.5, ['aadha', 'aadhi', 'aadhe', 'ardha', 'ardhi', 'half']], [0.25, ['paav', 'pav', 'pau', 'quarter']],
  [1.5, ['dedh', 'derh']], [2.5, ['dhai', 'dhaai', 'adich', 'adeech', 'adhich', 'adheech', 'adhai']],
]);
const MODIFIERS = keyMap([[0.25, ['sawa', 'sava']], [0.5, ['saade', 'sade', 'saadhe', 'sadhe']], [-0.25, ['paune', 'pavne', 'pavane']]]);
// Marathi says hundreds as one word: पाचशे 500, दीडशे 150. The value is the count of hundreds.
const HUNDREDS = keyMap([
  [1, ['ekshe', 'ekashe']], [1.25, ['savvashe', 'savashe', 'sawashe']], [1.5, ['didshe', 'deedshe']], [2, ['donshe']], [2.5, ['adichshe', 'adeechshe']], [3, ['tinshe', 'teenshe']],
  [4, ['charshe', 'chaarshe']], [5, ['pachshe', 'paachshe']], [6, ['sahashe', 'saheshe']], [7, ['satshe', 'saatshe']],
  [8, ['athshe', 'aathshe']], [9, ['naushe', 'navshe']],
]);
// ... and can join a modifier to it: साडेतीनशे 350, पावणेचारशे 375.
function hundredsOf(key) {
  if (HUNDREDS.has(key)) return HUNDREDS.get(key);
  for (const [prefix, add] of MODIFIERS) {
    const rest = key.slice(prefix.length);
    if (key.startsWith(prefix) && HUNDREDS.has(rest)) return HUNDREDS.get(rest) + add;
  }
  return null;
}

const UNITS = keyMap([
  ['kg', ['kilo', 'kilos', 'kg', 'kgs', 'kilogram', 'kilograms', 'kelo', 'केजी']], ['g', ['g', 'gram', 'grams', 'gm', 'gms', 'graam', 'ग्राम']],
  ['litre', ['litre', 'liter', 'litar', 'leetar', 'ltr', 'litres', 'liters', 'l', 'lt', 'lts', 'ltrs']], ['ml', ['ml', 'mili', 'millilitre']],
  ['packet', ['packet', 'packets', 'paket', 'paiket', 'pocket', 'pakit', 'paakit', 'puda', 'pudi', 'pack']],
  ['piece', ['piece', 'pieces', 'pis', 'pcs', 'nag']], ['dozen', ['dozen', 'darjan', 'dajan', 'dazan']],
]);

const MONEY = keySet(['rupayanchi', 'rupayancha', 'rupayanche', 'rupayanna', 'रुपयांची', 'रुपयांचा', 'रुपयांचे', 'rupaye', 'rupay', 'rupye', 'rupae', 'rupya', 'rupaya', 'rupees', 'rupee', 'rs', 'rupe', 'rupaiya', 'rupaiye', 'rupaye']);
const PAID = keySet(['diye', 'diya', 'die', 'di', 'dile', 'dila', 'dili', 'dilet', 'mile', 'mila', 'mili', 'jama', 'chuka', 'chukaya', 'chukaye', 'chukaye',
  'bhare', 'bhara', 'bharle', 'bharla', 'paid', 'पेड', 'pay', 'gave', 'given', 'chukavle', 'chukvle']);
// English payment words, as Chrome's Hindi recognition writes them in Devanagari (कैश, यूपीआई,
// क्रेडिट), are added by their sound, like the item loanwords below.
const spoken = (devanagari) => tokenize(devanagari).map((t) => t.key);
const UDHAAR = new Set([...keySet(['क्रेडिट', 'उधारीत', 'उधारीवर', 'udhaarit', 'udharit', 'udhariwar', 'udhaarivar', 'udhaar', 'udhar', 'udhaari', 'udhari', 'khata', 'khate', 'khaate', 'credit', 'account', 'baaki', 'baki', 'bakaya']), ...spoken('क्रेडिट')]);
const LATER = keySet(['nantar', 'baad', 'baadmein', 'later']);
const CASH = new Set([...keySet(['cash', 'nagad', 'nakad', 'rokh', 'rokda', 'कैश', 'कॅश']), ...spoken('कैश कॅश')]);
// Paid by phone: "UPI se", "GPay kiya", "PhonePe pe". Paid in full, and never a supplier name.
const UPI = new Set([...keySet(['upi', 'yupi', 'gpay', 'googlepay', 'google', 'phonepe', 'paytm', 'bhim', 'online', 'qr', 'scan', 'scanner',
  'यूपीआई', 'जीपे', 'गूगल', 'फोनपे', 'पेटीएम', 'भीम', 'ऑनलाइन', 'क्यूआर', 'स्कैन']), ...spoken('यूपीआई यूपीआय ऑनलाइन जीपे गूगल फोनपे पेटीएम')]);
// Paid by card: "card se", "कार्ड से". Paid in full; never checked against the bank like UPI.
const CARD = keySet(['card', 'kard', 'कार्ड', 'swipe', 'debit']);
// Payment apps named when money is announced: "Paytm se 120 aaye".
const PAY_APPS = keySet(['paytm', 'phonepe', 'gpay', 'googlepay', 'bhim', 'upi', 'पेटीएम', 'फोनपे', 'जीपे', 'भीम', 'यूपीआई']);
const ALL = keySet(['sab', 'sara', 'saara', 'saare', 'pura', 'poora', 'pure', 'poore', 'purna', 'sagla', 'sagle', 'full', 'all', 'everything', 'whole', 'entire']);
const PAISE = keySet(['paise', 'paisa', 'money', 'paisa']);
const STOCK_IN = keySet(['आए', 'aaya', 'aayi', 'aaye', 'aai', 'aala', 'aali', 'aale', 'maal', 'stock', 'stocks', 'mangaya', 'mangwaya', 'mangvaya', 'arrived',
  'supplier', 'received', 'came', 'added']);
// What an item cost to buy, and the margin: "cheeni kitne mein kharidi thi?", "खरेदी किंमत",
// "cheeni pe kitna munafa hai?", "purchase price of sugar".
const PURCHASE = keySet(['kharid', 'kharida', 'kharidi', 'kharide', 'kharidna', 'kharidne', 'kharedi', 'lagat', 'laagat',
  'purchase', 'purchased', 'munafa', 'munafaa', 'nafa', 'nafaa', 'fayda', 'faayda', 'profit', 'margin', 'ghata', 'tota', 'loss']);
// Who the stock came from: "Sharma Traders se", "शर्मा कडून" (name before), "from Sharma" (after).
const SUPPLIER_BEFORE = keySet(['se', 'kadun', 'kadoon']);
const SUPPLIER_AFTER = keySet(['from']);
const PER = keySet(['per', 'prati', 'har', 'each']);
// Words that come before "se" without being a supplier: "pehle se" (already), "dukaan se".
const NOT_SUPPLIER = keySet(['pehle', 'pahle', 'kab', 'jab', 'tab', 'yahan', 'yaha', 'wahan', 'vahan', 'idhar', 'udhar', 'shuru', 'baad', 'upar',
  'neeche', 'niche', 'ghar', 'dukaan', 'dukan', 'market', 'bazaar', 'bazar', 'kahan', 'kaha', 'kisi', 'kis', 'sabse', 'usse', 'isse', 'mujhse', 'tumse', 'aapse']);
// Expiry questions: "kya expire hone wala hai?", "cheeni ki expiry kab hai?", "एक्सपायरी".
const EXPIRY = new Set([...['expiry', 'expire', 'expires', 'expired', 'expiring', 'expairi', 'ekspayri'].map(phoneticKey), ...tokenize('एक्सपायरी एक्सपायर').map((t) => t.key)]);
// Counting the shelf: "ginti", "मोजणी", "count".
// Words the app recognises but does not record by voice yet: it says so instead of guessing.
// "pichhle hafte", "pichle mahine": last week, not "the last entry".
const TIME_SPAN = keySet(['hafte', 'hafta', 'hafteh', 'mahine', 'mahina', 'din', 'dino', 'saal', 'week', 'month', 'year', 'aathavdyat', 'mahinyat']);
// "kal deta hoon", "udya deto": pays later.
const WHEN_LATER = keySet(['kal', 'udya', 'udyaa', 'parso', 'tomorrow']);
const WILL_PAY = keySet(['deto', 'deta', 'degi', 'dega', 'denge', 'dein', 'deil', 'detil', 'dyayche', 'pay']);
const YESTERDAY = keySet(['kal', 'yesterday', 'kaal']);
const WEEK = keySet(['hafte', 'hafta', 'week', 'aathavda', 'aathavdyat', 'saptah']);
const MONTH = keySet(['mahine', 'mahina', 'mahinyat', 'mahinya', 'month', 'mahinebhar']);
const PROFIT = keySet(['profit', 'munafa', 'munaafa', 'fayda', 'faayda', 'nafa', 'kamai']);
const RETURN = keySet(['wapas', 'vapas', 'waapas', 'vaapas', 'wapis', 'vapis', 'return', 'returned', 'returns', 'lautaya', 'lautai', 'lautaye', 'parat', 'parta', 'रिटर्न']);
const DISCOUNT = keySet(['discount', 'chhoot', 'chhut', 'chut', 'choot', 'concession', 'डिस्काउंट', 'soot', 'suut', 'sut', 'सूट']);
const LESS = keySet(['kam', 'kami', 'कमी', 'less']);
const OUT_OF = keySet(['mein', 'me', 'main', 'se', 'madhun', 'madhe', 'out', 'of']);
const CAME_IN = keySet(['aa', 'aaya', 'aaye', 'aayi', 'aagaya', 'aala', 'aale', 'diye', 'diya', 'mila', 'mile', 'jama', 'paid', 'came', 'dile']);
const INSTEAD = keySet(['instead', 'aivaji', 'ऐवजी', 'badle', 'badley', 'बदले', 'jagah', 'जगह']);
// "20 rupaye chhod diye": a discount only with an amount ("chhodo" alone means "leave it").
const LET_GO = keySet(['chhod', 'chod', 'chhoda', 'choda', 'chhode', 'chode', 'chhodi', 'chodi', 'सोडले', 'sodle', 'sodla']);
const PERCENT = keySet(['percent', 'pct', 'pratishat', 'takke', 'taka', 'टक्के', 'प्रतिशत', 'परसेंट']);
// Money handed back for returned goods: "paise wapas diye", "refund".
const REFUND = keySet(['refund', 'refunded']);
const PARTICLE = keySet(['se', 'pe', 'par', 'mein', 'me', 'ne', 'ka', 'ki', 'ke', 'by', 'via', 'through']);
const PRICE_FOR = keySet(['mein', 'me', 'main', 'madhe', 'mdhe', 'for', 'at', 'में', 'मे', 'मैं']);
// "45 mein" (Hindi/Marathi: the word after the amount) and "for 60" (English: the word before).
const PRICE_AFTER = keySet(['mein', 'me', 'main', 'madhe', 'mdhe', 'में', 'मे', 'मैं']);
const PRICE_BEFORE = keySet(['for', 'at']);
// The whole bill: "total 85", "kul 200", "500 ki bill", "bill was 300".
const TOTAL = keySet(['total', 'kul', 'bill', 'bil']);
const COPULA = keySet(['is', 'was', 'hai', 'tha', 'hua', 'hue', 'zala', 'jhala', 'aahe', 'ahe']);
// English pay words come before the amount ("she gave 50", "paid 200"); Hindi ones after ("50 diye").
const PAY_BEFORE = keySet(['paid', 'pay', 'gave', 'given']);
// "gave me a hundred", "paid him 50", "returned her 20": the person between the verb and the amount.
const OBJECT = keySet(['me', 'us', 'him', 'her', 'them']);
const GIVE = keySet(['give', 'gave', 'given', 'paid', 'pay']);
// "wapas", "returned", or English "back" after a give word ("gave back 10").
const isReturnWord = (tokens, i) => i >= 0 && i < tokens.length && (RETURN.has(tokens[i].key)
  || (/^back$/i.test(tokens[i].raw) && GIVE.has(tokens[i - 1]?.key)));
// "de do", "likh do", "kar do": "do" after a verb means "please", never "two".
const VERB_BEFORE_DO = keySet(['de', 'dede', 'likh', 'kar', 'rakh', 'chadha', 'jod']);
// "55 a kilo", "40 ka ek", "20 per piece": a rate for one unit, not the bill.
const ONE = keySet(['a', 'an', 'ek', 'one']);
// "dedh sau ka saman": goods worth that much, so the whole bill.
const GOODS = keySet(['saman', 'samaan', 'saamaan', 'maal', 'cheez', 'cheezein', 'goods']);
// English "do we have", "do you sell", "do I owe": the helper verb, never "two".
// ("she" is left out: it sounds like Hindi "se".)
const PRONOUN_AFTER_DO = keySet(['we', 'you', 'i', 'they', 'he', 'it']);
// "UPI se 165", "PhonePe pe 200".
const VIA_LINK = keySet(['se', 'pe', 'par', 'ne']);
// Payment truth by voice.
const NOT_CAME = keySet(['आए', 'aaya', 'aaye', 'aayi', 'aala', 'aale', 'aali', 'mila', 'mile', 'came', 'come', 'received', 'arrived']);
const NEG = keySet(['nahi', 'nahin', 'nai', 'nahi', 'nahee', 'nahu', 'nahit', 'not', 'never']);
const STUCK = keySet(['atka', 'atke', 'atki', 'ataka', 'pending', 'unpaid', 'missing', 'stuck', 'adakla', 'adakle']);
const BANK = keySet(['bank', 'baink', 'bnk']);
const CHECK = keySet(['check', 'chek', 'jaanch', 'janch', 'jaancho', 'tapas', 'tapasa', 'verify', 'match', 'milao', 'milan']);
const HELLO = keySet(['hello', 'namaste', 'namaskar', 'helo', 'help', 'madad']);
const CAN_DO = keySet(['sakte', 'sakta', 'sakti', 'shakto', 'features', 'feature']);
const COUNT = keySet(['ginti', 'ginati', 'gine', 'gina', 'gini', 'ginne', 'count', 'counted', 'mojni', 'mojli', 'mojla', 'mojle']);
// Case endings an item can carry (as spelling keys), longest first: साखरेची -> sakhrechi.
const ITEM_ENDINGS = ['echi', 'echa', 'eche', 'ichi', 'icha', 'iche', 'achi', 'acha', 'ache', 'ela', 'ila', 'ala', 'chi', 'cha', 'che'];
// "Add new stock", "naya maal aaya", "stock jodna hai": stock is coming in, but no item named yet.
const ADD_STOCK = keySet(['add', 'added', 'adding', 'jodo', 'jod', 'joda', 'jodna', 'jodiye', 'jodun', 'daalo', 'dalo', 'bharo', 'enter',
  'new', 'naya', 'naye', 'nayi', 'navin', 'nava', 'navi', 'aaya', 'aayi', 'aaye', 'aala', 'aali', 'aale', 'arrived', 'received', 'came']);
const QUESTION = keySet(['kitna', 'kitne', 'kitni', 'kiti', 'kevdha', 'how', 'much', 'kya', 'kay', 'kaay', 'kaunsa', 'kaun', 'konta', 'konte', 'kiska', 'kiske', 'konache', 'kunache', 'which', 'who', 'what']);
const STOCK_WORDS = keySet(['maal', 'stock', 'stocks', 'saman', 'samaan', 'items', 'cheez', 'cheezein', 'inventory']);
// "How much is left / available?" Hindi, Marathi (urla, shillak) and English.
const STOCK_LEFT = keySet(['bacha', 'bachi', 'bache', 'bachaa', 'urla', 'urli', 'urle', 'shillak', 'left', 'remaining', 'available', 'availability']);
const SHOW = keySet(['batao', 'bata', 'bataiye', 'dikhao', 'dikha', 'sanga', 'sang', 'dakhva', 'show', 'list', 'check', 'tell']);
// "Which customers owe money?": words for people, for everyone, and for a list of names.
const PEOPLE = keySet(['grahak', 'grahakon', 'grahako', 'grahakanche', 'grahakancha', 'grahakanchi', 'customer', 'customers',
  'log', 'logon', 'logo', 'lok', 'lokanche', 'lokancha', 'walon', 'valon', 'valyanche', 'people']);
const EVERYONE = keySet(['sabka', 'sabke', 'sabki', 'sabhi', 'sabhika', 'sabhike', 'saglyanche', 'sagalyanche', 'saglyancha', 'sagalyancha',
  'everyone', 'everybody', 'all']);
const NAMES = keySet(['naam', 'nam', 'naav', 'nav', 'nave', 'names', 'name', 'list', 'yadi', 'suchi']);
// Words that really mean udhaar. ("baaki" alone can also mean "left over".)
const CREDIT = keySet(['udhaar', 'udhar', 'udhaari', 'udhari', 'credit', 'account', 'क्रेडिट', 'khata', 'khate', 'khaate']);
// 'ret' is रेट, "rate" as Hindi speech recognition writes it.
const PRICE = keySet(['daam', 'dam', 'rate', 'ret', 'रेट', 'प्राइस', 'bhav', 'bhaav', 'kimat', 'keemat', 'price', 'cost', 'costs']);
// "gehu kitne ka hai?", "गहू कितीला?", "how much is wheat?": the price, not the stock.
const HOW_MUCH = keySet(['kitne', 'kitna', 'kitni', 'kiti']);
const FOR_PRICE = keySet(['ka', 'ki', 'ke', 'la', 'is', 'are', 'for']);
// "minus 100", "negative": never a payment or a sale of the plain number. "sab hata do" means everything.
const NEGATIVE = keySet(['minus', 'negative', 'माइनस', 'नेगेटिव']);
const ALL_OF_IT = keySet(['sab', 'sabhi', 'saara', 'sara', 'saare', 'sare', 'everything', 'all', 'sagla', 'sagle', 'saglya']);
// "kitna udhaar baaki hai total": the whole shop's udhaar, not one person's.
const GRAND_TOTAL = keySet(['total', 'kul', 'ekun']);
// Brand names that end in an item word: Dairy Milk is a chocolate, never milk.
const BRAND_PHRASES = [['dairy', 'milk'], ['डेयरी', 'मिल्क'], ['milk', 'chocolate'], ['milk', 'cake'], ['milky', 'bar']].map((p) => p.map(wordKey));
const BALANCE = keySet(['baaki', 'baki', 'bakaya', 'udhaar', 'udhar', 'balance', 'dena', 'dene', 'hisaab', 'hisab', 'khata', 'owe', 'owes', 'due', 'pending', 'outstanding']);
const TODAY = keySet(['aaj', 'aj', 'today', 'aajchi', 'aajcha', 'aajchya']);
const SOLD = keySet(['becha', 'beche', 'bechi', 'bika', 'bike', 'biki', 'bikta', 'bikti', 'bikte', 'bikri', 'vikri', 'vikla', 'vikle', 'sale', 'sales', 'kamai', 'dhanda', 'galla', 'collection', 'sold', 'sell', 'selling', 'earned', 'earning']);
const SUMMARY = keySet(['hisaab', 'hisab', 'summary', 'hishob']);
const LOW = keySet(['khatam', 'khatm', 'kam', 'kami', 'sampla', 'sanpla', 'sampat', 'sanpat', 'sampnar', 'sanpnar', 'low', 'finished', 'ending', 'out', 'finishing', 'short']);
const REORDER = keySet(['mangwana', 'mangana', 'mangvana', 'mangwane', 'mangvayche', 'magvayche', 'aanayche', 'order', 'kharidna', 'lana', 'reorder', 'restock', 'buy']);
const TOP = keySet(['sabse', 'sabase', 'zyada', 'jyada', 'jada', 'jast', 'saglyat', 'most', 'best', 'highest', 'maximum', 'top']);
const WHO = keySet(['kiska', 'kiske', 'kiski', 'kis', 'kaun', 'kon', 'konache', 'kunache', 'kunacha', 'konakonache', 'kunakunache', 'who', 'whose']);
// "Ramesh ko reminder bhejo", "Suresh ko yaad dilao", "सुनीता ला आठवण करा": a nudge to pay, never udhaar.
const REMIND = keySet(['reminder', 'reminders', 'remind', 'reminded', 'reminding', 'rimaindar', 'smaran', 'smaranpatra', 'whatsapp']);
const YAAD = keySet(['yaad', 'yad', 'athvan', 'athavan', 'aathvan', 'aathavan', 'athvana', 'athavna']);
const REMIND_VERB = keySet(['dilao', 'dila', 'dilana', 'dilaiye', 'dilado', 'dilwao', 'dilvao', 'dilaye', 'karao', 'karwao', 'kara', 'karun', 'karna', 'kar', 'karo', 'de', 'dya', 'dyaa', 'dyayche', 'do', 'bhejo', 'bhej', 'bhejna', 'pathva', 'send']);
// "Ramesh ki limit 500 rakho": a credit limit.
const LIMIT = keySet(['limit', 'limits', 'seema', 'sima', 'maryada', 'maryaada', 'lamit']);
// "Sunita ka khata dikhao": open a customer's khata.
const DISPLAY = keySet(['dikhao', 'dikha', 'dikhaiye', 'dikhana', 'dikhaye', 'dikhado', 'dakhva', 'dakhav', 'dakhava', 'dakhvaa', 'dakhavaa', 'show', 'open', 'kholo', 'khol', 'dekho', 'dekhna']);
const KHATA_WORD = keySet(['khata', 'khate', 'khaate', 'hisaab', 'hisab', 'hishob', 'ledger', 'account', 'statement', 'history']);
// "Suresh ka udhaar kab se baaki hai", "since when does Suresh owe", "how long has Suresh owed".
const SINCE = keySet(['kab', 'kabse', 'kadhi', 'kadhipasun', 'kadipasun', 'since', 'kabtak']);
const OWED = keySet(['owed']);
const DAYS = keySet(['din', 'dino', 'divas', 'diwas', 'days', 'day', 'dinon', 'dinache']);
// "diya" for udhaar GIVEN ("kal kitna udhaar diya"), and for goods not given.
const GIVEN = keySet(['di', 'diya', 'diye', 'dia', 'die', 'dili', 'dila', 'dile', 'give', 'gave', 'given', 'giving', 'sold', 'sell']);
// "Ramesh ne cheeni maangi par khatam thi": asked for something that had run out.
const ASKED = keySet(['maangi', 'maanga', 'maangta', 'maangna', 'maangte', 'maangti', 'maangne', 'mangi', 'manga', 'mangta', 'mangna', 'maag', 'maagi', 'maagta', 'magitli', 'magitla', 'magitle', 'magitlya', 'mhanale',
  'chahiye', 'chahie', 'chahta', 'chahti', 'chahte', 'chaiye', 'pahije', 'pahijet', 'hava', 'hawa', 'asked', 'wanted', 'wants', 'wanting', 'needed', 'needs', 'requested']);
const OUT = keySet(['khatam', 'khatm', 'khtam', 'khatma', 'sampla', 'sampli', 'sanpla', 'sanpli', 'out', 'finished', 'unavailable', 'nostock', 'ended', 'sampale']);
// Money amounts said for a note: "500 ka note", "a 500 rupee note", "५०० का नोट" (नोट is read as "not").
const NOTE = keySet(['note', 'notes', 'nota', 'noten']);
const CORRECTION = keySet(['pichla', 'pichhla', 'pichli', 'pichhli', 'pichle', 'pichhle', 'last', 'aakhri', 'akhri', 'magcha', 'maghcha',
  'magchi', 'maghchi', 'magche', 'maghche', 'galat', 'galti', 'chuk', 'chukla', 'chukli', 'chukle', 'chukicha', 'chukichi', 'wrong', 'cancel', 'hatao', 'hata', 'radd', 'mitao', 'undo']);
const YES = keySet(['haan', 'han', 'haa', 'ha', 'hanji', 'haanji', 'ji', 'jee', 'theek', 'thik', 'sahi', 'ho', 'hoy', 'hoi', 'barobar',
  'bilkul', 'yes', 'yeah', 'yup', 'ok', 'okay', 'save', 'likh', 'likho', 'chalega', 'done', 'correct', 'right', 'achha', 'accha']);
// Not in YES on purpose: "hmm" is someone thinking, not agreeing, and must never save an entry.
const NO = keySet(['nahi', 'nahin', 'nai', 'na', 'naa', 'nako', 'galat', 'ruko', 'ruk', 'cancel', 'mat', 'no', 'nope', 'wrong', 'chukicha', 'chuk', 'thamb']);
const CONNECT = keySet(['ka', 'ki', 'ke', 'chi', 'cha', 'che', 'chya', 'of', 'vala', 'vali', 'vale', 'wala', 'wali', 'wale']);
const WALA = keySet(['vala', 'vali', 'vale', 'valya', 'wala', 'wali', 'wale', 'walya']);
// Words a Hindi noun takes its oblique form before (आटे का, आटे में).
const OBLIQUE_NEXT = keySet(['ka', 'ki', 'ke', 'ko', 'se', 'men', 'mein', 'me', 'par', 'pe', 'tak', 'vala', 'vali', 'vale', 'wala', 'wali', 'wale']);
const PARTICLES = keySet(['ne', 'ko', 'ka', 'ki', 'ke', 'la', 'se', 'kade', 'ji', 'jine', 'chya']);
// "Mehta bhai ne", "Mehta aunty ne": a title between a name and ne/ko is skipped.
const TITLES = keySet(['ji', 'bhai', 'bhaiya', 'didi', 'tai', 'akka', 'kaka', 'kaki', 'kaku', 'mausi', 'mavshi', 'mama', 'mami', 'saab', 'sahab',
  'saheb', 'seth', 'sheth', 'aunty', 'auntie', 'uncle', 'bhabhi', 'behen', 'bahen', 'madam', 'sir', 'bhau', 'dada', 'anna']);
// Marathi respect, written as its own word: "मेहता यांनी", "यांना", "यांचे".
const RESPECT = keySet(['yaannee', 'yaannaa', 'yaanche', 'yaanchi', 'yaancha', 'yaanchya']);
// English: "Mehta bought ...", "Mehta paid 200".
// Also as Chrome's Hindi recognition writes them in Devanagari: बॉट (bought), टुक (took), पेड (paid), गेव (gave).
const EN_MARKERS = keySet(['bought', 'took', 'paid', 'gave', 'owes', 'purchased', 'got', 'has', 'bot', 'baut', 'tuk', 'ped', 'gev']);
const NAME_SUFFIXES = ['ne', 'la', 'na', 'ni', 'chi', 'cha', 'che', 'chya', 'ka', 'ki', 'ke', 'ko', 'kade', 'ji'].map(phoneticKey);
const ORDINALS = keyMap([[0, ['pehla', 'pehle', 'pahila', 'pahile', 'first']], [1, ['dusra', 'doosra', 'dusre', 'dusara', 'second']]]);
const PAST = keySet(['tha', 'thi', 'the', 'hota', 'hoti', 'hote']);
const ENGLISH = keySet(['bought', 'took', 'paid', 'gave', 'how', 'much', 'today', 'sold', 'owes', 'owe', 'balance', 'the', 'and', 'what', 'is', 'of',
  'left', 'available', 'stock', 'stocks', 'show', 'should', 'does', 'did', 'are', 'running', 'which', 'who', 'sell',
  // Everyday English at the counter, so Auto mode knows "Received 20 kg sugar from Sharma" is English.
  // Not "to" or "in": as Latin letters they are also Hindi (तो, इन).
  'received', 'from', 'arrived', 'came', 'price', 'purchase', 'cost', 'expiry', 'expiring', 'credit', 'cash', 'rupees', 'profit',
  'margin', 'add', 'new', 'count', 'set', 'change', 'low', 'most', 'please', 'yes', 'we', 'my', 'for', 'with', 'at', 'on', 'has',
  'have', 'had', 'was', 'were', 'will']);
const HINDI_GLUE = keySet(['ne', 'ko', 'ka', 'ki', 'ke', 'liya', 'liye', 'diye', 'hai', 'aur', 'kitna', 'kitni', 'kitne', 'baaki', 'udhaar',
  'kya', 'batao', 'bataiye', 'dikhao', 'bacha', 'bachi', 'bache', 'maal', 'mein']);
const MARATHI = keySet(['ghetla', 'ghetli', 'ghetle', 'dile', 'dila', 'dili', 'nantar', 'deil', 'ahe', 'aahe', 'kiti', 'aala', 'aali',
  'sampla', 'sanpla', 'pahije', 'magvayche', 'ani', 'aani', 'mala', 'tyane', 'tine', 'zala', 'jhala', 'saglyat', 'jast', 'vikla',
  'konta', 'konache', 'kunache', 'barobar', 'nako', 'chukicha', 'hoy', 'rokh', 'udhari', 'aajchi', 'aajcha', 'hishob', 'kevdha',
  'ahet', 'aahet', 'sanga', 'sangta', 'nave', 'dyayche', 'dyache', 'grahakanche', 'saglyanche', 'sagalyanche', 'shillak', 'urle', 'kay', 'aahe']);

// Words that are never a customer's name.
const FUNCTION = keySet(['ne', 'ko', 'ka', 'ki', 'ke', 'la', 'se', 'aur', 'and', 'ani', 'aani', 'va', 'hai', 'he', 'ahe', 'aahe', 'tha', 'thi', 'the',
  'mein', 'me', 'madhe', 'apna', 'apni', 'apne', 'unhone', 'usne', 'maine', 'mai', 'mi', 'mala', 'kal', 'abhi', 'ab', 'bhi', 'pan', 'pn',
  'ji', 'bhai', 'didi', 'tai', 'kaka', 'kaki', 'mausi', 'saab', 'sahab', 'karo', 'kar', 'do', 'likh', 'likho', 'lo', 'liya', 'liye', 'li',
  'le', 'gaya', 'gayi', 'gaye', 'kharida', 'kharidi', 'kharide', 'nela', 'neli', 'ghetla', 'ghetli', 'ghetle', 'ek', 'paise', 'paisa',
  'saman', 'samaan', 'cheez', 'mal', 'total', 'bill', 'aaj', 'kitna', 'baki', 'kuch', 'nahi', 'haan', 'customer', 'koi', 'uska', 'uske', 'unka',
  // Filler and "I don't know" words: never a name, never fuzzy-matched to an item
  // ("pata nahi" once matched "patti", tea leaves).
  'arre', 'are', 'arey', 'oye', 'yaar', 'bhaiya', 'pata', 'pta', 'malum', 'maloom', 'mahit', 'mahiti', 'hmm', 'umm', 'uh', 'achha', 'accha', 'chalo', 'suno', 'dekho', 'bolo',
  // Titles and respect words go with a name but are never the name ("Mehta aunty ne" once made a customer called Aunty).
  'aunty', 'auntie', 'uncle', 'seth', 'sheth', 'saheb', 'bhabhi', 'behen', 'bahen', 'madam', 'sir', 'bhau', 'dada', 'anna', 'mama', 'mami',
  'mavshi', 'kaku', 'akka', 'yaannee', 'yaannaa', 'yaanche', 'yaanchi', 'yaancha', 'yaanchya',
  // Pronouns and "wait" words, so a pause at the read-back never becomes a new customer.
  'she', 'they', 'someone', 'somebody', 'wait', 'bas', 'chhodo', 'chodo', 'rehne', 'rahne', 'sorry', 'minute',
  // Hindi "ही" (only, just): "aath packet hi hain".
  'hi']);

// Everyday English words (articles, pronouns, quantity words and the verbs said at a counter).
// None is ever an item, a customer or a new item's name, and none is fuzzy-matched:
// "some" once matched "sope" (soap) and "raise" matched "rais" (rice).
const EN_COMMON = keySet(['a', 'an', 'the', 'it', 'its', 'this', 'that', 'these', 'those', 'them', 'him', 'her', 'his', 'their', 'our', 'your',
  'some', 'any', 'few', 'more', 'less', 'many', 'much', 'also', 'too', 'just', 'very', 'already', 'again', 'then', 'there', 'here', 'now',
  'with', 'without', 'into', 'onto', 'from', 'about', 'please', 'put', 'make', 'made', 'take', 'keep', 'kept', 'write', 'wrote', 'mark',
  'note', 'enter', 'raise', 'increase', 'reduce', 'lower', 'change', 'update', 'set', 'give', 'gave', 'bring', 'brought']);

// Words of the newer questions and notes, never a near-miss of an item ("maangi" is not maggi).
const NOT_GOODS = new Set([...ASKED, ...OUT, ...REMIND, ...YAAD, ...LIMIT, ...DISPLAY, ...SINCE, ...NOTE, ...DAYS]);

// Ruled out: "udhaar nahi, cash", "cheeni nahi, chawal", "not on credit", "no sugar today".
// Hindi and Marathi say "no" after the word; English says "not" before it (past "on", "by",
// "a"). English "no" before a word rules out goods only: "no, cash" answers a read-back.
const NEG_AFTER = keySet(['nahi', 'nahin', 'nai', 'nahee', 'nako', 'nahit']);
const NOT_GAP = keySet(['on', 'by', 'in', 'a', 'an', 'the', 'any', 'to', 'as']);
function ruledOut(tokens, i, { goods = false } = {}) {
  if (NEG_AFTER.has(tokens[i + 1]?.key)) return true;
  let b = i - 1;
  if (b >= 0 && NOT_GAP.has(tokens[b].key)) b -= 1;
  const k = tokens[b]?.key;
  return k === 'not' || k === 'never' || (goods && k === 'no');
}

// "500 ka note diya", "a 500 rupee note", "५०० का नोट": the customer handed over a note.
// The word after a number (past a money word and a connector) is "note"; the Devanagari नोट is read
// as "not", which counts only after a connector ("ka not") so English "not" never does.
function noteWordAt(tokens, end, tags) {
  let k = tags[end]?.type === 'money' ? end + 1 : end;
  const joined = CONNECT.has(tokens[k]?.key);
  if (joined) k += 1;
  const key = tokens[k]?.key;
  return key && (NOTE.has(key) || (key === 'not' && joined)) ? k : -1;
}

function readNote(tokens, tags) {
  for (let i = 0; i < tokens.length; i += 1) {
    const span = tags[i]?.type === 'num' && tags[i].span.start === i ? tags[i].span : null;
    if (!span) continue;
    const at = noteWordAt(tokens, span.end, tags);
    if (at >= 0 && span.value > 0) return { paise: Math.round(span.value * 100), span, at };
  }
  return null;
}

// ---------- lexicon built from the shop's own items and customers ----------

// English item words spoken while the phone listens in Hindi come back in Devanagari:
// ऑयल (oil) -> "oyal", राइस -> "raais". Added by item key, so shops saved before this
// change understand them too. (Not "tee" for tea: it would match Marathi ती, "she".)
const LOANWORDS = {
  tel: ['oil', 'oyal', 'oyil', 'aayal', 'aayil'], cheeni: ['sugar', 'shugar'], doodh: ['milk', 'milak'],
  chawal: ['rice', 'rais', 'raais'], sabun: ['soap', 'sop', 'sope'], anda: ['egg', 'eggs', 'eg', 'egs'],
  bread: ['bread', 'bred'], biscuit: ['biscuit', 'biscuits', 'biskit'], atta: ['flour', 'flor', 'flaur'],
  namak: ['salt', 'solt', 'saalt'],
};

function buildLexicon(state) {
  const phrases = [];
  for (const item of state.items) {
    const known = CATALOG_BY_KEY.get(item.key);
    // The item's own names may be heard with one wrong letter. The other spellings in the
    // lists ("sope", "rais", "bred") are already near-misses, so they must match exactly:
    // one more wrong letter on top of them reaches everyday words ("some", "raise").
    const names = (n) => [n?.roman, n?.en, n?.hi, n?.mr];
    const main = new Set([...names(item.names), ...(known ? names(known.names) : [])].filter(Boolean));
    const words = new Set([...main, ...(item.aliases || []), ...(LOANWORDS[item.key] || []), ...(known ? known.aliases : [])]);
    for (const w of words) {
      const keys = tokenize(w).map((t) => t.key);
      if (keys.length) phrases.push({ itemId: item.id, keys, fuzzy: main.has(w) });
      // Hindi oblique case: आटा -> आटे before का/में/से ("आटे का रेट"). Only before such a
      // word (tag() checks), since "aate" alone is also "come" (आते).
      const last = keys[keys.length - 1];
      if (main.has(w) && last?.length >= 3 && last.endsWith('a')) {
        phrases.push({ itemId: item.id, keys: [...keys.slice(0, -1), `${last.slice(0, -1)}e`], fuzzy: false, oblique: true });
      }
    }
  }
  phrases.sort((a, b) => b.keys.length - a.keys.length);
  const customers = state.customers.map((c) => {
    const parts = tokenize(c.name).map((t) => t.key);
    return { id: c.id, first: parts[0], last: parts.length > 1 ? parts[parts.length - 1] : null, area: tokenize(c.area || '').map((t) => t.key) };
  });
  const names = new Set(customers.flatMap((c) => [c.first, c.last]).filter(Boolean));
  return { phrases, customers, names };
}

// Exact match, or one wrong letter in a longer word. The first letter must agree:
// speech recognition rarely gets the first sound wrong, and without this rule
// "bhai" (brother) would match "chai" (tea). Everyday words are never fuzzy-matched.
function close(tokenKey, wordKey) {
  if (tokenKey === wordKey) return true;
  if (FUNCTION.has(tokenKey) || tokenKey[0] !== wordKey[0]) return false;
  const len = Math.min(tokenKey.length, wordKey.length);
  if (len < 4 || Math.abs(tokenKey.length - wordKey.length) > 2) return false;
  return levenshtein(tokenKey, wordKey) <= (len >= 7 ? 2 : 1);
}

// ---------- numbers ----------

function readNumber(tokens, start) {
  let total = 0;
  let current = null;
  let mod = 0;
  let used = 0;
  let i = start;
  for (; i < tokens.length; i += 1) {
    const k = tokens[i].key;
    if (MODIFIERS.has(k) && current === null && !used) { mod = MODIFIERS.get(k); continue; }
    // Marathi दीड (1.5) is written "did": a number only before a unit or सौ/शे, never English "did".
    const did = k === 'did' && (UNITS.has(tokens[i + 1]?.key) || MULTIPLIERS.has(tokens[i + 1]?.key));
    if (FRACTIONS.has(k) || did) {
      if (current !== null) break;
      current = did ? 1.5 : FRACTIONS.get(k);
      used += 1;
    } else if (current !== null && EN_ONES.has(k) && EN_TENS.has(tokens[i - 1]?.key)) {
      current += EN_ONES.get(k); // "twenty five"
      used += 1;
    } else if (current !== null && k === 'so' && i > start) {
      total += current * 100; // "पांच सो": सौ written as सो
      current = null;
      used += 1;
    } else if (current !== null && current < 10 && i === start + 1 && EN_ONES.has(tokens[i - 1]?.key) && EN_TENS.has(k)) {
      current = current * 100 + NUMBERS.get(k); // "one fifty": English shorthand for 150
      used += 1;
    } else if (k === 'and' && current === null && total > 0 && (NUMBERS.has(tokens[i + 1]?.key) || EN_TENS.has(tokens[i + 1]?.key))) {
      used += 1; // "two hundred and fifty": one number
    } else if (/^\d+(\.\d+)?$/.test(k) || NUMBERS.has(k)) {
      if (current !== null) break;
      current = (/^\d/.test(k) ? Number(k) : NUMBERS.get(k)) + mod;
      mod = 0;
      used += 1;
    } else if (hundredsOf(k) !== null) {
      if (current !== null) break;
      total += (hundredsOf(k) + mod) * 100;
      mod = 0;
      used += 1;
    } else if (MULTIPLIERS.get(k) === 100) {
      total += (current ?? 1 + mod) * 100;
      current = null;
      mod = 0;
      used += 1;
    } else if (MULTIPLIERS.get(k) === 1000) {
      total = (total + (current ?? 1 + mod)) * 1000;
      current = null;
      mod = 0;
      used += 1;
    } else break;
  }
  // "sava kilo", "सवा किलो", "paune kilo": sava or paune on its own before a unit is one
  // unit plus or minus a quarter. ("saade" always needs a number: "saade teen".)
  if (!used && Math.abs(mod) === 0.25 && i > start && UNITS.has(tokens[i]?.key)) return { value: 1 + mod, start, end: i, word: true };
  if (!used) return null;
  return { value: total + (current ?? 0), start, end: i, word: !/^\d/.test(tokens[start].key) };
}

// ---------- tagging ----------

function tag(tokens, lex) {
  const tags = tokens.map(() => null);
  const spans = [];

  for (let i = 0; i < tokens.length;) {
    // "de do, sau rupaye diye": "do" after "de"/"likh"/"kar" is the verb, so it never joins the
    // next number word into "do sau" (200). On its own it is still read below as maybe "two".
    const verbDo = tokens[i].key === phoneticKey('do') && VERB_BEFORE_DO.has(tokens[i - 1]?.key);
    const n = verbDo ? readNumber(tokens.slice(0, i + 1), i) : readNumber(tokens, i);
    if (n) {
      spans.push(n);
      for (let j = n.start; j < n.end; j += 1) tags[j] = { type: 'num', span: n };
      i = n.end;
    } else i += 1;
  }

  tokens.forEach((t, i) => {
    if (!tags[i] && PERCENT.has(t.key)) tags[i] = { type: 'percent' };
    else if (!tags[i] && UNITS.has(t.key)) tags[i] = { type: 'unit', unit: UNITS.get(t.key) };
    else if (!tags[i] && MONEY.has(t.key)) tags[i] = { type: 'money' };
  });

  // Brand names that end in an item word ("Dairy Milk") are no item of the shop: leave them untagged.
  const brand = new Set();
  tokens.forEach((_, i) => BRAND_PHRASES.forEach((b) => {
    if (b.every((k, j) => tokens[i + j]?.key === k)) b.forEach((_k, j) => brand.add(i + j));
  }));

  // Items: longest alias first; one wrong letter is tolerated in longer words.
  for (let i = 0; i < tokens.length; i += 1) {
    if (tags[i] || brand.has(i)) continue;
    for (const p of lex.phrases) {
      const slice = tokens.slice(i, i + p.keys.length);
      if (slice.length < p.keys.length || slice.some((_, j) => tags[i + j])) continue;
      // A customer's name only matches an item exactly: "Anil" is never "aayil" (oil).
      const fuzzyOk = (key, word) => key === word || (p.fuzzy && !lex.names.has(key) && !ENGLISH.has(key) && !EN_COMMON.has(key) && !SOLD.has(key) && !PAID.has(key) && !STOCK_IN.has(key) && !NOT_CAME.has(key) && !NOT_GOODS.has(key) && close(key, word));
      const ok = (p.keys.length === 1 ? fuzzyOk(slice[0].key, p.keys[0]) : slice.every((t, j) => t.key === p.keys[j]))
        && (!p.oblique || OBLIQUE_NEXT.has(tokens[i + p.keys.length]?.key));
      if (ok) {
        const item = { type: 'item', itemId: p.itemId, start: i, end: i + p.keys.length };
        for (let j = i; j < item.end; j += 1) tags[j] = item;
        i = item.end - 1;
        break;
      }
    }
  }
  // An item with a Marathi or Hindi case ending: साखरेची, तेलाचा, डाळीची, दुधाचा ("sugar's").
  // The ending is cut off and the rest matched (one wrong letter allowed, as above, since
  // साखरेची also drops a vowel: sakhr). Everyday words and short leftovers are skipped.
  for (let i = 0; i < tokens.length; i += 1) {
    if (tags[i] || FUNCTION.has(tokens[i].key) || EN_COMMON.has(tokens[i].key) || lex.names.has(tokens[i].key)) continue;
    const key = tokens[i].key;
    const base = ITEM_ENDINGS.filter((e) => key.endsWith(e)).map((e) => key.slice(0, -e.length)).find((b) => b.length >= 3);
    const p = base && lex.phrases.find((ph) => ph.keys.length === 1 && (ph.fuzzy ? close(base, ph.keys[0]) : base === ph.keys[0]));
    if (p) tags[i] = { type: 'item', itemId: p.itemId, start: i, end: i + 1 };
  }
  // "चावल वाले शर्मा जी", "doodh wala": goods + वाला describe a person (the rice seller),
  // not goods in the entry. ("चीनी वाला पैकेट" keeps the sugar: a unit comes next.)
  for (const t of new Set(tags.filter((x) => x?.type === 'item'))) {
    if (WALA.has(tokens[t.end]?.key) && tags[t.end + 1]?.type !== 'unit') {
      for (let j = t.start; j < t.end; j += 1) tags[j] = { type: 'describes' };
    }
  }
  // "cheeni nahi, chawal diya", "No sugar today, ... two kilos of rice": goods ruled out
  // while other goods are named are not part of the entry. (With nothing else named,
  // "cheeni nahi hai?" is still about sugar.)
  const goods = [...new Set(tags.filter((t) => t?.type === 'item'))];
  const out = goods.filter((t) => NEG_AFTER.has(tokens[t.end]?.key) || ruledOut(tokens, t.start, { goods: true }));
  if (out.length && out.length < goods.length) {
    for (const t of out) for (let j = t.start; j < t.end; j += 1) tags[j] = { type: 'ruled_out' };
  }

  // A lone number word like "do" is only a number next to a unit, item or money:
  // "likh do" and "kar do" mean "please write it", not "two".
  for (const span of spans) {
    if (!span.word || span.end - span.start > 1) continue;
    const next = tags[span.end];
    const nextKey = tokens[span.end]?.key;
    const prev = tags[span.start - 1];
    // Also with one brand word before the item: "ek Dettol sabun", "do Amul doodh".
    const brand = !next && nextKey && !isVocabulary(tokens[span.end], null) && tags[span.end + 1]?.type === 'item';
    // "ek kilo dal do, udhaar", "maggi de do": "do" is the verb "give" when it follows a verb,
    // or an item that already has its quantity. Then only a unit, item or money after it
    // can make it "two" ("ek kilo dal do kilo cheeni").
    let b = prev?.type === 'item' ? prev.start - 1 : -1;
    if (b >= 0 && CONNECT.has(tokens[b].key)) b -= 1;
    const quantified = b >= 0 && ['unit', 'num'].includes(tags[b]?.type);
    const verbDo = VERB_BEFORE_DO.has(tokens[span.start - 1]?.key) || quantified || PRONOUN_AFTER_DO.has(nextKey);
    // English says the pay word first: "paid thirty", "gave fifty".
    const paidBefore = PAY_BEFORE.has(tokens[payWordBefore(tokens, tags, span.start)]?.key);
    // "half a kilo": the article sits between the number and the unit.
    const halfA = isArticle(tokens[span.end]) && tags[span.end + 1]?.type === 'unit';
    // "cheeni ka rate pachaas kar do", "bhav 50 karo": the new price. ("rate do" asks for it.)
    const afterPrice = PRICE.has(tokens[span.start - 1]?.key) && tokens[span.start].key !== 'do';
    // Change handed back: "I gave back ten", "pachas wapas kiye".
    const handedBack = tokens[span.start].key !== 'do' && (isReturnWord(tokens, span.start - 1) || isReturnWord(tokens, span.end));
    // "kul sattar", "total eighty": the bill. "pachas abhi diye": paid, with one word before the
    // pay word (the same one-word gap the money reader allows).
    const notDo = tokens[span.start].key !== 'do';
    const billSaid = notDo && TOTAL.has(tokens[span.start - 1]?.key);
    const paidSoon = notDo && !next && !verbDo && PAID.has(tokens[span.end + 1]?.key) && !PAY_BEFORE.has(tokens[span.end + 1]?.key);
    // A small count and a word nobody knows ("ek Dairy Milk"): kept, so the word can be asked about.
    const unknownWord = !next && !verbDo && span.value <= 20 && nextKey && !isVocabulary(tokens[span.end], null) && /^[\p{L}\p{M}]{3,}$/u.test(tokens[span.end].raw);
    const noteNext = noteWordAt(tokens, span.end, tags) >= 0;
    const keep = ['unit', 'item', 'money'].includes(next?.type) || brand || noteNext || unknownWord || paidBefore || halfA || afterPrice || handedBack || billSaid || paidSoon || (!verbDo && (PAID.has(nextKey) || UDHAAR.has(nextKey) || prev?.type === 'item'));
    if (!keep) tags[span.start] = null;
  }
  return tags;
}

// Saying a name again to fix it: "Vikas, I mean Meena", "sorry, it was Ramesh Yadav",
// "nahi nahi, Ramesh Yadav ne". Only these words may sit between the fix word and the name,
// so "Ramesh ne nahi diye, Sunita ne" is still two people.
const SELF_FIX = keySet(['mean', 'matlab', 'mtlb', 'sorry', 'actually', 'galti', 'galat', 'nahi', 'nahin', 'nai', 'nako', 'not', 'wait']);
const FIX_FILLER = keySet(['i', 'it', 'was', 'is', 'hai', 'tha', 'thi', 'arre', 'arey', 'haan', 'na', 'oh', 'uh', 'no', 'wo', 'woh', 'to']);

// Is the word at i said as a fix of what came before? Looks back over fix and filler words
// only ("no wait", "matlab", "sorry, it was"). last = the last word before the fix.
function fixBefore(tokens, i) {
  let j = i - 1;
  let fixed = false;
  while (j >= 0 && i - j <= 4 && (SELF_FIX.has(tokens[j].key) || FIX_FILLER.has(tokens[j].key))) {
    if (SELF_FIX.has(tokens[j].key)) fixed = true;
    j -= 1;
  }
  return { fixed, last: j };
}

function findCustomers(tokens, tags, lex) {
  let hits = [];
  tokens.forEach((t, i) => {
    if (tags[i] && tags[i].type !== 'num') return;
    // "सुनीलला" is heard as sunila: Sunil + la, with the double l said once.
    const named = (base) => t.key === base || NAME_SUFFIXES.some((s) => t.key === base + s || t.key === phoneticKey(base + s));
    for (const c of lex.customers) {
      const exactFirst = named(c.first);
      const exactLast = Boolean(c.last) && named(c.last);
      const matchesFirst = exactFirst || close(t.key, c.first);
      const matchesLast = c.last && (exactLast || close(t.key, c.last));
      if (matchesFirst || matchesLast) hits.push({ i, id: c.id, part: matchesFirst ? 'first' : 'last', exact: exactFirst || exactLast });
    }
  });
  if (!hits.length) return null;
  // A word that is exactly one customer's name is not also a near-miss of another's:
  // "सुनीलला" is Sunil, not "Sunil or Sunita".
  hits = hits.filter((h) => h.exact || !hits.some((x) => x.i === h.i && x.exact));
  // The last self-correction wins: names said before it are dropped.
  const starts = [...new Set(hits.map((h) => h.i))].sort((a, b) => a - b);
  for (const start of starts.slice(1).reverse()) {
    const { fixed, last } = fixBefore(tokens, start);
    if (fixed && hits.some((h) => h.i <= last)) {
      hits = hits.filter((h) => h.i > last);
      break;
    }
  }

  // Every customer named anywhere in the sentence, narrowed by surname or area if given.
  let ids = [...new Set(hits.map((h) => h.id))];
  const surnameHits = hits.filter((h) => h.part === 'last').map((h) => h.id);
  if (surnameHits.length) ids = ids.filter((id) => surnameHits.includes(id));
  const keys = new Set(tokens.map((t) => t.key));
  const byArea = ids.filter((id) => lex.customers.find((c) => c.id === id).area.some((a) => a.length > 3 && keys.has(a)));
  if (byArea.length) ids = byArea;

  const indexes = hits.filter((h) => ids.includes(h.id)).map((h) => h.i);
  const spoken = tokens[Math.min(...indexes)].raw;

  // Separate people: name words next to each other are one mention ("Ramesh Gupta").
  // Two mentions that can't be the same customer mean two people in one sentence.
  const mentions = [];
  for (const h of [...hits].sort((a, b) => a.i - b.i)) {
    const m = mentions[mentions.length - 1];
    if (m && (h.i === m.end || h.i === m.end + 1)) m.end = h.i; else mentions.push({ start: h.i, end: h.i, ids: new Set(), last: new Set() });
    const cur = mentions[mentions.length - 1];
    cur.ids.add(h.id);
    if (h.part === 'last') cur.last.add(h.id);
  }
  const people = [];
  for (const m of mentions) {
    const who = m.last.size ? [...m.last] : [...m.ids]; // "Ramesh Gupta": the surname picks the person
    if (!people.some((p) => who.some((id) => p.ids.includes(id)))) people.push({ ids: who, spoken: tokens[m.start].raw });
  }
  // "Rajesh" is only close to both Rameshes: the question also offers Rajesh as a new customer.
  const nearOnly = !hits.some((h) => ids.includes(h.id) && h.exact);
  const asNew = nearOnly ? isNewName(spoken) : null;
  const ambiguous = { status: 'ambiguous', ids, spoken, ...(asNew ? { asNew } : {}) };
  return { result: ids.length === 1 ? { status: 'matched', id: ids[0] } : ambiguous, indexes, people };
}

function isVocabulary(token, tag) {
  const k = token.key;
  return Boolean(tag) || FUNCTION.has(k) || EN_COMMON.has(k) || NUMBERS.has(k) || MONEY.has(k) || PAID.has(k) || UDHAAR.has(k) || STOCK_IN.has(k)
    || QUESTION.has(k) || BALANCE.has(k) || TODAY.has(k) || SOLD.has(k) || LOW.has(k) || REORDER.has(k) || YES.has(k)
    || NO.has(k) || CORRECTION.has(k) || CASH.has(k) || ALL.has(k) || LATER.has(k) || CONNECT.has(k) || UNITS.has(k) || /\d/.test(k)
    || STOCK_WORDS.has(k) || STOCK_LEFT.has(k) || SHOW.has(k) || PRICE.has(k) || PEOPLE.has(k) || EVERYONE.has(k) || NAMES.has(k) || WHO.has(k)
    // "20 PhonePe se", "20 UPI baaki cash", "10 discount": how it was paid, never a new item.
    || UPI.has(k) || CARD.has(k) || DISCOUNT.has(k) || LESS.has(k);
}

// The Devanagari word the shopkeeper actually said for a name we only have in
// Latin letters ("imran" -> "इमरान", "imranne" -> "इमरान"), so a new customer added
// in Hindi or Marathi keeps the spelling Chrome heard.
export function localFormOf(text, latin) {
  const want = phoneticKey(latin);
  const words = String(text).normalize('NFC').split(/[^ऀ-ॣ०-ॿ]+/).filter(Boolean);
  for (const w of words) {
    if (phoneticKey(transliterateWord(w)) === want) return w;
    // With a Marathi ending: इमरानने, प्रकाशला, प्रकाशना.
    for (const end of ['ने', 'ला', 'ना']) if (w.endsWith(end) && phoneticKey(transliterateWord(w.slice(0, -end.length))) === want) return w.slice(0, -end.length);
    if (w.endsWith('ांनी') && phoneticKey(transliterateWord(`${w.slice(0, -4)}ा`)) === want) return `${w.slice(0, -4)}ा`;
  }
  return '';
}
const newName = (text, latin) => ({ name: tidyName(latin), local: localFormOf(text, latin) });
const asNewCustomer = (n) => ({ status: 'new', name: n.name, local: n.local });

// English "give Prakash two kilos", "sold two soaps to Prakash": the person after the verb.
const GIVE_TO = keySet(['give', 'gave', 'sold', 'to']);
const EN_SALE = keySet(['give', 'gave', 'sold']);
// English words that follow "give" or "to" without being a person: "give him", "gave back", "to his".
const NOT_A_NAME = keySet(['him', 'her', 'them', 'us', 'me', 'his', 'their', 'its', 'it', 'my', 'your', 'our', 'back', 'this', 'that',
  'these', 'those', 'some', 'any', 'change', 'one', 'all', 'everything']);
const isLatin = (t) => Boolean(t) && /^[a-z]+$/i.test(t.raw);
// Marathi joins the ending to the name: प्रकाशला (to Prakash), इम्रानने (by Imran).
const NAME_ENDING = /^(.{3,}?)(laa|la|naa|na|ne)$/;

// A name the shop does not know yet: the word before ne / ko / ka ("Imran ne ..."),
// or a first word with the Marathi "-ne" stuck on ("Imranne ...").
// The name said last as a fix wins: "Lakshmi ne, matlab Geeta ne" is Geeta.
// Returns { name, local, at, fixed }: at = where the name was said, fixed = said as a fix.
function findNewName(text, tokens, tags) {
  const marks = (t) => Boolean(t) && (PARTICLES.has(t.key) || RESPECT.has(t.key) || EN_MARKERS.has(t.key));
  const keys = new Set(tokens.map((t) => t.key));
  const englishSale = [...keys].some((k) => EN_SALE.has(k));
  const marathi = [...keys].some((k) => MARATHI.has(k));
  const goods = (j) => ['num', 'unit', 'item'].includes(tags[j]?.type);
  const found = [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (isVocabulary(tokens[i], tags[i]) || UPI.has(tokens[i].key) || tokens[i].key.length < 3) continue;
    // "Mehta ne", "Mehta yanni", "Mehta bought", or with a title between: "Mehta bhai ne".
    if (marks(tokens[i + 1]) || (TITLES.has(tokens[i + 1]?.key) && marks(tokens[i + 2]))) found.push({ i, raw: tokens[i].raw });
    // "Give Prakash two kilos of rice", "sold a soap to Prakash" (the name may be the last word).
    else if (englishSale && isLatin(tokens[i]) && isLatin(tokens[i - 1]) && GIVE_TO.has(tokens[i - 1].key) && !NOT_A_NAME.has(tokens[i].key)) found.push({ i, raw: tokens[i].raw });
    else if (marathi && goods(i + 1)) {
      // "प्रकाशला दोन किलो पोहे दिले": the name with its ending, then the goods.
      const m = NAME_ENDING.exec(tokens[i].raw);
      if (m && tokens[i].raw.length > 5 && !isVocabulary({ key: phoneticKey(m[1]) }, null)) found.push({ i, raw: m[1] });
    }
  }
  if (found.length) {
    const fix = [...found].reverse().find((f) => fixBefore(tokens, f.i).fixed);
    const pick = fix || found[0];
    return { ...newName(text, pick.raw), at: pick.i, fixed: Boolean(fix) };
  }
  // The ending joined to the name: "Mehtane" (Marathi ne), "मेहतांनी" (respectful, mehtaannee).
  const first = tokens[0];
  if (first && !tags[0]) {
    const raw = first.raw;
    const stem = /.{3}aannee$/.test(raw) ? raw.slice(0, -4) : raw.length > 5 && /ne$/.test(raw) ? raw.slice(0, -2) : null;
    if (stem && !isVocabulary({ key: phoneticKey(stem) }, null)) return { ...newName(text, stem), at: 0, fixed: false };
  }
  return null;
}

// The supplier in a stock sentence: up to three name words before "se" / "कडून", or after
// "from". Only when stock is arriving ("aaya", "received"). The words are marked so they
// are never read as a customer or an item.
function findSupplier(text, tokens, tags) {
  // Only a stock sentence (an item, a unit, or "maal" / "stock"): "Ramesh se 200 aaye" stays a payment.
  // No arrival word is needed: "X se" with goods is a delivery (a sale says "X ne" or "X ko"),
  // and Chrome sometimes mishears "आई" (arrived), as in "…20 किलो चीनी ए आरएस 800 रुपए की".
  if (!tags.some((t) => t && (t.type === 'item' || t.type === 'unit')) && !tokens.some((t) => STOCK_WORDS.has(t.key))) return null;
  const nameWord = (j) => j >= 0 && j < tokens.length && !tags[j] && !isVocabulary(tokens[j], null) && !NOT_SUPPLIER.has(tokens[j].key) && !UPI.has(tokens[j].key) && tokens[j].key.length >= 2;
  for (let i = 0; i < tokens.length; i += 1) {
    let from = -1;
    let to = -1;
    // English "she" sounds like Hindi "se" (from): "for Meena, she will pay later" names no supplier.
    // "Patil Rice Mill se", "from Patil Rice Mill": an item word between two name words is
    // part of the name, not goods.
    const itemInName = (it, outer) => it?.type === 'item' && nameWord(outer);
    if (SUPPLIER_BEFORE.has(tokens[i].key) && !/^she$/i.test(tokens[i].raw)) {
      from = i;
      // A title between the name and "se" belongs to the name: "शर्मा जी से", "Patil saab se".
      if (TITLES.has(tokens[from - 1]?.key) && !tags[from - 1] && nameWord(from - 2)) from -= 1;
      while (i - from < 4) {
        if (nameWord(from - 1)) from -= 1;
        else if (from < i && itemInName(tags[from - 1], tags[from - 1]?.start - 1)) from = tags[from - 1].start;
        else break;
      }
      to = i;
    } else if (SUPPLIER_AFTER.has(tokens[i].key)) {
      to = i + 1;
      while (to - i <= 4) {
        if (nameWord(to)) to += 1;
        else if (to > i + 1 && tags[to]?.start === to && itemInName(tags[to], tags[to].end)) to = tags[to].end;
        else break;
      }
      from = i + 1;
    }
    if (from >= 0 && to > from) {
      const words = tokens.slice(from, to);
      for (let j = from; j < to; j += 1) tags[j] = { type: 'supplier' };
      const local = words.map((t) => localFormOf(text, t.raw)).filter(Boolean);
      return local.length === words.length ? local.join(' ') : tidyName(words.map((t) => t.raw).join(' '));
    }
  }
  return null;
}

// ---------- quantities ----------

export function toQuantity(value, spokenUnit, item) {
  let factor = 1;
  if (spokenUnit && item && spokenUnit !== item.unit) {
    if (spokenUnit === 'g' && item.unit === 'kg') factor = 1 / 1000;
    else if (spokenUnit === 'ml' && item.unit === 'litre') factor = 1 / 1000;
    else if (spokenUnit === 'dozen' && item.unit === 'piece') factor = 12;
    else if (spokenUnit === 'kg' && item.unit === 'g') factor = 1000;
    // packet vs piece and other mismatches: the item's own unit wins,
    // and the read-back shows it so the shopkeeper can correct it.
  }
  return Math.round(value * factor * Q);
}

const ONLY = keySet(['sirf', 'bas', 'only', 'just', 'fakt', 'faqt', 'keval', 'kewal']);
// English "a soap", "a kilo of poha": one. Only in Latin letters (Devanagari आ is "come").
const isArticle = (t) => Boolean(t) && (t.key === 'a' || t.key === 'an') && /^[a-z]+$/i.test(t.raw);

function readLines(tokens, tags, state, consumed, { allowByAmount }) {
  const lines = [];
  const items = [...new Set(tags.filter((t) => t?.type === 'item'))];
  const spanEndingAt = (j) => (tags[j]?.type === 'num' && tags[j].span.end - 1 === j && !consumed.has(tags[j].span) ? tags[j].span : null);
  const spanStartingAt = (j) => (tags[j]?.type === 'num' && tags[j].span.start === j && !consumed.has(tags[j].span) ? tags[j].span : null);

  for (const it of items) {
    const item = state.items.find((x) => x.id === it.itemId);
    let value = null;
    let unit = null;
    let amount = null;

    // Left: [number] [unit] [ka] ITEM, or [number] rupaye ki ITEM (buy by amount)
    let j = it.start - 1;
    if (j >= 0 && CONNECT.has(tokens[j].key)) j -= 1;
    if (j >= 0 && tags[j]?.type === 'unit') {
      unit = tags[j].unit;
      const span = spanEndingAt(j - 1);
      if (span) { value = span.value; consumed.add(span); } else if (isArticle(tokens[j - 1])) {
        // "a kilo of poha" is one kilo; "half a kilo of besan" is half.
        const part = spanEndingAt(j - 2);
        value = part ? part.value : 1;
        if (part) consumed.add(part);
      }
    } else if (j >= 0 && tags[j]?.type === 'money' && allowByAmount) {
      const span = spanEndingAt(j - 1);
      if (span) { amount = Math.round(span.value * 100); consumed.add(span); }
    } else if (allowByAmount && j < it.start - 1 && spanEndingAt(j) && spanEndingAt(j).value >= 10) {
      // "ढाई सौ का तेल", "50 ka biscuit": rupees' worth of the item (10 or more; "do ka" stays a count).
      const span = spanEndingAt(j);
      amount = Math.round(span.value * 100);
      consumed.add(span);
    } else {
      let span = spanEndingAt(it.start - 1);
      // One brand word in between: "ek Dettol sabun", "do Amul doodh".
      const b = it.start - 1;
      if (!span && b >= 1 && !tags[b] && !isVocabulary(tokens[b], null)) span = spanEndingAt(b - 1);
      if (span) { value = span.value; consumed.add(span); } else if (isArticle(tokens[it.start - 1])) value = 1;
    }

    // Right: ITEM [ka] [unit] ("ek tel ka packet"), or ITEM [number] [unit] ("cheeni do kilo")
    let k = it.end;
    if (k < tokens.length && CONNECT.has(tokens[k].key) && tags[k + 1]?.type === 'unit') k += 1;
    if (!unit && tags[k]?.type === 'unit') unit = tags[k].unit;
    if (value === null && amount === null) {
      // "chai patti sirf teen kilo": one "only" word may come before the number.
      const span = spanStartingAt(it.end) || (ONLY.has(tokens[it.end]?.key) ? spanStartingAt(it.end + 1) : null);
      // Not "cheeni 45 mein" (sugar for 45 rupees): that number is a price.
      if (span && tags[span.end]?.type !== 'money' && !PAID.has(tokens[span.end]?.key) && !PRICE_AFTER.has(tokens[span.end]?.key)) {
        value = span.value;
        consumed.add(span);
        if (tags[span.end]?.type === 'unit') unit = tags[span.end].unit;
      }
    }

    lines.push({
      itemId: item.id,
      spoken: tokens.slice(it.start, it.end).map((t) => t.raw).join(' '),
      q: value === null ? null : toQuantity(value, unit, item),
      amount,
    });
  }

  // A quantity with no known item after it: "ek kilo" or "do kilo kaju".
  for (let i = 0; i < tokens.length; i += 1) {
    const span = tags[i]?.type === 'num' && tags[i].span.start === i ? tags[i].span : null;
    if (!span || consumed.has(span) || tags[span.end]?.type !== 'unit') continue;
    const next = tokens[span.end + 1];
    if (next && (tags[span.end + 1]?.type === 'money' || PAID.has(next.key))) continue;
    const spoken = next && !isVocabulary(next, tags[span.end + 1]) ? next.raw : '';
    const unit = tags[span.end].unit;
    consumed.add(span);
    // "Give atta to Meena, five kilos, put it on udhaar", "namak ... aath packet hi hain": no new
    // item is named after it, and exactly one named item still has no quantity in that kind of
    // unit, so the quantity is that item's.
    const open = spoken ? [] : lines.filter((l) => l.itemId && l.q === null && l.amount === null
      && DIMENSION[state.items.find((x) => x.id === l.itemId)?.unit] === DIMENSION[unit]);
    if (open.length === 1) {
      open[0].q = toQuantity(span.value, unit, state.items.find((x) => x.id === open[0].itemId));
      continue;
    }
    lines.push({ itemId: null, spoken, q: Math.round(span.value * Q), unit, amount: null });
  }
  // A count and a word the app does not know, no unit: "ek Dairy Milk". It is an item to ask about,
  // never dropped (the rest of the sentence would be priced as if it had not been said).
  if (allowByAmount) {
    for (let i = 0; i < tokens.length; i += 1) {
      const span = tags[i]?.type === 'num' && tags[i].span.start === i ? tags[i].span : null;
      if (!span || consumed.has(span) || span.value > 20) continue;
      const words = [];
      for (let k = span.end; k < tokens.length && words.length < 2; k += 1) {
        if (tags[k] || isVocabulary(tokens[k], tags[k]) || !/^[\p{L}\p{M}]{3,}$/u.test(tokens[k].raw)) break;
        words.push(tokens[k].raw);
      }
      if (!words.length) continue;
      consumed.add(span);
      lines.push({ itemId: null, spoken: words.join(' '), q: Math.round(span.value * Q), unit: null, amount: null });
    }
  }
  return lines;
}

// Units of the same kind: a quantity said in one can be read in the other.
export const DIMENSION = { kg: 'mass', g: 'mass', litre: 'volume', ml: 'volume', piece: 'count', dozen: 'count', packet: 'count' };

// Money left over after quantities: "300 diye", "₹300", "500 rupaye".
function readMoney(tokens, tags, consumed) {
  const found = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const span = tags[i]?.type === 'num' && tags[i].span.start === i ? tags[i].span : null;
    if (!span || consumed.has(span)) continue;
    const before = tokens[span.start - 1]?.key;
    const after = [tokens[span.end]?.key, tokens[span.end + 1]?.key];
    // "165 UPI", "UPI se 165": an amount said next to UPI is money paid, never dropped.
    const marked = tags[span.end]?.type === 'money' || before === 'rs' || UPI.has(before) || after.some((k) => PAID.has(k) || UPI.has(k));
    const m = { paise: Math.round(span.value * 100), marked, span };
    m.role = amountRole(tokens, tags, m);
    found.push(m);
  }
  return found;
}

// The word before an amount, past a person or an article in English: "gave me a hundred" -> gave.
function payWordBefore(tokens, tags, start) {
  let b = tags[start - 1]?.type === 'money' ? start - 2 : start - 1;
  for (let n = 0; n < 2 && b >= 0 && /^[a-z]+$/i.test(tokens[b].raw) && (OBJECT.has(tokens[b].key) || isArticle(tokens[b])); n += 1) b -= 1;
  return b;
}

// Change handed back: "500 diye, 240 wapas kiye", "gave me a hundred, I returned fifty eight",
// "पाँच सौ दिए, चार सौ दस वापस किए". An amount said with a return word (after the amount in
// Hindi and Marathi, before it in English) is money given back, not goods returned, when
// another amount in the sentence was paid. "do kilo cheeni wapas" (a quantity) is still goods.
function findChange(tokens, tags, money, note = null) {
  const isReturn = (i) => isReturnWord(tokens, i);
  for (const m of money) {
    if (['unit', 'item'].includes(tags[m.span.end]?.type) || (note && m.span === note.span)) continue;
    const after = tags[m.span.end]?.type === 'money' ? m.span.end + 1 : m.span.end;
    let before = m.span.start - 1;
    if (before >= 0 && /^[a-z]+$/i.test(tokens[before].raw) && OBJECT.has(tokens[before].key)) before -= 1; // "returned him 20"
    if ((isReturn(after) || isReturn(before)) && (note || money.some((x) => x !== m && x.role === 'paid'))) return m;
  }
  return null;
}

// What a spoken amount is, read from the words around it:
//   'price'  "cheeni 45 mein", "milk for 60 rupees": the price of the goods just named
//   'total'  "total 85", "500 ki bill": the whole bill
//   'owed'   "80 rupay udhaar": what goes on udhaar
//   'paid'   "sau diye", "she gave 50", "200 UPI se": money handed over
//   'plain'  none of these
function amountRole(tokens, tags, m) {
  const k = tags[m.span.end]?.type === 'money' ? m.span.end + 1 : m.span.end;
  const [a0, a1] = [tokens[k]?.key, tokens[k + 1]?.key];
  const b = tags[m.span.start - 1]?.type === 'money' ? m.span.start - 2 : m.span.start - 1;
  const [b0, b1] = [tokens[b]?.key, tokens[b - 1]?.key];
  // A rate: "55 a kilo", "42 ka kilo", "48 rupaye kilo ke hisaab se", "chalis rupaye ka ek".
  // ("55 kilo" with no money word is a quantity, read before this.)
  const ofOne = (CONNECT.has(a0) || PER.has(a0) || ONE.has(a0)) && (UNITS.has(a1) || ONE.has(a1));
  if (ofOne || PER.has(a0) || (k > m.span.end && UNITS.has(a0))) return 'rate'; // also "35 each"
  if (PRICE_FOR.has(a0) || PRICE_BEFORE.has(b0)) return 'price';
  if (TOTAL.has(b0) || (COPULA.has(b0) && TOTAL.has(b1)) || (TOTAL.has(a0) && !PAID.has(a1)) || (CONNECT.has(a0) && (TOTAL.has(a1) || GOODS.has(a1)))) return 'total';
  if (UDHAAR.has(a0) || (CONNECT.has(a0) && UDHAAR.has(a1))) return 'owed';
  // "tel diya, 250 ka": worth 250, the price of what was just named.
  if (CONNECT.has(a0) && tags[k + 1]?.type !== 'num') return 'price';
  // Hindi pay words follow the amount, maybe after one word ("120 rupaye abhi diye");
  // English ones come before it ("she gave 50"), so "85, she gave 50" never makes 85 paid.
  // The one-word skip never jumps over another amount: in "200 rupaye, sau diye" the
  // "diye" belongs to sau.
  const skipOk = tags[k]?.type !== 'num';
  if (PAID.has(a0) || (skipOk && PAID.has(a1) && !PAY_BEFORE.has(a1)) || PAY_BEFORE.has(tokens[payWordBefore(tokens, tags, m.span.start)]?.key)) return 'paid';
  if (UPI.has(a0) || CASH.has(a0) || UPI.has(b0) || CASH.has(b0) || (VIA_LINK.has(b0) && UPI.has(b1))) return 'paid';
  return 'plain';
}

// ---------- intent ----------

// Which language to reply in, and whether the sentence made that clear.
// When it is unclear (a bare name and a number), the app uses the chosen UI language.
function detectLang(text, keys) {
  if ([...keys].some((k) => MARATHI.has(k))) return { lang: 'mr', sure: true };
  const english = [...keys].filter((k) => ENGLISH.has(k)).length;
  const hindi = [...keys].filter((k) => HINDI_GLUE.has(k)).length;
  // Hindi and Marathi share one script: Devanagari without a clear Hindi word
  // is not proof of Hindi, so the app falls back to the language the user picked.
  if (hasDevanagari(text)) return { lang: 'hi', sure: hindi > 0 };
  return { lang: english > hindi ? 'en' : 'hi', sure: english + hindi > 0 };
}

// "10 rupaye kam", "20 rupaye discount", "discount 20", "10 rupaye ki chhoot": a discount.
// -> { paise, span } with the amount said, or { paise: null, span: null } for the word alone
// ("chhoot de di"), or null when no discount was said.
function readDiscount(tokens, tags) {
  for (let d = 0; d < tokens.length; d += 1) {
    const word = DISCOUNT.has(tokens[d].key);
    const letGo = LET_GO.has(tokens[d].key);
    if (!word && !letGo && !LESS.has(tokens[d].key)) continue;
    let j = d - 1;
    while (j >= 0 && CONNECT.has(tokens[j].key)) j -= 1;
    // "10 percent discount": a share of the bill, worked out once the bill is known.
    const percent = j >= 0 && tags[j]?.type === 'percent';
    if (percent) j -= 1;
    if (j >= 0 && tags[j]?.type === 'money') j -= 1;
    const left = j >= 0 && tags[j]?.type === 'num' && tags[j].span.end - 1 === j ? tags[j].span : null;
    const right = word && tags[d + 1]?.type === 'num' && tags[d + 1].span.start === d + 1 ? tags[d + 1].span : null;
    const span = left || right;
    if (percent && left && left.value > 0 && left.value < 100) return { paise: null, percent: left.value, span: left };
    if (span) return { paise: span.value > 0 ? Math.round(span.value * 100) : null, span };
    if (letGo) continue;
    if (word) return { paise: null, span: null };
  }
  return null;
}

// A discount said while a card waits ("nahi, 10 rupaye kam"): { said, paise }.
export function parseDiscount(text, state) {
  const tokens = tokenize(text);
  const found = readDiscount(tokens, tag(tokens, buildLexicon(state)));
  return { said: Boolean(found), paise: found?.paise ?? null };
}

// "udhaar se ghatao" -> 'udhaar'; "paise lautaye", "cash" -> 'cash'; anything else -> null.
export function parseRefundAnswer(text) {
  const keys = tokenize(text).map((t) => t.key);
  if (keys.some((k) => UDHAAR.has(k) || /^udhar|^khat/.test(k))) return 'udhaar';
  if (keys.some((k) => CASH.has(k) || PAISE.has(k) || REFUND.has(k) || /^laut|^nagad|^rokh|^parat/.test(k))) return 'cash';
  return null;
}

export function parseUtterance(text, state) {
  const tokens = tokenize(text);
  const keys = new Set(tokens.map((t) => t.key));
  const has = (set) => [...keys].some((k) => set.has(k));
  // Said and not ruled out: "udhaar nahi, cash" is cash.
  const live = (set) => tokens.some((t, i) => set.has(t.key) && !ruledOut(tokens, i));
  const { lang, sure } = detectLang(text, keys);
  const result = {
    intent: 'unknown', lang, langSure: sure, text: tokens.map((t) => t.raw).join(' '),
    customer: null, lines: [], paidMode: null, paid: null, amount: null, cost: null, correction: null, missing: [],
    discount: null, discountMode: null, upiPaid: null, cashPaid: null, refund: null,
  };
  if (!tokens.length) return result;
  // "minus 100", "-2 kilo": a sign is never dropped silently. The sentence is not understood.
  if (/(^|[\s(])[-\u2212\u2013\u2014]\d/.test(text) || has(NEGATIVE)) return result;

  const lex = buildLexicon(state);
  const tags = tag(tokens, lex);
  const supplier = findSupplier(text, tokens, tags); // before customers: a supplier is never a customer
  const found = findCustomers(tokens, tags, lex);
  if (found) {
    result.customer = found.result;
    // The new name as it was written (राजेश), for the Hindi and Marathi question.
    if (found.result.asNew) found.result.asNew = { ...found.result.asNew, local: localFormOf(text, found.result.spoken) || found.result.asNew.local };
    if (found.people.length > 1) result.multiple = found.people;
    found.indexes.forEach((i) => { tags[i] = tags[i] || { type: 'name' }; });
    // "Sunita ne, nahi, Geeta ne": a new name said as a fix after the customer replaces them.
    const fix = findNewName(text, tokens, tags);
    if (fix?.fixed && fix.at > Math.max(...found.indexes)) {
      result.customer = asNewCustomer(fix);
      delete result.multiple;
    }
  }
  const hasItems = tags.some((t) => t?.type === 'item');
  const anyMoney = readMoney(tokens, tags, new Set());

  // 0. Things the app understands but does not save by voice: say so, never save a guess.
  const note = readNote(tokens, tags);
  if (note) result.tendered = note.paise;
  const change = findChange(tokens, tags, anyMoney, note);
  const disc = readDiscount(tokens, tags);
  if (disc?.paise > 0) result.discount = disc.paise;
  if (disc?.percent) { result.discountPercent = disc.percent; result.discountMode = 'percent'; }
  // 0a. What a shopkeeper says besides sales and payments. None of these writes money.
  // Names a customer for the sentence: a known one, a new one, or "who?" is asked later.
  const namedIntent = (intent) => {
    result.intent = intent;
    if (!result.customer) {
      const name = findNewName(text, tokens, tags);
      if (name) result.customer = asNewCustomer(name);
      else result.missing.push('customer');
    }
    if (result.customer?.status === 'ambiguous') result.missing.push('customer_choice');
    return result;
  };
  const periodWord = has(MONTH) ? 'month' : has(WEEK) ? 'week' : has(YESTERDAY) ? 'yesterday' : 'today';
  // Reminder: "Ramesh ko reminder bhejo", "Suresh ko yaad dilao". Said with an amount too
  // ("Suresh ko yaad dilao, 800 baaki hai"): it is still only a nudge, never udhaar.
  if ((has(REMIND) || (has(YAAD) && has(REMIND_VERB))) && !hasItems) return namedIntent('remind');
  // Credit limit: "Ramesh ki limit 500 rakho", "limit 500 kar do Ramesh ki".
  if (has(LIMIT) && !hasItems) {
    namedIntent('set_limit');
    const said = anyMoney.find((m) => m.paise > 0);
    result.amount = said ? said.paise : null;
    if (result.amount === null) result.missing.push('amount');
    return result;
  }
  // Open a khata: "Sunita ka khata dikhao", "Sunitacha khata dakhva".
  if (result.customer && result.customer.status !== 'new' && has(DISPLAY) && has(KHATA_WORD) && !hasItems && !anyMoney.length && !has(PAID)) return namedIntent('show_khata');
  // How long a customer has owed: "Suresh ka udhaar kab se baaki hai", "how long has Suresh owed".
  const asksSince = has(SINCE) || (has(QUESTION) && has(DAYS)) || keys.has('long');
  if (result.customer && asksSince && (has(UDHAAR) || has(BALANCE) || has(OWED)) && !hasItems && !anyMoney.length) return namedIntent('ask_udhaar_age');
  // Asked for something that had run out, or it was not given: "Ramesh ne cheeni maangi par khatam thi",
  // "Ramesh ko cheeni nahi di". Nothing is sold and no money moves; the shortage is noted.
  const goodsTags = [...new Set(tags.filter((t) => t?.type === 'item'))];
  if (goodsTags.length && !has(PAISE)) {
    // "didn't": the apostrophe splits it into "didn t".
    const negAt = (i) => NEG_AFTER.has(tokens[i].key) || tokens[i].key === 'not' || tokens[i].key === 'never' || (tokens[i].key === 't' && /^(didn|couldn|wasn|can|won|don|weren)$/.test(tokens[i - 1]?.raw || ''));
    const outOfStock = has(OUT) || tokens.some((t, i) => negAt(i) && (PAST.has(tokens[i + 1]?.key) || COPULA.has(tokens[i + 1]?.key)))
      || tokens.some((t, i) => negAt(i) && tokens[i + 1]?.key === 'have');
    const asked = has(ASKED) && outOfStock;
    // "udhaar nahi diya", "cash nahi diya" say how it was paid, not what was left unsold.
    const money = (k) => UDHAAR.has(k) || CASH.has(k) || UPI.has(k) || CARD.has(k) || MONEY.has(k);
    // ... and the goods sit right next to it: "cheeni nahi di", "cheeni di nahi", "did not give Ramesh sugar".
    // ("kuch nahi diya" after a sale is nothing paid, not goods held back.)
    const goodsAt = (j) => tags[j]?.type === 'item';
    const refused = tokens.some((t, i) => negAt(i) && (GIVEN.has(tokens[i + 1]?.key) || GIVEN.has(tokens[i - 1]?.key))
      && !money(tokens[i - 1]?.key) && !money(tokens[i + 2]?.key)
      && (goodsAt(i - 1) || (GIVEN.has(tokens[i - 1]?.key) && goodsAt(i - 2)) || (GIVEN.has(tokens[i + 1]?.key) && [2, 3, 4].some((n) => goodsAt(i + n)))));
    if (asked || refused) {
      result.lines = goodsTags.map((g) => ({ itemId: g.itemId, spoken: '', q: null, amount: null }));
      return namedIntent('not_given');
    }
  }
  // "Kal kitna udhaar diya?", "how much udhaar did I give this week": new udhaar given in a period.
  if (!result.customer && !hasItems && has(CREDIT) && has(GIVEN) && has(QUESTION) && !has(WHO) && !has(PEOPLE) && !has(EVERYONE) && !has(NAMES) && !anyMoney.length) {
    return { ...result, intent: 'ask_udhaar_given', period: periodWord };
  }
  // "100 ka note diya" with no goods: it belongs to the sale card that is open, if any.
  if (note && !hasItems && !tags.some((t) => t?.type === 'unit') && !tags.some((t) => t?.type === 'num' && t.span !== note.span)) {
    return { ...result, intent: 'note_given', tendered: note.paise };
  }

  // ("500 ka note diya, baaki wapas kiya": the change handed back, never goods returned.)
  if (has(RETURN) && !change && !note) {
    // "Sunita ne 1 kilo chawal wapas kiya", "ek tel wapas aaya, paise wapas diye": goods come back.
    const used = new Set();
    const lines = readLines(tokens, tags, state, used, { allowByAmount: false });
    if (!lines.length) return { ...result, intent: 'unsupported', reason: 'return' };
    const said = readMoney(tokens, tags, used).find((m) => m.marked && m.paise > 0);
    const owes = tokens.some((t) => UDHAAR.has(t.key) || /^udhar|^khat/.test(t.key));
    const cashBack = has(CASH) || has(REFUND) || (has(PAISE) && (has(PAID) || tokens.some((t) => /^laut/.test(t.key))));
    result.intent = 'return';
    result.lines = lines;
    result.amount = said ? said.paise : null;
    result.refund = owes ? 'udhaar' : cashBack ? 'cash' : null;
    if (result.customer?.status === 'ambiguous') result.missing.push('customer_choice');
    return result;
  }

  // Payment truth by voice: "bank check karo", "kiska paisa nahi aaya", "kitna UPI aaya / atka".
  if (has(BANK) && (has(CHECK) || has(SHOW))) return { ...result, intent: 'bank_check' };
  if (!result.customer && !hasItems && (has(UPI) || has(PAISE) || has(WHO)) && ((has(NEG) && has(NOT_CAME)) || has(STUCK))) {
    return { ...result, intent: 'ask_unpaid_upi' };
  }
  if (!result.customer && !hasItems && has(UPI) && (has(QUESTION) || has(NOT_CAME) || has(TODAY)) && !anyMoney.length) {
    return { ...result, intent: 'ask_upi' };
  }
  // Money told aloud from a payment app: "Paytm se 120 aaye", "PhonePe par 38 mile Sunita ke".
  if (!hasItems && anyMoney.length === 1 && has(NOT_CAME) && tokens.some((t) => PAY_APPS.has(t.key))
    && !has(PAID)) {
    return { ...result, intent: 'upi_arrival', amount: anyMoney[0].paise };
  }
  // "hello", "kya kya kar sakte ho", "what can you do"
  const canYou = /\bcan you\b|\bwhat do you do\b/i.test(text);
  if (!hasItems && !result.customer && !anyMoney.length && (has(HELLO) || canYou || (has(QUESTION) && has(CAN_DO)))) return { ...result, intent: 'help' };

  // "Suresh ka 1000 mein se 300 aa gaya": part of what was owed came in. The money paid is the
  // second number, never the first (that is the old balance, not new udhaar).
  if (!hasItems && result.customer) {
    const nums = tags.map((t, i) => (t?.type === 'num' && t.span.start === i ? t.span : null)).filter(Boolean);
    for (let k = 0; k + 1 < nums.length; k += 1) {
      const between = tokens.slice(nums[k].end, nums[k + 1].start).map((t) => t.key).filter((key) => !MONEY.has(key));
      const outOf = between.length && between.every((key) => OUT_OF.has(key)) && between.some((key) => key === phoneticKey('se') || key === phoneticKey('madhun'));
      const came = tokens.slice(nums[k + 1].end, nums[k + 1].end + 3).some((t) => CAME_IN.has(t.key));
      if (outOf && came) return { ...result, intent: 'payment', amount: Math.round(nums[k + 1].value * 100) };
    }
  }

  // 1. Fix the last entry: "pichla galat hai, teen kilo tha" / "last wala cancel karo".
  const lastPeriod = tokens.some((t, i) => CORRECTION.has(t.key) && TIME_SPAN.has(tokens[i + 1]?.key));
  // "...make it 3 kg instead of 2", "2 ki jagah 3": a replacement of the last entry, never a new sale.
  const instead = has(INSTEAD) || tokens.some((t, i) => t.key === phoneticKey('jagah') && ['ki', 'ke'].map(phoneticKey).includes(tokens[i - 1]?.key));
  if (has(CORRECTION) && !lastPeriod && (!hasItems || has(PAST) || instead) && !(has(QUESTION) && has(BALANCE))) {
    const consumed = new Set();
    // The old number in "instead of 2" / "2 ki jagah" is what was wrong: never the new value.
    // English "instead of 2" has the old number after; "2 ki jagah", "2 ऐवजी", "2 ke badle" before.
    tokens.forEach((t, i) => {
      const nums = tags.filter((x, k) => x?.type === 'num' && x.span.start === k).length;
      if (nums >= 2 && t.key === phoneticKey('not') && tags[i + 1]?.type === 'num') consumed.add(tags[i + 1].span);
      if (nums >= 2 && NEG.has(t.key) && t.key !== phoneticKey('not') && tags[i - 1]?.type === 'num') consumed.add(tags[i - 1].span);
      if (!INSTEAD.has(t.key)) return;
      const after = t.key === phoneticKey('instead');
      for (const k of after ? [i + 1, i + 2] : [i - 1, i - 2]) {
        if (tags[k]?.type === 'num') { consumed.add(tags[k].span); break; }
      }
    });
    const lines = readLines(tokens, tags, state, consumed, { allowByAmount: false });
    const money = readMoney(tokens, tags, consumed);
    // "sab hata do": everything is more than the last entry. Never delete one entry for it.
    if (has(ALL_OF_IT) && !lines.length && !money.length) return result;
    result.intent = 'correct_last';
    result.correction = {
      lines,
      paid: money.length ? money[money.length - 1].paise : null,
      remove: !lines.length && !money.length,
    };
    return result;
  }

  // 2. Questions. Order matters: the more specific question wins.
  const owes = has(UDHAAR) || has(BALANCE);
  if ((has(WHO) || has(PEOPLE) || has(QUESTION)) && has(TOP) && owes && !result.customer) return { ...result, intent: 'ask_top_debtor' };
  // "Kis kis ka udhaar baaki hai", "kiti grahakanche paise baki ahet", "Who owes money?"
  if (owes && !result.customer && !hasItems && (has(WHO) || has(PEOPLE) || has(EVERYONE) || has(NAMES) || has(GRAND_TOTAL))) {
    return { ...result, intent: 'ask_debtors' };
  }
  // "aaj ka profit kitna": answered for the sold items that have a purchase price (and says how many do not).
  if (has(PROFIT) && (has(QUESTION) || has(TODAY) || has(SHOW)) && !hasItems && !result.customer) return { ...result, intent: 'ask_profit', period: periodWord };
  // "kal kitna becha", "is hafte ki bikri": yesterday's or the last 7 days' sales.
  // Also "kal ka total bata do".
  const periodTotal = has(TOTAL) && (has(SHOW) || has(QUESTION));
  if (!result.customer && !hasItems && (has(SOLD) || has(SUMMARY) || periodTotal) && (has(YESTERDAY) || has(WEEK) || has(MONTH)) && !has(TOP) && !anyMoney.length) {
    return { ...result, intent: 'ask_period', period: has(MONTH) ? 'month' : has(WEEK) ? 'week' : 'yesterday' };
  }
  // "aaj ka total batao", "today's total": the day's summary, like "aaj ka hisaab".
  const totalAsked = has(TOTAL) && (has(SHOW) || has(QUESTION)) && !hasItems && !anyMoney.length;
  if (has(TODAY) && (has(SUMMARY) || totalAsked) && !result.customer) return { ...result, intent: 'ask_day_summary' };
  // "is mahine sabse zyada kya bika": the best sellers of that period (today when none is said).
  if (has(TOP) && has(SOLD)) return { ...result, intent: 'ask_top_item', period: periodWord };
  // "Today I sold five eggs and a bread for cash" records a sale: items with a count and no question.
  const recordsSale = hasItems && tags.some((t) => t?.type === 'num') && !has(QUESTION);
  if (has(TODAY) && !result.customer && !recordsSale && (has(SOLD) || (has(QUESTION) && !has(BALANCE)))) return { ...result, intent: 'ask_today' };
  const said = tags.filter((t) => t?.type === 'num');
  const arriving = tokens.some((t) => STOCK_IN.has(t.key) && !STOCK_WORDS.has(t.key));
  // A new price: "gehu ka daam 34 karo", "गव्हाचा भाव 34 करा", "set the price of wheat to 34".
  if (hasItems && has(PRICE) && said.length && !result.customer && !has(QUESTION) && !arriving) {
    const item = tags.find((t) => t?.type === 'item');
    return { ...result, intent: 'set_price', lines: [{ itemId: item.itemId, spoken: '', q: null, amount: null }], amount: Math.round(said[0].span.value * 100) };
  }
  // A shelf count: "gehu 30 kilo bacha hai", "गहू 30 किलो शिल्लक आहे", "30 kg wheat left", "stock mein 30 kilo gehu hai".
  if (hasItems && said.length && !result.customer && !has(QUESTION) && !arriving && !has(PAID) && !has(CREDIT) && !has(PRICE)
    && (has(STOCK_LEFT) || has(STOCK_WORDS) || has(COUNT))) {
    const lines = readLines(tokens, tags, state, new Set(), { allowByAmount: false }).filter((l) => l.itemId && l.q != null);
    if (lines.length) return { ...result, intent: 'stock_count', lines: lines.slice(0, 1) };
  }
  // Expiry: "cheeni ki expiry kab hai?" (that item), "kya expire hone wala hai?" (everything soon).
  if (has(EXPIRY) && !arriving && !said.length && !result.customer) {
    const ids = [...new Set(tags.filter((t) => t?.type === 'item').map((t) => t.itemId))];
    return { ...result, intent: 'ask_expiry', lines: ids.map((itemId) => ({ itemId, spoken: '', q: null, amount: null })) };
  }
  // A question about what an item cost to buy (no quantity, no customer): never a sale.
  if (has(PURCHASE) && hasItems && !result.customer && !tags.some((t) => t?.type === 'num')) {
    const ids = [...new Set(tags.filter((t) => t?.type === 'item').map((t) => t.itemId))];
    return { ...result, intent: 'ask_cost', lines: ids.map((itemId) => ({ itemId, spoken: '', q: null, amount: null })) };
  }
  const asksHowMuchFor = tokens.some((t, i) => (HOW_MUCH.has(t.key) || t.key === 'much') && FOR_PRICE.has(tokens[i + 1]?.key))
    || tokens.some((t) => t.key === 'kitila');
  // A common item that is not in this shop's list yet: say so, and how to add it.
  if (!hasItems && !result.customer && !said.length && (has(PRICE) || has(PURCHASE) || has(QUESTION) || has(STOCK_LEFT) || has(EXPIRY) || asksHowMuchFor)) {
    const known = tokens.map((t) => findCommonItem(t.raw)).find(Boolean);
    if (known) return { ...result, intent: 'ask_not_in_list', itemKey: known.key };
  }
  if (hasItems && (has(PRICE) || (asksHowMuchFor && !has(STOCK_LEFT) && !has(STOCK_WORDS)))) {
    const item = tags.find((t) => t?.type === 'item');
    return { ...result, intent: 'ask_price', lines: [{ itemId: item.itemId, spoken: '', q: null, amount: null }] };
  }
  const hasQuantity = tags.some((t) => t?.type === 'num');
  if (has(REORDER) && !result.customer && !hasQuantity) return { ...result, intent: 'ask_reorder' };
  if (has(LOW) && !hasItems && !result.customer && (has(QUESTION) || has(STOCK_WORDS))) return { ...result, intent: 'ask_low_stock' };

  // How much is in stock: "cheeni kitni bachi hai", "How much sugar is left?", "stock batao".
  // An item with a question but no quantity, no customer and no money is never a sale.
  if (!result.customer && !hasQuantity && !has(PAID) && !has(CREDIT)) {
    if (hasItems && (has(STOCK_LEFT) || has(QUESTION) || has(STOCK_WORDS))) {
      const ids = [...new Set(tags.filter((t) => t?.type === 'item').map((t) => t.itemId))];
      return { ...result, intent: 'ask_stock', lines: ids.map((itemId) => ({ itemId, spoken: '', q: null, amount: null })) };
    }
    if (!hasItems && (has(STOCK_WORDS) || has(STOCK_LEFT)) && (has(QUESTION) || has(SHOW))) return { ...result, intent: 'ask_stock' };
  }
  // Stock coming in with no item named: ask which item and how much, never "not understood".
  if (!hasItems && !result.customer && !hasQuantity && !has(QUESTION) && (has(STOCK_WORDS) || has(STOCK_IN)) && has(ADD_STOCK)) {
    return { ...result, intent: 'stock_in', lines: [], supplier, missing: ['stock_lines'] };
  }
  const plainHisaab = result.customer && has(SUMMARY) && !hasItems && !anyMoney.length && !has(PAID);
  // A question about a known customer and nothing else ("Sunita ka kitna?", "Sunita che kiti?",
  // "How much does Sunita…" when the phone drops "owe") can only be about their khata.
  // (From Trupti's Android app, 10 Dec; now in the website too.)
  const aboutCustomer = result.customer?.status === 'matched' && !hasQuantity && !has(PAID) && !has(CREDIT);
  if ((plainHisaab || (has(QUESTION) && (has(BALANCE) || aboutCustomer))) && !hasItems && !readMoney(tokens, tags, new Set()).some((m) => m.marked)) {
    result.intent = 'ask_balance';
    if (!result.customer) {
      const name = findNewName(text, tokens, tags);
      if (name) result.customer = asNewCustomer(name);
      else result.missing.push('customer');
    }
    return result;
  }

  if (!result.customer) {
    const name = findNewName(text, tokens, tags);
    if (name) result.customer = asNewCustomer(name);
  }

  // 3. Stock arriving: "bees kilo cheeni aayi, 800 rupaye ki". Also for an item that is not
  // in the list yet ("50 kilo wheat aaya"): it stays a stock entry, so the quantity is kept
  // while the shopkeeper adds the new item.
  const addsStock = has(ADD_STOCK) && hasItems && hasQuantity && !has(PAID) && !has(CREDIT) && !has(CASH) && !has(UPI);
  if ((hasItems || hasQuantity) && (has(STOCK_IN) || supplier || addsStock) && !result.customer && !(has(SOLD) && !has(STOCK_IN))) {
    const consumed = new Set();
    const said = readLines(tokens, tags, state, consumed, { allowByAmount: false });
    // An item named again without a quantity is the same goods, not a second line.
    const lines = said.filter((l) => l.q != null || !said.some((x) => x !== l && x.itemId && x.itemId === l.itemId && x.q != null));
    if (hasItems || lines.some((l) => !l.itemId && l.spoken)) {
      result.intent = 'stock_in';
      result.lines = lines;
      result.supplier = supplier;
      const money = readMoney(tokens, tags, consumed);
      const last = money.length ? money[money.length - 1] : null;
      result.cost = last ? last.paise : null;
      // "42 rupaye kilo", "42 ka kilo", "42 per kilo": a rate, so the bill is rate x quantity.
      if (last && lines.length === 1 && lines[0].q !== null) {
        let k = last.span.end;
        if (tags[k]?.type === 'money') k += 1;
        if (CONNECT.has(tokens[k]?.key) || PER.has(tokens[k]?.key)) k += 1;
        if (tags[k]?.type === 'unit') result.cost = Math.round((last.paise * lines[0].q) / Q);
      }
      if (result.lines.some((l) => l.q === null)) result.missing.push('quantity');
      return result;
    }
  }

  // 4. A sale (items mentioned) or a quantity with no item ("ek kilo").
  // Change given back is never a quantity, a price or money paid.
  const consumed = new Set(change ? [change.span] : []);
  if (note) consumed.add(note.span);
  if (disc?.span) consumed.add(disc.span);
  // "kam kar do", "chhoot de do": this "do" is the verb (give), not the number two.
  tokens.forEach((t, i) => { if (t.key === 'do' && ['kar', 'de', 'likh'].includes(tokens[i - 1]?.key) && tags[i]?.type === 'num') consumed.add(tags[i].span); });
  const lines = readLines(tokens, tags, state, consumed, { allowByAmount: true });
  if (lines.length) {
    result.intent = 'sale';
    result.lines = lines;
    if (live(UPI)) result.via = 'upi';
    else if (live(CARD)) result.via = 'card';
    const money = readMoney(tokens, tags, consumed);
    // Amounts that price the goods are never money paid. The read-back shows the total
    // before anything is saved, so a wrong guess here is caught at the card.
    const used = new Set();
    const setPrice = (index, m) => {
      used.add(m);
      if (index < 0 || !lines[index].itemId || lines[index].priceSaid) return;
      lines[index].amount = m.paise;
      lines[index].priceSaid = true;
    };
    // "ek kilo cheeni 45 mein aur ek kilo dal 150 mein", "milk for 60 rupees": each price
    // belongs to the item said just before it (item lines come first, in spoken order).
    const itemTags = [...new Set(tags.filter((t) => t?.type === 'item'))];
    for (const m of money.filter((x) => x.role === 'price')) {
      const before = itemTags.findLastIndex((t) => t.end <= m.span.start);
      setPrice(before >= 0 ? before : lines.length === 1 ? 0 : -1, m);
    }
    // "two kilos of rice at 55 a kilo", "teen sabun, chalis rupaye ka ek": a rate, so the
    // line's price is the rate times the quantity said.
    for (const m of money.filter((x) => x.role === 'rate')) {
      const before = itemTags.findLastIndex((t) => t.end <= m.span.start);
      const l = lines[before >= 0 ? before : lines.length === 1 ? 0 : -1];
      used.add(m);
      if (l && l.itemId && !l.priceSaid && l.q != null) {
        l.amount = Math.round((m.paise * l.q) / Q);
        l.priceSaid = true;
      }
    }
    // "total 85": with one item it is that item's price; with more, it is the bill the
    // item prices already add up to, and never what was paid.
    for (const m of money.filter((x) => x.role === 'total')) {
      setPrice(lines.length === 1 ? 0 : -1, m);
      // "rice and a soap, hundred rupees total": the bill the shopkeeper said, shared over the lines.
      if (lines.length > 1) result.billTotal = m.paise;
    }
    // "aadha kilo chai patti, 200 rupaye, sau diye": an amount with no cue next to one that
    // was paid, on a one-item sale, is that item's price.
    const plain = money.filter((m) => m.role === 'plain');
    if (lines.length === 1 && plain.length === 1 && money.some((m) => m.role === 'paid')) setPrice(0, plain[0]);
    const left = money.filter((m) => !used.has(m));
    // "50 udhaar, baaki cash", "80 rupay udhaar likh do": the number said with udhaar is
    // the udhaar; the rest of the bill was paid. An amount said as paid wins over it.
    const owedMoney = left.find((m) => m.role === 'owed');
    const paidSaid = left.find((m) => m.role === 'paid');
    // "baaki wapas kiya" after a note is the change given back, not "the rest on udhaar".
    const udhaarLive = tokens.some((t, i) => UDHAAR.has(t.key) && !ruledOut(tokens, i) && !(note && (isReturnWord(tokens, i + 1) || isReturnWord(tokens, i - 1))));
    // "50 PhonePe se aur 40 cash", "50 UPI baaki cash": one sale paid two ways. Each amount belongs
    // to the UPI or cash word right next to it ("cash 40" and "40 cash" both work).
    const markers = tokens.map((t, i) => (UPI.has(t.key) ? { i, m: 'upi' } : CASH.has(t.key) ? { i, m: 'cash' } : null)).filter(Boolean);
    if (!owedMoney && markers.some((x) => x.m === 'upi') && markers.some((x) => x.m === 'cash')) {
      const markerFirst = markers[0].i < Math.min(...left.map((m) => m.span.start), Infinity);
      const markerAt = (i) => markers.find((x) => x.i === i)?.m || null;
      const skip = (i, step) => { let k = i; while (tokens[k] && PARTICLE.has(tokens[k].key)) k += step; return k; };
      const kindOf = (m) => {
        let after = m.span.end;
        if (tags[after]?.type === 'money') after += 1;
        const a = markerAt(skip(after, 1));
        const b = markerAt(skip(m.span.start - 1, -1));
        return a && b ? (markerFirst ? b : a) : a || b;
      };
      const kinds = left.map(kindOf);
      const sum = (kind) => left.reduce((t, m, n) => t + (kinds[n] === kind ? m.paise : 0), 0);
      const upi = sum('upi');
      const cash = sum('cash');
      if (kinds.every(Boolean) && (upi > 0 || cash > 0)) {
        result.via = 'upi';
        if (upi > 0 && cash > 0) { result.paidMode = 'amount'; result.paid = upi + cash; result.upiPaid = upi; }
        else if (upi > 0) { result.paidMode = 'all'; result.upiPaid = upi; }
        else { result.paidMode = 'all'; result.cashPaid = cash; }
        if (disc && disc.paise == null && !disc.percent) result.discountMode = 'ask';
        if (result.customer?.status === 'ambiguous') result.missing.push('customer_choice');
        if (lines.some((l) => l.itemId === null)) result.missing.push('item');
        if (lines.some((l) => l.itemId !== null && l.q === null && l.amount === null)) result.missing.push('quantity');
        return result;
      }
    }
    if (owedMoney && !paidSaid) {
      result.paidMode = 'except';
      result.udhaarAmount = owedMoney.paise;
      if (result.customer?.status === 'ambiguous') result.missing.push('customer_choice');
      if (lines.some((l) => l.itemId === null)) result.missing.push('item');
      if (lines.some((l) => l.itemId !== null && l.q === null && l.amount === null)) result.missing.push('quantity');
      return result;
    }
    // "aadha diya" (paid half): a fraction is never a rupee amount. Ask how much was paid.
    const fractionPaid = left.some((m) => m.span.word && m.span.value < 1);
    // "chhoot de di, 40 hi liye": a discount with no amount and one number: they took only that much.
    const toPaid = disc && disc.paise == null && left.length === 1;
    const paidMoney = fractionPaid ? null : paidSaid || left.find((m) => m.marked && m.role !== 'owed') || (left.length === 1 && left[0].role !== 'owed' && (live(UDHAAR) || has(PAID) || toPaid) ? left[0] : null);
    if (disc && disc.paise == null && !disc.percent) result.discountMode = toPaid && paidMoney ? 'toPaid' : 'ask';
    if (fractionPaid) {
      result.paidMode = null;
    } else if (paidMoney) {
      // "500 diye, 240 wapas kiye": 260 was paid.
      const paid = Math.max(paidMoney.paise - (change ? change.paise : 0), 0);
      result.paidMode = paid ? 'amount' : 'none';
      result.paid = paid;
    } else if (live(LATER) || udhaarLive || (keys.has('kuch') && has(NEG) && has(PAID)) || (has(WHEN_LATER) && has(WILL_PAY))) {
      result.paidMode = 'none';
      result.paid = 0;
    } else if (live(CASH) || live(UPI) || live(CARD) || (has(PAISE) && has(PAID)) || (has(ALL) && has(PAID))) {
      result.paidMode = 'all';
    } else if (note) {
      result.paidMode = 'tendered'; // the note paid for it; what the bill is decides paid in full or part
    } else if (!result.customer && live(SOLD)) {
      result.paidMode = 'all'; // "2 kilo cheeni becha": a sale told as done at the counter, with no name, is cash
    }
    if (result.customer?.status === 'ambiguous') result.missing.push('customer_choice');
    if (lines.some((l) => l.itemId === null)) result.missing.push('item');
    if (lines.some((l) => l.itemId !== null && l.q === null && l.amount === null)) result.missing.push('quantity');
    if (!result.paidMode) result.missing.push('paid');
    return result;
  }

  // 5. A payment: no items, but money and a name: "Suresh ne 500 diye".
  const money = readMoney(tokens, tags, consumed);
  // "Vikas ne 500 ki bill par 200 UPI se diye, baaki udhaar": a bill with no items named.
  // What was not paid goes on the customer's udhaar (the read-back shows that amount).
  // The 200 is never a payment towards old udhaar.
  const bill = money.find((m) => m.role === 'total');
  if (bill) {
    const owed = money.find((m) => m.role === 'owed');
    const paidPart = money.find((m) => m.role === 'paid');
    const rest = owed ? owed.paise : paidPart ? bill.paise - paidPart.paise : has(UDHAAR) ? bill.paise : 0;
    if (!result.customer || rest <= 0) return { ...result, intent: 'unsupported', reason: 'bill' };
    result.intent = 'udhaar_add';
    result.amount = rest;
    if (result.customer.status === 'ambiguous') result.missing.push('customer_choice');
    return result;
  }
  // "Sunita ka 50 udhaar likh do": money owed, not money paid. Never turn it into a payment.
  if (result.customer && money.length && has(UDHAAR) && !has(PAID) && !has(UPI) && !has(CASH)) {
    result.intent = 'udhaar_add';
    const pick = money.find((m) => m.marked) || money[0];
    result.amount = pick.paise > 0 ? pick.paise : null;
    if (result.customer.status === 'ambiguous') result.missing.push('customer_choice');
    return result;
  }
  if (result.customer && (money.length || has(PAID))) {
    result.intent = 'payment';
    if (has(UPI)) result.via = 'upi';
    else if (has(CARD)) result.via = 'card';
    // "aadhe paise diye" is half of what is owed, never 50 paise: ask how much instead.
    const pick = money.find((m) => m.marked && !(m.span.word && m.span.value < 1)) || money.find((m) => !(m.span.word && m.span.value < 1));
    const given = pick ? pick.paise - (change ? change.paise : 0) : 0;
    result.amount = given > 0 ? given : null;
    if (result.amount === null && has(ALL) && (has(UDHAAR) || has(PAID))) result.payAll = true;
    if (result.customer.status === 'ambiguous') result.missing.push('customer_choice');
    if (result.amount === null) result.missing.push('amount');
    return result;
  }
  if (money.some((m) => m.marked) && has(PAID)) {
    result.intent = 'payment';
    if (has(UPI)) result.via = 'upi';
    else if (has(CARD)) result.via = 'card';
    result.amount = money.find((m) => m.marked).paise;
    result.missing.push('customer');
    return result;
  }

  return result;
}

// ---------- short answers during a conversation ----------

export function parseYesNo(text) {
  const tokens = tokenize(text);
  const keys = tokens.map((t) => t.key);
  const hasDetails = tokens.some((t) => /\d/.test(t.key) || NUMBERS.has(t.key) || FRACTIONS.has(t.key) || UNITS.has(t.key));
  if (keys.some((k) => NO.has(k))) return { answer: 'no', hasDetails };
  // A yes must be short and must not be a question ("theek hai kya?").
  if (keys.length && keys.length <= 5 && keys.some((k) => YES.has(k)) && !keys.some((k) => QUESTION.has(k))) return { answer: 'yes', hasDetails };
  return { answer: null, hasDetails };
}

// "Gupta", "Station Road wale", "pehle wale": pick one of the customers just offered.
export function pickCustomer(text, state, candidateIds) {
  const tokens = tokenize(text);
  const lex = buildLexicon(state);
  for (const t of tokens) if (ORDINALS.has(t.key) && candidateIds[ORDINALS.get(t.key)]) return candidateIds[ORDINALS.get(t.key)];
  const scores = candidateIds.map((id) => {
    const c = lex.customers.find((x) => x.id === id);
    let score = 0;
    for (const t of tokens) {
      if (c.last && close(t.key, c.last)) score += 3;
      if (c.area.some((a) => a.length > 2 && t.key === a)) score += 2;
    }
    return { id, score };
  });
  const best = Math.max(...scores.map((s) => s.score));
  const winners = scores.filter((s) => s.score === best);
  return best > 0 && winners.length === 1 ? winners[0].id : null;
}

// "300", "teen sau", "kuch nahi", "sab de diye" -> paise, 0, or 'all'.
export function parseAmountAnswer(text) {
  const tokens = tokenize(text);
  const keys = new Set(tokens.map((t) => t.key));
  // The first amount, unless a fix word comes before a later one:
  // "one fifty, no sorry, one twenty" is 120, "sau, nahi, dedh sau" is 150.
  let pick = null;
  for (let i = 0; i < tokens.length; i += 1) {
    const n = readNumber(tokens, i);
    if (!n || (n.word && n.end - n.start === 1 && tokens[i].key === 'do' && tokens.length > 1)) continue;
    if (!pick || tokens.slice(pick.end, n.start).some((t) => SELF_FIX.has(t.key))) pick = n;
    i = n.end - 1;
  }
  if (pick) return Math.round(pick.value * 100);
  if ([...keys].some((k) => ['kuch', 'nahi', 'nahin', 'zero', 'shunya', 'kahi', 'nothing'].map(phoneticKey).includes(k)) || [...keys].some((k) => UDHAAR.has(k) || LATER.has(k))) return 0;
  if ([...keys].some((k) => ALL.has(k) || CASH.has(k) || CARD.has(k))) return 'all';
  return null;
}

// "cash", "UPI se", "udhaar", "baad mein": how a sale was paid, from the words alone.
// Numbers are read by the question being answered, never here.
export function paidWords(text) {
  const tokens = tokenize(text);
  const live = (set) => tokens.some((t, i) => set.has(t.key) && !ruledOut(tokens, i));
  if (live(UPI)) return { mode: 'all', via: 'upi' };
  if (live(CARD)) return { mode: 'all', via: 'card' };
  if (live(CASH)) return { mode: 'all', via: null };
  if (live(UDHAAR) || live(LATER)) return { mode: 'none', via: null };
  return { mode: null, via: null };
}

// "nahi nahi, 3 kilo", "नाही, दोन ब्रेड" said when asked how much was paid: a quantity, not ₹3.
// True when a number is followed by a unit (or, given the shop, one of its items) and no
// money or pay word is said.
export function saysQuantity(text, state = null) {
  const tokens = tokenize(text);
  const tags = state ? tag(tokens, buildLexicon(state)) : [];
  for (let i = 0; i < tokens.length; i += 1) {
    const n = readNumber(tokens, i);
    if (n && (UNITS.has(tokens[n.end]?.key) || tags[n.end]?.type === 'item')) return true;
  }
  return false;
}

// "do kilo", "aadha", "250 gram" -> quantity in thousandths of the item's unit.
export function parseQuantityAnswer(text, item) {
  const tokens = tokenize(text);
  for (let i = 0; i < tokens.length; i += 1) {
    const n = readNumber(tokens, i);
    if (n) return toQuantity(n.value, UNITS.get(tokens[n.end]?.key) || null, item);
  }
  return null;
}

// Does the text contain a number? A lone "do" does not count ("likh do").
// "nahi, teen", "teen", "3 tha": only a number (and no/was words), nothing else.
const BARE_FILLER = keySet(['tha', 'thi', 'the', 'hai', 'hain', 'ahe', 'aahe', 'hota', 'hoti', 'ji', 'bas', 'sirf', 'only']);
export const saysPrice = (text) => tokenize(text).some((t) => PRICE.has(t.key));
// "nahi, 10 rupaye kam", "discount do": does the text mention a discount?
export function saysDiscount(text) {
  const keys = tokenize(text).map((t) => t.key);
  return keys.some((k) => DISCOUNT.has(k)) || keys.some((k, i) => k === 'kam' && i > 0 && (MONEY.has(keys[i - 1]) || /^\d/.test(keys[i - 1]) || NUMBERS.has(keys[i - 1])));
}
export function isBareNumber(text) {
  const tokens = tokenize(text);
  return tokens.some((t) => /^\d/.test(t.key) || NUMBERS.has(t.key) || FRACTIONS.has(t.key))
    && tokens.every((t) => /^\d/.test(t.key) || NUMBERS.has(t.key) || FRACTIONS.has(t.key) || MODIFIERS.has(t.key) || NO.has(t.key) || BARE_FILLER.has(t.key));
}

export function hasNumber(text) {
  return tokenize(text).some((t) => /^\d/.test(t.key) || FRACTIONS.has(t.key) || (NUMBERS.has(t.key) && t.key !== 'do'));
}

// "sabka", "सगळ्यांचे", "everyone": the answer means all customers, not one name.
export function meansEveryone(text) {
  return tokenize(text).some((t) => EVERYONE.has(t.key) || PEOPLE.has(t.key));
}

// "Imran" or "इमरान के नाम" as an answer to "whose name?" -> { name: "Imran", local: "इमरान" }.
// "dono nahi, naya customer Rajesh", "neither, new customer Rajesh": not one of the customers offered.
const NEW_ONE = keySet(['naya', 'nayi', 'naye', 'new', 'nava', 'navi', 'nave', 'navin', 'dono', 'both', 'neither', 'none', 'dogh', 'doghe']);

export function isNewName(text) {
  const skip = keySet(['ke', 'ka', 'ki', 'naam', 'nam', 'par', 'pe', 'ji', 'likho', 'likh', 'do', 'nave', 'navavar', 'naye', 'grahak',
    'customer', 'koi', 'hai', 'is', 'ahe', 'aahe', 'pan']);
  const words = tokenize(text).filter((t) => !skip.has(t.key) && !NEW_ONE.has(t.key) && !NO.has(t.key) && !YES.has(t.key) && !CORRECTION.has(t.key));
  if (!words.length || words.length > 2 || words.some((t) => isVocabulary(t, null) || t.key.length < 3)) return null;
  const name = tidyName(words.map((t) => t.raw).join(' '));
  const local = words.map((t) => localFormOf(text, t.raw)).filter(Boolean).join(' ');
  return { name, local };
}

// Asked "Ramesh Gupta or Ramesh Yadav?": a new name counts only when the answer says
// "no" or "new" too, so a word that is not heard right never makes a customer.
export function saysNewCustomer(text) {
  const keys = tokenize(text).map((t) => t.key);
  if (!keys.some((k) => NO.has(k) || NEW_ONE.has(k))) return null;
  return isNewName(text);
}

// "naya", "new one", "dono nahi": none of the customers offered.
export function saysNone(text) {
  return tokenize(text).some((t) => NO.has(t.key) || NEW_ONE.has(t.key));
}

// "cheeni" -> the item id, if the answer names a known item.
export function parseItemAnswer(text, state) {
  const tokens = tokenize(text);
  const tags = tag(tokens, buildLexicon(state));
  const hit = tags.find((t) => t?.type === 'item');
  return hit ? hit.itemId : null;
}
