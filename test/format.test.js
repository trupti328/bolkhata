import { test } from 'node:test';
import assert from 'node:assert/strict';
import { timeOf, dayOf, personName, placeName, qty } from '../public/lib/format.js';

const at = (h, m) => new Date(2026, 10, 28, h, m).toISOString();

test('times use 0-9 digits and words in the chosen language', () => {
  assert.equal(timeOf(at(11, 57), 'mr'), 'सकाळी 11:57');
  assert.equal(timeOf(at(14, 5), 'mr'), 'दुपारी 2:05');
  assert.equal(timeOf(at(18, 30), 'mr'), 'संध्याकाळी 6:30');
  assert.equal(timeOf(at(21, 0), 'hi'), 'रात 9:00');
  assert.equal(timeOf(at(2, 15), 'hi'), 'रात 2:15');
  assert.equal(timeOf(at(9, 40), 'hi'), 'सुबह 9:40');
  assert.match(timeOf(at(11, 57), 'en'), /^11:57\s?am$/i);
});

test('dates use 0-9 digits in Hindi and Marathi', () => {
  assert.match(dayOf(at(10, 0), 'mr'), /^28 /);
  assert.match(dayOf(at(10, 0), 'hi'), /^28 /);
});

test('names and areas follow the language, falling back to Latin', () => {
  const sunita = { name: 'Sunita Deshmukh', nameLocal: 'सुनीता देशमुख', area: 'Shivaji Nagar', areaLocal: 'शिवाजी नगर' };
  const typed = { name: 'Kavya Rao', nameLocal: '', area: 'MG Road', areaLocal: '' };
  assert.equal(personName(sunita, 'mr'), 'सुनीता देशमुख');
  assert.equal(personName(sunita, 'hi'), 'सुनीता देशमुख');
  assert.equal(personName(sunita, 'en'), 'Sunita Deshmukh');
  assert.equal(placeName(sunita, 'mr'), 'शिवाजी नगर');
  assert.equal(personName(typed, 'mr'), 'Kavya Rao');
});

test('English plurals: 3 packets, 1 packet, 20 litres', () => {
  assert.equal(qty(3000, 'packet', 'en'), '3 packets');
  assert.equal(qty(1000, 'packet', 'en'), '1 packet');
  assert.equal(qty(20000, 'litre', 'en'), '20 litres');
  assert.equal(qty(3000, 'packet', 'mr'), '3 पाकीट');
});
