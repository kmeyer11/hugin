import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseYaml, YamlError } from '../public/js/yaml.js';
import { indexTool, scoreTool } from '../public/js/search.js';

test('parses the real data file', () => {
  const data = parseYaml(readFileSync(new URL('../data/tools.yaml', import.meta.url), 'utf8'));
  assert.ok(data.categories.length >= 11);
  assert.ok(Array.isArray(data.tools));
  for (const c of data.categories) assert.ok(c.id && c.da && c.en, JSON.stringify(c));
});

test('parses the format the importer writes', () => {
  const data = parseYaml(`categories:
  - id: email
    da: Email
    keywords: [mail, "e-mail"]

tools:
  - name: "Behind the Email"
    url: "https://behindtheemail.com/"
    category:
    type: web
    desc: ""
    desc_en: "Email OSINT & Reverse Email Lookup"
    tags: []
    cost:
    opsec: semi   # comment
    review: true
  - name: Two
    url: https://two.test/#anchor
    tags:
      - a
      - 'it''s'
`);
  assert.deepEqual(data.categories[0].keywords, ['mail', 'e-mail']);
  const [a, b] = data.tools;
  assert.equal(a.name, 'Behind the Email');
  assert.equal(a.category, null);
  assert.equal(a.desc, '');
  assert.deepEqual(a.tags, []);
  assert.equal(a.cost, null);
  assert.equal(a.opsec, 'semi');
  assert.equal(a.review, true);
  assert.equal(b.url, 'https://two.test/#anchor');
  assert.deepEqual(b.tags, ['a', "it's"]);
});

test('reports line numbers on bad input', () => {
  assert.throws(() => parseYaml('tools:\n  - name: x\n     url: y\n'), (e) => e instanceof YamlError && e.line === 3);
  assert.throws(() => parseYaml('tools:\n  - name: "open\n'), YamlError);
  assert.throws(() => parseYaml('tools:\n\t- name: x\n'), YamlError);
});

const cat = { id: 'email', da: 'Email', en: 'Email', keywords: ['mail'] };
const tools = [
  { name: 'holehe', tags: ['email'], desc: 'Tjekker om en email er registreret', url: 'https://github.com/megadose/holehe' },
  { name: 'Sherlock', tags: ['username'], desc: 'Brugernavne på tværs af netværk', url: 'https://github.com/sherlock-project/sherlock' },
].map((t) => ({ ...t, index: indexTool(t, t.name === 'holehe' ? cat : null) }));

const hits = (q) => tools.filter((t) => scoreTool(t.index, q) > 0).map((t) => t.name);

test('search matches name, tags, category and substrings', () => {
  assert.deepEqual(hits('sherlock'), ['Sherlock']);
  assert.deepEqual(hits('mail'), ['holehe']);
  assert.deepEqual(hits('brugernavne'), ['Sherlock']);
  assert.deepEqual(hits('email github'), ['holehe']);
  assert.deepEqual(hits(''), []);
});

test('search forgives one typo', () => {
  assert.deepEqual(hits('sherlok'), ['Sherlock']);
  assert.deepEqual(hits('emial'), ['holehe']);
  assert.deepEqual(hits('brugernvane'), ['Sherlock']);
  assert.deepEqual(hits('brgernvne'), []);
  assert.deepEqual(hits('brugernvne'), ['Sherlock']);
});

test('name matches rank above description matches', () => {
  const a = { name: 'Email Finder', tags: [], desc: '', url: 'https://a.test' };
  const b = { name: 'Other', tags: [], desc: 'finds email', url: 'https://b.test' };
  assert.ok(scoreTool(indexTool(a), 'email') > scoreTool(indexTool(b), 'email'));
});

test('a tool in the matching category outranks a passing mention', () => {
  const users = { id: 'username', da: 'Brugernavne', en: 'Usernames', keywords: [] };
  const leak = { name: 'DeHashed', tags: ['brugernavn'], desc: 'Søgning på email, brugernavn, IP', url: 'https://d.test' };
  const tool = { name: 'WhatsMyName', tags: ['brugernavn'], desc: 'Søger et brugernavn på flere sider', url: 'https://w.test' };
  assert.ok(scoreTool(indexTool(tool, users), 'brugernavn') > scoreTool(indexTool(leak), 'brugernavn'));
});
