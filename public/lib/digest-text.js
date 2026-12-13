// Words for the nightly report and its alerts, in Hindi, Marathi and English.
// Kept apart from ui-text.js: one place per feature, and every alert kind has all three languages
// (a test checks that).
import { rupee, personName, itemName, timeOf, UNIT_LABEL } from './format.js';
import { findCustomer, findItem } from './ledger.js';

const LOCALE = { hi: 'hi-IN', mr: 'mr-IN', en: 'en-IN' };
export const weekdayOf = (date, lang) => new Date(date).toLocaleDateString(LOCALE[lang] || 'en-IN', { weekday: 'long' });

export const DIGEST_TEXT = {
  hi: {
    compareTitle: 'तुलना', alertsTitle: 'ध्यान दें', pastTitle: 'पिछली रातों के हिसाब', noAlerts: 'आज कुछ अजीब नहीं दिखा ✔',
    cmp: { yesterday: 'कल से', lastWeekday: (wd) => `पिछले ${wd} से`, week: '7 दिन, पिछले 7 से', month: 'यह महीना अब तक', year: 'यह साल अब तक' },
    usual: (wd, amt) => `आम ${wd}: ${amt}`, bills: (n) => `${n} बिल`, alerts: (n) => `${n} ⚠`,
    noteTitle: (sales, pct) => `आज का हिसाब: ${sales}${pct}`, alertTitle: '⚠ पैसों में गड़बड़?', morningTitle: (day) => `${day} का हिसाब`,
    weekLine: (amt, pct) => `इस हफ़्ते ${amt}${pct}`, monthLine: (amt, pct) => `इस महीने ${amt}${pct}`, more: (n) => `और ${n} बातें`,
    k: {
      overpaid: (a, x) => (a.owed > 0
        ? `${x.who} पर ${rupee(a.owed)} बाकी था, ${rupee(a.amount)} दिए: ${rupee(a.extra)} ज़्यादा।${a.slip ? ' एक शून्य ज़्यादा?' : ''} लौटाएँ या एडवांस रखें।`
        : `${x.who} ने ${rupee(a.amount)} दिए, कुछ बाकी नहीं था: एडवांस में रखा।`),
      big_change: (a) => `${rupee(a.bill)} के बिल पर ${rupee(a.amount)} का नोट: ${rupee(a.change)} छुट्टे लौटाए। गल्ला देख लें।`,
      upi_more: (a, x) => `${rupee(a.expected)} के बिल पर UPI ${rupee(a.amount)} आया${x.by}: ${rupee(a.diff)} ज़्यादा।${a.slip ? ' एक शून्य ज़्यादा?' : ''}`,
      upi_less: (a, x) => `${rupee(a.expected)} के बिल पर UPI ${rupee(a.amount)} आया${x.by}: ${rupee(a.diff)} कम।${a.slip ? ' एक शून्य छूटा?' : ''}`,
      upi_unknown: (a, x) => `UPI ${rupee(a.amount)} आया${x.by}, इसका कोई बिल नहीं।`,
      upi_missing: (a, x) => `UPI ${rupee(a.amount)}${x.by} (बिल ${x.time}) बैंक में नहीं आया।`,
      upi_waiting: (a, x) => `UPI ${rupee(a.amount)}${x.by} (बिल ${x.time}) अभी तक नहीं दिखा।`,
      upi_twice: (a) => `${a.payer} ने ${a.minutes} मिनट में ${rupee(a.amount)} दो बार दिए। एक लौटाना है?`,
      big_bill: (a, x) => `${x.time} पर ${rupee(a.amount)} का बिल; आम बिल ${rupee(a.usualBill)} का होता है। सही सुना?`,
      odd_rate: (a, x) => `${x.item} ${rupee(a.rate)}/${x.unit} पर बिका; दाम ${rupee(a.price)}/${x.unit} है।`,
      big_discount: (a, x) => `${rupee(a.subtotal)} के बिल पर ${a.pct}% छूट (${rupee(a.amount)})${x.by}।`,
      undone: (a) => `${a.count} एंट्री हटाई गईं जिनमें ${rupee(a.amount)} मिले थे, बदले में कुछ नहीं लिखा।`,
      over_limit: (a, x) => `${x.who} पर ${rupee(a.amount)} बाकी, लिमिट ${rupee(a.limit)} से ज़्यादा।`,
      cash_refund: (a, x) => `वापसी पर ${rupee(a.amount)} नकद लौटाए${x.by}।`,
      late_entry: (a) => `रात 12 से सुबह 5 के बीच ${a.count} पैसों वाली एंट्री (${rupee(a.amount)})।`,
      cost_jump: (a, x) => `${x.item} ${rupee(a.perUnit)}/${x.unit} में आया, पिछली बार ${rupee(a.before)}: ${a.up}% महँगा।`,
      old_udhaar: (a, x) => `${x.who} का ${rupee(a.amount)} उधार आज ${a.days} दिन पुराना हो गया।`,
      slow_day: (a, x) => `बिक्री ${rupee(a.amount)}; आम ${x.weekday} को ${rupee(a.usual)} होती है।`,
    },
  },
  mr: {
    compareTitle: 'तुलना', alertsTitle: 'लक्ष द्या', pastTitle: 'मागच्या रात्रींचे हिशोब', noAlerts: 'आज काही वेगळे दिसले नाही ✔',
    cmp: { yesterday: 'कालपेक्षा', lastWeekday: (wd) => `मागच्या ${wd}पेक्षा`, week: '7 दिवस, आधीच्या 7 पेक्षा', month: 'हा महिना आतापर्यंत', year: 'हे वर्ष आतापर्यंत' },
    usual: (wd, amt) => `नेहमीचा ${wd}: ${amt}`, bills: (n) => `${n} बिले`, alerts: (n) => `${n} ⚠`,
    noteTitle: (sales, pct) => `आजचा हिशोब: ${sales}${pct}`, alertTitle: '⚠ पैशांत गडबड?', morningTitle: (day) => `${day} चा हिशोब`,
    weekLine: (amt, pct) => `या आठवड्यात ${amt}${pct}`, monthLine: (amt, pct) => `या महिन्यात ${amt}${pct}`, more: (n) => `आणखी ${n} गोष्टी`,
    k: {
      overpaid: (a, x) => (a.owed > 0
        ? `${x.who} कडे ${rupee(a.owed)} बाकी होते, ${rupee(a.amount)} दिले: ${rupee(a.extra)} जास्त.${a.slip ? ' एक शून्य जास्त?' : ''} परत द्या किंवा ॲडव्हान्स ठेवा.`
        : `${x.who} ने ${rupee(a.amount)} दिले, काही बाकी नव्हते: ॲडव्हान्स म्हणून ठेवले.`),
      big_change: (a) => `${rupee(a.bill)} च्या बिलावर ${rupee(a.amount)} ची नोट: ${rupee(a.change)} सुट्टे परत दिले. गल्ला तपासा.`,
      upi_more: (a, x) => `${rupee(a.expected)} च्या बिलावर UPI ${rupee(a.amount)} आले${x.by}: ${rupee(a.diff)} जास्त.${a.slip ? ' एक शून्य जास्त?' : ''}`,
      upi_less: (a, x) => `${rupee(a.expected)} च्या बिलावर UPI ${rupee(a.amount)} आले${x.by}: ${rupee(a.diff)} कमी.${a.slip ? ' एक शून्य राहिले?' : ''}`,
      upi_unknown: (a, x) => `UPI ${rupee(a.amount)} आले${x.by}, त्याचे बिल नाही.`,
      upi_missing: (a, x) => `UPI ${rupee(a.amount)}${x.by} (बिल ${x.time}) बँकेत आले नाहीत.`,
      upi_waiting: (a, x) => `UPI ${rupee(a.amount)}${x.by} (बिल ${x.time}) अजून दिसले नाहीत.`,
      upi_twice: (a) => `${a.payer} ने ${a.minutes} मिनिटांत ${rupee(a.amount)} दोनदा दिले. एक परत करायचे?`,
      big_bill: (a, x) => `${x.time} ला ${rupee(a.amount)} चे बिल; नेहमीचे बिल ${rupee(a.usualBill)} चे असते. बरोबर ऐकले?`,
      odd_rate: (a, x) => `${x.item} ${rupee(a.rate)}/${x.unit} ने विकले; किंमत ${rupee(a.price)}/${x.unit} आहे.`,
      big_discount: (a, x) => `${rupee(a.subtotal)} च्या बिलावर ${a.pct}% सूट (${rupee(a.amount)})${x.by}.`,
      undone: (a) => `${rupee(a.amount)} मिळालेल्या ${a.count} नोंदी काढल्या, त्याऐवजी काही लिहिले नाही.`,
      over_limit: (a, x) => `${x.who} कडे ${rupee(a.amount)} बाकी, मर्यादा ${rupee(a.limit)} पेक्षा जास्त.`,
      cash_refund: (a, x) => `परत आलेल्या मालासाठी ${rupee(a.amount)} रोख परत दिले${x.by}.`,
      late_entry: (a) => `रात्री 12 ते पहाटे 5 दरम्यान ${a.count} पैशांच्या नोंदी (${rupee(a.amount)}).`,
      cost_jump: (a, x) => `${x.item} ${rupee(a.perUnit)}/${x.unit} ला आले, मागच्या वेळी ${rupee(a.before)}: ${a.up}% महाग.`,
      old_udhaar: (a, x) => `${x.who} ची ${rupee(a.amount)} उधारी आज ${a.days} दिवस जुनी झाली.`,
      slow_day: (a, x) => `विक्री ${rupee(a.amount)}; नेहमीच्या ${x.weekday} ला ${rupee(a.usual)} असते.`,
    },
  },
  en: {
    compareTitle: 'Compared', alertsTitle: 'Look at these', pastTitle: 'Past nights', noAlerts: 'Nothing odd today ✔',
    cmp: { yesterday: 'vs yesterday', lastWeekday: (wd) => `vs last ${wd}`, week: '7 days vs the 7 before', month: 'This month so far', year: 'This year so far' },
    usual: (wd, amt) => `Usual ${wd}: ${amt}`, bills: (n) => `${n} bills`, alerts: (n) => `${n} ⚠`,
    noteTitle: (sales, pct) => `Today's khata: ${sales}${pct}`, alertTitle: '⚠ Money looks wrong?', morningTitle: (day) => `Khata for ${day}`,
    weekLine: (amt, pct) => `This week ${amt}${pct}`, monthLine: (amt, pct) => `This month ${amt}${pct}`, more: (n) => `${n} more`,
    k: {
      overpaid: (a, x) => (a.owed > 0
        ? `${x.who} owed ${rupee(a.owed)} and paid ${rupee(a.amount)}: ${rupee(a.extra)} extra.${a.slip ? ' An extra zero?' : ''} Give it back or keep it as advance.`
        : `${x.who} paid ${rupee(a.amount)} with nothing owed: kept as advance.`),
      big_change: (a) => `A ${rupee(a.amount)} note for a ${rupee(a.bill)} bill: ${rupee(a.change)} change given. Check the drawer.`,
      upi_more: (a, x) => `UPI ${rupee(a.amount)} came${x.by} for a ${rupee(a.expected)} bill: ${rupee(a.diff)} extra.${a.slip ? ' An extra zero?' : ''}`,
      upi_less: (a, x) => `UPI ${rupee(a.amount)} came${x.by} for a ${rupee(a.expected)} bill: ${rupee(a.diff)} short.${a.slip ? ' A zero missing?' : ''}`,
      upi_unknown: (a, x) => `UPI ${rupee(a.amount)} came${x.by} with no bill for it.`,
      upi_missing: (a, x) => `UPI ${rupee(a.amount)}${x.by} (bill at ${x.time}) never reached the bank.`,
      upi_waiting: (a, x) => `UPI ${rupee(a.amount)}${x.by} (bill at ${x.time}) not seen yet.`,
      upi_twice: (a) => `${a.payer} paid ${rupee(a.amount)} twice in ${a.minutes} min. Return one?`,
      big_bill: (a, x) => `A ${rupee(a.amount)} bill at ${x.time}; a usual bill is ${rupee(a.usualBill)}. Heard right?`,
      odd_rate: (a, x) => `${x.item} sold at ${rupee(a.rate)}/${x.unit}; its price is ${rupee(a.price)}/${x.unit}.`,
      big_discount: (a, x) => `${a.pct}% off (${rupee(a.amount)}) a ${rupee(a.subtotal)} bill${x.by}.`,
      undone: (a) => `${a.count} entries with ${rupee(a.amount)} taken were undone, nothing saved instead.`,
      over_limit: (a, x) => `${x.who} owes ${rupee(a.amount)}, over the ${rupee(a.limit)} limit.`,
      cash_refund: (a, x) => `${rupee(a.amount)} cash given back for returned goods${x.by}.`,
      late_entry: (a) => `${a.count} money entries between midnight and 5 am (${rupee(a.amount)}).`,
      cost_jump: (a, x) => `${x.item} cost ${rupee(a.perUnit)}/${x.unit}, ${a.up}% more than last time (${rupee(a.before)}).`,
      old_udhaar: (a, x) => `${x.who}'s udhaar of ${rupee(a.amount)} is ${a.days} days old today.`,
      slow_day: (a, x) => `Sales ${rupee(a.amount)}; a usual ${x.weekday} is ${rupee(a.usual)}.`,
    },
  },
};

