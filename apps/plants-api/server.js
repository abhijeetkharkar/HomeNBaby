const express = require('express');
const cors = require('cors');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient } = require('@aws-sdk/lib-dynamodb');
const { JwtRsaVerifier } = require('aws-jwt-verify');
const { SESClient, SendEmailCommand } = require('@aws-sdk/client-ses');
const {
    CognitoIdentityProviderClient,
    AdminGetUserCommand,
} = require('@aws-sdk/client-cognito-identity-provider');
const {
    S3Client,
    PutObjectCommand,
    GetObjectCommand,
} = require('@aws-sdk/client-s3');
const { createCatalogRouter } = require('./routes/plants-catalog');
const { createHomesRouter } = require('./routes/homes');
const { createHomePlantsRouter } = require('./routes/home-plants');
const { createCareLogsV2Router } = require('./routes/care-logs-v2');
const { createTelemetryRouter } = require('./routes/telemetry');
const { createAdminRouter } = require('./routes/admin');
const {
    createAuthMiddleware,
    createRequireHomeMiddleware,
    createRequireAdminMiddleware,
} = require('./middleware/auth');

const app = express();
const port = process.env.PORT || 3001;
const REGION = 'us-east-1';

app.use(express.json({ limit: '6mb' }));
app.use(cors({
    origin: [/abhijeetkharkar\.com$/, /localhost/],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Home-Id'],
}));

const clientConfig = { region: REGION };
if (!process.env.AWS_LAMBDA_FUNCTION_NAME) {
    const { fromIni } = require('@aws-sdk/credential-provider-ini');
    clientConfig.credentials = fromIni({ profile: 'admin' });
}
const client = new DynamoDBClient(clientConfig);
const ddb = DynamoDBDocumentClient.from(client, {
    marshallOptions: { removeUndefinedValues: true },
});

const sesClient = new SESClient(clientConfig);
const cognitoClient = new CognitoIdentityProviderClient(clientConfig);
const s3Client = new S3Client(clientConfig);

const USER_POOL_ID = process.env.USER_POOL_ID || 'us-east-1_placeholder';
const USER_POOL_CLIENT_ID = process.env.USER_POOL_CLIENT_ID || 'placeholder_client_id';
const IMAGES_BUCKET_NAME = process.env.IMAGES_BUCKET_NAME || 'plants-catalog-images-prod-797884421713';
const FRONTEND_BUCKET_NAME = process.env.FRONTEND_BUCKET_NAME || 'plants-frontend-prod-797884421713';

const sendEmail = async (to, subject, textBody, htmlBody) => {
    try {
        const bodyObj = { Text: { Data: textBody, Charset: 'UTF-8' } };
        if (htmlBody) {
            bodyObj.Html = { Data: htmlBody, Charset: 'UTF-8' };
        }
        await sesClient.send(new SendEmailCommand({
            Source: 'plants@abhijeetkharkar.com',
            Destination: { ToAddresses: [to] },
            Message: {
                Subject: { Data: subject, Charset: 'UTF-8' },
                Body: bodyObj,
            },
        }));
    } catch (e) {
        console.error('Failed to send email to ' + to, e);
    }
};

const isUserInCognito = async (email) => {
    try {
        await cognitoClient.send(new AdminGetUserCommand({
            UserPoolId: USER_POOL_ID,
            Username: email,
        }));
        return true;
    } catch (err) {
        if (err.name === 'UserNotFoundException') return false;
        throw err;
    }
};

function decodeBase64Image(base64Input) {
    const cleaned = String(base64Input || '').replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '');
    return Buffer.from(cleaned, 'base64');
}

const uploadStagingImage = async (slug, imageBase64, contentType = 'image/jpeg') => {
    const buffer = decodeBase64Image(imageBase64);
    const key = `plants/staging/${slug}.jpg`;
    await Promise.all([
        s3Client.send(new PutObjectCommand({
            Bucket: IMAGES_BUCKET_NAME,
            Key: key,
            Body: buffer,
            ContentType: contentType,
            CacheControl: 'no-cache',
        })),
        s3Client.send(new PutObjectCommand({
            Bucket: FRONTEND_BUCKET_NAME,
            Key: key,
            Body: buffer,
            ContentType: contentType,
            CacheControl: 'no-cache',
        })),
    ]);
    return `/${key}?v=${Math.floor(Date.now() / 1000)}`;
};

const promoteStagingImage = async (plantId, { imageBase64, stagingImageUrl, contentType = 'image/jpeg' } = {}) => {
    let buffer = null;
    if (imageBase64) {
        buffer = decodeBase64Image(imageBase64);
    } else if (stagingImageUrl && stagingImageUrl.startsWith('/plants/staging/')) {
        const cleanKey = stagingImageUrl.split('?')[0].replace(/^\//, '');
        const obj = await s3Client.send(new GetObjectCommand({
            Bucket: IMAGES_BUCKET_NAME,
            Key: cleanKey,
        }));
        const chunks = [];
        for await (const chunk of obj.Body) chunks.push(chunk);
        buffer = Buffer.concat(chunks);
    }

    if (buffer) {
        const destKey = `plants/${plantId}.jpg`;
        await Promise.all([
            s3Client.send(new PutObjectCommand({
                Bucket: IMAGES_BUCKET_NAME,
                Key: destKey,
                Body: buffer,
                ContentType: contentType,
                CacheControl: 'public, max-age=31536000, immutable',
            })),
            s3Client.send(new PutObjectCommand({
                Bucket: FRONTEND_BUCKET_NAME,
                Key: destKey,
                Body: buffer,
                ContentType: contentType,
                CacheControl: 'public, max-age=31536000, immutable',
            })),
        ]);
        return `/plants/${plantId}.jpg?v=${Math.floor(Date.now() / 1000)}`;
    }

    return `/plants/${plantId}.jpg`;
};

const verifier = JwtRsaVerifier.create({
    issuer: `https://cognito-idp.${REGION}.amazonaws.com/${USER_POOL_ID}`,
    audience: USER_POOL_CLIENT_ID,
});

const authMiddleware = createAuthMiddleware(verifier);
const requireHomeMiddleware = createRequireHomeMiddleware(ddb);
const requireAdminMiddleware = createRequireAdminMiddleware();

app.get('/health', (req, res) => res.json({ ok: true }));

// Authenticated routes: catalog, home profile, home creation/invite/delete, invites, telemetry, admin, home plants, v2 logs
app.use('/plants/catalog', authMiddleware);
app.use('/plants/profile', authMiddleware);
app.use('/plants/homes', authMiddleware);
app.use('/plants/invites', authMiddleware);
app.use('/plants/telemetry', authMiddleware);
app.use('/plants/admin', authMiddleware, requireAdminMiddleware);
app.use('/plants/my-plants', authMiddleware, requireHomeMiddleware);
app.use('/plants/v2/logs', authMiddleware, requireHomeMiddleware);

app.use(createCatalogRouter(ddb));
app.use(createHomesRouter(ddb, { isUserInCognito, sendEmail }));
app.use(createTelemetryRouter(ddb));
app.use(createAdminRouter(ddb, { uploadStagingImage, promoteStagingImage }));
app.use(createHomePlantsRouter(ddb));
app.use(createCareLogsV2Router(ddb));

// Start server locally; export app for Lambda
if (require.main === module) {
    app.listen(port, () => console.log(`Plants API at http://localhost:${port}`));
}

module.exports = app;
