// BolKhata parser: turns one spoken sentence into a structured request, with no
// API key and no network. It never guesses: anything it cannot pin down is listed
// in `missing`, and the conversation layer asks one short question about it.
//
// Result shape:
//   { intent, lang, customer, lines, paidMode, paid, amount, cost, correction, missing }
//   intent:   sale | payment | stock_in | ask_balance | ask_today | ask_day_summary |
//             ask_low_stock | ask_reorder | ask_top_item | ask_top_debtor | ask_debtors | ask_price | ask_stock |
//             correct_last | unknown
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
  [1.5, ['didshe', 'deedshe']], [2, ['donshe']], [2.5, ['adichshe', 'adeechshe']], [3, ['tinshe', 'teenshe']],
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
  ['kg', ['kilo', 'kilos', 'kg', 'kgs', 'kilogram', 'kilograms', 'kelo', 'केजी']], ['g', ['gram', 'grams', 'gm', 'gms', 'graam']],
  ['litre', ['litre', 'liter', 'litar', 'leetar', 'ltr', 'litres', 'liters', 'l', 'lt', 'lts', 'ltrs']], ['ml', ['ml', 'mili', 'millilitre']],
  ['packet', ['packet', 'packets', 'paket', 'paiket', 'pocket', 'pakit', 'paakit', 'puda', 'pudi', 'pack']],
  ['piece', ['piece', 'pieces', 'pis', 'pcs', 'nag']], ['dozen', ['dozen', 'darjan', 'dajan', 'dazan']],
]);

const MONEY = keySet(['rupaye', 'rupay', 'rupye', 'rupae', 'rupya', 'rupaya', 'rupees', 'rupee', 'rs', 'rupe', 'rupaiya', 'rupaiye', 'rupaye']);
const PAID = keySet(['diye', 'diya', 'die', 'di', 'dile', 'dila', 'dili', 'dilet', 'mile', 'mila', 'mili', 'jama', 'chuka', 'chukaya', 'chukaye', 'chukaye',
  'bhare', 'bhara', 'bharle', 'bharla', 'paid', 'पेड', 'pay', 'gave', 'given', 'chukavle', 'chukvle']);
const UDHAAR = keySet(['क्रेडिट', 'udhaar', 'udhar', 'udhaari', 'udhari', 'khata', 'khate', 'khaate', 'credit', 'baaki', 'baki', 'bakaya']);
const LATER = keySet(['nantar', 'baad', 'baadmein', 'later']);
const CASH = keySet(['cash', 'nagad', 'nakad', 'rokh', 'rokda', 'कैश', 'कॅश']);
// Paid by phone: "UPI se", "GPay kiya", "PhonePe pe". Paid in full, and never a supplier name.
const UPI = keySet(['upi', 'yupi', 'gpay', 'googlepay', 'google', 'phonepe', 'paytm', 'bhim', 'online', 'qr', 'scan', 'scanner',
  'यूपीआई', 'जीपे', 'गूगल', 'फोनपे', 'पेटीएम', 'भीम', 'ऑनलाइन', 'क्यूआर', 'स्कैन']);