// One alert as a sentence. state gives names; a payer from the UPI app is used when no customer is known.
export function alertText(alert, state, lang = 'hi') {
  const T = DIGEST_TEXT[lang] || DIGEST_TEXT.en;
  const customer = alert.customerId ? findCustomer(state, alert.customerId) : null;
  const who = personName(customer, lang) || alert.payer || '';
  const item = alert.itemId ? findItem(state, alert.itemId) : null;
  const x = {
    who, by: who ? ` (${who})` : '', time: timeOf(alert.at, lang),
    item: itemName(item, lang), unit: item ? UNIT_LABEL[item.unit]?.[lang] || item.unit : '',
    weekday: weekdayOf(alert.at, lang),
  };
  const say = T.k[alert.kind];
  return say ? say(alert, x) : alert.kind;
}

// "▲ 12%" / "▼ 30%" / "" (nothing to compare with).
export const pctText = (pct) => (pct == null ? '' : pct === 0 ? ' =' : ` ${pct > 0 ? '▲' : '▼'} ${Math.abs(pct)}%`);

// The 9 pm notification: the day's sales against yesterday, the week on Sundays, the month on its
// last day, then the loudest alerts. { title, body }.
export function nightNote(digest, state, lang = 'hi', day = new Date()) {
  const T = DIGEST_TEXT[lang] || DIGEST_TEXT.en;
  const c = digest.compare;
  const lines = [];
  if (day.getDay() === 0) lines.push(T.weekLine(rupee(c.week.sales.now), pctText(c.week.sales.pct)));
  const lastOfMonth = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getDate() === 1;
  if (lastOfMonth) lines.push(T.monthLine(rupee(c.month.sales.now), pctText(c.month.sales.pct)));
  const loud = digest.alerts.filter((a) => a.level !== 'info');
  lines.push(...loud.slice(0, 2).map((a) => `⚠ ${alertText(a, state, lang)}`));
  if (loud.length > 2) lines.push(T.more(loud.length - 2));
  return { title: T.noteTitle(rupee(digest.stats.sales), pctText(c.yesterday.sales.pct)), body: lines.join('\n') };
}

