import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanFiles, scanOne } from './helpers.mjs';

const route = (f, method, path) => f.routes.find((r) => r.method === method && r.path === path);
const exp = (f, name) => f.exports.find((e) => e.name === name);
const PKG = (deps) => JSON.stringify({ name: 'app', dependencies: deps });

// ---------- imports ----------

test('imports: ES import, export-from, require, dynamic import with lines; comments and strings skipped', async () => {
  const f = await scanOne('src/a.ts', [
    "import React, { useState } from 'react';",
    "import type { X } from './types';",
    "export * from './utils';",
    "const fs = require('fs');",
    "const lazy = () => import('./lazy');",
    "// import nope from 'commented';",
    "/* require('also-commented') */",
    "const s = \"import x from 'in-a-string'\";",
    "import './side-effect.css';",
  ].join('\n'), { 'src/types.ts': '', 'src/utils.ts': '', 'src/lazy.tsx': '', 'src/side-effect.css': '' });
  const specs = f.imports.map((i) => [i.spec, i.line]);
  assert.deepEqual(specs, [['react', 1], ['./types', 2], ['./utils', 3], ['fs', 4], ['./lazy', 5], ['./side-effect.css', 9]]);
  assert.equal(f.imports.find((i) => i.spec === './lazy').kind, 'dynamic');
  assert.equal(f.imports.find((i) => i.spec === './lazy').to, 'src/lazy.tsx');
  assert.equal(f.imports.find((i) => i.spec === 'react').pkg, 'npm:react');
  assert.equal(f.imports.find((i) => i.spec === 'fs').pkg, undefined);
});

test('imports: script blocks of .vue, .svelte and astro frontmatter', async () => {
  const scan = await scanFiles({
    'src/App.vue': '<template>\n  <div>import x from "nope"</div>\n</template>\n<script setup lang="ts">\nimport Child from \'./Child.vue\'\n</script>\n',
    'src/Child.vue': '<template><p/></template>',
    'src/Card.svelte': '<script>\n  import { onMount } from "svelte";\n</script>\n<p>hi</p>',
    'src/pages/index.astro': '---\nimport Layout from "../layouts/Layout.astro";\n---\n<Layout />',
    'src/layouts/Layout.astro': '<slot/>',
  });
  const vue = scan.files.find((f) => f.path === 'src/App.vue');
  assert.deepEqual(vue.imports.map((i) => [i.spec, i.line, i.to]), [['./Child.vue', 5, 'src/Child.vue']]);
  assert.equal(scan.files.find((f) => f.path === 'src/Card.svelte').imports[0].pkg, 'npm:svelte');
  assert.equal(scan.files.find((f) => f.path === 'src/pages/index.astro').imports[0].to, 'src/layouts/Layout.astro');
});

test('resolve: extension and index probing, .js spec that is really .ts', async () => {
  const f = await scanOne('src/main.ts', "import a from './lib';\nimport b from './util.js';\nimport c from '../shared/config';\nimport d from './data.json';", {
    'src/lib/index.ts': '', 'src/util.ts': '', 'shared/config.mjs': '', 'src/data.json': '{}',
  });
  assert.deepEqual(f.imports.map((i) => i.to), ['src/lib/index.ts', 'src/util.ts', 'shared/config.mjs', 'src/data.json']);
});

