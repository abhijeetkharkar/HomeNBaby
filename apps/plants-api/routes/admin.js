const express = require('express');
const {
    QueryCommand,
    ScanCommand,
    GetCommand,
    PutCommand,
    UpdateCommand,
} = require('@aws-sdk/lib-dynamodb');
const { normalizePlantName } = require('../lib/plant-names');
const { VARIANT_CARE_FIELDS, validateCatalogPlant } = require('../lib/plant-variants');
const { getCentralDateKey } = require('./telemetry');

const TELEMETRY_TABLE = process.env.TELEMETRY_TABLE_NAME || 'plants-telemetry';
const CATALOG_TABLE = process.env.CATALOG_TABLE_NAME || 'plants-catalog';
const STAGING_TABLE = process.env.STAGING_TABLE_NAME || 'plants-staging';
const HOMES_TABLE = process.env.HOMES_TABLE_NAME || 'plants-homes';
const USER_HOMES_TABLE = process.env.USER_HOMES_TABLE_NAME || 'plants-user-homes';
const HOME_PLANTS_TABLE = process.env.HOME_PLANTS_TABLE_NAME || 'plants-home-plants';
const CARE_LOGS_V2_TABLE = process.env.CARE_LOGS_V2_TABLE_NAME || 'plants-care-logs-v2';

const RANGE_TO_DAYS = {
    '7d': 7,
    '15d': 15,
    '1m': 30,
    '6m': 180,
};

const STAGING_STATUS_ORDER = {
    ready_for_review: 0,
    pending: 1,
    rejected: 2,
    promoted: 3,
};

async function scanAll(ddb, tableName) {
    const items = [];
    let ExclusiveStartKey;
    try {
        do {
            const r = await ddb.send(new ScanCommand({ TableName: tableName, ExclusiveStartKey }));
            if (r.Items) items.push(...r.Items);
            ExclusiveStartKey = r.LastEvaluatedKey;
        } while (ExclusiveStartKey);
    } catch (err) {
        if (err.name === 'ResourceNotFoundException') return [];
        throw err;
    }
    return items;
}

async function queryByPk(ddb, tableName, pk) {
    const items = [];
    let ExclusiveStartKey;
    try {
        do {
            const r = await ddb.send(new QueryCommand({
                TableName: tableName,
                KeyConditionExpression: 'pk = :pk',
                ExpressionAttributeValues: { ':pk': pk },
                ExclusiveStartKey,
            }));
            if (r.Items) items.push(...r.Items);
            ExclusiveStartKey = r.LastEvaluatedKey;
        } while (ExclusiveStartKey);
    } catch (err) {
        if (err.name === 'ResourceNotFoundException') return [];
        throw err;
    }
    return items;
}

function buildDateRangeKeys(days) {
    const keys = [];
    const now = new Date();
    for (let i = days - 1; i >= 0; i--) {
        const d = new Date(now.getTime() - i * 86400000);
        keys.push(getCentralDateKey(d));
    }
    return Array.from(new Set(keys)).sort();
}

function buildUserDisplayNameMap(userHomesItems) {
    const map = new Map();
    for (const row of userHomesItems) {
        const email = String(row.email || '').trim().toLowerCase();
        if (!email) continue;
        if (row.homeId === 'PROFILE') {
            const full = `${row.firstName || ''} ${row.lastName || ''}`.trim();
            if (full) map.set(email, full);
        }
    }
    return map;
}

