import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { ArchiveTopicBrowser } from '../src/js/archive-topic-browser.js';

const source = readFileSync(new URL('../src/js/topic-browser.js', import.meta.url), 'utf8');

function fixture() {
    const value = { topic: 'plant/sensor', payload: '42', format: 'TEXT', timestamp: 1000, qos: 1 };
    const element = () => ({
        children: [], style: {}, classList: { add() {} },
        appendChild(child) { this.children.push(child); },
        addEventListener() {}
    });
    const context = vm.createContext({
        window: { graphqlClient: { query: async () => ({
            browseTopics: [{ name: value.topic, value }],
            currentValue: value,
            currentValues: [value]
        }) } },
        document: { createElement: element, createDocumentFragment: element },
        console, ui: { toast(message) { throw new Error(message); } }
    });
    vm.runInContext(source.slice(source.indexOf('class TopicExplorer'), source.indexOf('// Instantiate and register disposal'))
        + '\nthis.TopicExplorer = TopicExplorer;', context);
    const explorer = Object.create(context.TopicExplorer.prototype);
    Object.assign(explorer, {
        treeNodes: new Map(), subscriptionValues: new Map(), liveTopics: new Map(),
        expandedPaths: new Set(), historyMessages: [], messageIdCounter: 0,
        selectedArchiveGroup: 'Default', selectedTopic: null,
        renderTree() {}, renderTableRows() {}, renderDetailContent() {},
        highlightSelectedTableRow() {}, updateAiContextDesc() {}, updateTreeBadgeAndFlash() {},
        scheduleRenderTree() {}
    });
    return { explorer, prototype: context.TopicExplorer.prototype, element, value };
}

test('every archive loading route leaves messages unretained', async t => {
    const cases = [
        ['browse tree', explorer => explorer.loadTopicLevel('+')],
        ['current value', explorer => explorer.fetchTopicCurrentValue('plant/sensor')],
        ['descendants', explorer => explorer.fetchDeepSubnodes('plant')],
        ['select direct children', explorer => {
            explorer.ensureTreeNode('plant/sensor', true);
            explorer.treeNodes.get('plant').childrenLoaded = true;
            return explorer.handleTopicSelected('plant');
        }],
        ['refresh all', explorer => explorer.refreshArchiveValues()],
        ['refresh selected topic', explorer => {
            explorer.selectedTopic = 'plant';
            return explorer.refreshArchiveValues();
        }],
        ['refresh descendants and self', explorer => {
            explorer.selectedTopic = 'plant';
            explorer.fetchSubnodes = true;
            return explorer.refreshArchiveValues();
        }]
    ];
    for (const [name, load] of cases) {
        await t.test(name, async () => {
            const { explorer } = fixture();
            await load(explorer);
            const messages = [...explorer.treeNodes.values()].map(node => node.lastMessage)
                .concat([...explorer.liveTopics.values()], explorer.historyMessages).filter(Boolean);
            assert.ok(messages.length > 0);
            for (const message of messages) {
                assert.equal(message.source, 'archive');
                assert.equal(message.retain, false);
            }
        });
    }
});

test('archive messages keep their source badge without R in the table and detail pane', async () => {
    const { explorer, prototype, element } = fixture();
    await explorer.fetchTopicCurrentValue('plant/sensor');
    explorer.tableBody = element();
    explorer.detailBody = element();
    explorer.detailSourceBadge = element();
    explorer.detailRetainBadge = element();
    explorer.viewMode = 'live';
    explorer.activeTab = 'raw';
    prototype.renderTableRows.call(explorer);
    prototype.renderDetailContent.call(explorer);
    const row = explorer.tableBody.children[0].children[0];
    assert.equal(row.children[2].children[0].textContent, 'ARC');
    assert.equal(row.children[4].innerHTML, '');
    assert.equal(explorer.detailSourceBadge.textContent, 'Archive LastVal');
    assert.equal(explorer.detailRetainBadge.style.display, 'none');
});

test('live subscription messages preserve the broker retained flag', () => {
    const { explorer, prototype, element, value } = fixture();
    explorer.tableBody = element();
    explorer.detailBody = element();
    explorer.detailRetainBadge = element();
    explorer.viewMode = 'live';
    explorer.activeTab = 'raw';
    for (const retained of [true, false]) {
        explorer.handleIncomingMessage({ ...value, retained });
        const message = explorer.subscriptionValues.get(value.topic);
        assert.equal(message.source, 'subscription');
        assert.equal(message.retain, retained);
        explorer.selectedMessage = message;
        explorer.tableBody.children = [];
        prototype.renderTableRows.call(explorer);
        prototype.renderDetailContent.call(explorer);
        const row = explorer.tableBody.children[0].children[0];
        assert.equal(row.children[2].children[0].textContent, 'SUB');
        assert.equal(row.children[4].innerHTML, retained ? '<span class="badge-retain">R</span>' : '');
        assert.equal(explorer.detailRetainBadge.style.display, retained ? 'inline' : 'none');
    }
});

