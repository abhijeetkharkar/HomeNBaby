const test = require('node:test');
const assert = require('node:assert');
const express = require('express');
const { createAuthMiddleware, createRequireAdminMiddleware } = require('../middleware/auth');
const { createHomesRouter } = require('../routes/homes');
const { createTelemetryRouter } = require('../routes/telemetry');
const { createAdminRouter } = require('../routes/admin');

function createFakeDdb() {
    const tables = {
        'plants-telemetry': new Map(), // `${pk}|${sk}` -> item
        'plants-catalog': new Map(),   // plantId -> item
        'plants-staging': new Map(),   // normalizedName -> item
        'plants-homes': new Map(),     // homeId -> item
        'plants-user-homes': [],       // array of items
        'plants-home-plants': [],      // array of items
        'plants-care-logs-v2': [],     // array of items
    };

    return {
        tables,
        async send(command) {
            const name = command.constructor.name;
            const input = command.input;
            const tbl = input.TableName;

            if (tbl === 'plants-telemetry') {
                const map = tables['plants-telemetry'];
                if (name === 'PutCommand') {
                    map.set(`${input.Item.pk}|${input.Item.sk}`, { ...input.Item });
                    return {};
                }
                if (name === 'UpdateCommand') {
                    const key = `${input.Key.pk}|${input.Key.sk}`;
                    const prev = map.get(key) || { pk: input.Key.pk, sk: input.Key.sk, logins: 0, activeSeconds: 0 };
                    const vals = input.ExpressionAttributeValues;
                    const next = {
                        ...prev,
                        logins: (prev.logins || 0) + (vals[':l'] || 0),
                        activeSeconds: (prev.activeSeconds || 0) + (vals[':s'] || 0),
                        email: vals[':email'],
                        date: vals[':date'],
                        lastActiveAt: vals[':now'],
                    };
                    map.set(key, next);
                    return {};
                }
                if (name === 'QueryCommand') {
                    const pk = input.ExpressionAttributeValues[':pk'];
                    const items = Array.from(map.values()).filter(i => i.pk === pk).map(i => ({ ...i }));
                    return { Items: items };
                }
            }

            if (tbl === 'plants-staging') {
                const map = tables['plants-staging'];
                if (name === 'ScanCommand') return { Items: Array.from(map.values()).map(i => ({ ...i })) };
                if (name === 'GetCommand') {
                    const it = map.get(input.Key.normalizedName);
                    return { Item: it ? { ...it } : undefined };
                }
                if (name === 'PutCommand') {
                    map.set(input.Item.normalizedName, { ...input.Item });
                    return {};
                }
            }

            if (tbl === 'plants-catalog') {
                const map = tables['plants-catalog'];
                if (name === 'ScanCommand') return { Items: Array.from(map.values()).map(i => ({ ...i })) };
                if (name === 'PutCommand') {
                    map.set(input.Item.plantId, { ...input.Item });
                    return {};
                }
            }

            if (tbl === 'plants-homes') {
                const map = tables['plants-homes'];
                if (name === 'ScanCommand') return { Items: Array.from(map.values()).map(i => ({ ...i })) };
                if (name === 'GetCommand') {
                    const it = map.get(input.Key.homeId);
                    return { Item: it ? { ...it } : undefined };
                }
            }

            if (tbl === 'plants-user-homes') {
                const arr = tables['plants-user-homes'];
                if (name === 'ScanCommand') return { Items: arr.map(i => ({ ...i })) };
                if (name === 'QueryCommand') {
                    const email = input.ExpressionAttributeValues[':email'];
                    return { Items: arr.filter(i => i.email === email).map(i => ({ ...i })) };
                }
            }

            if (tbl === 'plants-home-plants') {
                const arr = tables['plants-home-plants'];
                if (name === 'ScanCommand') return { Items: arr.map(i => ({ ...i })) };
                if (name === 'UpdateCommand') {
                    const row = arr.find(
                        r => r.homeId === input.Key.homeId && r.homePlantId === input.Key.homePlantId
                    );
                    if (row) {
                        row.catalogId = input.ExpressionAttributeValues[':cid'];
                        row.comingSoon = input.ExpressionAttributeValues[':f'];
                        row.updatedAt = input.ExpressionAttributeValues[':now'];
                    }
                    return {};
                }
            }

            if (tbl === 'plants-care-logs-v2') {
                const arr = tables['plants-care-logs-v2'];
                if (name === 'ScanCommand') return { Items: arr.map(i => ({ ...i })) };
            }

            throw new Error(`Unexpected command ${name} on ${tbl}`);
        },
    };
}