function createAdminRouter(ddb, { uploadStagingImage, promoteStagingImage } = {}) {
    const router = express.Router();

    // ─── GET /plants/admin/analytics?range=7d|15d|1m|6m ──────────────────────
    router.get('/plants/admin/analytics', async (req, res) => {
        try {
            const rangeKey = RANGE_TO_DAYS[req.query.range] ? String(req.query.range) : '15d';
            const days = RANGE_TO_DAYS[rangeKey];
            const dateKeys = buildDateRangeKeys(days);
            const rangeStartDate = dateKeys[0];
            const rangeStartMs = Date.now() - days * 86400000;

            // Fetch live sessions + base tables in parallel
            const [
                liveSessionRows,
                userHomesItems,
                homesItems,
                homePlantsItems,
                careLogsItems,
                catalogItems,
                stagingItems,
            ] = await Promise.all([
                queryByPk(ddb, TELEMETRY_TABLE, 'LIVE_SESSION'),
                scanAll(ddb, USER_HOMES_TABLE),
                scanAll(ddb, HOMES_TABLE),
                scanAll(ddb, HOME_PLANTS_TABLE),
                scanAll(ddb, CARE_LOGS_V2_TABLE),
                scanAll(ddb, CATALOG_TABLE),
                scanAll(ddb, STAGING_TABLE),
            ]);

            // Query daily telemetry in chunks of 15 days
            const dailyRowsByDate = new Map();
            for (const dk of dateKeys) dailyRowsByDate.set(dk, []);
            for (let i = 0; i < dateKeys.length; i += 15) {
                const chunk = dateKeys.slice(i, i + 15);
                const results = await Promise.all(
                    chunk.map(dk => queryByPk(ddb, TELEMETRY_TABLE, `USER_DAY#${dk}`))
                );
                chunk.forEach((dk, idx) => {
                    dailyRowsByDate.set(dk, results[idx] || []);
                });
            }

            const nowSec = Math.floor(Date.now() / 1000);
            const liveSessions = liveSessionRows
                .filter(s => !s.ttl || s.ttl > nowSec)
                .map(s => ({
                    email: s.email || s.sk,
                    lastActiveAt: s.lastActiveAt,
                }))
                .sort((a, b) => String(b.lastActiveAt || '').localeCompare(String(a.lastActiveAt || '')));

            const userDisplayNames = buildUserDisplayNameMap(userHomesItems);
            const registeredUsers = new Set();
            const homeOwnersMap = new Map();
            for (const row of userHomesItems) {
                const em = String(row.email || '').trim().toLowerCase();
                if (em && row.status !== 'pending') registeredUsers.add(em);
            }
            for (const h of homesItems) {
                if (h.homeId && h.createdBy) {
                    homeOwnersMap.set(h.homeId, String(h.createdBy).toLowerCase());
                }
            }

            // Aggregate telemetry by user and by day
            const userAgg = new Map(); // email -> { email, displayName, logins, activeSeconds, lastActiveAt, careLogs }
            const getOrInitUser = (email) => {
                const key = String(email || '').trim().toLowerCase();
                if (!userAgg.has(key)) {
                    userAgg.set(key, {
                        email: key,
                        displayName: userDisplayNames.get(key) || key.split('@')[0] || key,
                        logins: 0,
                        activeSeconds: 0,
                        lastActiveAt: null,
                        careLogs: 0,
                    });
                }
                return userAgg.get(key);
            };

            const activeUsersSet = new Set();
            let totalLoginsInRange = 0;
            let totalTimeSecondsInRange = 0;
            const dailyMap = new Map();
            for (const dk of dateKeys) {
                dailyMap.set(dk, {
                    date: dk,
                    activeUsers: 0,
                    logins: 0,
                    activeSeconds: 0,
                    careLogs: 0,
                });
            }

            for (const dk of dateKeys) {
                const rows = dailyRowsByDate.get(dk) || [];
                const dayUsers = new Set();
                const dayBucket = dailyMap.get(dk);
                for (const r of rows) {
                    const em = String(r.email || r.sk || '').trim().toLowerCase();
                    if (!em) continue;
                    const logins = Number(r.logins || 0);
                    const activeSeconds = Number(r.activeSeconds || 0);
                    dayUsers.add(em);
                    activeUsersSet.add(em);

                    dayBucket.logins += logins;
                    dayBucket.activeSeconds += activeSeconds;
                    totalLoginsInRange += logins;
                    totalTimeSecondsInRange += activeSeconds;

                    const u = getOrInitUser(em);
                    u.logins += logins;
                    u.activeSeconds += activeSeconds;
                    if (r.lastActiveAt && (!u.lastActiveAt || r.lastActiveAt > u.lastActiveAt)) {
                        u.lastActiveAt = r.lastActiveAt;
                    }
                }
                dayBucket.activeUsers = dayUsers.size;
            }

            // Aggregate care logs in range (provides rich historical user activity immediately)
            let totalCareLogsInRange = 0;
            for (const log of careLogsItems) {
                if (!log.timestamp) continue;
                const tsMs = Date.parse(log.timestamp);
                if (!Number.isFinite(tsMs) || tsMs < rangeStartMs) continue;
                totalCareLogsInRange++;

                const dk = getCentralDateKey(new Date(tsMs));
                const dayBucket = dailyMap.get(dk);
                if (dayBucket) dayBucket.careLogs++;

                const actor = String(log.loggedBy || homeOwnersMap.get(log.homeId) || '').trim().toLowerCase();
                if (actor) {
                    activeUsersSet.add(actor);
                    const u = getOrInitUser(actor);
                    u.careLogs += 1;
                    if (!u.lastActiveAt || log.timestamp > u.lastActiveAt) {
                        u.lastActiveAt = log.timestamp;
                    }
                }
            }

            // Aggregate Top 10 most common plants across active homes
            const catalogMap = new Map();
            for (const c of catalogItems) {
                if (c.status === 'published') catalogMap.set(c.plantId, c);
            }

            const plantCounts = new Map(); // catalogId -> { catalogId, name, scientificName, imageUrl, emoji, count, addedInRangeCount }
            for (const hp of homePlantsItems) {
                if (hp.deleted) continue;
                const cid = hp.catalogId || hp.homePlantId;
                if (!cid || String(cid).startsWith('staging:')) continue;
                const cat = catalogMap.get(cid);
                if (!plantCounts.has(cid)) {
                    plantCounts.set(cid, {
                        catalogId: cid,
                        name: cat?.name || hp.customName || cid,
                        scientificName: cat?.scientificName || '',
                        imageUrl: cat?.imageUrl || '',
                        emoji: cat?.emoji || '🌿',
                        count: 0,
                        addedInRangeCount: 0,
                    });
                }
                const entry = plantCounts.get(cid);
                entry.count += 1;
                const addedMs = hp.createdAt ? Date.parse(hp.createdAt) : NaN;
                if (Number.isFinite(addedMs) && addedMs >= rangeStartMs) {
                    entry.addedInRangeCount += 1;
                }
            }

            const allPlantsRanked = Array.from(plantCounts.values());
            const topPlants = [...allPlantsRanked]
                .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
                .slice(0, 10);

            const topPlantsAddedInRange = [...allPlantsRanked]
                .filter(p => p.addedInRangeCount > 0)
                .sort((a, b) => b.addedInRangeCount - a.addedInRangeCount || b.count - a.count)
                .slice(0, 10);

            const allUsers = Array.from(userAgg.values());
            const topUsersByLogins = [...allUsers]
                .filter(u => u.logins > 0)
                .sort((a, b) => b.logins - a.logins || b.activeSeconds - a.activeSeconds)
                .slice(0, 10);

            const topUsersByTime = [...allUsers]
                .filter(u => u.activeSeconds > 0)
                .sort((a, b) => b.activeSeconds - a.activeSeconds || b.logins - a.logins)
                .slice(0, 10);

            const topUsersByCareLogs = [...allUsers]
                .filter(u => u.careLogs > 0)
                .sort((a, b) => b.careLogs - a.careLogs || b.logins - a.logins)
                .slice(0, 10);

            // Staging counts
            const stagingCounts = {
                ready_for_review: 0,
                pending: 0,
                rejected: 0,
                promoted: 0,
                total: stagingItems.length,
            };
            for (const s of stagingItems) {
                const st = s.status || 'pending';
                if (st in stagingCounts) stagingCounts[st]++;
                else stagingCounts.pending++;
            }

            res.json({
                range: rangeKey,
                days,
                rangeStartDate,
                generatedAt: new Date().toISOString(),
                summary: {
                    liveActiveUsers: liveSessions.length,
                    liveSessions,
                    activeUsersInRange: activeUsersSet.size,
                    totalRegisteredUsers: registeredUsers.size,
                    totalHomes: homesItems.length,
                    totalActivePlants: homePlantsItems.filter(p => !p.deleted).length,
                    totalLoginsInRange,
                    totalTimeSecondsInRange,
                    totalCareLogsInRange,
                    catalogCount: catalogMap.size,
                    stagingCounts,
                },
                dailySeries: dateKeys.map(dk => dailyMap.get(dk)),
                topPlants,
                topPlantsAddedInRange,
                topUsersByLogins,
                topUsersByTime,
                topUsersByCareLogs,
            });
        } catch (err) {
            console.error('GET /plants/admin/analytics error:', err);
            res.status(500).json({ error: err.message });
        }
    });

    // ─── GET /plants/admin/staging ───────────────────────────────────────────
    router.get('/plants/admin/staging', async (req, res) => {
        try {
            const statusFilter = req.query.status ? String(req.query.status) : null;
            let items = await scanAll(ddb, STAGING_TABLE);

            if (statusFilter && statusFilter !== 'all') {
                items = items.filter(it => (it.status || 'pending') === statusFilter);
            }

            items.sort((a, b) => {
                const sa = STAGING_STATUS_ORDER[a.status || 'pending'] ?? 9;
                const sb = STAGING_STATUS_ORDER[b.status || 'pending'] ?? 9;
                if (sa !== sb) return sa - sb;
                return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
            });

            const enriched = items.map(it => ({
                ...it,
                status: it.status || 'pending',
                validationErrors: it.generatedData ? validateCatalogPlant(it.generatedData) : [],
            }));

            res.json({ items: enriched });
        } catch (err) {
            console.error('GET /plants/admin/staging error:', err);
            res.status(500).json({ error: err.message });
        }
    });

    // ─── POST /plants/admin/staging/:normalizedName/submit-draft ─────────────
    router.post('/plants/admin/staging/:normalizedName/submit-draft', async (req, res) => {
        try {
            const normalizedName = normalizePlantName(decodeURIComponent(req.params.normalizedName || ''));
            if (!normalizedName) {
                return res.status(400).json({ error: 'Invalid normalizedName.' });
            }

            const existingRes = await ddb.send(new GetCommand({
                TableName: STAGING_TABLE,
                Key: { normalizedName },
            }));
            if (!existingRes.Item) {
                return res.status(404).json({ error: 'Staging plant entry not found.' });
            }
            const existing = existingRes.Item;
            const now = new Date().toISOString();

            const generatedData = req.body?.generatedData || existing.generatedData;
            if (!generatedData || typeof generatedData !== 'object') {
                return res.status(400).json({ error: 'generatedData object is required.' });
            }

            let generatedImageUrl = req.body?.generatedImageUrl || existing.generatedImageUrl || '';
            if (req.body?.imageBase64 && typeof uploadStagingImage === 'function') {
                const slug = String(generatedData.id || normalizedName)
                    .toLowerCase()
                    .replace(/[^a-z0-9-]+/g, '-')
                    .replace(/^-|-$/g, '');
                generatedImageUrl = await uploadStagingImage(
                    slug,
                    req.body.imageBase64,
                    req.body.imageContentType || 'image/jpeg'
                );
            }

            const validationErrors = validateCatalogPlant(generatedData);
            const reviewHistory = Array.isArray(existing.reviewHistory) ? [...existing.reviewHistory] : [];
            reviewHistory.push({
                action: 'draft_submitted',
                by: req.user.email,
                at: now,
            });

            const nextItem = {
                ...existing,
                generatedData,
                ...(generatedImageUrl ? { generatedImageUrl } : {}),
                status: 'ready_for_review',
                draftUpdatedAt: now,
                updatedAt: now,
                reviewHistory,
            };

            await ddb.send(new PutCommand({
                TableName: STAGING_TABLE,
                Item: nextItem,
            }));

            res.json({
                item: { ...nextItem, validationErrors },
                validationErrors,
            });
        } catch (err) {
            console.error('POST /plants/admin/staging/:normalizedName/submit-draft error:', err);
            res.status(500).json({ error: err.message });
        }
    });

    // ─── POST /plants/admin/staging/:normalizedName/accept ───────────────────
    router.post('/plants/admin/staging/:normalizedName/accept', async (req, res) => {
        try {
            const normalizedName = normalizePlantName(decodeURIComponent(req.params.normalizedName || ''));
            const existingRes = await ddb.send(new GetCommand({
                TableName: STAGING_TABLE,
                Key: { normalizedName },
            }));
            if (!existingRes.Item) {
                return res.status(404).json({ error: 'Staging plant entry not found.' });
            }
            const existing = existingRes.Item;
            const plantData = req.body?.plantData || existing.generatedData;
            if (!plantData || typeof plantData !== 'object') {
                return res.status(400).json({
                    error: 'No generated plant data available to publish. Submit a draft first.',
                });
            }

            const plantId = String(plantData.id || plantData.plantId || '').trim();
            const validationErrors = validateCatalogPlant({ ...plantData, id: plantId });
            if (validationErrors.length > 0) {
                return res.status(400).json({
                    error: 'Plant data failed botanical schema validation.',
                    validationErrors,
                });
            }

            const now = new Date().toISOString();

            // Promote staging image to production /plants/<plantId>.jpg if available
            let finalImageUrl = `/plants/${plantId}.jpg`;
            if (req.body?.imageBase64 && typeof promoteStagingImage === 'function') {
                finalImageUrl = await promoteStagingImage(plantId, {
                    imageBase64: req.body.imageBase64,
                    contentType: req.body.imageContentType || 'image/jpeg',
                });
            } else if (existing.generatedImageUrl && typeof promoteStagingImage === 'function') {
                finalImageUrl = await promoteStagingImage(plantId, {
                    stagingImageUrl: existing.generatedImageUrl,
                });
            } else if (plantData.imageUrl) {
                finalImageUrl = plantData.imageUrl;
            }

            // Mirror default group variant's care fields onto top-level attributes
            const defaultVariant = plantData.variants?.[plantData.group] || {};
            const mirrored = {};
            for (const f of VARIANT_CARE_FIELDS) {
                if (defaultVariant[f] !== undefined) mirrored[f] = defaultVariant[f];
            }

            const { id: _id, ...restData } = plantData;
            const catalogItem = {
                ...restData,
                ...mirrored,
                plantId,
                imageUrl: finalImageUrl,
                status: 'published',
                normalizedName: normalizePlantName(plantData.name),
                normalizedScientificName: normalizePlantName(plantData.scientificName),
                updatedAt: now,
            };

            await ddb.send(new PutCommand({
                TableName: CATALOG_TABLE,
                Item: catalogItem,
            }));

            // Mark staging item promoted
            const reviewHistory = Array.isArray(existing.reviewHistory) ? [...existing.reviewHistory] : [];
            reviewHistory.push({
                action: 'accepted',
                by: req.user.email,
                at: now,
                catalogId: plantId,
            });
            const updatedStaging = {
                ...existing,
                status: 'promoted',
                promotedCatalogId: plantId,
                generatedData: { ...plantData, id: plantId, imageUrl: finalImageUrl },
                generatedImageUrl: finalImageUrl,
                reviewHistory,
                updatedAt: now,
            };
            await ddb.send(new PutCommand({
                TableName: STAGING_TABLE,
                Item: updatedStaging,
            }));

            // Auto-upgrade any Coming Soon rows in plants-home-plants
            const homePlantRows = await scanAll(ddb, HOME_PLANTS_TABLE);
            let upgradedCount = 0;
            for (const row of homePlantRows) {
                const catId = String(row.catalogId || '');
                const isStagingRow = row.comingSoon === true || catId.startsWith('staging:');
                if (!isStagingRow) continue;
                const rowNorm = normalizePlantName(row.customName || catId.replace(/^staging:/, ''));
                if (rowNorm !== normalizedName && rowNorm !== catalogItem.normalizedName) continue;

                await ddb.send(new UpdateCommand({
                    TableName: HOME_PLANTS_TABLE,
                    Key: { homeId: row.homeId, homePlantId: row.homePlantId },
                    UpdateExpression: 'SET catalogId = :cid, comingSoon = :f, updatedAt = :now',
                    ExpressionAttributeValues: {
                        ':cid': plantId,
                        ':f': false,
                        ':now': now,
                    },
                }));
                upgradedCount++;
            }

            res.json({
                accepted: true,
                plantId,
                catalogItem,
                stagingItem: updatedStaging,
                upgradedHomePlants: upgradedCount,
            });
        } catch (err) {
            console.error('POST /plants/admin/staging/:normalizedName/accept error:', err);
            res.status(500).json({ error: err.message });
        }
    });

    // ─── POST /plants/admin/staging/:normalizedName/reject ───────────────────
    router.post('/plants/admin/staging/:normalizedName/reject', async (req, res) => {
        try {
            const normalizedName = normalizePlantName(decodeURIComponent(req.params.normalizedName || ''));
            const comment = String(req.body?.comment || '').trim();
            if (!comment) {
                return res.status(400).json({ error: 'Rejection comment/feedback is required.' });
            }

            const existingRes = await ddb.send(new GetCommand({
                TableName: STAGING_TABLE,
                Key: { normalizedName },
            }));
            if (!existingRes.Item) {
                return res.status(404).json({ error: 'Staging plant entry not found.' });
            }
            const existing = existingRes.Item;
            const now = new Date().toISOString();

            const reviewHistory = Array.isArray(existing.reviewHistory) ? [...existing.reviewHistory] : [];
            reviewHistory.push({
                action: 'rejected',
                by: req.user.email,
                comment,
                at: now,
            });

            const updatedItem = {
                ...existing,
                status: 'rejected',
                reviewNotes: comment,
                reviewHistory,
                updatedAt: now,
            };

            await ddb.send(new PutCommand({
                TableName: STAGING_TABLE,
                Item: updatedItem,
            }));

            res.json({
                rejected: true,
                item: updatedItem,
            });
        } catch (err) {
            console.error('POST /plants/admin/staging/:normalizedName/reject error:', err);
            res.status(500).json({ error: err.message });
        }
    });

    return router;
}

module.exports = {
    createAdminRouter,
    RANGE_TO_DAYS,
};
