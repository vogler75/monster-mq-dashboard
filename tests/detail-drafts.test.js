import assert from 'node:assert/strict';
import { test } from 'node:test';

async function fixture(page, query, timers = {}) {
    const { mount } = await import('../src/js/' + page + '-detail.js');
    const fields = {};
    const field = id => fields[id] ??= { style: {}, value: 'draft' };
    const errors = [];
    const ui = {
        confirmDelete: async () => true, showError: error => errors.push(error),
        success() {}, setLoading() {}, clearError() {}
    };
    let manager;
    mount({
        document: { addEventListener() {}, getElementById: field },
        ui, window: { ui, graphqlClient: { query } }, ...timers,
        expose(bindings) {
            const name = Object.keys(bindings).find(key => /^[A-Z].*Detail(Manager)?$/.test(key));
            manager = Object.create(bindings[name].prototype);
        },
        ready() {}
    });
    manager.client = { query };
    return { manager, errors, field };
}

test('Kafka startup polling leaves edited server settings and streams intact', async () => {
    let poll;
    let stopped = false;
    let request;
    const { manager, field } = await fixture('kafka-server', async query => {
        request = query;
        return { kafkaServer: { status: 'RUNNING' } };
    }, {
        setInterval(callback) { poll = callback; return 42; },
        clearInterval(id) { stopped = id === 42; }
    });
    field('server-status').classList = { add() {} };
    manager.renderServerStatus({ status: 'STARTING' });
    field('server-host').value = 'edited host';
    field('streams-table-body').innerHTML = 'edited streams';
    await poll();
    assert.doesNotMatch(request, /streams|host/);
    assert.equal(field('server-status').textContent, 'RUNNING');
    assert.equal(field('server-host').value, 'edited host');
    assert.equal(field('streams-table-body').innerHTML, 'edited streams');
    assert.equal(stopped, true);
});

for (const [page, mutation, collection, remove, render] of [
    ['mqtt-client', 'mqttClient', 'mqttClients', 'confirmDeleteAddress', 'renderClientInfo'],
    ['i3x-client', 'i3xClient', 'i3xClients', 'deleteAddress', 'renderClientInfo'],
    ['opcua-device', 'opcUaDevice', 'opcUaDevices', 'confirmDeleteAddress', 'renderDevice'],
    ['opcua-server', 'opcUaServer', 'opcUaServers', 'deleteAddress', 'renderServerInfo'],
    ['plc4x-client', 'plc4xDevice', 'plc4xClients', 'confirmDeleteAddress', 'renderClient'],
    ['winccoa-client', 'winCCOaDevice', 'winCCOaClients', 'confirmDeleteQuery', 'renderClient'],
    ['winccua-client', 'winCCUaDevice', 'winCCUaClients', 'confirmDeleteAddress', 'renderClient']
]) {
    test(page + ' refreshes the list without repopulating the form after deletion', async () => {
        const remaining = [{ topic: 'remaining' }];
        const record = { config: { addresses: remaining }, addresses: remaining };
        const { manager, errors } = await fixture(page, async query => {
            if (query.includes('mutation')) {
                return { [mutation]: { deleteAddress: { success: true }, removeAddress: { success: true } } };
            }
            return { [collection]: [record] };
        });
        const removed = { topic: 'old', query: 'old', mqttTopic: 'old' };
        let formRenders = 0;
        let listRenders = 0;
        const renderList = () => listRenders++;
        Object.assign(manager, {
            deleteAddressRemoteTopic: 'old', deleteAddressName: 'old', tlsQueryFields: [],
            serverData: { addresses: [removed] }, queries: [removed], addresses: [removed],
            [render]: () => formRenders++, renderAddresses: renderList,
            renderAddressesList: renderList, renderQueries: renderList
        });
        await manager[remove](page === 'i3x-client' ? 'old' : 0);
        assert.deepEqual(errors, []);
        assert.equal(formRenders, 0);
        assert.equal(listRenders, 1);
        assert.equal(manager.clientData ?? manager.device ?? manager.serverData, record);
        if (page === 'winccoa-client') assert.equal(manager.queries, remaining);
        if (page === 'winccua-client') assert.equal(manager.addresses, remaining);
    });
}

for (const [page, mutation] of [
    ['mqtt-client', 'mqttClient'], ['opcua-server', 'opcUaServer'], ['kafka-client', 'kafkaClient'],
    ['nats-client', 'natsClient'], ['neo4j-client', 'neo4jClient']
]) {
    test(page + ' toggles status without reloading settings', async () => {
        const calls = [];
        const { manager, errors, field } = await fixture(page, async (_, variables) => {
            calls.push(variables.enabled);
            return { [mutation]: { toggle: { success: true } } };
        });
        const server = page === 'opcua-server';
        const type = server ? 'server' : 'client';
        manager[type + 'Data'] = { enabled: true };
        for (const enabled of [false, true]) {
            await manager[server ? 'toggleServer' : 'toggleClient']();
            assert.equal(field(type + '-enabled').checked, enabled);
            assert.equal(field(type + '-status').textContent, enabled ? 'ENABLED' : 'DISABLED');
        }
        assert.deepEqual(errors, []);
        assert.deepEqual(calls, [false, true]);
    });
}

test('HMI upload refreshes package files and launch URL without overwriting the title', async () => {
    const { manager, field, errors } = await fixture('hmi-screen', async query =>
        query.includes('mutation') ? { hmi: { uploadZip: { success: true } } }
            : { hmi: { name: 'display', config: { title: 'saved' } }, hmiFiles: [{ path: 'index.html' }] });
    manager.hmiName = 'display';
    manager.fileToBase64 = async () => 'zip';
    manager.renderFilesTable = () => {};
    await manager.handleZipUpload({ name: 'display.zip' });
    assert.deepEqual(errors, []);
    assert.equal(field('title-input').value, 'draft');
    assert.equal(field('launch-btn').href, '/hmi/display/');
    assert.equal(manager.files[0].path, 'index.html');
});