test('resolve: tsconfig paths + baseUrl, with one level of extends', async () => {
  const scan = await scanFiles({
    'tsconfig.base.json': JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@app/*': ['src/*'], '@ui': ['src/ui/index.ts'] } } }),
    'tsconfig.json': '{ "extends": "./tsconfig.base.json", // comment\n "compilerOptions": { "strict": true, } }',
    'src/pages/home.ts': "import x from '@app/lib/x';\nimport { Button } from '@ui';\nimport y from 'src/lib/y';",
    'src/lib/x.ts': '', 'src/lib/y.ts': '', 'src/ui/index.ts': '',
  });
  const f = scan.files.find((x) => x.path === 'src/pages/home.ts');
  assert.deepEqual(f.imports.map((i) => i.to), ['src/lib/x.ts', 'src/ui/index.ts', 'src/lib/y.ts']);
});

test('resolve: package.json imports (#alias), workspace packages and npm names', async () => {
  const scan = await scanFiles({
    'package.json': JSON.stringify({ name: 'root', imports: { '#db/*': './src/db/*.ts', '#config': './src/config.ts' } }),
    'packages/ui/package.json': JSON.stringify({ name: '@acme/ui', main: 'dist/index.js' }),
    'packages/ui/src/index.ts': 'export const Button = 1;',
    'src/db/client.ts': '', 'src/config.ts': '',
    'src/app.ts': [
      "import db from '#db/client';",
      "import cfg from '#config';",
      "import { Button } from '@acme/ui';",
      "import { z } from 'zod/v4';",
      "import Stripe from '@stripe/stripe-js/pure';",
      "import path from 'node:path';",
      "import p2 from 'path';",
    ].join('\n'),
  });
  const f = scan.files.find((x) => x.path === 'src/app.ts');
  assert.deepEqual(f.imports.map((i) => i.to || i.pkg || null), ['src/db/client.ts', 'src/config.ts', 'packages/ui/src/index.ts', 'npm:zod', 'npm:@stripe/stripe-js', null, null]);
});

// ---------- exports ----------

test('exports: functions, classes, consts, types, default, components, hooks and JSDoc', async () => {
  const f = await scanOne('src/ui/Card.tsx', [
    "import React from 'react';",
    '/** Shows one product card. Second sentence. */',
    'export function Card({ title }: { title: string }) {',
    "  return (<div className=\"card\">Don't {title}</div>);",
    '}',
    'export const useCart = () => { return 1; };',
    'export const Badge = ({ n }) => <span>{n}</span>;',
    'export const LIMIT = 10;',
    'export class Store {}',
    'export interface Props { a: string }',
    'export type Id = string;',
    'export enum Color { Red }',
    'export async function loadData() { return 1; }',
    'export default Card;',
  ].join('\n'), { 'package.json': PKG({ react: '18' }) });
  assert.deepEqual(exp(f, 'Card'), { name: 'Card', kind: 'component', line: 3, doc: 'Shows one product card.' });
  assert.equal(exp(f, 'useCart').kind, 'hook');
  assert.equal(exp(f, 'Badge').kind, 'component');
  assert.equal(exp(f, 'LIMIT').kind, 'const');
  assert.equal(exp(f, 'Store').kind, 'class');
  assert.equal(exp(f, 'Props').kind, 'type');
  assert.equal(exp(f, 'Id').kind, 'type');
  assert.equal(exp(f, 'Color').kind, 'type');
  assert.equal(exp(f, 'loadData').kind, 'function');
});

test('exports: export default of a local component, anonymous default, export lists and CommonJS', async () => {
  const a = await scanOne('src/App.jsx', "function App() {\n  return <main/>;\n}\nexport default App;", { 'package.json': PKG({ react: '18' }) });
  assert.deepEqual(a.exports.map((e) => [e.name, e.kind]), [['App', 'component']]);
  const b = await scanOne('src/conf.js', 'export default { port: 3000 };');
  assert.deepEqual(b.exports.map((e) => [e.name, e.kind]), [['default', 'default']]);
  const c = await scanOne('src/lib.js', 'function add(a, b) { return a + b; }\nconst PI = 3.14;\nexport { add, PI as pi };');
  assert.deepEqual(c.exports.map((e) => [e.name, e.kind]), [['add', 'function'], ['pi', 'const']]);
  const d = await scanOne('src/cjs.js', 'function a() {}\nexports.b = () => 1;\nmodule.exports.c = 5;\nmodule.exports = { a };');
  assert.deepEqual(d.exports.map((e) => [e.name, e.kind]).sort(), [['a', 'function'], ['b', 'function'], ['c', 'const']]);
});

// ---------- server routes ----------