// The Today tab's dashboard: the period switch, the big number's sentence, the tiles, the chart,
// and a short title for each alert card (the long sentence above sits under it).
export const DASH_TEXT = {
  hi: {
    periods: { day: 'आज', week: '7 दिन', month: 'महीना', year: 'साल' },
    sales: { day: 'आज की बिक्री', week: '7 दिन की बिक्री', month: 'इस महीने की बिक्री', year: 'इस साल की बिक्री' },
    vs: { day: 'कल से', week: 'पिछले 7 दिन से', month: 'पिछले महीने इन्हीं दिनों से', year: 'पिछले साल इन्हीं दिनों से' },
    weekdayVs: (wd) => `पिछले ${wd} से`,
    more: (vs, amt) => `${vs} ${amt} ज़्यादा`, less: (vs, amt) => `${vs} ${amt} कम`, same: (vs) => `${vs} कोई फ़र्क नहीं`,
    none: 'तुलना के लिए पहले का हिसाब नहीं',
    tiles: { cash: 'नकद आया', upi: 'UPI आया', given: 'उधार दिया', collected: 'उधार वापस आया' },
    chart: { day: 'पिछले 7 दिन', week: 'पिछले 7 दिन', month: 'इस महीने, हर दिन', year: 'इस साल, हर महीना' },
    avg: (amt) => `औसत ${amt}`, tip: (when, amt, bills) => `${when}: ${amt} · ${bills} बिल`,
    ok: 'ठीक है', small: (n) => (n === 1 ? 'और 1 छोटी बात' : `और ${n} छोटी बातें`),
    title: {
      overpaid: 'बाकी से ज़्यादा दिए', big_change: 'बड़ा नोट, बड़े छुट्टे', upi_more: 'UPI ज़्यादा आया', upi_less: 'UPI कम आया',
      upi_unknown: 'UPI आया, बिल नहीं', upi_missing: 'UPI बैंक में नहीं', upi_waiting: 'UPI अभी नहीं दिखा', upi_twice: 'दो बार पैसे दिए',
      big_bill: 'बहुत बड़ा बिल', odd_rate: 'अलग रेट पर बिका', big_discount: 'बड़ी छूट', undone: 'पैसे वाली एंट्री हटाई',
      over_limit: 'उधार लिमिट पार', cash_refund: 'नकद वापसी', late_entry: 'आधी रात की एंट्री', cost_jump: 'माल महँगा आया',
      old_udhaar: 'उधार पुराना हो गया', slow_day: 'आज बिक्री कम',
    },
  },
  mr: {
    periods: { day: 'आज', week: '7 दिवस', month: 'महिना', year: 'वर्ष' },
    sales: { day: 'आजची विक्री', week: '7 दिवसांची विक्री', month: 'या महिन्याची विक्री', year: 'या वर्षाची विक्री' },
    vs: { day: 'कालपेक्षा', week: 'आधीच्या 7 दिवसांपेक्षा', month: 'मागच्या महिन्यात याच दिवसांपेक्षा', year: 'मागच्या वर्षी याच दिवसांपेक्षा' },
    weekdayVs: (wd) => `मागच्या ${wd}पेक्षा`,
    more: (vs, amt) => `${vs} ${amt} जास्त`, less: (vs, amt) => `${vs} ${amt} कमी`, same: (vs) => `${vs} फरक नाही`,
    none: 'तुलनेसाठी आधीचा हिशोब नाही',
    tiles: { cash: 'रोख आले', upi: 'UPI आले', given: 'उधारी दिली', collected: 'उधारी परत आली' },
    chart: { day: 'मागचे 7 दिवस', week: 'मागचे 7 दिवस', month: 'या महिन्यात, रोज', year: 'या वर्षी, दर महिना' },
    avg: (amt) => `सरासरी ${amt}`, tip: (when, amt, bills) => `${when}: ${amt} · ${bills} बिले`,
    ok: 'ठीक आहे', small: (n) => (n === 1 ? 'आणखी 1 छोटी गोष्ट' : `आणखी ${n} छोट्या गोष्टी`),
    title: {
      overpaid: 'बाकीपेक्षा जास्त दिले', big_change: 'मोठी नोट, मोठे सुट्टे', upi_more: 'UPI जास्त आले', upi_less: 'UPI कमी आले',
      upi_unknown: 'UPI आले, बिल नाही', upi_missing: 'UPI बँकेत नाही', upi_waiting: 'UPI अजून दिसले नाही', upi_twice: 'दोनदा पैसे दिले',
      big_bill: 'खूप मोठे बिल', odd_rate: 'वेगळ्या दराने विकले', big_discount: 'मोठी सूट', undone: 'पैशांची नोंद काढली',
      over_limit: 'उधारी मर्यादा पार', cash_refund: 'रोख परत', late_entry: 'मध्यरात्रीची नोंद', cost_jump: 'माल महाग आला',
      old_udhaar: 'उधारी जुनी झाली', slow_day: 'आज विक्री कमी',
    },
  },
  en: {
    periods: { day: 'Today', week: '7 days', month: 'Month', year: 'Year' },
    sales: { day: "Today's sales", week: 'Sales, last 7 days', month: 'Sales this month', year: 'Sales this year' },
    vs: { day: 'yesterday', week: 'the 7 days before', month: 'the same days last month', year: 'the same days last year' },
    weekdayVs: (wd) => `last ${wd}`,
    more: (vs, amt) => `${amt} more than ${vs}`, less: (vs, amt) => `${amt} less than ${vs}`, same: (vs) => `Same as ${vs}`,
    none: 'Nothing earlier to compare with',
    tiles: { cash: 'Cash in', upi: 'UPI in', given: 'Udhaar given', collected: 'Udhaar paid back' },
    chart: { day: 'Last 7 days', week: 'Last 7 days', month: 'This month, day by day', year: 'This year, month by month' },
    avg: (amt) => `Average ${amt}`, tip: (when, amt, bills) => `${when}: ${amt} · ${bills} bills`,
    ok: 'Done', small: (n) => (n === 1 ? '1 small thing' : `${n} small things`),
    title: {
      overpaid: 'Paid more than owed', big_change: 'Big note, big change', upi_more: 'UPI came in extra', upi_less: 'UPI came in short',
      upi_unknown: 'UPI with no bill', upi_missing: 'UPI not in the bank', upi_waiting: 'UPI not seen yet', upi_twice: 'Paid twice',
      big_bill: 'Unusually big bill', odd_rate: 'Sold at an odd rate', big_discount: 'Big discount', undone: 'Money entries undone',
      over_limit: 'Over the udhaar limit', cash_refund: 'Cash refund', late_entry: 'Late-night entries', cost_jump: 'Stock cost went up',
      old_udhaar: 'Udhaar getting old', slow_day: 'Slow day',
    },
  },
};

// The one number an alert card shows big: the extra or short money, the change given, else the amount.
export const alertFigure = (a) => a.extra ?? a.diff ?? a.change ?? a.amount ?? 0;