function createFakeVerifier() {
    return {
        async verify(token) {
            if (!token.startsWith('valid:')) throw new Error('Bad token');
            const email = token.slice('valid:'.length);
            return { email, sub: `sub-${email}` };
        },
    };
}

async function withServer(ddb, adminOpts, fn) {
    const app = express();
    app.use(express.json({ limit: '6mb' }));
    const auth = createAuthMiddleware(createFakeVerifier());
    const requireAdmin = createRequireAdminMiddleware();

    app.use('/plants/profile', auth);
    app.use('/plants/telemetry', auth);
    app.use('/plants/admin', auth, requireAdmin);

    app.use(createHomesRouter(ddb, {}));
    app.use(createTelemetryRouter(ddb));
    app.use(createAdminRouter(ddb, adminOpts));

    const server = await new Promise(resolve => {
        const s = app.listen(0, () => resolve(s));
    });
    try {
        await fn(`http://127.0.0.1:${server.address().port}`);
    } finally {
        server.close();
    }
}

function req(base, path, { method = 'GET', user = 'abhijeetkharkar@gmail.com', body } = {}) {
    const headers = { authorization: `Bearer valid:${user}` };
    if (body !== undefined) headers['content-type'] = 'application/json';
    return fetch(`${base}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
    });
}

function makeValidPlantDraft() {
    const light = 'Bright Indirect (2,500–10,000 Lux)';
    return {
        id: 'string-of-turtles',
        name: 'String of Turtles',
        scientificName: 'Peperomia prostrata',
        emoji: '🐢',
        imageUrl: '/plants/string-of-turtles.jpg',
        group: 'indoor',
        variants: {
            indoor: {
                suitability: 'ideal',
                lightRequirements: light,
                waterFreqDays: [7, 10],
                fertFreqDays: [28, 30],
                fertRecommendation: 'Espoma Indoor! Liquid Plant Food',
                altFertilizers: ['Schultz (10-15-10)'],
                selfWatering: 'never',
                selfWateringNote: 'Shallow roots rot easily in constantly wet wicking reservoirs.',
                soilType: 'Airy succulent-peperomia blend with 40% perlite and fine bark',
                pebbleRule: 'Bare soil is best so trailing stems can root gently along the surface.',
                notes: ['Pet safe 🐾 (non-toxic to cats and dogs)', 'Let top inch dry before watering'],
            },
            'outdoor-potted': {
                suitability: 'possible',
                warning: 'Keep on a fully shaded humid porch and bring inside below 55°F',
                lightRequirements: light,
                waterFreqDays: [4, 6],
                fertFreqDays: [28, 30],
                fertRecommendation: 'AgroThrive General',
                altFertilizers: ['Schultz (10-15-10)'],
                selfWatering: 'never',
                selfWateringNote: 'Avoid self-watering pots outdoors; ensure fast drainage.',
                soilType: 'Airy succulent-peperomia blend with 40% perlite and fine bark',
                pebbleRule: 'Bare soil is best so trailing stems can root gently along the surface.',
                notes: ['Protect from Texas afternoon heat', 'Pet safe 🐾'],
            },
            'outdoor-garden': {
                suitability: 'not-recommended',
                warning: 'Delicate trailing tropical epiphyte that scorches in outdoor sun and freezes below 50°F',
                lightRequirements: light,
                waterFreqDays: [5, 8],
                fertFreqDays: [28, 30],
                fertRecommendation: 'Espoma Garden-tone',
                soilType: 'Loose bark-amended shaded loam (not suited to open garden beds)',
                notes: ['Keep potted indoors for best turtle-shell leaf patterning', 'Pet safe 🐾'],
            },
        },
    };
}

test('admin guard restricts /plants/admin/* to admin email and sets isAdmin on /plants/profile', async () => {
    const ddb = createFakeDdb();
    await withServer(ddb, {}, async base => {
        const nonAdminRes = await req(base, '/plants/admin/analytics?range=7d', {
            user: 'regular@example.com',
        });
        assert.strictEqual(nonAdminRes.status, 403);

        const nonAdminProfile = await (
            await req(base, '/plants/profile', { user: 'regular@example.com' })
        ).json();
        assert.strictEqual(nonAdminProfile.isAdmin, false);

        const adminProfile = await (
            await req(base, '/plants/profile', { user: 'abhijeetkharkar@gmail.com' })
        ).json();
        assert.strictEqual(adminProfile.isAdmin, true);

        const adminAnalytics = await req(base, '/plants/admin/analytics?range=7d');
        assert.strictEqual(adminAnalytics.status, 200);
    });
});

test('telemetry heartbeat & admin analytics aggregate logins, time spent, live sessions, care logs, and top plants', async () => {
    const ddb = createFakeDdb();
    const nowIso = new Date().toISOString();

    ddb.tables['plants-user-homes'].push(
        { email: 'abhijeetkharkar@gmail.com', homeId: 'PROFILE', firstName: 'Abhijeet', lastName: 'Kharkar' },
        { email: 'abhijeetkharkar@gmail.com', homeId: 'h1', role: 'owner', status: 'accepted' },
        { email: 'bob@example.com', homeId: 'h2', role: 'owner', status: 'accepted' }
    );
    ddb.tables['plants-homes'].set('h1', { homeId: 'h1', name: 'Jester Farms', createdBy: 'abhijeetkharkar@gmail.com' });
    ddb.tables['plants-homes'].set('h2', { homeId: 'h2', name: 'Bob Home', createdBy: 'bob@example.com' });
    ddb.tables['plants-catalog'].set('golden-pothos', {
        plantId: 'golden-pothos',
        name: 'Golden Pothos',
        scientificName: 'Epipremnum aureum',
        emoji: '🪴',
        imageUrl: '/plants/golden-pothos.jpg',
        status: 'published',
    });
    ddb.tables['plants-home-plants'].push(
        { homeId: 'h1', homePlantId: 'golden-pothos', catalogId: 'golden-pothos', deleted: false, createdAt: nowIso },
        { homeId: 'h2', homePlantId: 'golden-pothos', catalogId: 'golden-pothos', deleted: false, createdAt: nowIso }
    );
    ddb.tables['plants-care-logs-v2'].push({
        homeId: 'h1',
        logKey: `golden-pothos#${nowIso}#water`,
        plantId: 'golden-pothos',
        type: 'water',
        timestamp: nowIso,
        loggedBy: 'abhijeetkharkar@gmail.com',
    });

    await withServer(ddb, {}, async base => {
        await req(base, '/plants/telemetry/heartbeat', {
            method: 'POST',
            user: 'abhijeetkharkar@gmail.com',
            body: { event: 'login', durationSeconds: 5 },
        });
        await req(base, '/plants/telemetry/heartbeat', {
            method: 'POST',
            user: 'abhijeetkharkar@gmail.com',
            body: { event: 'heartbeat', durationSeconds: 60 },
        });
        await req(base, '/plants/telemetry/heartbeat', {
            method: 'POST',
            user: 'bob@example.com',
            body: { event: 'login', durationSeconds: 30 },
        });

        const res = await req(base, '/plants/admin/analytics?range=1m');
        assert.strictEqual(res.status, 200);
        const data = await res.json();
        assert.strictEqual(data.range, '1m');
        assert.strictEqual(data.days, 30);
        assert.strictEqual(data.summary.liveActiveUsers, 2);
        assert.strictEqual(data.summary.activeUsersInRange, 2);
        assert.strictEqual(data.summary.totalLoginsInRange, 2);
        assert.strictEqual(data.summary.totalTimeSecondsInRange, 95);
        assert.strictEqual(data.summary.totalCareLogsInRange, 1);
        assert.strictEqual(data.topPlants[0].catalogId, 'golden-pothos');
        assert.strictEqual(data.topPlants[0].count, 2);
        assert.strictEqual(data.topUsersByTime[0].email, 'abhijeetkharkar@gmail.com');
        assert.strictEqual(data.topUsersByTime[0].activeSeconds, 65);
        assert.strictEqual(data.topUsersByCareLogs[0].careLogs, 1);
    });
});

