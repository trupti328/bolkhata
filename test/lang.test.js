import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startLang, followSpeech } from '../public/lib/lang.js';
import { respond } from '../public/lib/dialog.js';
import { buildSampleState } from '../public/lib/seed.js';

const shop = buildSampleState(new Date(2026, 10, 28, 15, 0, 0));
const said = (text, lang = 'hi', lock = false) => respond(shop, null, text, { lang, lock });

test('Auto starts in the phone or browser language', () => {
  assert.equal(startLang(['mr-IN', 'en-US']), 'mr');
  assert.equal(startLang(['en-US', 'hi']), 'en');
  assert.equal(startLang(['hi-IN']), 'hi');
  assert.equal(startLang(['fr-FR', 'de']), 'hi');
  assert.equal(startLang([]), 'hi');
});

test('Auto follows the language that was spoken', () => {
  assert.equal(followSpeech('auto', 'hi', said('Sunilne teen litre doodh ghetla, paise nantar deil')), 'mr');
  assert.equal(followSpeech('auto', 'mr', said('Sunita ka kitna baaki hai?', 'mr')), 'hi');
  assert.equal(followSpeech('auto', 'hi', said('How much sugar is left?')), 'en');
  assert.equal(followSpeech('auto', 'en', said('सुनीताचे किती बाकी आहे?', 'en')), 'mr');
});

test('Auto keeps the language for answers that do not show one', () => {
  for (const answer of ['Gupta', '300', 'cheeni']) {
    assert.equal(followSpeech('auto', 'mr', said(answer, 'mr')), 'mr', answer);
  }
  // A conversation in progress keeps its language: "haan" does not switch it.
  const asked = said('Ramesh ne 200 diye', 'mr');
  const yes = respond(shop, asked.pending, 'Yadav', { lang: 'mr' });
  assert.equal(followSpeech('auto', 'hi', yes), 'hi');
});

test('a locked mode never switches on its own', () => {
  assert.equal(followSpeech('mr', 'mr', said('How much sugar is left?')), 'mr');
  assert.equal(followSpeech('hi', 'hi', said('Sunilne teen litre doodh ghetla, paise nantar deil')), 'hi');
});

test('a locked mode replies in its own language, whatever is spoken', () => {
  assert.equal(said('Sunita ka kitna baaki hai?', 'mr', true).say, 'सुनीता देशमुख यांचे 350 रुपये बाकी आहेत.');
  assert.equal(said('सुनीताचे किती बाकी आहे?', 'hi', true).say, 'सुनीता देशमुख का 350 रुपये बाकी है।');
  assert.equal(said('Sunita ka kitna baaki hai?', 'en', true).say, 'Sunita Deshmukh owes ₹350.');
});

test('Auto replies in the language spoken', () => {
  assert.equal(said('Sunita ka kitna baaki hai?', 'mr').say, 'सुनीता देशमुख का 350 रुपये बाकी है।');
});