test('ArchiveTopicBrowser marks single-level browseTopics results as expandable and loads sub-levels', async () => {
    const createEl = (tag = 'div') => {
        const classes = new Set();
        const listeners = {};
        const el = {
            tagName: tag.toUpperCase(),
            children: [],
            parentNode: null,
            className: '',
            innerHTML: '',
            textContent: '',
            style: {},
            attributes: {},
            classList: {
                add: (...c) => c.forEach(x => classes.add(x)),
                remove: (...c) => c.forEach(x => classes.delete(x)),
                contains: (c) => classes.has(c)
            },
            setAttribute(k, v) { this.attributes[k] = v; },
            appendChild(child) { child.parentNode = this; this.children.push(child); return child; },
            removeChild(child) {
                const idx = this.children.indexOf(child);
                if (idx >= 0) this.children.splice(idx, 1);
                child.parentNode = null;
            },
            addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
            click() { (listeners.click || []).forEach(fn => fn({ stopPropagation() {} })); },
            querySelector(sel) {
                if (sel === '.tree-children') return this.children.find(c => c.className === 'tree-children') || null;
                return null;
            },
            querySelectorAll() { return []; }
        };
        return el;
    };

    const queries = [];
    const treeRoot = createEl('ul');
    const doc = {
        createElement: createEl,
        getElementById: () => null,
        addEventListener: () => {},
        querySelector: () => null,
        body: createEl('body')
    };
    const gql = {
        async query(_q, vars) {
            queries.push(vars);
            if (vars.topic === '+') return { browseTopics: [{ name: 'sensors' }, { name: 'plant' }] };
            if (vars.topic === 'sensors/+') return { browseTopics: [{ name: 'sensors/temperature' }] };
            return { browseTopics: [] };
        }
    };

    const browser = new ArchiveTopicBrowser({ document: doc, gql, tree: treeRoot, archiveGroup: 'Default' });
    // Wait for initial loadTopicLevel('+') triggered by init()
    await new Promise(r => setImmediate(r));

    const sensorsNode = browser.treeNodes.get('sensors');
    assert.ok(sensorsNode, 'root node "sensors" should be registered');
    assert.equal(sensorsNode.hasChildren, true, 'root node should be expandable');
    assert.ok(sensorsNode.toggle.innerHTML.includes('<svg'), 'root node should render expand chevron');

    await browser.toggleNode('sensors');
    assert.equal(sensorsNode.expanded, true);
    assert.ok(queries.some(q => q.topic === 'sensors/+'), 'expanding should query sensors/+');

    const childNode = browser.treeNodes.get('sensors/temperature');
    assert.ok(childNode, 'child node "sensors/temperature" should be loaded');
    assert.equal(childNode.hasChildren, true, 'child node should also be expandable');
});

test('ArchiveTopicBrowser discards stale browseRoot responses and filters mismatched prefixes', async () => {
    const createEl = (tag = 'div') => {
        const classes = new Set();
        const el = {
            tagName: tag.toUpperCase(),
            children: [],
            parentNode: null,
            className: '',
            textContent: '',
            style: {},
            attributes: {},
            classList: {
                add: (...c) => c.forEach(x => classes.add(x)),
                remove: (...c) => c.forEach(x => classes.delete(x)),
                contains: (c) => classes.has(c)
            },
            setAttribute(k, v) { this.attributes[k] = v; },
            appendChild(child) { child.parentNode = this; this.children.push(child); return child; },
            removeChild(child) {
                const idx = this.children.indexOf(child);
                if (idx >= 0) this.children.splice(idx, 1);
                child.parentNode = null;
            },
            addEventListener() {},
            querySelectorAll() { return []; },
            set innerHTML(v) { if (v === '') { this.children.forEach(c => { c.parentNode = null; }); this.children = []; } }
        };
        return el;
    };

    const resolvers = [];
    const treeRoot = createEl('ul');
    const doc = {
        createElement: createEl,
        getElementById: () => null,
        addEventListener: () => {},
        querySelector: () => null,
        body: createEl('body')
    };
    const gql = {
        query(_q, vars) {
            return new Promise(resolve => resolvers.push({ vars, resolve }));
        }
    };

    const browser = new ArchiveTopicBrowser({ document: doc, gql, tree: treeRoot, archiveGroup: 'Default' });
    // Trigger two more overlapping root loads (mirrors loadArchiveGroupsIfEmpty + syncArchiveGroups)
    browser.browseRoot();
    browser.browseRoot();

    assert.equal(resolvers.length, 3);
    // Resolve all 3 overlapping root requests
    for (const r of resolvers) {
        r.resolve({ browseTopics: [{ name: 'sensors' }, { name: 'plant' }] });
    }
    await new Promise(r => setImmediate(r));

    assert.equal(treeRoot.children.length, 2, 'root topics must not be duplicated by overlapping browseRoot calls');

    // Verify prefix filtering in groupTopicsByLevel
    const grouped = browser.groupTopicsByLevel([
        { topic: 'sensors/temp', hasValue: true },
        { topic: 'other/unrelated', hasValue: true }
    ], 'sensors');
    assert.deepEqual([...grouped.keys()], ['temp']);
});