test('routes: Express app and router verbs, route() chains, all(), handlers and lines', async () => {
  const f = await scanOne('server/app.js', [
    "const express = require('express');",
    'const app = express();',
    "app.get('/health', (req, res) => res.send('ok'));",
    "app.post('/orders', createOrder);",
    "app.route('/books').get(listBooks).put(updateBook);",
    "app.all('/any', h);",
    "app.delete('/orders/:id', async (req, res) => {",
    '  res.end();',
    '});',
    "// app.get('/commented', h);",
    "app.get('port');",
  ].join('\n'));
  const byLine = (a, b) => a[2] - b[2] || a[0].localeCompare(b[0]);
  assert.deepEqual(f.routes.map((r) => [r.method, r.path, r.line]).sort(byLine), [
    ['GET', '/health', 3], ['POST', '/orders', 4], ['GET', '/books', 5], ['PUT', '/books', 5], ['ANY', '/any', 6], ['DELETE', '/orders/:id', 7],
  ]);
  assert.equal(route(f, 'POST', '/orders').handler, 'createOrder');
  assert.equal(route(f, 'GET', '/health').framework, 'express');
  assert.equal(f.routes.length, 6);
});

test('routes: auth from route middleware, app.use(auth) before routes, handler body checks', async () => {
  const f = await scanOne('server/app.js', [
    "import express from 'express';",
    "import { requireAuth } from './auth';",
    'const app = express();',
    "app.get('/public', (req, res) => res.json([]));",
    "app.get('/me', requireAuth, (req, res) => res.json(req.user));",
    "app.get('/inline', async (req, res) => { const s = await getServerSession(req); res.json(s); });",
    "app.get('/elsewhere', controller.list);",
    'app.use(passport.authenticate("jwt"));',
    "app.get('/after', (req, res) => res.json([]));",
  ].join('\n'), { 'server/auth.js': 'export function requireAuth() {}' });
  assert.equal(route(f, 'GET', '/public').auth, false);
  assert.equal(route(f, 'GET', '/me').auth, true);
  assert.equal(route(f, 'GET', '/inline').auth, true);
  assert.equal(route(f, 'GET', '/elsewhere').auth, null);
  assert.equal(route(f, 'GET', '/after').auth, true);
});

test('routes: Fastify route objects, preHandler auth, Hono and Koa router prefixes', async () => {
  const fa = await scanOne('srv/f.js', [
    "import Fastify from 'fastify';",
    'const fastify = Fastify();',
    "fastify.route({ method: ['GET', 'HEAD'], url: '/items', handler: async () => [] });",
    "fastify.route({",
    "  method: 'POST',",
    "  url: '/items',",
    '  preHandler: [fastify.authenticate],',
    '  handler: create,',
    '});',
    "fastify.get('/x', { preHandler: verifyToken }, async () => 1);",
  ].join('\n'));
  assert.deepEqual(fa.routes.map((r) => [r.method, r.path, r.auth, r.framework]), [
    ['GET', '/x', true, 'fastify'], ['GET', '/items', false, 'fastify'], ['HEAD', '/items', false, 'fastify'], ['POST', '/items', true, 'fastify'],
  ]);
  const ho = await scanOne('srv/h.ts', "import { Hono } from 'hono';\nconst app = new Hono().basePath('/api');\napp.get('/users/:id', (c) => c.json({}));");
  assert.deepEqual(ho.routes.map((r) => [r.method, r.path, r.framework]), [['GET', '/api/users/:id', 'hono']]);
  const ko = await scanOne('srv/k.js', "const Router = require('@koa/router');\nconst router = new Router({ prefix: '/v1' });\nrouter.get('/ping', ctx => { ctx.body = 'pong'; });");
  assert.deepEqual(ko.routes.map((r) => [r.method, r.path, r.framework]), [['GET', '/v1/ping', 'koa']]);
});

