'use strict';

// A made-up SimpleFIN Bridge for the e2e stack (docker-compose.e2e.yml,
// `simplefin-stub`). The backend reaches it as https://bridge.simplefin.org on
// the `bank-network`, and no request ever leaves that network.
//
// Test only. The certificate and its key are made on every start and the key
// never leaves this process; the backend trusts the certificate through
// NODE_EXTRA_CA_CERTS. It is built by hand because the backend image, which
// runs this file, has no openssl.
//
// A spec describes its bank over plain HTTP (`PUT /scenarios/<id>`, published
// as localhost:3003). The setup token names that id, so tests running in
// parallel never share a bank.

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');

const HOST = 'bridge.simplefin.org';
const CA_FILE = '/certs/ca.pem';
const ID = /^[A-Za-z0-9_-]{1,80}$/;

// --- a self-signed certificate for HOST, in DER ---

function der(tag, ...parts) {
  const body = Buffer.concat(parts);
  const length = [];
  for (let n = body.length; n > 0; n >>= 8) length.unshift(n & 0xff);
  const header =
    body.length < 0x80 ? [tag, body.length] : [tag, 0x80 | length.length, ...length];
  return Buffer.concat([Buffer.from(header), body]);
}
const sequence = (...parts) => der(0x30, ...parts);
const oid = (hex) => der(0x06, Buffer.from(hex, 'hex'));
const bitString = (bytes) => der(0x03, Buffer.from([0]), bytes);
const utcTime = (date) =>
  der(0x17, Buffer.from(`${date.toISOString().replace(/[-:T]/g, '').slice(2, 14)}Z`));

function selfSignedCertificate() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  });
  const ecdsaWithSha256 = sequence(oid('2a8648ce3d040302'));
  const name = sequence(
    der(0x31, sequence(oid('550403'), der(0x0c, Buffer.from(HOST)))),
  );
  const day = 86_400_000;
  const now = Date.now();
  const extensions = sequence(
    // basicConstraints, critical: CA
    sequence(
      oid('551d13'),
      der(0x01, Buffer.from([0xff])),
      der(0x04, sequence(der(0x01, Buffer.from([0xff])))),
    ),
    // subjectAltName: dNSName
    sequence(oid('551d11'), der(0x04, sequence(der(0x82, Buffer.from(HOST))))),
  );
  const certificate = sequence(
    der(0xa0, der(0x02, Buffer.from([2]))),
    der(0x02, Buffer.concat([Buffer.from([1]), crypto.randomBytes(8)])),
    ecdsaWithSha256,
    name,
    sequence(utcTime(new Date(now - day)), utcTime(new Date(now + 30 * day))),
    name,
    publicKey.export({ type: 'spki', format: 'der' }),
    der(0xa3, extensions),
  );
  const signed = sequence(
    certificate,
    ecdsaWithSha256,
    bitString(crypto.sign('sha256', certificate, privateKey)),
  );
  return {
    cert: new crypto.X509Certificate(signed).toString(),
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  };
}

// --- the bank ---

/** id -> { bankName, transactions: [{ id, date, amount, description }] } */
const scenarios = new Map();

const noon = (date) => Math.floor(Date.parse(`${date}T12:00:00Z`) / 1000);

function accountSet(id, params) {
  const scenario = scenarios.get(id);
  const from = Number(params.get('start-date') ?? 0);
  const to = Number(params.get('end-date') ?? Number.MAX_SAFE_INTEGER);
  const rows = params.get('balances-only') === '1' ? [] : scenario.transactions;
  return {
    errlist: [],
    connections: [
      { conn_id: `CON-${id}`, name: scenario.bankName, org_id: 'ORG-E2E' },
    ],
    accounts: [
      {
        id: `ACT-${id}`,
        conn_id: `CON-${id}`,
        name: 'Everyday Account',
        currency: 'USD',
        balance: '1000.00',
        'balance-date': Math.floor(Date.now() / 1000),
        transactions: rows
          .map((row) => ({
            id: row.id,
            posted: noon(row.date),
            amount: row.amount,
            description: row.description,
          }))
          .filter((row) => row.posted >= from && row.posted < to),
      },
    ],
  };
}

function bridge(request, response) {
  const url = new URL(request.url, `https://${HOST}`);
  const claim = /^\/simplefin\/claim\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
  if (request.method === 'POST' && claim && scenarios.has(claim[1])) {
    response.writeHead(200, { 'Content-Type': 'text/plain' });
    response.end(`https://${claim[1]}:e2e@${HOST}/simplefin`);
    return;
  }
  const basic = /^Basic (.+)$/.exec(request.headers.authorization ?? '');
  const id = basic ? Buffer.from(basic[1], 'base64').toString().split(':')[0] : '';
  if (request.method === 'GET' && url.pathname === '/simplefin/accounts' && scenarios.has(id)) {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(accountSet(id, url.searchParams)));
    return;
  }
  response.writeHead(403);
  response.end();
}

// --- what a spec says the bank holds ---

function control(request, response) {
  const scenario = /^\/scenarios\/([^/]+)$/.exec(request.url);
  if (request.method === 'GET' && request.url === '/health') {
    response.writeHead(204);
    response.end();
    return;
  }
  if (request.method !== 'PUT' || !scenario || !ID.test(scenario[1])) {
    response.writeHead(404);
    response.end();
    return;
  }
  const chunks = [];
  request.on('data', (chunk) => chunks.push(chunk));
  request.on('end', () => {
    scenarios.set(scenario[1], JSON.parse(Buffer.concat(chunks).toString()));
    response.writeHead(204);
    response.end();
  });
}

const tls = selfSignedCertificate();
fs.writeFileSync(CA_FILE, tls.cert);
https.createServer(tls, bridge).listen(443);
// Last: the healthcheck asks this port, so a healthy container has written CA_FILE.
http.createServer(control).listen(8080);