// Payment apps named when money is announced: "Paytm se 120 aaye".
const PAY_APPS = keySet(['paytm', 'phonepe', 'gpay', 'googlepay', 'bhim', 'upi', 'पेटीएम', 'फोनपे', 'जीपे', 'भीम', 'यूपीआई']);
const ALL = keySet(['sab', 'sara', 'saara', 'saare', 'pura', 'poora', 'pure', 'poore', 'purna', 'sagla', 'sagle', 'full']);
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
const PROFIT = keySet(['profit', 'munafa', 'munaafa', 'fayda', 'faayda', 'nafa', 'kamai']);
const RETURN = keySet(['wapas', 'vapas', 'waapas', 'vaapas', 'wapis', 'vapis', 'return', 'returned', 'returns', 'lautaya', 'lautai', 'lautaye', 'parat', 'parta', 'रिटर्न']);
const DISCOUNT = keySet(['discount', 'chhoot', 'chhut', 'chut', 'choot', 'concession', 'डिस्काउंट', 'soot', 'suut', 'sut', 'सूट']);
const LESS = keySet(['kam', 'kami', 'कमी', 'less']);
// Money handed back for returned goods: "paise wapas diye", "refund".
const REFUND = keySet(['refund', 'refunded']);
const PARTICLE = keySet(['se', 'pe', 'par', 'mein', 'me', 'ne', 'ka', 'ki', 'ke', 'by', 'via', 'through']);
const PRICE_FOR = keySet(['mein', 'me', 'main', 'madhe', 'mdhe', 'for', 'at', 'में', 'मे', 'मैं']);
// Payment truth by voice.
const NOT_CAME = keySet(['आए', 'aaya', 'aaye', 'aayi', 'aala', 'aale', 'aali', 'mila', 'mile', 'came', 'come', 'received', 'arrived']);
const NEG = keySet(['nahi', 'nahin', 'nai', 'nahi', 'nahee', 'nahu', 'nahit', 'not', 'never']);
const STUCK = keySet(['atka', 'atke', 'atki', 'ataka', 'pending', 'unpaid', 'missing', 'stuck', 'adakla', 'adakle']);
const BANK = keySet(['bank', 'baink', 'bnk']);
const CHECK = keySet(['check', 'chek', 'jaanch', 'janch', 'jaancho', 'tapas', 'tapasa', 'verify', 'match', 'milao', 'milan']);
const HELLO = keySet(['hello', 'namaste', 'namaskar', 'helo', 'help', 'madad']);
const CAN_DO = keySet(['sakte', 'sakta', 'sakti', 'shakto', 'features', 'feature']);
const COUNT = keySet(['ginti', 'ginati', 'count', 'counted', 'mojni', 'mojli', 'mojla']);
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
const CREDIT = keySet(['udhaar', 'udhar', 'udhaari', 'udhari', 'credit', 'क्रेडिट', 'khata', 'khate', 'khaate']);
const PRICE = keySet(['daam', 'dam', 'rate', 'रेट', 'प्राइस', 'bhav', 'bhaav', 'kimat', 'keemat', 'price', 'cost', 'costs']);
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
const CORRECTION = keySet(['pichla', 'pichhla', 'pichli', 'pichhli', 'pichle', 'pichhle', 'last', 'aakhri', 'akhri', 'magcha', 'maghcha',
  'magchi', 'maghchi', 'magche', 'maghche', 'galat', 'galti', 'chuk', 'chukla', 'chukli', 'chukle', 'chukicha', 'chukichi', 'wrong', 'cancel', 'hatao', 'hata', 'radd', 'mitao', 'undo']);
const YES = keySet(['haan', 'han', 'haa', 'ha', 'hanji', 'haanji', 'ji', 'jee', 'theek', 'thik', 'sahi', 'ho', 'hoy', 'hoi', 'barobar',
  'bilkul', 'yes', 'yeah', 'yup', 'ok', 'okay', 'save', 'likh', 'likho', 'chalega', 'done', 'correct', 'right', 'achha', 'accha']);
// Not in YES on purpose: "hmm" is someone thinking, not agreeing, and must never save an entry.
const NO = keySet(['nahi', 'nahin', 'nai', 'na', 'naa', 'nako', 'galat', 'ruko', 'ruk', 'cancel', 'mat', 'no', 'nope', 'wrong', 'chukicha', 'chuk', 'thamb']);
const CONNECT = keySet(['ka', 'ki', 'ke', 'chi', 'cha', 'che', 'chya', 'of', 'vala', 'vali', 'vale', 'wala', 'wali', 'wale']);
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
  'she', 'they', 'someone', 'somebody', 'wait', 'bas', 'chhodo', 'chodo', 'rehne', 'rahne', 'sorry', 'minute']);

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
    const words = new Set([...(item.aliases || []), ...(LOANWORDS[item.key] || []), ...(known ? known.aliases : []),
      item.names?.roman, item.names?.en, item.names?.hi, item.names?.mr].filter(Boolean));
    for (const w of words) {
      const keys = tokenize(w).map((t) => t.key);
      if (keys.length) phrases.push({ itemId: item.id, keys });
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
  if (!used) return null;
  return { value: total + (current ?? 0), start, end: i, word: !/^\d/.test(tokens[start].key) };
}

// ---------- tagging ----------

