const express = require('express');
const { PutCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');

const TELEMETRY_TABLE = process.env.TELEMETRY_TABLE_NAME || 'plants-telemetry';
const LIVE_SESSION_TTL_SECONDS = 900; // 15 minutes
const MAX_HEARTBEAT_DURATION_SECONDS = 120;

function getCentralDateKey(date = new Date()) {
    const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Chicago',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    });
    const parts = formatter.formatToParts(date);
    const y = parts.find(p => p.type === 'year')?.value;
    const m = parts.find(p => p.type === 'month')?.value;
    const d = parts.find(p => p.type === 'day')?.value;
    return `${y}-${m}-${d}`;
}

function createTelemetryRouter(ddb) {
    const router = express.Router();

    // ─── POST /plants/telemetry/heartbeat ────────────────────────────────────
    router.post('/plants/telemetry/heartbeat', async (req, res) => {
        try {
            const email = req.user.email;
            const eventType = req.body?.event === 'login' ? 'login' : 'heartbeat';
            const rawDuration = Number(req.body?.durationSeconds ?? 0);
            const durationSeconds = Number.isFinite(rawDuration)
                ? Math.max(0, Math.min(MAX_HEARTBEAT_DURATION_SECONDS, Math.round(rawDuration)))
                : 0;
            const loginInc = eventType === 'login' ? 1 : 0;

            const now = new Date();
            const nowIso = now.toISOString();
            const dateKey = getCentralDateKey(now);
            const ttl = Math.floor(now.getTime() / 1000) + LIVE_SESSION_TTL_SECONDS;

            await Promise.all([
                ddb.send(new UpdateCommand({
                    TableName: TELEMETRY_TABLE,
                    Key: { pk: `USER_DAY#${dateKey}`, sk: email },
                    UpdateExpression:
                        'ADD logins :l, activeSeconds :s SET email = :email, #d = :date, lastActiveAt = :now',
                    ExpressionAttributeNames: { '#d': 'date' },
                    ExpressionAttributeValues: {
                        ':l': loginInc,
                        ':s': durationSeconds,
                        ':email': email,
                        ':date': dateKey,
                        ':now': nowIso,
                    },
                })),
                ddb.send(new PutCommand({
                    TableName: TELEMETRY_TABLE,
                    Item: {
                        pk: 'LIVE_SESSION',
                        sk: email,
                        email,
                        lastActiveAt: nowIso,
                        ttl,
                    },
                })),
            ]);

            res.json({ ok: true, date: dateKey });
        } catch (err) {
            // Never disrupt client sessions if telemetry table is temporarily unavailable
            console.error('POST /plants/telemetry/heartbeat error:', err.message || err);
            res.status(200).json({ ok: false });
        }
    });

    return router;
}

module.exports = {
    createTelemetryRouter,
    getCentralDateKey,
};
