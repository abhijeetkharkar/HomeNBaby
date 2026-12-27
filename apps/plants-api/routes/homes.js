const express = require('express');
const { randomUUID } = require('crypto');
const {
    QueryCommand,
    GetCommand,
    PutCommand,
    DeleteCommand,
} = require('@aws-sdk/lib-dynamodb');
const { isAdminEmail } = require('../middleware/auth');

const HOMES_TABLE = process.env.HOMES_TABLE_NAME || 'plants-homes';
const USER_HOMES_TABLE = process.env.USER_HOMES_TABLE_NAME || 'plants-user-homes';
const APP_BASE_URL = process.env.PLANTS_APP_URL || 'https://plants.abhijeetkharkar.com';

const MAX_HOMES_PER_USER = 3;
const MAX_MEMBERS_PER_HOME = 4;
const PROFILE_SK = 'PROFILE';

const VALID_CANONICAL_FERT_ROLES = new Set([
    'schultz',
    'espoma-indoor',
    'agrothrive',
    'espoma-garden-tone',
    'bone-meal',
    'blood-meal',
    'epsom-salt',
]);

function sanitizeFertilizerCabinet(raw) {
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    const out = [];
    for (const item of raw) {
        const slug = String(item ?? '').trim().toLowerCase();
        if (!slug || !/^[a-z0-9-]{2,60}$/.test(slug)) continue;
        if (seen.has(slug)) continue;
        seen.add(slug);
        out.push(slug);
        if (out.length >= 50) break;
    }
    return out;
}

