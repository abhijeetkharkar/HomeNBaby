const test = require('node:test');
const assert = require('node:assert');
const express = require('express');
const { createAuthMiddleware, createRequireHomeMiddleware } = require('../middleware/auth');
const { createHomesRouter } = require('../routes/homes');

function createFakeDdb() {
    const homes = new Map(); // homeId -> item
    const userHomes = []; // array of { email, homeId, role, isDefault, joinedAt }

    return {
        homes,
        userHomes,
        async send(command) {
            const name = command.constructor.name;
            const input = command.input;

            if (name === 'QueryCommand' && input.TableName === 'plants-user-homes') {
                const email = input.ExpressionAttributeValues[':email'];
                return {
                    Items: userHomes.filter(u => u.email === email).map(u => ({ ...u })),
                };
            }

            if (name === 'GetCommand' && input.TableName === 'plants-homes') {
                const item = homes.get(input.Key.homeId);
                return { Item: item ? { ...item } : undefined };
            }

            if (name === 'PutCommand' && input.TableName === 'plants-homes') {
                homes.set(input.Item.homeId, { ...input.Item });
                return {};
            }

            if (name === 'PutCommand' && input.TableName === 'plants-user-homes') {
                const idx = userHomes.findIndex(
                    u => u.email === input.Item.email && u.homeId === input.Item.homeId
                );
                if (idx >= 0) userHomes[idx] = { ...input.Item };
                else userHomes.push({ ...input.Item });
                return {};
            }

            if (name === 'DeleteCommand' && input.TableName === 'plants-user-homes') {
                const idx = userHomes.findIndex(
                    u => u.email === input.Key.email && u.homeId === input.Key.homeId
                );
                if (idx >= 0) userHomes.splice(idx, 1);
                return {};
            }

            if (name === 'DeleteCommand' && input.TableName === 'plants-homes') {
                homes.delete(input.Key.homeId);
                return {};
            }

            throw new Error(`Unexpected command ${name} on ${input.TableName}`);
        },
    };
}

function createFakeVerifier() {
    return {
        async verify(token) {
            if (!token.startsWith('valid:')) {
                throw new Error('Bad token');
            }
            const email = token.slice('valid:'.length);
            return { email, sub: `sub-${email}` };
        },
    };
}

async function withServer(ddb, opts, fn) {
    const app = express();
    app.use(express.json());
    const auth = createAuthMiddleware(createFakeVerifier());
    const requireHome = createRequireHomeMiddleware(ddb);

    app.use('/plants', auth);
    app.use(createHomesRouter(ddb, opts));
    app.get('/plants/active-home', requireHome, (req, res) => {
        res.json({ homeId: req.homeId, role: req.homeRole });
    });

    const server = await new Promise(resolve => {
        const s = app.listen(0, () => resolve(s));
    });
    try {
        await fn(`http://127.0.0.1:${server.address().port}`);
    } finally {
        server.close();
    }
}

function req(base, path, { method = 'GET', user = 'alice@example.com', body, headers = {} } = {}) {
    const h = { ...headers };
    if (user) h.authorization = `Bearer valid:${user}`;
    if (body !== undefined) h['content-type'] = 'application/json';
    return fetch(`${base}${path}`, {
        method,
        headers: h,
        body: body !== undefined ? JSON.stringify(body) : undefined,
    });
}

test('auth middleware rejects missing or invalid tokens and normalizes email', async () => {
    const ddb = createFakeDdb();
    await withServer(ddb, {}, async base => {
        const noToken = await req(base, '/plants/profile', { user: null });
        assert.strictEqual(noToken.status, 401);

        const badToken = await fetch(`${base}/plants/profile`, {
            headers: { authorization: 'Bearer invalid' },
        });
        assert.strictEqual(badToken.status, 401);

        const ok = await req(base, '/plants/profile', { user: 'Alice@Example.com' });
        assert.strictEqual(ok.status, 200);
        const profile = await ok.json();
        assert.strictEqual(profile.email, 'alice@example.com');
        assert.deepStrictEqual(profile.homes, []);
        assert.strictEqual(profile.defaultHomeId, null);
    });
});

