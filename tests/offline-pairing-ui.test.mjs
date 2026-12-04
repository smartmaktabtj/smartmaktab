import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bindOfflinePairingActions } from '../shared/offline-pairing-ui.mjs';

function node() {
  const handlers = {};
  return { textContent: '', dataset: {}, disabled: false, value: '', hidden: false,
    addEventListener: (type, handler) => { handlers[type] = handler; },
    focus() {}, click() { return handlers.click?.(); }, fire(type, event = {}) { return handlers[type]?.(event); } };
}

function setup(context, pairRequest = null) {
  const nodes = { fileInput: node(), codeInput: node(), chooseButton: node(), issueButton: node(), createButton: node(), importButton: node(), statusNode: node() };
  nodes.fileInput.files = [];
  const actions = bindOfflinePairingActions({ ...nodes, getContext: () => context, getPairRequest: () => pairRequest,
    setPairRequest: () => {}, onStateChange: () => {} });
  return { nodes, actions };
}
const request = { request: { requestId: '70000000-0000-4000-8000-000000000004', confirmationCode: 'ABCD1234' } };

test('the phone refuses to issue a grant for an unverified member even when the button is enabled', async () => {
  let issued = 0, saved = 0;
  const { nodes } = setup({ accessToken: 'token', organizationId: '22222222-2222-4222-8222-222222222222', cabinetId: 'school-teacher',
    memberAllowed: false, issue: async () => { issued++; }, nativeSave: async () => 'ok', saveFile: () => { saved++; } });
  nodes.issueButton.disabled = false;
  nodes.codeInput.value = 'ABCD1234';
  // The UI state callback may be stale, so the click handler itself must re-check membership.
  await nodes.issueButton.fire('click');
  assert.equal(issued, 0, 'no grant request is sent for a member without verified access');
  assert.equal(saved, 0);
  assert.equal(nodes.statusNode.dataset.state, 'error');
});

test('a skipped legacy record produces a warning while the grant files are still saved', async () => {
  const saved = [];
  const { nodes } = setup({ accessToken: 'token', organizationId: '22222222-2222-4222-8222-222222222222', cabinetId: 'school-teacher', memberAllowed: true,
    issue: async () => ({ grant: { format: 'g' }, data: { format: 'd' }, itemCount: 1, skippedUnownedCount: 2, expiresAt: '2026-12-01T10:00:00.000Z' }),
    nativeSave: async () => 'ok', saveFile: name => saved.push(name) }, request);
  nodes.codeInput.value = 'ABCD1234';
  await nodes.issueButton.fire('click');
  assert.equal(saved.length, 2, 'both files are still produced');
  assert.equal(nodes.statusNode.dataset.state, 'ok');
  assert.match(nodes.statusNode.textContent, /2 сабт ба ин файл дохил нашуданд/, 'the skipped count is visible and says they are not in the file');
  assert.match(nodes.statusNode.textContent, /бетағйир монд/, 'the user is told the old data stays untouched');
  assert.match(nodes.statusNode.textContent, /исбот карда наметавонад/, 'the warning does not pretend the app knows the owner');
  assert.doesNotMatch(nodes.statusNode.textContent, /соҳиби маълумот бояд/, 'it does not promise an owner-confirmation flow that does not exist');
});

test('a successful export without skipped records shows no legacy warning', async () => {
  const { nodes } = setup({ accessToken: 'token', organizationId: '22222222-2222-4222-8222-222222222222', cabinetId: 'school-teacher', memberAllowed: true,
    issue: async () => ({ grant: { format: 'g' }, data: { format: 'd' }, itemCount: 3, skippedUnownedCount: 0, expiresAt: '2026-12-01T10:00:00.000Z' }),
    nativeSave: async () => 'ok', saveFile: () => {} }, request);
  nodes.codeInput.value = 'ABCD1234';
  await nodes.issueButton.fire('click');
  assert.equal(nodes.statusNode.dataset.state, 'ok');
  assert.doesNotMatch(nodes.statusNode.textContent, /сабти кӯҳна/);
});