test('routes: NestJS controllers with class and method guards', async () => {
  const f = await scanOne('src/orders.controller.ts', [
    "import { Controller, Get, Post, UseGuards } from '@nestjs/common';",
    "@Controller('orders')",
    'export class OrdersController {',
    '  @Get()',
    '  findAll() { return []; }',
    '',
    "  @Get(':id')",
    '  @UseGuards(AuthGuard)',
    '  findOne(@Param("id") id: string) { return id; }',
    '',
    '  @Post()',
    '  create() {}',
    '}',
    '',
    "@UseGuards(JwtGuard)",
    "@Controller({ path: 'admin' })",
    'export class AdminController {',
    "  @Get('stats')",
    '  stats() {}',
    '}',
  ].join('\n'));
  assert.deepEqual(f.routes.map((r) => [r.method, r.path, r.auth, r.handler, r.line]), [
    ['GET', '/orders', false, 'findAll', 4], ['GET', '/orders/:id', true, 'findOne', 7], ['POST', '/orders', false, 'create', 11],
    ['GET', '/admin/stats', true, 'stats', 18],
  ]);
  assert.ok(f.facts.frameworks.includes('nestjs'));
});

test('routes: NestJS global prefix from main.ts applies in link()', async () => {
  const scan = await scanFiles({
    'src/main.ts': "const app = await NestFactory.create(AppModule);\napp.setGlobalPrefix('api');",
    'src/cats.controller.ts': "import { Controller, Get } from '@nestjs/common';\n@Controller('cats')\nexport class Cats {\n  @Get()\n  all() {}\n}",
  });
  assert.equal(scan.files.find((f) => f.path === 'src/cats.controller.ts').routes[0].path, '/api/cats');
});

test('routes: Next.js app router route handlers and pages/api with req.method checks', async () => {
  const scan = await scanFiles({
    'package.json': PKG({ next: '14', react: '18' }),
    'src/app/api/orders/[id]/route.ts': [
      "import { auth } from '@/auth';",
      'export async function GET(req: Request, { params }) {',
      '  const session = await auth();',
      '  return Response.json({});',
      '}',
      'export const POST = async (req) => Response.json({});',
    ].join('\n'),
    'app/(shop)/api/cart/route.js': 'async function handler() {}\nexport { handler as GET, handler as DELETE };',
    'pages/api/users/index.ts': "export default async function handler(req, res) {\n  if (req.method === 'POST') { return res.status(201).end(); }\n  if (req.method === 'GET') return res.json([]);\n}",
    'pages/api/ping.ts': 'export default function handler(req, res) { res.send("pong"); }',
  });
  const a = scan.files.find((f) => f.path === 'src/app/api/orders/[id]/route.ts');
  assert.deepEqual(a.routes.map((r) => [r.method, r.path, r.auth, r.line]), [['GET', '/api/orders/:id', true, 2], ['POST', '/api/orders/:id', false, 6]]);
  const b = scan.files.find((f) => f.path === 'app/(shop)/api/cart/route.js');
  assert.deepEqual(b.routes.map((r) => [r.method, r.path]), [['GET', '/api/cart'], ['DELETE', '/api/cart']]);
  const c = scan.files.find((f) => f.path === 'pages/api/users/index.ts');
  assert.deepEqual(c.routes.map((r) => [r.method, r.path]).sort(), [['GET', '/api/users'], ['POST', '/api/users']]);
  const d = scan.files.find((f) => f.path === 'pages/api/ping.ts');
  assert.deepEqual(d.routes.map((r) => [r.method, r.path, r.auth, r.framework]), [['ANY', '/api/ping', false, 'nextjs']]);
});

test('routes: SvelteKit +server, Astro endpoint, Remix resource route', async () => {
  const scan = await scanFiles({
    'package.json': PKG({ '@sveltejs/kit': '2', astro: '4', '@remix-run/node': '2' }),
    'src/routes/api/items/[id]/+server.ts': 'export async function GET({ params }) { return new Response(); }\nexport const fallback = async () => new Response();',
    'src/pages/api/feed.json.ts': 'export const GET = () => new Response("[]");',
    'app/routes/api.users.$id.ts': 'export async function loader({ params }) { return json({}); }\nexport async function action() { return null; }',
  });
  const sk = scan.files.find((f) => f.path.endsWith('+server.ts'));
  assert.deepEqual(sk.routes.map((r) => [r.method, r.path, r.framework]), [['GET', '/api/items/:id', 'sveltekit'], ['ANY', '/api/items/:id', 'sveltekit']]);
  const as = scan.files.find((f) => f.path === 'src/pages/api/feed.json.ts');
  assert.deepEqual(as.routes.map((r) => [r.method, r.path, r.framework]), [['GET', '/api/feed.json', 'astro']]);
  const rx = scan.files.find((f) => f.path === 'app/routes/api.users.$id.ts');
  assert.deepEqual(rx.routes.map((r) => [r.method, r.path, r.framework]), [['GET', '/api/users/:id', 'remix'], ['POST', '/api/users/:id', 'remix']]);
});