test('user can create up to 3 homes; 4th home is rejected; X-Home-Id switches active home', async () => {
    const ddb = createFakeDdb();
    await withServer(ddb, {}, async base => {
        const h1 = await (await req(base, '/plants/homes', { method: 'POST', body: { name: 'Home 1' } })).json();
        const h2 = await (await req(base, '/plants/homes', { method: 'POST', body: { name: 'Home 2' } })).json();
        const h3 = await (await req(base, '/plants/homes', { method: 'POST', body: { name: 'Home 3' } })).json();

        assert.strictEqual(h1.home.isDefault, true);
        assert.strictEqual(h2.home.isDefault, false);
        assert.strictEqual(h3.home.isDefault, false);

        const fourth = await req(base, '/plants/homes', { method: 'POST', body: { name: 'Home 4' } });
        assert.strictEqual(fourth.status, 400);
        assert.match((await fourth.json()).error, /at most 3 homes/);

        // Default home resolution
        const defActive = await (await req(base, '/plants/active-home')).json();
        assert.strictEqual(defActive.homeId, h1.home.homeId);

        // Explicit X-Home-Id resolution
        const switched = await (await req(base, '/plants/active-home', {
            headers: { 'x-home-id': h2.home.homeId },
        })).json();
        assert.strictEqual(switched.homeId, h2.home.homeId);

        // Non-member X-Home-Id is rejected with 403
        const forbidden = await req(base, '/plants/active-home', {
            headers: { 'x-home-id': 'not-my-home' },
        });
        assert.strictEqual(forbidden.status, 403);
    });
});

test('invite creates pending invites, enforces 4-member cap and 3-home cap, and sends HTML+Text SES email', async () => {
    const ddb = createFakeDdb();
    const sentEmails = [];
    const opts = {
        isUserInCognito: async email => email === 'bob@example.com',
        sendEmail: async (to, subject, textBody, htmlBody) =>
            sentEmails.push({ to, subject, textBody, htmlBody }),
    };

    await withServer(ddb, opts, async base => {
        const { home } = await (await req(base, '/plants/homes', {
            method: 'POST',
            user: 'owner@example.com',
            body: { name: 'Kharkar Garden' },
        })).json();

        // Invite 3 members (total 4 slots including owner)
        for (const member of ['bob@example.com', 'carol@example.com', 'dave@example.com']) {
            const r = await req(base, `/plants/homes/${home.homeId}/invite`, {
                method: 'POST',
                user: 'owner@example.com',
                body: { inviteEmail: member },
            });
            assert.strictEqual(r.status, 200);
            const data = await r.json();
            assert.strictEqual(data.status, 'pending');
        }

        assert.strictEqual(sentEmails.length, 3);
        assert.match(sentEmails[0].subject, /invited to join "Kharkar Garden"/);
        assert.match(sentEmails[0].textBody, /mode=signin/); // Bob in Cognito
        assert.match(sentEmails[0].htmlBody, /Review Invitation/);
        assert.match(sentEmails[1].textBody, /mode=signup/); // Carol not in Cognito
        assert.match(sentEmails[1].htmlBody, /Create Account/);

        // Pending invitee is NOT yet a member and cannot access active-home
        const bobAccessBefore = await req(base, '/plants/active-home', { user: 'bob@example.com' });
        assert.strictEqual(bobAccessBefore.status, 403);

        // Duplicate invite rejected
        const dupInvite = await req(base, `/plants/homes/${home.homeId}/invite`, {
            method: 'POST',
            user: 'owner@example.com',
            body: { inviteEmail: 'bob@example.com' },
        });
        assert.strictEqual(dupInvite.status, 400);
        assert.match((await dupInvite.json()).error, /already has a pending invitation/);

        // 5th member rejected (1 owner + 3 pending = 4 cap)
        const fifth = await req(base, `/plants/homes/${home.homeId}/invite`, {
            method: 'POST',
            user: 'owner@example.com',
            body: { inviteEmail: 'eve@example.com' },
        });
        assert.strictEqual(fifth.status, 400);
        assert.match((await fifth.json()).error, /at most 4 members/);

        // If an invitee already has 3 homes, inviting them to another home fails
        for (let i = 1; i <= 3; i++) {
            await req(base, '/plants/homes', {
                method: 'POST',
                user: 'busy@example.com',
                body: { name: `Busy Home ${i}` },
            });
        }
        const { home: secondHome } = await (await req(base, '/plants/homes', {
            method: 'POST',
            user: 'owner@example.com',
            body: { name: 'Second Garden' },
        })).json();

        const busyInvite = await req(base, `/plants/homes/${secondHome.homeId}/invite`, {
            method: 'POST',
            user: 'owner@example.com',
            body: { inviteEmail: 'busy@example.com' },
        });
        assert.strictEqual(busyInvite.status, 400);
        assert.match((await busyInvite.json()).error, /maximum of 3 homes/);
    });
});