test('staging review pipeline: submit draft -> reject with notes -> re-submit -> accept publishes & upgrades Coming Soon', async () => {
    const ddb = createFakeDdb();
    const nowIso = new Date().toISOString();
    ddb.tables['plants-staging'].set('string of turtles', {
        normalizedName: 'string of turtles',
        requestedName: 'String of Turtles',
        group: 'indoor',
        status: 'pending',
        requestedBy: ['bob@example.com'],
        requestedHomes: ['h2'],
        createdAt: nowIso,
        updatedAt: nowIso,
    });
    ddb.tables['plants-home-plants'].push({
        homeId: 'h2',
        homePlantId: 'staging-string-of-turtles',
        catalogId: 'staging:string of turtles',
        customName: 'String of Turtles',
        comingSoon: true,
        deleted: false,
    });

    const uploaded = [];
    const promoted = [];
    const adminOpts = {
        uploadStagingImage: async (slug) => {
            uploaded.push(slug);
            return `/plants/staging/${slug}.jpg?v=123`;
        },
        promoteStagingImage: async (plantId, opts) => {
            promoted.push({ plantId, opts });
            return `/plants/${plantId}.jpg?v=456`;
        },
    };

    await withServer(ddb, adminOpts, async base => {
        // 1. Submit an invalid draft (missing warning on not-recommended)
        const badDraft = makeValidPlantDraft();
        delete badDraft.variants['outdoor-garden'].warning;

        const draftRes = await req(base, '/plants/admin/staging/string%20of%20turtles/submit-draft', {
            method: 'POST',
            body: { generatedData: badDraft, imageBase64: 'ZmFrZQ==' },
        });
        assert.strictEqual(draftRes.status, 200);
        const draftBody = await draftRes.json();
        assert.strictEqual(draftBody.item.status, 'ready_for_review');
        assert.ok(draftBody.validationErrors.length > 0);
        assert.strictEqual(uploaded[0], 'string-of-turtles');

        // 2. Trying to accept an invalid draft returns 400 with validationErrors
        const badAccept = await req(base, '/plants/admin/staging/string%20of%20turtles/accept', {
            method: 'POST',
        });
        assert.strictEqual(badAccept.status, 400);

        // 3. Reject with comments for AI regeneration
        const rejectRes = await req(base, '/plants/admin/staging/string%20of%20turtles/reject', {
            method: 'POST',
            body: { comment: 'Add outdoor-garden warning and sharpen leaf variegation in photo' },
        });
        assert.strictEqual(rejectRes.status, 200);
        const rejected = await rejectRes.json();
        assert.strictEqual(rejected.item.status, 'rejected');
        assert.match(rejected.item.reviewNotes, /outdoor-garden warning/);
        assert.strictEqual(rejected.item.reviewHistory.at(-1).action, 'rejected');

        // 4. Re-submit valid 3-variant draft and accept
        const validDraft = makeValidPlantDraft();
        await req(base, '/plants/admin/staging/string%20of%20turtles/submit-draft', {
            method: 'POST',
            body: { generatedData: validDraft },
        });

        const acceptRes = await req(base, '/plants/admin/staging/string%20of%20turtles/accept', {
            method: 'POST',
        });
        assert.strictEqual(acceptRes.status, 200);
        const accepted = await acceptRes.json();
        assert.strictEqual(accepted.accepted, true);
        assert.strictEqual(accepted.plantId, 'string-of-turtles');
        assert.strictEqual(accepted.upgradedHomePlants, 1);
        assert.strictEqual(promoted.length, 1);

        // Verify published in plants-catalog and Coming Soon row upgraded
        const published = ddb.tables['plants-catalog'].get('string-of-turtles');
        assert.strictEqual(published.status, 'published');
        assert.strictEqual(published.imageUrl, '/plants/string-of-turtles.jpg?v=456');
        assert.strictEqual(ddb.tables['plants-home-plants'][0].catalogId, 'string-of-turtles');
        assert.strictEqual(ddb.tables['plants-home-plants'][0].comingSoon, false);
        assert.strictEqual(ddb.tables['plants-staging'].get('string of turtles').status, 'promoted');
    });
});