test('routes: Supabase Edge Functions honour verify_jwt, Firebase onRequest/onCall', async () => {
  const scan = await scanFiles({
    'supabase/config.toml': '[functions.public-hook]\nverify_jwt = false\n',
    'supabase/functions/send-email/index.ts': 'Deno.serve(async (req) => new Response("ok"));',
    'supabase/functions/public-hook/index.ts': 'Deno.serve(async (req) => new Response("ok"));',
    'functions/src/index.ts': [
      "import { onRequest, onCall } from 'firebase-functions/v2/https';",
      'export const api = onRequest(async (req, res) => { res.send("hi"); });',
      'export const addMessage = onCall(async (request) => {',
      '  if (!request.auth) throw new Error("no");',
      '  return 1;',
      '});',
      "exports.legacy = functions.https.onRequest((req, res) => res.end());",
    ].join('\n'),
  });
  const se = scan.files.find((f) => f.path === 'supabase/functions/send-email/index.ts');
  assert.deepEqual(se.routes.map((r) => [r.method, r.path, r.auth, r.framework]), [['ANY', '/functions/v1/send-email', true, 'supabase']]);
  assert.equal(scan.files.find((f) => f.path === 'supabase/functions/public-hook/index.ts').routes[0].auth, false);
  const fb = scan.files.find((f) => f.path === 'functions/src/index.ts');
  assert.deepEqual(fb.routes.map((r) => [r.method, r.path, r.auth, r.line]), [['ANY', '/api', false, 2], ['CALL', '/addMessage', true, 3], ['ANY', '/legacy', false, 7]]);
});

// ---------- cross-file mounts ----------

test('link: Express mount prefixes across files, nested mounts and auth in the mount', async () => {
  const scan = await scanFiles({
    'server/index.js': [
      "import express from 'express';",
      "import api from './routes/index.js';",
      "import adminRouter from './routes/admin.js';",
      "import { requireAuth } from './mw/auth.js';",
      'const app = express();',
      "app.use('/api', api);",
      "app.use('/admin', requireAuth, adminRouter);",
    ].join('\n'),
    'server/mw/auth.js': 'export const requireAuth = (req, res, next) => next();',
    'server/routes/index.js': "const router = require('express').Router();\nrouter.use('/users', require('./users'));\nmodule.exports = router;",
    'server/routes/users.js': "const router = require('express').Router();\nrouter.get('/:id', (req, res) => res.json({}));\nmodule.exports = router;",
    'server/routes/admin.js': "import { Router } from 'express';\nconst r = Router();\nr.get('/stats', (req, res) => res.json({}));\nexport default r;",
  });
  const users = scan.files.find((f) => f.path === 'server/routes/users.js');
  assert.deepEqual(users.routes.map((r) => [r.method, r.path, r.auth]), [['GET', '/api/users/:id', false]]);
  const admin = scan.files.find((f) => f.path === 'server/routes/admin.js');
  assert.deepEqual(admin.routes.map((r) => [r.method, r.path, r.auth]), [['GET', '/admin/stats', true]]);
});