test('invite lifecycle: accept, decline, and owner cancel work cleanly', async () => {
    const ddb = createFakeDdb();
    await withServer(ddb, {}, async base => {
        // Owner sets profile name & creates home
        await req(base, '/plants/profile', {
            method: 'PUT',
            user: 'owner@example.com',
            body: { firstName: 'Abhijeet', lastName: 'Kharkar' },
        });
        const { home } = await (await req(base, '/plants/homes', {
            method: 'POST',
            user: 'owner@example.com',
            body: { name: 'Jester Farms' },
        })).json();

        // Bob already has his own home
        await req(base, '/plants/homes', {
            method: 'POST',
            user: 'bob@example.com',
            body: { name: 'Bob Patio' },
        });

        // Invite Bob (existing home), Carol (0 homes), and Dave (will be cancelled)
        for (const invitee of ['bob@example.com', 'carol@example.com', 'dave@example.com']) {
            const res = await req(base, `/plants/homes/${home.homeId}/invite`, {
                method: 'POST',
                user: 'owner@example.com',
                body: { inviteEmail: invitee },
            });
            assert.strictEqual(res.status, 200);
        }

        // Bob sees pending invite in GET /plants/profile & GET /plants/invites/pending
        const bobProfile = await (await req(base, '/plants/profile', { user: 'bob@example.com' })).json();
        assert.strictEqual(bobProfile.homes.length, 1);
        assert.strictEqual(bobProfile.pendingInvites.length, 1);
        assert.strictEqual(bobProfile.pendingInvites[0].homeName, 'Jester Farms');
        assert.strictEqual(bobProfile.pendingInvites[0].invitedByName, 'Abhijeet Kharkar');

        // Bob accepts -> now has 2 homes, isDefault=false for Jester Farms
        const bobAccept = await req(base, `/plants/invites/${home.homeId}/accept`, {
            method: 'POST',
            user: 'bob@example.com',
        });
        assert.strictEqual(bobAccept.status, 200);
        const acceptedData = await bobAccept.json();
        assert.strictEqual(acceptedData.accepted, true);
        assert.strictEqual(acceptedData.home.isDefault, false);

        const bobAfter = await (await req(base, '/plants/profile', { user: 'bob@example.com' })).json();
        assert.strictEqual(bobAfter.homes.length, 2);
        assert.strictEqual(bobAfter.pendingInvites.length, 0);

        // Carol declines -> 0 homes, 0 pending invites
        const carolDecline = await req(base, `/plants/invites/${home.homeId}/decline`, {
            method: 'POST',
            user: 'carol@example.com',
        });
        assert.strictEqual(carolDecline.status, 200);
        const carolAfter = await (await req(base, '/plants/profile', { user: 'carol@example.com' })).json();
        assert.strictEqual(carolAfter.homes.length, 0);
        assert.strictEqual(carolAfter.pendingInvites.length, 0);

        // Owner cancels Dave's pending invite
        const cancelRes = await req(base, `/plants/homes/${home.homeId}/invite/cancel`, {
            method: 'POST',
            user: 'owner@example.com',
            body: { inviteEmail: 'dave@example.com' },
        });
        assert.strictEqual(cancelRes.status, 200);
        const davePending = await (await req(base, '/plants/invites/pending', { user: 'dave@example.com' })).json();
        assert.strictEqual(davePending.pendingInvites.length, 0);

        // Owner's home now has 2 active members (owner + bob) and 0 pending invites
        const ownerAfter = await (await req(base, '/plants/profile', { user: 'owner@example.com' })).json();
        assert.deepStrictEqual(ownerAfter.homes[0].members, ['owner@example.com', 'bob@example.com']);
        assert.deepStrictEqual(ownerAfter.homes[0].pendingInvites, []);
    });
});