function tag(tokens, lex) {
  const tags = tokens.map(() => null);
  const spans = [];

  for (let i = 0; i < tokens.length;) {
    const n = readNumber(tokens, i);
    if (n) {
      spans.push(n);
      for (let j = n.start; j < n.end; j += 1) tags[j] = { type: 'num', span: n };
      i = n.end;
    } else i += 1;
  }

  tokens.forEach((t, i) => {
    if (!tags[i] && UNITS.has(t.key)) tags[i] = { type: 'unit', unit: UNITS.get(t.key) };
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
      const fuzzyOk = (key, word) => key === word || (!lex.names.has(key) && !ENGLISH.has(key) && !SOLD.has(key) && !PAID.has(key) && !STOCK_IN.has(key) && !NOT_CAME.has(key) && close(key, word));
      const ok = p.keys.length === 1 ? fuzzyOk(slice[0].key, p.keys[0]) : slice.every((t, j) => t.key === p.keys[j]);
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
    if (tags[i] || FUNCTION.has(tokens[i].key) || lex.names.has(tokens[i].key)) continue;
    const key = tokens[i].key;
    const base = ITEM_ENDINGS.filter((e) => key.endsWith(e)).map((e) => key.slice(0, -e.length)).find((b) => b.length >= 3);
    const p = base && lex.phrases.find((ph) => ph.keys.length === 1 && close(base, ph.keys[0]));
    if (p) tags[i] = { type: 'item', itemId: p.itemId, start: i, end: i + 1 };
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
    // A small count and a word nobody knows ("ek Dairy Milk"): kept, so the word can be asked about.
    const unknownWord = !next && span.value <= 20 && !UPI.has(nextKey) && nextKey && !isVocabulary(tokens[span.end], null) && /^[\p{L}\p{M}]{3,}$/u.test(tokens[span.end].raw);
    const keep = ['unit', 'item', 'money'].includes(next?.type) || brand || unknownWord || PAID.has(nextKey) || UDHAAR.has(nextKey) || prev?.type === 'item';
    if (!keep) tags[span.start] = null;
  }
  return tags;
}

function findCustomers(tokens, tags, lex) {
  const hits = [];
  tokens.forEach((t, i) => {
    if (tags[i] && tags[i].type !== 'num') return;
    for (const c of lex.customers) {
      const matchesFirst = close(t.key, c.first) || NAME_SUFFIXES.some((s) => t.key === c.first + s);
      const matchesLast = c.last && (close(t.key, c.last) || NAME_SUFFIXES.some((s) => t.key === c.last + s));
      if (matchesFirst || matchesLast) hits.push({ i, id: c.id, part: matchesFirst ? 'first' : 'last' });
    }
  });
  if (!hits.length) return null;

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
  return { result: ids.length === 1 ? { status: 'matched', id: ids[0] } : { status: 'ambiguous', ids, spoken }, indexes, people };
}

function isVocabulary(token, tag) {
  const k = token.key;
  return Boolean(tag) || FUNCTION.has(k) || NUMBERS.has(k) || MONEY.has(k) || PAID.has(k) || UDHAAR.has(k) || STOCK_IN.has(k)
    || QUESTION.has(k) || BALANCE.has(k) || TODAY.has(k) || SOLD.has(k) || LOW.has(k) || REORDER.has(k) || YES.has(k)
    || NO.has(k) || CORRECTION.has(k) || CASH.has(k) || ALL.has(k) || LATER.has(k) || CONNECT.has(k) || UNITS.has(k) || /\d/.test(k)
    || STOCK_WORDS.has(k) || STOCK_LEFT.has(k) || SHOW.has(k) || PRICE.has(k) || PEOPLE.has(k) || EVERYONE.has(k) || NAMES.has(k) || WHO.has(k)
    // "20 PhonePe se", "20 UPI baaki cash", "10 discount": how it was paid, never a new item.
    || UPI.has(k) || DISCOUNT.has(k) || LESS.has(k);
}

// The Devanagari word the shopkeeper actually said for a name we only have in
// Latin letters ("imran" -> "इमरान", "imranne" -> "इमरान"), so a new customer added
// in Hindi or Marathi keeps the spelling Chrome heard.
export function localFormOf(text, latin) {
  const want = phoneticKey(latin);
  const words = String(text).normalize('NFC').split(/[^ऀ-ॣ०-ॿ]+/).filter(Boolean);
  for (const w of words) {
    if (phoneticKey(transliterateWord(w)) === want) return w;
    if (w.endsWith('ने') && phoneticKey(transliterateWord(w.slice(0, -2))) === want) return w.slice(0, -2);
    if (w.endsWith('ांनी') && phoneticKey(transliterateWord(`${w.slice(0, -4)}ा`)) === want) return `${w.slice(0, -4)}ा`;
  }
  return '';
}
const newName = (text, latin) => ({ name: tidyName(latin), local: localFormOf(text, latin) });

// A name the shop does not know yet: the word before ne / ko / ka ("Imran ne ..."),
// or a first word with the Marathi "-ne" stuck on ("Imranne ...").
function findNewName(text, tokens, tags) {
  const marks = (t) => Boolean(t) && (PARTICLES.has(t.key) || RESPECT.has(t.key) || EN_MARKERS.has(t.key));
  for (let i = 0; i < tokens.length - 1; i += 1) {
    if (isVocabulary(tokens[i], tags[i]) || UPI.has(tokens[i].key) || tokens[i].key.length < 3) continue;
    // "Mehta ne", "Mehta yanni", "Mehta bought", or with a title between: "Mehta bhai ne".
    if (marks(tokens[i + 1]) || (TITLES.has(tokens[i + 1].key) && marks(tokens[i + 2]))) return newName(text, tokens[i].raw);
  }
  // The ending joined to the name: "Mehtane" (Marathi ne), "मेहतांनी" (respectful, mehtaannee).
  const first = tokens[0];
  if (first && !tags[0]) {
    const raw = first.raw;
    const stem = /.{3}aannee$/.test(raw) ? raw.slice(0, -4) : raw.length > 5 && /ne$/.test(raw) ? raw.slice(0, -2) : null;
    if (stem && !isVocabulary({ key: phoneticKey(stem) }, null)) return newName(text, stem);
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
    if (SUPPLIER_BEFORE.has(tokens[i].key)) {
      from = i;
      while (i - from < 3 && nameWord(from - 1)) from -= 1;
      to = i;
    } else if (SUPPLIER_AFTER.has(tokens[i].key)) {
      to = i + 1;
      while (to - i <= 3 && nameWord(to)) to += 1;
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
      if (span) { value = span.value; consumed.add(span); }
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
      if (span) { value = span.value; consumed.add(span); }
    }

    // Right: ITEM [ka] [unit] ("ek tel ka packet"), or ITEM [number] [unit] ("cheeni do kilo")
    let k = it.end;
    if (k < tokens.length && CONNECT.has(tokens[k].key) && tags[k + 1]?.type === 'unit') k += 1;
    if (!unit && tags[k]?.type === 'unit') unit = tags[k].unit;
    if (value === null && amount === null) {
      const span = spanStartingAt(it.end);
      if (span && tags[span.end]?.type !== 'money' && !PAID.has(tokens[span.end]?.key)) {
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
    consumed.add(span);
    lines.push({ itemId: null, spoken, q: Math.round(span.value * Q), unit: tags[span.end].unit, amount: null });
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
    found.push({ paise: Math.round(span.value * 100), marked, span });
  }
  return found;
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
    if (!word && !LESS.has(tokens[d].key)) continue;
    let j = d - 1;
    while (j >= 0 && CONNECT.has(tokens[j].key)) j -= 1;
    if (j >= 0 && tags[j]?.type === 'money') j -= 1;
    const left = j >= 0 && tags[j]?.type === 'num' && tags[j].span.end - 1 === j ? tags[j].span : null;
    const right = word && tags[d + 1]?.type === 'num' && tags[d + 1].span.start === d + 1 ? tags[d + 1].span : null;
    const span = left || right;
    if (span) return { paise: span.value > 0 ? Math.round(span.value * 100) : null, span };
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
    if (found.people.length > 1) result.multiple = found.people;
    found.indexes.forEach((i) => { tags[i] = tags[i] || { type: 'name' }; });
  }
  const hasItems = tags.some((t) => t?.type === 'item');
  const anyMoney = readMoney(tokens, tags, new Set());

  // 0. Things the app understands but does not save by voice: say so, never save a guess.
  const disc = readDiscount(tokens, tags);
  if (disc?.paise > 0) result.discount = disc.paise;
  if (has(RETURN)) {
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

  // 1. Fix the last entry: "pichla galat hai, teen kilo tha" / "last wala cancel karo".
  const lastPeriod = tokens.some((t, i) => CORRECTION.has(t.key) && TIME_SPAN.has(tokens[i + 1]?.key));
  if (has(CORRECTION) && !lastPeriod && (!hasItems || has(PAST)) && !(has(QUESTION) && has(BALANCE))) {
    const consumed = new Set();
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
  // "aaj ka profit kitna": the app knows sales, not profit (purchase costs are often missing).
  if (has(PROFIT) && (has(QUESTION) || has(TODAY) || has(SHOW)) && !hasItems && !result.customer) return { ...result, intent: 'unsupported', reason: 'profit' };
  // "kal kitna becha", "is hafte ki bikri": yesterday's or the last 7 days' sales.
  if (!result.customer && !hasItems && (has(SOLD) || has(SUMMARY)) && (has(YESTERDAY) || has(WEEK)) && !anyMoney.length) {
    return { ...result, intent: 'ask_period', period: has(WEEK) ? 'week' : 'yesterday' };
  }
  if (has(TODAY) && has(SUMMARY) && !result.customer) return { ...result, intent: 'ask_day_summary' };
  if (has(TOP) && has(SOLD)) return { ...result, intent: 'ask_top_item' };
  if (has(TODAY) && !result.customer && (has(SOLD) || (has(QUESTION) && !has(BALANCE)))) return { ...result, intent: 'ask_today' };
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
      if (name) result.customer = { status: 'new', ...name };
      else result.missing.push('customer');
    }
    return result;
  }

  if (!result.customer) {
    const name = findNewName(text, tokens, tags);
    if (name) result.customer = { status: 'new', ...name };
  }

  // 3. Stock arriving: "bees kilo cheeni aayi, 800 rupaye ki". Also for an item that is not
  // in the list yet ("50 kilo wheat aaya"): it stays a stock entry, so the quantity is kept
  // while the shopkeeper adds the new item.
  const addsStock = has(ADD_STOCK) && hasItems && hasQuantity && !has(PAID) && !has(CREDIT) && !has(CASH) && !has(UPI);
  if ((hasItems || hasQuantity) && (has(STOCK_IN) || supplier || addsStock) && !result.customer && !(has(SOLD) && !has(STOCK_IN))) {
    const consumed = new Set();
    const lines = readLines(tokens, tags, state, consumed, { allowByAmount: false });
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
  const consumed = new Set();
  if (disc?.span) consumed.add(disc.span);
  // "kam kar do", "chhoot de do": this "do" is the verb (give), not the number two.
  tokens.forEach((t, i) => { if (t.key === 'do' && ['kar', 'de', 'likh'].includes(tokens[i - 1]?.key) && tags[i]?.type === 'num') consumed.add(tags[i].span); });
  const lines = readLines(tokens, tags, state, consumed, { allowByAmount: true });
  if (lines.length) {
    result.intent = 'sale';
    result.lines = lines;
    if (has(UPI)) result.via = 'upi';
    const money = readMoney(tokens, tags, consumed);
    // "40 rupaye mein", "80 mein diya": a price for the goods, not money paid. With one item
    // it becomes that line's amount; the read-back shows the total before anything is saved.
    const priceFor = money.find((m) => PRICE_FOR.has(tokens[tags[m.span.end]?.type === 'money' ? m.span.end + 1 : m.span.end]?.key));
    if (priceFor && lines.length === 1 && lines[0].itemId) {
      lines[0].amount = priceFor.paise;
      lines[0].q = lines[0].q ?? null;
      lines[0].priceSaid = true;
    }
    const left = money.filter((m) => m !== priceFor);
    // "50 udhaar, baaki cash": the number said with udhaar is the udhaar; the rest was paid.
    const owedMoney = left.find((m) => UDHAAR.has(tokens[m.span.end]?.key) || (tags[m.span.end]?.type === 'money' && UDHAAR.has(tokens[m.span.end + 1]?.key)));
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
        if (disc && disc.paise == null) result.discountMode = 'ask';
        if (result.customer?.status === 'ambiguous') result.missing.push('customer_choice');
        if (lines.some((l) => l.itemId === null)) result.missing.push('item');
        if (lines.some((l) => l.itemId !== null && l.q === null && l.amount === null)) result.missing.push('quantity');
        return result;
      }
    }
    if (owedMoney && (has(CASH) || has(UPI) || has(ALL) || keys.has('baaki') || keys.has('baki'))) {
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
    const paidMoney = fractionPaid ? null : left.find((m) => m.marked) || (left.length === 1 && (has(UDHAAR) || has(PAID) || toPaid) ? left[0] : null);
    if (disc && disc.paise == null) result.discountMode = toPaid && paidMoney ? 'toPaid' : 'ask';
    if (fractionPaid) {
      result.paidMode = null;
    } else if (paidMoney) {
      result.paidMode = 'amount';
      result.paid = paidMoney.paise;
    } else if (has(LATER) || has(UDHAAR) || (keys.has('kuch') && has(NEG) && has(PAID)) || (has(WHEN_LATER) && has(WILL_PAY))) {
      result.paidMode = 'none';
      result.paid = 0;
    } else if (has(CASH) || has(UPI) || (has(PAISE) && has(PAID)) || (has(ALL) && has(PAID))) {
      result.paidMode = 'all';
    }
    if (result.customer?.status === 'ambiguous') result.missing.push('customer_choice');
    if (lines.some((l) => l.itemId === null)) result.missing.push('item');
    if (lines.some((l) => l.itemId !== null && l.q === null && l.amount === null)) result.missing.push('quantity');
    if (!result.paidMode) result.missing.push('paid');
    return result;
  }

  // 5. A payment: no items, but money and a name: "Suresh ne 500 diye".
  const money = readMoney(tokens, tags, consumed);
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
    const pick = money.find((m) => m.marked) || money[0];
    result.amount = pick && pick.paise > 0 ? pick.paise : null;
    if (result.amount === null && has(ALL) && (has(UDHAAR) || has(PAID))) result.payAll = true;
    if (result.customer.status === 'ambiguous') result.missing.push('customer_choice');
    if (result.amount === null) result.missing.push('amount');
    return result;
  }
  if (money.some((m) => m.marked) && has(PAID)) {
    result.intent = 'payment';
    if (has(UPI)) result.via = 'upi';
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
  for (let i = 0; i < tokens.length; i += 1) {
    const n = readNumber(tokens, i);
    if (n && !(n.word && n.end - n.start === 1 && tokens[i].key === 'do' && tokens.length > 1)) return Math.round(n.value * 100);
  }
  if ([...keys].some((k) => ['kuch', 'nahi', 'nahin', 'zero', 'shunya', 'kahi', 'nothing'].map(phoneticKey).includes(k)) || [...keys].some((k) => UDHAAR.has(k) || LATER.has(k))) return 0;
  if ([...keys].some((k) => ALL.has(k) || CASH.has(k))) return 'all';
  return null;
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
export function isNewName(text) {
  const skip = keySet(['ke', 'ka', 'ki', 'naam', 'nam', 'par', 'pe', 'ji', 'likho', 'likh', 'do', 'nave', 'navavar', 'naye', 'grahak']);
  const words = tokenize(text).filter((t) => !skip.has(t.key) && !NO.has(t.key) && !YES.has(t.key) && !CORRECTION.has(t.key));
  if (!words.length || words.length > 2 || words.some((t) => isVocabulary(t, null) || t.key.length < 3)) return null;
  const name = tidyName(words.map((t) => t.raw).join(' '));
  const local = words.map((t) => localFormOf(text, t.raw)).filter(Boolean).join(' ');
  return { name, local };
}

// "cheeni" -> the item id, if the answer names a known item.
export function parseItemAnswer(text, state) {
  const tokens = tokenize(text);
  const tags = tag(tokens, buildLexicon(state));
  const hit = tags.find((t) => t?.type === 'item');
  return hit ? hit.itemId : null;
}