test('link: Hono app.route() and Fastify register() with prefix', async () => {
  const scan = await scanFiles({
    'src/index.ts': "import { Hono } from 'hono';\nimport books from './books';\nconst app = new Hono();\napp.route('/books', books);",
    'src/books.ts': "import { Hono } from 'hono';\nconst app = new Hono();\napp.get('/:id', (c) => c.json({}));\nexport default app;",
    'f/server.js': "import Fastify from 'fastify';\nimport users from './users.js';\nconst fastify = Fastify();\nfastify.register(users, { prefix: '/users' });",
    'f/users.js': "export default async function (fastify) {\n  fastify.get('/', async () => []);\n}",
  });
  assert.equal(scan.files.find((f) => f.path === 'src/books.ts').routes[0].path, '/books/:id');
  assert.equal(scan.files.find((f) => f.path === 'f/users.js').routes[0].path, '/users');
});

test('link: same-file router mount', async () => {
  const f = await scanOne('srv/app.js', "const express = require('express');\nconst app = express();\nconst v1 = express.Router();\nv1.get('/ping', (q, s) => s.end());\napp.use('/v1', v1);");
  assert.deepEqual(f.routes.map((r) => r.path), ['/v1/ping']);
});

// ---------- requests ----------

test('requests: fetch with template literal, concatenation, method on a later line, host kept', async () => {
  const f = await scanOne('web/api.ts', [
    'export async function load(id) {',
    '  await fetch(`/api/orders/${id}/items`);',
    "  await fetch('/api/orders/' + id, {",
    "    headers: {},",
    "    method: 'DELETE',",
    '  });',
    "  await fetch('https://api.stripe.com/v1/charges', { method: 'POST' });",
    '  await fetch(`${API_URL}/users`);',
    '  await fetch(someUrl);',
    '}',
  ].join('\n'));
  assert.deepEqual(f.requests.map((q) => [q.method, q.url, q.line]), [
    ['GET', '/api/orders/:param/items', 2], ['DELETE', '/api/orders/:param', 3], ['POST', 'https://api.stripe.com/v1/charges', 7], ['GET', '/users', 8],
  ]);
});

test('requests: URL built in a variable above the call', async () => {
  const f = await scanOne('web/cart.js', "async function save(id, body) {\n  const url = `/api/carts/${id}`;\n  return fetch(url, { method: 'PUT', body });\n}");
  assert.deepEqual(f.requests.map((q) => [q.method, q.url, q.line]), [['PUT', '/api/carts/:param', 3]]);
});

test('requests: axios verbs and config, named instances, ky, got, $fetch, useFetch, SWR', async () => {
  const f = await scanOne('web/client.ts', [
    "import axios from 'axios';",
    "axios.get('/api/a');",
    "axios({ url: '/api/b', method: 'patch' });",
    "const api = axios.create({ baseURL: '/api' });",
    "api.post('/c', data);",
    "this.http.delete(`/api/d/${id}`);",
    "ky.post('/api/e', { json: {} });",
    "got('/api/f', { method: 'PUT' });",
    "const { data } = await useFetch('/api/g');",
    "await $fetch('/api/h', { method: 'POST' });",
    "useSWR('/api/i', fetcher);",
    "cache.get('/not-a-request');",
    "redisClient.get('session-key');",
  ].join('\n'));
  assert.deepEqual(f.requests.map((q) => [q.method, q.url, q.line]).sort((a, b) => a[2] - b[2]), [
    ['GET', '/api/a', 2], ['PATCH', '/api/b', 3], ['POST', '/c', 5], ['DELETE', '/api/d/:param', 6], ['POST', '/api/e', 7], ['PUT', '/api/f', 8],
    ['GET', '/api/g', 9], ['POST', '/api/h', 10], ['GET', '/api/i', 11],
  ]);
});

test('requests: supabase.functions.invoke and httpsCallable match their endpoints', async () => {
  const scan = await scanFiles({
    'web/src/send.ts': "await supabase.functions.invoke('send-email', { body: {} });\nconst add = httpsCallable(functions, 'addMessage');",
    'supabase/functions/send-email/index.ts': 'Deno.serve(() => new Response());',
    'functions/index.js': "exports.addMessage = functions.https.onCall((data, context) => 1);",
  });
  const f = scan.files.find((x) => x.path === 'web/src/send.ts');
  assert.deepEqual(f.requests.map((q) => [q.method, q.url]), [['POST', '/functions/v1/send-email'], ['CALL', '/addMessage']]);
  assert.deepEqual(scan.links.map((l) => [l.from, l.to, l.route]).sort(), [
    ['web/src/send.ts', 'functions/index.js', 'CALL /addMessage'],
    ['web/src/send.ts', 'supabase/functions/send-email/index.ts', 'ANY /functions/v1/send-email'],
  ]);
});