test('only the home creator can delete a home, and deletion cleans up all members', async () => {
    const ddb = createFakeDdb();
    await withServer(ddb, {}, async base => {
        const { home } = await (await req(base, '/plants/homes', {
            method: 'POST',
            user: 'owner@example.com',
            body: { name: 'Shared Home' },
        })).json();

        await req(base, `/plants/homes/${home.homeId}/invite`, {
            method: 'POST',
            user: 'owner@example.com',
            body: { inviteEmail: 'member@example.com' },
        });
        await req(base, `/plants/invites/${home.homeId}/accept`, {
            method: 'POST',
            user: 'member@example.com',
        });
        await req(base, `/plants/homes/${home.homeId}/invite`, {
            method: 'POST',
            user: 'owner@example.com',
            body: { inviteEmail: 'pending@example.com' },
        });

        // Invited member cannot delete the home
        const memberDel = await req(base, `/plants/homes/${home.homeId}`, {
            method: 'DELETE',
            user: 'member@example.com',
        });
        assert.strictEqual(memberDel.status, 403);

        // Creator can delete the home
        const ownerDel = await req(base, `/plants/homes/${home.homeId}`, {
            method: 'DELETE',
            user: 'owner@example.com',
        });
        assert.strictEqual(ownerDel.status, 200);

        // Owner, accepted member, and pending invitee all cleaned up
        const ownerProfile = await (await req(base, '/plants/profile', { user: 'owner@example.com' })).json();
        const memberProfile = await (await req(base, '/plants/profile', { user: 'member@example.com' })).json();
        const pendingProfile = await (await req(base, '/plants/profile', { user: 'pending@example.com' })).json();
        assert.strictEqual(ownerProfile.homes.length, 0);
        assert.strictEqual(memberProfile.homes.length, 0);
        assert.strictEqual(pendingProfile.pendingInvites.length, 0);
    });
});

test('invited member can leave a home while home creator cannot leave their own home', async () => {
    const ddb = createFakeDdb();
    await withServer(ddb, {}, async base => {
        const { home } = await (await req(base, '/plants/homes', {
            method: 'POST',
            user: 'owner@example.com',
            body: { name: 'Shared Home' },
        })).json();

        await req(base, `/plants/homes/${home.homeId}/invite`, {
            method: 'POST',
            user: 'owner@example.com',
            body: { inviteEmail: 'member@example.com' },
        });
        await req(base, `/plants/invites/${home.homeId}/accept`, {
            method: 'POST',
            user: 'member@example.com',
        });

        // Creator cannot leave their own home
        const ownerLeave = await req(base, `/plants/homes/${home.homeId}/leave`, {
            method: 'POST',
            user: 'owner@example.com',
        });
        assert.strictEqual(ownerLeave.status, 400);
        assert.match((await ownerLeave.json()).error, /creator cannot leave/);

        // Non-member cannot leave
        const strangerLeave = await req(base, `/plants/homes/${home.homeId}/leave`, {
            method: 'POST',
            user: 'stranger@example.com',
        });
        assert.strictEqual(strangerLeave.status, 403);

        // Invited member can leave
        const memberLeave = await req(base, `/plants/homes/${home.homeId}/leave`, {
            method: 'POST',
            user: 'member@example.com',
        });
        assert.strictEqual(memberLeave.status, 200);
        assert.deepStrictEqual(await memberLeave.json(), { left: true, homeId: home.homeId });

        // Member now has 0 homes; owner still has the home with only owner in members
        const memberProfile = await (await req(base, '/plants/profile', { user: 'member@example.com' })).json();
        const ownerProfile = await (await req(base, '/plants/profile', { user: 'owner@example.com' })).json();
        assert.strictEqual(memberProfile.homes.length, 0);
        assert.strictEqual(ownerProfile.homes.length, 1);
        assert.deepStrictEqual(ownerProfile.homes[0].members, ['owner@example.com']);
    });
});

