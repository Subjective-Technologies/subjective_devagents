// TAGGY-3619: chat tabs must keep the default arrow cursor (no hand) and
// show an accent-coloured hover highlight that follows the site theme.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'styles.css'), 'utf8');

function ruleBody(selector) {
  const start = css.indexOf(`${selector} {`);
  assert.notStrictEqual(start, -1, `rule ${selector} not found`);
  return css.slice(start, css.indexOf('}', start));
}

for (const selector of ['.conversation-row', '.drawer-tab']) {
  test(`${selector} uses the default cursor, not a hand`, () => {
    const body = ruleBody(selector);
    assert.match(body, /cursor:\s*default/);
    assert.doesNotMatch(body, /cursor:\s*pointer/);
  });
}

test('conversation row hover highlight uses theme accent', () => {
  assert.match(ruleBody('.conversation-row:hover:not(.active) > td'), /var\(--accent-soft\)/);
  assert.match(ruleBody('.conversation-row:hover:not(.active) > td:first-child'), /var\(--accent\)/);
});

test('drawer tab hover highlight uses theme accent', () => {
  const body = ruleBody('.drawer-tab:hover:not(.active)');
  assert.match(body, /var\(--accent-soft\)/);
  assert.match(body, /var\(--accent\)/);
});