test('requests: a request whose URL is only a variable is ignored; router calls are not requests', async () => {
  const f = await scanOne('srv/r.js', "const express = require('express');\nconst router = express.Router();\nrouter.get('/x', (req, res) => res.end());\nfetch(endpoint);\naxios.get(base + path);");
  assert.equal(f.requests.length, 0);
  assert.equal(f.routes.length, 1);
});

test('links: React fetch matched to an Express router mounted under /api/orders in another file', async () => {
  const scan = await scanFiles({
    'package.json': PKG({ react: '18', express: '4' }),
    'web/src/OrderPage.tsx': "export function OrderPage({ id }) {\n  useEffect(() => { fetch('/api/orders/' + id); }, [id]);\n  return <div/>;\n}",
    'api/server.js': "const express = require('express');\nconst orders = require('./orders');\nconst app = express();\napp.use('/api/orders', orders);",
    'api/orders.js': "const router = require('express').Router();\nrouter.get('/:id', (req, res) => res.json({}));\nmodule.exports = router;",
  });
  assert.deepEqual(scan.links, [{ from: 'web/src/OrderPage.tsx', line: 2, to: 'api/orders.js', route: 'GET /api/orders/:id' }]);
});

// ---------- screens ----------

test('screens: Next.js app router (groups, src/app, dynamic) and pages router', async () => {
  const scan = await scanFiles({
    'package.json': PKG({ next: '14', react: '18' }),
    'src/app/page.tsx': 'export default function Home() { return <main/>; }',
    'src/app/(marketing)/about-us/page.tsx': 'export default function About() { return <main/>; }',
    'src/app/orders/[id]/page.tsx': 'export default function Order() { return <main/>; }',
    'pages/settings/profile.tsx': 'export default function P() { return <div/>; }',
    'pages/_app.tsx': 'export default function A() {}',
    'pages/_document.tsx': 'export default function D() {}',
    'pages/api/x.ts': 'export default function h(req, res) {}',
  });
  const screens = scan.files.flatMap((f) => f.screens.map((s) => [s.route, s.name, s.framework]));
  assert.deepEqual(screens.sort(), [
    ['/', 'Home', 'nextjs'], ['/about-us', 'About Us', 'nextjs'], ['/orders/:id', 'Orders Detail', 'nextjs'], ['/settings/profile', 'Profile', 'nextjs'],
  ]);
});

test('screens: SvelteKit, Nuxt, Astro, Remix and Expo Router', async () => {
  const scan = await scanFiles({
    'web/package.json': PKG({ '@sveltejs/kit': '2' }),
    'web/src/routes/blog/[slug]/+page.svelte': '<h1>post</h1>',
    'nuxt/package.json': PKG({ nuxt: '3' }),
    'nuxt/pages/users/[id].vue': '<template><div/></template>',
    'nuxt/pages/index.vue': '<template><div/></template>',
    'site/package.json': PKG({ astro: '4' }),
    'site/src/pages/docs/intro.astro': '---\n---\n<h1/>',
    'rmx/package.json': PKG({ '@remix-run/react': '2' }),
    'rmx/app/routes/_index.tsx': 'export default function Index() { return <div/>; }',
    'rmx/app/routes/notes.$noteId.tsx': 'export default function Note() { return <div/>; }',
    'mobile/package.json': PKG({ 'expo-router': '3', expo: '50' }),
    'mobile/app/(tabs)/settings.tsx': 'export default function S() { return null; }',
    'mobile/app/_layout.tsx': 'export default function L() { return null; }',
  });
  const screens = scan.files.flatMap((f) => f.screens.map((s) => [s.route, s.framework]));
  assert.deepEqual(screens.sort(), [
    ['/', 'nuxt'], ['/', 'remix'], ['/blog/:slug', 'sveltekit'], ['/docs/intro', 'astro'], ['/notes/:noteId', 'remix'], ['/settings', 'expo'], ['/users/:id', 'nuxt'],
  ]);
});

