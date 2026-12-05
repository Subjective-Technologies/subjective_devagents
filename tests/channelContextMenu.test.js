// TAGGY-3571: right-click a channel in the list -> Rename / Delete.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const source = fs.readFileSync(path.join(__dirname, '../src/renderer.js'), 'utf8');
const styles = fs.readFileSync(path.join(__dirname, '../src/styles.css'), 'utf8');

function extract(pattern) {
  const match = source.match(pattern);
  assert.ok(match, `renderer.js is missing ${pattern}`);
  return match[0];
}

const listCode = [
  extract(/^function ensureConversation\([^]*?^}/m),
  extract(/^function conversationTimestamp\([^]*?^}/m),
  extract(/^function conversationSearchText\([^]*?^}/m),
  extract(/^\/\/ Pinned conversations[^]*?(?=^function conversationUserHue)/m),
  extract(/^function conversationUserHue\([^]*?^}/m),
  extract(/^function conversationUserPillHtml\([^]*?^}/m),
  extract(/^function renderConversationsNow\([^]*?^}/m),
  extract(/^function beginRenameConversation\([^]*?^}/m),
].join('\n');

function harness({ storage = new Map(), confirmAnswer = true } = {}) {
  const dom = new JSDOM('<div id="conversationList"></div><input id="search"><h1 id="top"></h1>');
  const { document } = dom.window;
  const commands = [];
  const confirms = [];
  const opened = [];
  const conversations = new Map([
    ['#subjective', { target: '#subjective', kind: 'channel', label: '#subjective', sortAt: 400 }],
    ['#general', { target: '#general', kind: 'channel', label: '#general', sortAt: 300 }],
    ['alice', { target: 'alice', kind: 'dm', label: 'alice', sortAt: 200 }],
    ['llm:1', { target: 'llm:1', kind: 'llm', label: 'Agent chat', sortAt: 100 }],
  ]);
  const window = dom.window;
  window.confirm = (text) => { confirms.push(text); return confirmAnswer; };
  window.subjectiveChat = {
    executeCommand: async (command, target) => { commands.push({ command, target }); return { ok: true }; },
    renameLlmConversation: async () => ({ ok: true }),
    showConversationContextMenu: (target) => commands.push({ llmMenu: target }),
  };
  const context = vm.createContext({
    document,
    window,
    localStorage: {
      getItem: (key) => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => storage.set(key, String(value)),
    },
    CSS: { escape: (value) => value },
    conversations,
    conversationList: document.getElementById('conversationList'),
    conversationSearch: document.getElementById('search'),
    conversationSearchCount: null,
    topChannel: document.getElementById('top'),
    llmListTotal: 0,
    activeTarget: '#subjective',
    config: { channel: '#subjective' },
    deferConversationRender: false,
    frameTargets: [],
    framesEnabled: () => false,
    escapeHtml: (value) => String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`),
    setActiveTarget: (target) => opened.push(target),
    renderConversations() { context.api.renderConversationsNow(); },
  });
  vm.runInContext(
    `${listCode}\nthis.api = { renderConversationsNow, ensureConversation, showChannelContextMenu, renameChannel, deleteChannel, isChannelHidden, unhideChannel, beginRenameConversation, setActive: (t) => { activeTarget = t; } };`,
    context,
  );
  const row = (target) => document.querySelector(`.conversation-row[data-target="${target}"]`);
  const menu = () => document.querySelector('.channel-context-menu');
  const rightClick = (target) => row(target).dispatchEvent(
    new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 60 }),
  );
  const labelOf = (target) => row(target)?.querySelector('.conversation-label')?.textContent;
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  return { api: context.api, document, window, conversations, storage, commands, confirms, opened, row, menu, rightClick, labelOf, tick };
}

test('right-clicking a channel name opens a Rename / Delete menu at the cursor', () => {
  const h = harness();
  h.api.renderConversationsNow();
  h.rightClick('#general');
  const menu = h.menu();
  assert.ok(menu, 'menu is shown');
  assert.equal(menu.dataset.target, '#general');
  assert.equal(menu.style.left, '40px');
  assert.equal(menu.style.top, '60px');
  const items = [...menu.querySelectorAll('.channel-context-menu-item')].map((item) => [item.dataset.action, item.textContent, item.disabled]);
  assert.deepEqual(items, [['rename', 'Rename…', false], ['delete', 'Delete channel…', false]]);
});

test('LLM chats keep their existing native context menu', () => {
  const h = harness();
  h.api.renderConversationsNow();
  h.rightClick('llm:1');
  assert.equal(h.menu(), null);
  assert.deepEqual(h.commands, [{ llmMenu: 'llm:1' }]);
});

test('Escape and outside clicks close the menu', () => {
  const h = harness();
  h.api.renderConversationsNow();
  h.rightClick('#general');
  h.document.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Escape' }));
  assert.equal(h.menu(), null);
  h.rightClick('#general');
  h.document.body.dispatchEvent(new h.window.MouseEvent('mousedown', { bubbles: true }));
  assert.equal(h.menu(), null);
});

test('Rename… swaps the label for an input and Enter saves the new name', async () => {
  const h = harness();
  h.api.renderConversationsNow();
  h.rightClick('#general');
  h.menu().querySelector('[data-action="rename"]').click();
  assert.equal(h.menu(), null);
  const field = h.row('#general').querySelector('.conversation-rename-input');
  assert.ok(field, 'inline rename field');
  assert.equal(field.value, 'general');
  field.value = 'Team room';
  field.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Enter' }));
  await h.tick();
  assert.equal(h.labelOf('#general'), 'Team room');
  assert.equal(h.conversations.get('#general').target, '#general', 'IRC target is unchanged');
  assert.deepEqual(JSON.parse(h.storage.get('subjective-channel-labels')), { '#general': 'Team room' });
});

test('a channel rename survives a reload and later ensureConversation calls', () => {
  const storage = new Map([['subjective-channel-labels', JSON.stringify({ '#general': 'Team room' })]]);
  const h = harness({ storage });
  h.conversations.delete('#general');
  h.api.ensureConversation('#general', '#general', 'channel');
  assert.equal(h.labelOf('#general'), 'Team room');
});

test('renaming back to the real channel name clears the override; empty names are refused', () => {
  const h = harness();
  h.api.renderConversationsNow();
  assert.equal(h.api.renameChannel('#general', '  ').ok, false);
  h.api.renameChannel('#general', 'Team room');
  h.api.renameChannel('#general', '#general');
  assert.equal(h.conversations.get('#general').label, '#general');
  assert.deepEqual(JSON.parse(h.storage.get('subjective-channel-labels')), {});
});

test('renaming the open channel updates the header', () => {
  const h = harness();
  h.api.renderConversationsNow();
  h.api.renameChannel('#subjective', 'Home');
  assert.equal(h.document.getElementById('top').textContent, 'Home');
});

test('Delete channel… confirms, removes the row, parts the channel and stays hidden', async () => {
  const h = harness();
  h.api.renderConversationsNow();
  h.rightClick('#general');
  h.menu().querySelector('[data-action="delete"]').click();
  await h.tick();
  assert.equal(h.confirms.length, 1);
  assert.match(h.confirms[0], /#general/);
  assert.equal(h.row('#general'), null);
  assert.equal(h.conversations.has('#general'), false);
  assert.deepEqual(h.commands, [{ command: '/part #general', target: '#general' }]);
  assert.equal(h.api.isChannelHidden('#GENERAL'), true);
  assert.deepEqual(JSON.parse(h.storage.get('subjective-hidden-channels')), ['#general']);
  h.api.unhideChannel('#general');
  assert.equal(h.api.isChannelHidden('#general'), false);
});

test('cancelling the confirmation keeps the channel', async () => {
  const h = harness({ confirmAnswer: false });
  h.api.renderConversationsNow();
  const result = await h.api.deleteChannel('#general');
  assert.equal(result.cancelled, true);
  assert.ok(h.row('#general'));
  assert.deepEqual(h.commands, []);
});

test('the default channel cannot be deleted', async () => {
  const h = harness();
  h.api.renderConversationsNow();
  h.rightClick('#subjective');
  assert.equal(h.menu().querySelector('[data-action="delete"]').disabled, true);
  const result = await h.api.deleteChannel('#subjective');
  assert.equal(result.ok, false);
  assert.ok(h.row('#subjective'));
});

test('deleting the open channel falls back to the default channel; DMs are removed without PART', async () => {
  const h = harness();
  h.api.renderConversationsNow();
  h.api.setActive('#general');
  await h.api.deleteChannel('#general');
  assert.deepEqual(h.opened, ['#subjective']);
  h.commands.length = 0;
  await h.api.deleteChannel('alice');
  assert.equal(h.row('alice'), null);
  assert.deepEqual(h.commands, []);
  assert.equal(h.api.isChannelHidden('alice'), false, 'DMs can come back with a new message');
});

test('the menu is styled', () => {
  assert.match(styles, /\.channel-context-menu\s*\{[^}]*position:\s*fixed/);
  assert.match(styles, /\.channel-context-menu-item/);
});