test('PUT /plants/profile saves user account settings without counting against the 3-home quota', async () => {
    const ddb = createFakeDdb();
    await withServer(ddb, {}, async base => {
        const putRes = await req(base, '/plants/profile', {
            method: 'PUT',
            user: 'alice@example.com',
            body: {
                firstName: 'Abhijeet',
                lastName: 'Kharkar',
                phoneNumber: '+1-555-123-4567',
                notifications: {
                    careReminders: true,
                    email: true,
                    sms: true,
                },
            },
        });
        assert.strictEqual(putRes.status, 200);
        const putData = await putRes.json();
        assert.strictEqual(putData.userProfile.firstName, 'Abhijeet');
        assert.strictEqual(putData.userProfile.lastName, 'Kharkar');
        assert.strictEqual(putData.userProfile.phoneNumber, '+1-555-123-4567');
        assert.strictEqual(putData.userProfile.notifications.sms, true);

        // User can still create all 3 homes
        for (let i = 1; i <= 3; i++) {
            const hRes = await req(base, '/plants/homes', {
                method: 'POST',
                user: 'alice@example.com',
                body: { name: `Home ${i}` },
            });
            assert.strictEqual(hRes.status, 201);
        }

        const getRes = await (await req(base, '/plants/profile', { user: 'alice@example.com' })).json();
        assert.strictEqual(getRes.userProfile.firstName, 'Abhijeet');
        assert.strictEqual(getRes.homes.length, 3);
    });
});

test('PATCH /plants/homes/:homeId persists sanitized fertilizerCabinet and customFertilizers for home members only', async () => {
    const ddb = createFakeDdb();
    await withServer(ddb, {}, async base => {
        const { home } = await (await req(base, '/plants/homes', {
            method: 'POST',
            user: 'owner@example.com',
            body: { name: 'Jester Farms' },
        })).json();
        assert.deepStrictEqual(home.fertilizerCabinet, []);
        assert.deepStrictEqual(home.customFertilizers, []);

        // Stranger gets 403
        const strangerRes = await req(base, `/plants/homes/${home.homeId}`, {
            method: 'PATCH',
            user: 'stranger@example.com',
            body: { fertilizerCabinet: ['schultz'] },
        });
        assert.strictEqual(strangerRes.status, 403);

        // Owner updates cabinet with duplicates, invalid slugs, and custom fertilizers
        const patchRes = await req(base, `/plants/homes/${home.homeId}`, {
            method: 'PATCH',
            user: 'owner@example.com',
            body: {
                fertilizerCabinet: ['Schultz', 'schultz', 'in-vermicompost', 'INVALID SLUG!!', ''],
                customFertilizers: [
                    { id: 'my-fish', name: 'Alaska Fish Emulsion', npk: '5-1-1', mappedToId: 'agrothrive' },
                    { id: 'bad-role', name: 'Unknown', mappedToId: 'not-a-role' },
                ],
            },
        });
        assert.strictEqual(patchRes.status, 200);
        const updated = (await patchRes.json()).home;
        assert.deepStrictEqual(updated.fertilizerCabinet, ['schultz', 'in-vermicompost']);
        assert.strictEqual(updated.customFertilizers.length, 1);
        assert.strictEqual(updated.customFertilizers[0].name, 'Alaska Fish Emulsion');
        assert.strictEqual(updated.customFertilizers[0].mappedToId, 'agrothrive');

        // Persisted on GET /plants/profile
        const profile = await (await req(base, '/plants/profile', { user: 'owner@example.com' })).json();
        assert.deepStrictEqual(profile.homes[0].fertilizerCabinet, ['schultz', 'in-vermicompost']);
        assert.strictEqual(profile.homes[0].customFertilizers.length, 1);
    });
});