function sanitizeCustomFertilizers(raw) {
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    const out = [];
    for (const entry of raw) {
        if (!entry || typeof entry !== 'object') continue;
        const name = String(entry.name ?? '').trim().slice(0, 60);
        const mappedToId = String(entry.mappedToId ?? '').trim().toLowerCase();
        if (!name || !VALID_CANONICAL_FERT_ROLES.has(mappedToId)) continue;
        const rawId = String(entry.id ?? '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 50);
        const id = rawId && rawId.length >= 2 ? rawId : `custom-${randomUUID().slice(0, 8)}`;
        if (seen.has(id)) continue;
        seen.add(id);
        const npk = String(entry.npk ?? '').trim().slice(0, 30);
        out.push({
            id,
            name,
            ...(npk ? { npk } : {}),
            mappedToId,
        });
        if (out.length >= 30) break;
    }
    return out;
}

function isActiveMembership(item) {
    return Boolean(item && item.homeId !== PROFILE_SK && item.status !== 'pending');
}

function isPendingInvite(item) {
    return Boolean(item && item.homeId !== PROFILE_SK && item.status === 'pending');
}

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

async function getUserRows(ddb, email) {
    const r = await ddb.send(new QueryCommand({
        TableName: USER_HOMES_TABLE,
        KeyConditionExpression: 'email = :email',
        ExpressionAttributeValues: { ':email': email },
    }));
    return r.Items || [];
}

async function getUserMemberships(ddb, email) {
    const rows = await getUserRows(ddb, email);
    return rows.filter(isActiveMembership);
}

async function getUserPendingInviteRows(ddb, email) {
    const rows = await getUserRows(ddb, email);
    return rows.filter(isPendingInvite);
}

function normalizeUserProfile(profileRow) {
    return {
        firstName: profileRow?.firstName || '',
        lastName: profileRow?.lastName || '',
        phoneNumber: profileRow?.phoneNumber || '',
        notifications: {
            careReminders: profileRow?.notifications?.careReminders ?? true,
            email: profileRow?.notifications?.email ?? true,
            sms: profileRow?.notifications?.sms ?? false,
        },
        updatedAt: profileRow?.updatedAt || null,
    };
}

function resolveDisplayName(profileRow, fallbackEmail) {
    const full = `${profileRow?.firstName || ''} ${profileRow?.lastName || ''}`.trim();
    if (full) return full;
    if (profileRow?.firstName && profileRow.firstName.trim()) return profileRow.firstName.trim();
    return fallbackEmail;
}

async function listEnrichedUserHomes(ddb, email, prefetchedRows) {
    const rows = prefetchedRows || (await getUserRows(ddb, email));
    const memberships = rows.filter(isActiveMembership);
    const homes = [];
    for (const m of memberships) {
        const homeRes = await ddb.send(new GetCommand({
            TableName: HOMES_TABLE,
            Key: { homeId: m.homeId },
        }));
        if (!homeRes.Item) continue;
        homes.push({
            ...homeRes.Item,
            pendingInvites: Array.isArray(homeRes.Item.pendingInvites) ? homeRes.Item.pendingInvites : [],
            fertilizerCabinet: Array.isArray(homeRes.Item.fertilizerCabinet) ? homeRes.Item.fertilizerCabinet : [],
            customFertilizers: Array.isArray(homeRes.Item.customFertilizers) ? homeRes.Item.customFertilizers : [],
            role: m.role || (homeRes.Item.createdBy === email ? 'owner' : 'member'),
            isDefault: Boolean(m.isDefault),
            joinedAt: m.joinedAt,
        });
    }
    homes.sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
    return homes;
}

async function listEnrichedPendingInvites(ddb, email, prefetchedRows) {
    const rows = prefetchedRows || (await getUserRows(ddb, email));
    const inviteRows = rows.filter(isPendingInvite);
    const invites = [];
    for (const inv of inviteRows) {
        const homeRes = await ddb.send(new GetCommand({
            TableName: HOMES_TABLE,
            Key: { homeId: inv.homeId },
        }));
        if (!homeRes.Item) continue;
        invites.push({
            homeId: inv.homeId,
            homeName: homeRes.Item.name || inv.homeName || 'Shared Home',
            invitedBy: inv.invitedBy || homeRes.Item.createdBy || '',
            invitedByName: inv.invitedByName || inv.invitedBy || homeRes.Item.createdBy || 'A family member',
            inviteToken: inv.inviteToken || '',
            invitedAt: inv.invitedAt || inv.joinedAt || null,
        });
    }
    invites.sort((a, b) => (b.invitedAt || '').localeCompare(a.invitedAt || ''));
    return invites;
}

function buildInvitationEmail({ homeName, inviterName, inviterEmail, inviteEmail, inviteUrl, userInSystem }) {
    const ctaLabel = userInSystem ? 'Review Invitation' : 'Create Account & View Invite';
    const subject = `You're invited to join "${homeName}" on Plants Tracker 🌱`;

    const textBody = userInSystem
        ? `Hi!\n\n${inviterName} (${inviterEmail}) has invited you to join "${homeName}" on Plants Tracker.\n\nOpen the link below to sign in and accept or decline the invitation:\n${inviteUrl}\n\nHappy growing!\nPlants Tracker`
        : `Hi!\n\n${inviterName} (${inviterEmail}) has invited you to join "${homeName}" on Plants Tracker.\n\nCreate your free account with ${inviteEmail} using the link below, and you'll be able to accept or decline the invitation right away:\n${inviteUrl}\n\nHappy growing!\nPlants Tracker`;

    const introHtml = userInSystem
        ? `<strong>${escapeHtml(inviterName)}</strong> (${escapeHtml(inviterEmail)}) has invited you to share plant care for <strong>&ldquo;${escapeHtml(homeName)}&rdquo;</strong> on Plants Tracker.`
        : `<strong>${escapeHtml(inviterName)}</strong> (${escapeHtml(inviterEmail)}) has invited you to join <strong>&ldquo;${escapeHtml(homeName)}&rdquo;</strong> on Plants Tracker. Create your account with <strong>${escapeHtml(inviteEmail)}</strong> to accept or decline the invitation.`;

    const htmlBody = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f4fdf8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1d3527;">
  <div style="background-color:#f4fdf8;padding:32px 12px;width:100%;box-sizing:border-box;">
    <table role="presentation" style="max-width:560px;width:100%;margin:0 auto;background-color:#ffffff;border-radius:16px;border:1px solid rgba(46,167,111,0.2);box-shadow:0 4px 16px rgba(46,167,111,0.08);overflow:hidden;border-spacing:0;">
      <tr>
        <td style="padding:26px 28px 20px 28px;background:linear-gradient(180deg,#e6f7ec 0%,#ffffff 100%);border-bottom:1px solid rgba(46,167,111,0.12);">
          <div style="font-size:22px;font-weight:700;color:#1d3527;">🏡 Home Invitation</div>
          <div style="margin-top:4px;font-size:14px;color:#647b6a;font-weight:500;">Plants Tracker &bull; Shared Home &amp; Garden Care</div>
        </td>
      </tr>
      <tr>
        <td style="padding:24px 28px;">
          <p style="margin:0 0 16px 0;font-size:15px;line-height:1.6;color:#1d3527;">${introHtml}</p>
          <div style="padding:14px 16px;border-radius:12px;background-color:#f4fdf8;border:1px solid rgba(46,167,111,0.18);margin-bottom:22px;">
            <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:#647b6a;">Invited Home</div>
            <div style="font-size:18px;font-weight:700;color:#1d3527;margin-top:4px;">🌱 ${escapeHtml(homeName)}</div>
            <div style="font-size:13px;color:#647b6a;margin-top:2px;">Invited by ${escapeHtml(inviterName)}</div>
          </div>
          <div style="text-align:center;">
            <a href="${escapeHtml(inviteUrl)}" target="_blank" style="display:inline-block;background-color:#2ea76f;color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:13px 28px;border-radius:12px;box-shadow:0 2px 8px rgba(46,167,111,0.28);">${escapeHtml(ctaLabel)}</a>
          </div>
          <p style="margin:20px 0 0 0;font-size:12px;line-height:1.5;color:#647b6a;text-align:center;">
            You will be able to <strong>Accept</strong> or <strong>Decline</strong> this invitation once you sign in.
          </p>
        </td>
      </tr>
      <tr>
        <td style="padding:16px 28px;background-color:#f4fdf8;border-top:1px solid rgba(46,167,111,0.12);text-align:center;font-size:12px;color:#647b6a;">
          If the button doesn&rsquo;t open, visit <a href="${escapeHtml(inviteUrl)}" style="color:#2ea76f;">${escapeHtml(APP_BASE_URL)}</a>
        </td>
      </tr>
    </table>
  </div>
</body>
</html>`;

    return { subject, textBody, htmlBody };
}

/**
 * Home profile, creation, family member invitation (pending -> accept/decline),
 * member leave, and owner-only home deletion.
 * Quotas:
 *  - Max 3 active homes per user (MAX_HOMES_PER_USER = 3)
 *  - Max 4 members (active + pending) per home (MAX_MEMBERS_PER_HOME = 4)
 */
function createHomesRouter(ddb, { isUserInCognito, sendEmail } = {}) {
    const router = express.Router();

    // ─── GET /plants/profile ─────────────────────────────────────────────────
    router.get('/plants/profile', async (req, res) => {
        try {
            const email = req.user.email;
            const rows = await getUserRows(ddb, email);
            const profileRow = rows.find(r => r.homeId === PROFILE_SK);
            const [homes, pendingInvites] = await Promise.all([
                listEnrichedUserHomes(ddb, email, rows),
                listEnrichedPendingInvites(ddb, email, rows),
            ]);
            const defaultHome = homes.find(h => h.isDefault) || homes[0] || null;
            res.json({
                email,
                isAdmin: isAdminEmail(email),
                userProfile: normalizeUserProfile(profileRow),
                homes,
                pendingInvites,
                defaultHomeId: defaultHome ? defaultHome.homeId : null,
            });
        } catch (err) {
            console.error('GET /plants/profile error:', err);
            res.status(500).json({ error: err.message });
        }
    });

    // ─── PUT /plants/profile ─────────────────────────────────────────────────
    router.put('/plants/profile', async (req, res) => {
        try {
            const email = req.user.email;
            const firstName = String(req.body?.firstName ?? '').trim().slice(0, 60);
            const lastName = String(req.body?.lastName ?? '').trim().slice(0, 60);
            const phoneNumber = String(req.body?.phoneNumber ?? '').trim().slice(0, 30);
            const rawNotif = req.body?.notifications || {};
            const notifications = {
                careReminders: Boolean(rawNotif.careReminders ?? true),
                email: Boolean(rawNotif.email ?? true),
                sms: Boolean(rawNotif.sms ?? false),
            };
            const now = new Date().toISOString();

            const item = {
                email,
                homeId: PROFILE_SK,
                firstName,
                lastName,
                phoneNumber,
                notifications,
                updatedAt: now,
            };

            await ddb.send(new PutCommand({
                TableName: USER_HOMES_TABLE,
                Item: item,
            }));

            res.json({
                userProfile: normalizeUserProfile(item),
            });
        } catch (err) {
            console.error('PUT /plants/profile error:', err);
            res.status(500).json({ error: err.message });
        }
    });

    // ─── GET /plants/invites/pending ─────────────────────────────────────────
    router.get('/plants/invites/pending', async (req, res) => {
        try {
            const email = req.user.email;
            const pendingInvites = await listEnrichedPendingInvites(ddb, email);
            res.json({ pendingInvites });
        } catch (err) {
            console.error('GET /plants/invites/pending error:', err);
            res.status(500).json({ error: err.message });
        }
    });

    // ─── POST /plants/invites/:homeId/accept ─────────────────────────────────
    router.post('/plants/invites/:homeId/accept', async (req, res) => {
        try {
            const email = req.user.email;
            const { homeId } = req.params;

            const rows = await getUserRows(ddb, email);
            const inviteRow = rows.find(r => r.homeId === homeId && r.status === 'pending');
            if (!inviteRow) {
                return res.status(404).json({ error: 'No pending invitation found for this home.' });
            }

            const activeMemberships = rows.filter(isActiveMembership);
            if (activeMemberships.length >= MAX_HOMES_PER_USER) {
                return res.status(400).json({
                    error: `You already belong to the maximum of ${MAX_HOMES_PER_USER} homes.`,
                });
            }

            const homeRes = await ddb.send(new GetCommand({
                TableName: HOMES_TABLE,
                Key: { homeId },
            }));
            if (!homeRes.Item) {
                // Clean up stale invite if home was deleted
                await ddb.send(new DeleteCommand({
                    TableName: USER_HOMES_TABLE,
                    Key: { email, homeId },
                }));
                return res.status(404).json({ error: 'This home no longer exists.' });
            }
            const home = homeRes.Item;
            const currentMembers = Array.isArray(home.members) ? home.members : [];
            if (!currentMembers.includes(email) && currentMembers.length >= MAX_MEMBERS_PER_HOME) {
                return res.status(400).json({
                    error: `This home already has the maximum of ${MAX_MEMBERS_PER_HOME} members.`,
                });
            }

            const now = new Date().toISOString();
            const isDefault = activeMemberships.length === 0;
            const updatedMembers = currentMembers.includes(email)
                ? currentMembers
                : [...currentMembers, email];
            const updatedPending = (home.pendingInvites || []).filter(m => m !== email);

            await ddb.send(new PutCommand({
                TableName: USER_HOMES_TABLE,
                Item: {
                    email,
                    homeId,
                    role: 'member',
                    status: 'accepted',
                    isDefault,
                    joinedAt: now,
                    invitedBy: inviteRow.invitedBy,
                },
            }));

            const updatedHome = {
                ...home,
                members: updatedMembers,
                pendingInvites: updatedPending,
            };
            await ddb.send(new PutCommand({
                TableName: HOMES_TABLE,
                Item: updatedHome,
            }));

            res.json({
                accepted: true,
                home: {
                    ...updatedHome,
                    role: 'member',
                    isDefault,
                    joinedAt: now,
                },
            });
        } catch (err) {
            console.error('POST /plants/invites/:homeId/accept error:', err);
            res.status(500).json({ error: err.message });
        }
    });

    // ─── POST /plants/invites/:homeId/decline ────────────────────────────────
    router.post('/plants/invites/:homeId/decline', async (req, res) => {
        try {
            const email = req.user.email;
            const { homeId } = req.params;

            const pendingRows = await getUserPendingInviteRows(ddb, email);
            const inviteRow = pendingRows.find(r => r.homeId === homeId);
            if (!inviteRow) {
                return res.status(404).json({ error: 'No pending invitation found for this home.' });
            }

            await ddb.send(new DeleteCommand({
                TableName: USER_HOMES_TABLE,
                Key: { email, homeId },
            }));

            const homeRes = await ddb.send(new GetCommand({
                TableName: HOMES_TABLE,
                Key: { homeId },
            }));
            if (homeRes.Item) {
                const updatedPending = (homeRes.Item.pendingInvites || []).filter(m => m !== email);
                await ddb.send(new PutCommand({
                    TableName: HOMES_TABLE,
                    Item: {
                        ...homeRes.Item,
                        pendingInvites: updatedPending,
                    },
                }));
            }

            res.json({ declined: true, homeId });
        } catch (err) {
            console.error('POST /plants/invites/:homeId/decline error:', err);
            res.status(500).json({ error: err.message });
        }
    });

    // ─── POST /plants/homes ──────────────────────────────────────────────────
    router.post('/plants/homes', async (req, res) => {
        try {
            const email = req.user.email;
            const rawName = String(req.body?.name || '').trim();
            if (!rawName) {
                return res.status(400).json({ error: 'Home name is required.' });
            }
            if (rawName.length > 60) {
                return res.status(400).json({ error: 'Home name must be 60 characters or fewer.' });
            }

            const existingMemberships = await getUserMemberships(ddb, email);
            if (existingMemberships.length >= MAX_HOMES_PER_USER) {
                return res.status(400).json({
                    error: `You can belong to at most ${MAX_HOMES_PER_USER} homes.`,
                });
            }

            const now = new Date().toISOString();
            const homeId = randomUUID();
            const isDefault = existingMemberships.length === 0;

            const homeItem = {
                homeId,
                name: rawName,
                createdBy: email,
                members: [email],
                pendingInvites: [],
                fertilizerCabinet: [],
                customFertilizers: [],
                onboardingComplete: false,
                createdAt: now,
            };

            const membershipItem = {
                email,
                homeId,
                role: 'owner',
                status: 'accepted',
                isDefault,
                joinedAt: now,
            };

            await ddb.send(new PutCommand({ TableName: HOMES_TABLE, Item: homeItem }));
            await ddb.send(new PutCommand({ TableName: USER_HOMES_TABLE, Item: membershipItem }));

            res.status(201).json({
                home: {
                    ...homeItem,
                    role: 'owner',
                    isDefault,
                    joinedAt: now,
                },
            });
        } catch (err) {
            console.error('POST /plants/homes error:', err);
            res.status(500).json({ error: err.message });
        }
    });

    // ─── PATCH /plants/homes/:homeId ─────────────────────────────────────────
    router.patch('/plants/homes/:homeId', async (req, res) => {
        try {
            const email = req.user.email;
            const { homeId } = req.params;

            const memberships = await getUserMemberships(ddb, email);
            const membership = memberships.find(m => m.homeId === homeId);
            if (!membership) {
                return res.status(403).json({ error: 'You are not a member of this home.' });
            }

            const homeRes = await ddb.send(new GetCommand({
                TableName: HOMES_TABLE,
                Key: { homeId },
            }));
            if (!homeRes.Item) {
                return res.status(404).json({ error: 'Home not found.' });
            }

            const next = { ...homeRes.Item };
            if (typeof req.body?.onboardingComplete === 'boolean') {
                next.onboardingComplete = req.body.onboardingComplete;
            }
            if (typeof req.body?.name === 'string' && req.body.name.trim()) {
                next.name = req.body.name.trim().slice(0, 60);
            }
            if (Array.isArray(req.body?.fertilizerCabinet)) {
                next.fertilizerCabinet = sanitizeFertilizerCabinet(req.body.fertilizerCabinet);
            }
            if (Array.isArray(req.body?.customFertilizers)) {
                next.customFertilizers = sanitizeCustomFertilizers(req.body.customFertilizers);
            }

            await ddb.send(new PutCommand({
                TableName: HOMES_TABLE,
                Item: next,
            }));

            res.json({
                home: {
                    ...next,
                    pendingInvites: Array.isArray(next.pendingInvites) ? next.pendingInvites : [],
                    fertilizerCabinet: Array.isArray(next.fertilizerCabinet) ? next.fertilizerCabinet : [],
                    customFertilizers: Array.isArray(next.customFertilizers) ? next.customFertilizers : [],
                    role: membership.role || (next.createdBy === email ? 'owner' : 'member'),
                    isDefault: Boolean(membership.isDefault),
                    joinedAt: membership.joinedAt,
                },
            });
        } catch (err) {
            console.error('PATCH /plants/homes/:homeId error:', err);
            res.status(500).json({ error: err.message });
        }
    });

    // ─── POST /plants/homes/:homeId/invite ───────────────────────────────────
    router.post('/plants/homes/:homeId/invite', async (req, res) => {
        try {
            const email = req.user.email;
            const { homeId } = req.params;
            const inviteEmail = String(req.body?.inviteEmail || '').trim().toLowerCase();

            if (!inviteEmail || !inviteEmail.includes('@')) {
                return res.status(400).json({ error: 'A valid inviteEmail is required.' });
            }

            // 1. Ensure requester is an active member of this home
            const requesterRows = await getUserRows(ddb, email);
            const requesterMemberships = requesterRows.filter(isActiveMembership);
            if (!requesterMemberships.some(m => m.homeId === homeId)) {
                return res.status(403).json({ error: 'You are not a member of this home.' });
            }
            const inviterProfileRow = requesterRows.find(r => r.homeId === PROFILE_SK);
            const inviterName = resolveDisplayName(inviterProfileRow, email);

            // 2. Load the home
            const homeRes = await ddb.send(new GetCommand({
                TableName: HOMES_TABLE,
                Key: { homeId },
            }));
            if (!homeRes.Item) {
                return res.status(404).json({ error: 'Home not found.' });
            }
            const home = homeRes.Item;
            const members = Array.isArray(home.members) ? home.members : [];
            const pendingInvites = Array.isArray(home.pendingInvites) ? home.pendingInvites : [];

            if (members.includes(inviteEmail)) {
                return res.status(400).json({ error: 'This user is already a member of this home.' });
            }
            if (pendingInvites.includes(inviteEmail)) {
                return res.status(400).json({ error: 'This user already has a pending invitation to this home.' });
            }

            // 3. Enforce max 4 members (active + pending) per home
            if (members.length + pendingInvites.length >= MAX_MEMBERS_PER_HOME) {
                return res.status(400).json({
                    error: `A home can have at most ${MAX_MEMBERS_PER_HOME} members (including pending invites).`,
                });
            }

            // 4. Enforce max 3 active homes for the invited user
            const inviteeMemberships = await getUserMemberships(ddb, inviteEmail);
            if (inviteeMemberships.length >= MAX_HOMES_PER_USER) {
                return res.status(400).json({
                    error: `This user already belongs to the maximum of ${MAX_HOMES_PER_USER} homes.`,
                });
            }

            const now = new Date().toISOString();
            const inviteToken = randomUUID();
            const homeName = home.name || 'a shared home';
            const updatedPendingInvites = [...pendingInvites, inviteEmail];

            await ddb.send(new PutCommand({
                TableName: USER_HOMES_TABLE,
                Item: {
                    email: inviteEmail,
                    homeId,
                    role: 'member',
                    status: 'pending',
                    inviteToken,
                    invitedBy: email,
                    invitedByName: inviterName,
                    homeName,
                    invitedAt: now,
                },
            }));

            await ddb.send(new PutCommand({
                TableName: HOMES_TABLE,
                Item: {
                    ...home,
                    pendingInvites: updatedPendingInvites,
                },
            }));

            // 5. Send invitation email via SES if configured
            let userInSystem = false;
            if (typeof isUserInCognito === 'function') {
                userInSystem = await isUserInCognito(inviteEmail);
            }
            if (typeof sendEmail === 'function') {
                const mode = userInSystem ? 'signin' : 'signup';
                const params = new URLSearchParams({
                    invite: inviteToken,
                    homeId,
                    mode,
                    email: inviteEmail,
                    homeName,
                    inviter: inviterName,
                });
                const inviteUrl = `${APP_BASE_URL}/?${params.toString()}`;
                const { subject, textBody, htmlBody } = buildInvitationEmail({
                    homeName,
                    inviterName,
                    inviterEmail: email,
                    inviteEmail,
                    inviteUrl,
                    userInSystem,
                });
                await sendEmail(inviteEmail, subject, textBody, htmlBody);
            }

            res.json({
                success: true,
                status: 'pending',
                userInSystem,
                members,
                pendingInvites: updatedPendingInvites,
            });
        } catch (err) {
            console.error('POST /plants/homes/:homeId/invite error:', err);
            res.status(500).json({ error: err.message });
        }
    });

    // ─── POST /plants/homes/:homeId/invite/cancel ────────────────────────────
    router.post('/plants/homes/:homeId/invite/cancel', async (req, res) => {
        try {
            const email = req.user.email;
            const { homeId } = req.params;
            const inviteEmail = String(req.body?.inviteEmail || '').trim().toLowerCase();

            if (!inviteEmail) {
                return res.status(400).json({ error: 'inviteEmail is required.' });
            }

            const requesterMemberships = await getUserMemberships(ddb, email);
            if (!requesterMemberships.some(m => m.homeId === homeId)) {
                return res.status(403).json({ error: 'You are not a member of this home.' });
            }

            const homeRes = await ddb.send(new GetCommand({
                TableName: HOMES_TABLE,
                Key: { homeId },
            }));
            if (!homeRes.Item) {
                return res.status(404).json({ error: 'Home not found.' });
            }
            const home = homeRes.Item;
            const updatedPending = (home.pendingInvites || []).filter(m => m !== inviteEmail);

            // Only delete USER_HOMES_TABLE row if it is still pending (never delete an active membership)
            const inviteeRows = await getUserRows(ddb, inviteEmail);
            const pendingRow = inviteeRows.find(r => r.homeId === homeId && r.status === 'pending');
            if (pendingRow) {
                await ddb.send(new DeleteCommand({
                    TableName: USER_HOMES_TABLE,
                    Key: { email: inviteEmail, homeId },
                }));
            }

            await ddb.send(new PutCommand({
                TableName: HOMES_TABLE,
                Item: {
                    ...home,
                    pendingInvites: updatedPending,
                },
            }));

            res.json({
                cancelled: true,
                homeId,
                inviteEmail,
                pendingInvites: updatedPending,
            });
        } catch (err) {
            console.error('POST /plants/homes/:homeId/invite/cancel error:', err);
            res.status(500).json({ error: err.message });
        }
    });

    // ─── POST /plants/homes/:homeId/leave (non-owner members) ────────────────
    router.post('/plants/homes/:homeId/leave', async (req, res) => {
        try {
            const email = req.user.email;
            const { homeId } = req.params;

            const memberships = await getUserMemberships(ddb, email);
            if (!memberships.some(m => m.homeId === homeId)) {
                return res.status(403).json({ error: 'You are not a member of this home.' });
            }

            const homeRes = await ddb.send(new GetCommand({
                TableName: HOMES_TABLE,
                Key: { homeId },
            }));
            if (!homeRes.Item) {
                return res.status(404).json({ error: 'Home not found.' });
            }
            const home = homeRes.Item;

            if (home.createdBy === email) {
                return res.status(400).json({
                    error: 'The home creator cannot leave their own home; delete the home instead.',
                });
            }

            await ddb.send(new DeleteCommand({
                TableName: USER_HOMES_TABLE,
                Key: { email, homeId },
            }));

            const updatedMembers = (home.members || []).filter(m => m !== email);
            await ddb.send(new PutCommand({
                TableName: HOMES_TABLE,
                Item: {
                    ...home,
                    members: updatedMembers,
                },
            }));

            res.json({ left: true, homeId });
        } catch (err) {
            console.error('POST /plants/homes/:homeId/leave error:', err);
            res.status(500).json({ error: err.message });
        }
    });

    // ─── DELETE /plants/homes/:homeId (owner only) ───────────────────────────
    router.delete('/plants/homes/:homeId', async (req, res) => {
        try {
            const email = req.user.email;
            const { homeId } = req.params;

            const homeRes = await ddb.send(new GetCommand({
                TableName: HOMES_TABLE,
                Key: { homeId },
            }));
            if (!homeRes.Item) {
                return res.status(404).json({ error: 'Home not found.' });
            }
            const home = homeRes.Item;

            if (home.createdBy !== email) {
                return res.status(403).json({
                    error: 'Only the home creator can delete this home.',
                });
            }

            // Remove membership links for all active members AND pending invites of this home
            const allLinkedEmails = Array.from(
                new Set([...(home.members || [email]), ...(home.pendingInvites || [])])
            );
            for (const linkedEmail of allLinkedEmails) {
                await ddb.send(new DeleteCommand({
                    TableName: USER_HOMES_TABLE,
                    Key: { email: linkedEmail, homeId },
                }));
            }

            // Delete the home record itself
            await ddb.send(new DeleteCommand({
                TableName: HOMES_TABLE,
                Key: { homeId },
            }));

            res.json({ deleted: true, homeId });
        } catch (err) {
            console.error('DELETE /plants/homes/:homeId error:', err);
            res.status(500).json({ error: err.message });
        }
    });

    return router;
}

module.exports = {
    createHomesRouter,
    MAX_HOMES_PER_USER,
    MAX_MEMBERS_PER_HOME,
};