test('screens: React Router JSX routes with nesting and createBrowserRouter objects', async () => {
  const jsx = await scanOne('src/App.tsx', [
    "import { Routes, Route } from 'react-router-dom';",
    'export function App() {',
    '  return (<Routes>',
    '    <Route path="/" element={<HomePage />} />',
    '    <Route path="/account" element={<Layout />}>',
    '      <Route path="orders" element={<OrderListPage />} />',
    '    </Route>',
    '  </Routes>);',
    '}',
  ].join('\n'));
  assert.deepEqual(jsx.screens.map((s) => [s.route, s.name, s.line]), [['/', 'Home', 4], ['/account', 'Layout', 5], ['/account/orders', 'Order List', 6]]);
  const obj = await scanOne('src/router.tsx', [
    "import { createBrowserRouter } from 'react-router-dom';",
    'export const router = createBrowserRouter([',
    "  { path: '/', element: <Root />, children: [",
    "    { path: 'settings', element: <SettingsScreen /> },",
    '  ] },',
    ']);',
  ].join('\n'));
  assert.deepEqual(obj.screens.map((s) => [s.route, s.name]), [['/', 'Root'], ['/settings', 'Settings']]);
});

test('screens: Vue Router route table', async () => {
  const f = await scanOne('src/router/index.ts', [
    "import { createRouter, createWebHistory } from 'vue-router';",
    "import Home from '../views/HomeView.vue';",
    'const routes = [',
    "  { path: '/', name: 'home', component: Home },",
    "  { path: '/about', name: 'about', component: () => import('../views/AboutView.vue') },",
    "  { path: '/old', redirect: '/' },",
    '];',
    'export default createRouter({ history: createWebHistory(), routes });',
  ].join('\n'));
  assert.deepEqual(f.screens.map((s) => [s.route, s.name, s.line]), [['/', 'Home', 4], ['/about', 'About', 5]]);
  assert.ok(f.facts.frameworks.includes('vue'));
});

// ---------- frameworks and robustness ----------

test('facts.frameworks from imports and file conventions', async () => {
  const scan = await scanFiles({
    'a.ts': "import { PrismaClient } from '@prisma/client';\nimport Stripe from 'stripe';\nimport { createClient } from '@supabase/supabase-js';\nimport { app } from 'electron';",
    'b.tsx': "import { View } from 'react-native';\nimport { initializeApp } from 'firebase/app';",
    'c.vue': '<template/>',
    'src/routes/+page.svelte': '<h1/>',
  });
  const fw = (p) => scan.files.find((f) => f.path === p).facts.frameworks;
  assert.deepEqual(fw('a.ts').sort(), ['electron', 'prisma', 'stripe', 'supabase']);
  assert.deepEqual(fw('b.tsx').sort(), ['firebase', 'react-native']);
  assert.deepEqual(fw('c.vue'), ['vue']);
  assert.ok(fw('src/routes/+page.svelte').includes('sveltekit'));
});

test('robustness: odd input never throws and a large file scans fast', async () => {
  const odd = await scanOne('x.js', "const a = `unterminated ${ foo('\n/* never closed\nconst re = /[/]+/g; fetch('/api/ok');\n'");
  assert.equal(odd.facts.error, undefined);
  const chunk = "import x from './x';\nexport function f" + "(a) { return fetch(`/api/items/${a}`, { method: 'POST' }); }\n// comment with 'quote\nconst s = \"str\" + `t${1}` / 2;\n";
  let big = '';
  let i = 0;
  while (big.length < 1000000) big += chunk.replace('function f', 'function f' + i++);
  const t = Date.now();
  const f = await scanOne('big.js', big);
  assert.ok(Date.now() - t < 8000, 'took ' + (Date.now() - t) + 'ms');
  assert.ok(f.requests.length > 1000);
  assert.equal(f.requests[1].line, 6);
});
