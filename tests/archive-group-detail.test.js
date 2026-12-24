import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mount } from '../src/js/archive-group-detail.js';

function fixture({ enabled = true, confirm = true, fail } = {}) {
    const elements = {};
    const field = id => elements[id] ??= { style: {}, value: '', closest: () => null };
    const group = { name: 'events', enabled, topicFilter: ['old/#'], lastValType: 'MEMORY',
        archiveType: 'NONE', queueType: 'NONE' };
    const actions = [];
    const errors = [];
    const graphqlClient = {
        getTypeFields: async () => new Set(),
        async query(query, { input }) {
            if (query.includes('GetArchiveGroup')) return { archiveGroup: { ...group, deployed: group.enabled } };
            const action = input ? 'update' : query.includes('disable(') ? 'disable' : 'enable';
            actions.push(action);
            if (fail === action) return { archiveGroup: { [action]: { success: false, message: action + ' failed' } } };
            if (input) Object.assign(group, input);
            else group.enabled = action === 'enable';
            return { archiveGroup: { [action]: { success: true } } };
        }
    };
    let manager;
    mount({
        document: { addEventListener() {}, getElementById: field, querySelectorAll: () => [field('card')] },
        window: { graphqlClient, validateNameInput: () => null },
        ui: {
            confirm: async opts => { actions.push(opts.confirmLabel); return confirm; },
            markPageSaved: () => actions.push('saved'),
            showError: message => errors.push(message),
            clearError() {}, success() {}
        },
        expose({ ArchiveGroupDetailManager }) {
            manager = Object.create(ArchiveGroupDetailManager.prototype);
            manager.groupName = group.name;
            manager.groupData = { ...group };
        },
        ready() {}
    });
    manager.renderStatus();
    field('group-topic-filter').value = 'new/#';
    field('group-last-val-type').value = 'MEMORY';
    field('group-archive-type').value = 'NONE';
    field('group-queue-type').value = 'NONE';
    field('group-retained-only').checked = true;
    return { manager, field, actions, errors, group };
}

test('database connection uses the shared form layout when shown again', async () => {
    const { manager, field } = fixture();
    manager.loadConnectionNames = async () => [];
    const group = field('database-connection-group');
    await manager.updateDatabaseConnectionOptions();
    assert.equal(group.style.display, 'none');
    field('group-archive-type').value = 'POSTGRES';
    await manager.updateDatabaseConnectionOptions();
    assert.equal(group.style.display, '');
});

test('manual toggles refresh status and hint without replacing edits', async () => {
    const { manager, field, actions } = fixture();
    for (const enabled of [false, true]) {
        await manager.toggleEnabled();
        assert.equal(field('archive-enabled-hint').hidden, !enabled);
        assert.equal(field('status-deployed').textContent, enabled ? 'Yes' : 'No');
        assert.equal(field('group-topic-filter').value, 'new/#');
        assert.equal(field('group-retained-only').checked, true);
    }
    assert.deepEqual(actions, ['disable', 'enable']);
});

test('invalid input never prompts or disables', async () => {
    const { manager, field, actions, errors } = fixture();
    field('group-topic-filter').value = '';
    await manager.saveGroup();
    assert.deepEqual(actions, []);
    assert.match(errors[0], /topic filter/);
});

for (const [scenario, options, mutations] of [
    ['cancel', { confirm: false }, []],
    ['disable failure', { fail: 'disable' }, ['disable']],
    ['update failure', { fail: 'update' }, ['disable', 'update']]
]) {
    test(scenario + ' preserves the unsaved draft', async () => {
        const { manager, field, actions, errors } = fixture(options);
        await manager.saveGroup();
        assert.deepEqual(actions, ['Disable & Save', ...mutations]);
        assert.equal(field('group-topic-filter').value, 'new/#');
        assert.equal(field('group-retained-only').checked, true);
        assert.equal(field('toggle-btn').textContent, options.fail === 'update' ? 'Enable' : 'Disable');
        assert.equal(field('card').inert, false);
        assert.equal(field('save-btn').disabled, false);
        assert.deepEqual(errors, options.fail ? [options.fail + ' failed'] : []);
    });
}

for (const enabled of [true, false]) {
    test('save leaves archive disabled when initially ' + (enabled ? 'enabled' : 'disabled'), async () => {
        const { manager, field, actions, errors, group } = fixture({ enabled });
        await Promise.all([manager.saveGroup(), manager.saveGroup(), manager.toggleEnabled()]);
        assert.deepEqual(errors, []);
        assert.deepEqual(actions, [...(enabled ? ['Disable & Save', 'disable'] : []), 'update', 'saved']);
        assert.deepEqual(group.topicFilter, ['new/#']);
        assert.equal(group.retainedOnly, true);
        assert.equal(group.enabled, false);
        assert.equal(field('toggle-btn').textContent, 'Enable');
        assert.equal(field('archive-enabled-hint').hidden, true);
        assert.equal(field('page-title').textContent, 'events');
    });
}
