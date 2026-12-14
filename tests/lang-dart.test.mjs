import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanFiles, scanOne } from './helpers.mjs';

const PUBSPEC = 'name: shop_app\ndescription: x\ndependencies:\n  flutter:\n    sdk: flutter\n  dio: ^5.0.0\n';
const keys = (f) => f.routes.map((r) => `${r.method} ${r.path}`).sort();

test('dart: package imports resolve through pubspec name; others are pub:; dart: is sdk', async () => {
  const scan = await scanFiles({
    'app/pubspec.yaml': PUBSPEC,
    'app/lib/models/order.dart': 'class Order {}\n',
    'app/lib/widgets/card.dart': "part 'card.g.dart';\nclass OrderCard {}\n",
    'app/lib/widgets/card.g.dart': "part of 'card.dart';\n",
    'app/lib/main.dart': "import 'dart:async';\nimport 'package:flutter/material.dart';\nimport 'package:dio/dio.dart';\nimport 'package:shop_app/models/order.dart';\nimport 'widgets/card.dart';\nexport 'models/order.dart';\n",
  });
  const f = scan.files.find((x) => x.path === 'app/lib/main.dart');
  assert.deepEqual(f.imports.map((i) => [i.spec, i.to ?? i.pkg ?? null, i.line]), [
    ['dart:async', null, 1],
    ['package:flutter/material.dart', 'pub:flutter', 2],
    ['package:dio/dio.dart', 'pub:dio', 3],
    ['package:shop_app/models/order.dart', 'app/lib/models/order.dart', 4],
    ['widgets/card.dart', 'app/lib/widgets/card.dart', 5],
    ['models/order.dart', 'app/lib/models/order.dart', 6],
  ]);
  const card = scan.files.find((x) => x.path === 'app/lib/widgets/card.dart');
  assert.equal(card.imports[0].to, 'app/lib/widgets/card.g.dart');
  assert.deepEqual(f.facts.frameworks, ['flutter']);
});

test('dart: exports include widgets as components, private names are skipped', async () => {
  const f = await scanOne('lib/home.dart', [
    "import 'package:flutter/material.dart';",
    '/// The home screen. Shows orders.',
    'class HomePage extends StatelessWidget {',
    '  const HomePage({super.key});',
    '  @override',
    '  Widget build(BuildContext context) => const Text("hi");',
    '}',
    'class _HomeState extends State<HomePage> {}',
    'class Counter extends ConsumerStatefulWidget {}',
    'abstract class Repo {}',
    'enum Status { open, closed }',
    'mixin Loggable {}',
    'Future<void> loadAll(int x) async {}',
    'void _private() {}',
    'const apiBase = "https://x";',
  ].join('\n'));
  assert.deepEqual(f.exports.map((e) => [e.name, e.kind]), [['HomePage', 'component'], ['Counter', 'component'], ['Repo', 'class'], ['Status', 'type'], ['Loggable', 'type'], ['loadAll', 'function'], ['apiBase', 'const']]);
  assert.equal(f.exports[0].doc, 'The home screen.');
  assert.equal(f.exports[0].line, 3);
});

test('dart: MaterialApp routes map and Navigator pushes are screens', async () => {
  const f = await scanOne('lib/app.dart', [
    "import 'package:flutter/material.dart';",
    'class App extends StatelessWidget {',
    '  Widget build(BuildContext context) => MaterialApp(',
    '    routes: {',
    "      '/': (context) => const HomePage(),",
    "      '/orders': (context) => OrdersPage(repo: repo),",
    '    },',
    '  );',
    '  void open(BuildContext c) => Navigator.push(c, MaterialPageRoute(builder: (_) => OrderDetailPage(id: 1)));',
    '}',
  ].join('\n'));
  assert.deepEqual(f.screens.map((s) => `${s.route} ${s.name} ${s.line}`), ['/ HomePage 5', '/orders OrdersPage 6', 'OrderDetailPage OrderDetailPage 9']);
});

test('dart: go_router nested routes join their paths', async () => {
  const f = await scanOne('lib/router.dart', [
    "import 'package:go_router/go_router.dart';",
    'final router = GoRouter(routes: [',
    '  GoRoute(',
    "    path: '/',",
    '    builder: (context, state) => const HomeScreen(),',
    '    routes: [',
    "      GoRoute(path: 'orders/:id', pageBuilder: (c, s) => MaterialPage(child: OrderScreen(id: s.pathParameters['id']!))),",
    '    ],',
    '  ),',
    '  ShellRoute(builder: (c, s, child) => ScaffoldWithNav(child: child), routes: [',
    "    GoRoute(path: '/settings', builder: (c, s) => const SettingsScreen()),",
    '  ]),',
    ']);',
  ].join('\n'));
  assert.deepEqual(f.screens.map((s) => `${s.route} ${s.name} ${s.line}`), ['/ HomeScreen 3', '/orders/:id OrderScreen 7', '/settings SettingsScreen 11']);
});

test('dart: auto_route pages get their configured path; GetX pages', async () => {
  const scan = await scanFiles({
    'lib/pages/orders_page.dart': '@RoutePage()\nclass OrdersPage extends StatelessWidget {}\n',
    'lib/router.dart': "@AutoRouterConfig()\nclass AppRouter extends RootStackRouter {\n  List<AutoRoute> get routes => [\n    AutoRoute(path: '/shop', page: ShellRoute.page, children: [\n      AutoRoute(page: OrdersRoute.page, path: 'orders'),\n    ]),\n  ];\n}\n",
    'lib/getx.dart': "final pages = [GetPage(name: '/cart', page: () => const CartView())];\n",
  });
  assert.deepEqual(scan.files.find((f) => f.path === 'lib/pages/orders_page.dart').screens.map((s) => `${s.route} ${s.name} ${s.line}`), ['/shop/orders OrdersPage 2']);
  assert.deepEqual(scan.files.find((f) => f.path === 'lib/getx.dart').screens.map((s) => `${s.route} ${s.name} ${s.framework}`), ['/cart CartView getx']);
});

test('dart: http and Dio requests, including Dio baseUrl', async () => {
  const f = await scanOne('lib/api.dart', [
    "import 'package:http/http.dart' as http;",
    "import 'package:dio/dio.dart';",
    "final dio = Dio(BaseOptions(baseUrl: 'http://localhost:8080/api'));",
    'Future<void> go(String id) async {',
    "  await http.get(Uri.parse('$baseUrl/orders/$id'));",
    "  await http.post(Uri.https('api.example.com', '/v1/charges'), body: {});",
    "  await dio.get<Map<String, dynamic>>('/items/${id}');",
    "  await dio.request('/items', options: Options(method: 'PATCH'));",
    "  await _client.delete(Uri.parse('http://10.0.2.2:3000/orders/1'));",
    '}',
  ].join('\n'));
  assert.deepEqual(f.requests.map((q) => `${q.method} ${q.url} ${q.line}`), [
    'GET /orders/:param 5',
    'POST https://api.example.com/v1/charges 6',
    'GET http://localhost:8080/api/items/:param 7',
    'PATCH http://localhost:8080/api/items 8',
    'DELETE http://10.0.2.2:3000/orders/1 9',
  ]);
});

test('dart: Supabase functions and Firebase callables', async () => {
  const f = await scanOne('lib/backend.dart', [
    "import 'package:supabase_flutter/supabase_flutter.dart';",
    "import 'package:cloud_functions/cloud_functions.dart';",
    "final r = await Supabase.instance.client.functions.invoke('send-email', body: {});",
    "final c = FirebaseFunctions.instance.httpsCallable('addMessage');",
  ].join('\n'));
  assert.deepEqual(f.requests.map((q) => `${q.method} ${q.url} ${q.line}`), ['POST /functions/v1/send-email 3', 'CALL /addMessage 4']);
  assert.deepEqual(f.facts.frameworks, ['firebase', 'supabase']);
});

test('dart: a Flutter client request links to a shelf_router endpoint', async () => {
  const scan = await scanFiles({
    'server/pubspec.yaml': 'name: server\n',
    'server/bin/server.dart': "import 'package:shelf_router/shelf_router.dart';\nfinal app = Router()\n  ..get('/api/orders/<id|[0-9]+>', getOrder)\n  ..post('/api/orders', createOrder);\n",
    'app/pubspec.yaml': PUBSPEC,
    'app/lib/api.dart': "import 'package:http/http.dart' as http;\nFuture f(int id) => http.get(Uri.parse('$base/api/orders/$id'));\n",
  });
  const srv = scan.files.find((f) => f.path === 'server/bin/server.dart');
  assert.deepEqual(keys(srv), ['GET /api/orders/:id', 'POST /api/orders']);
  assert.deepEqual(scan.links.map((l) => `${l.from} ${l.line} -> ${l.to} ${l.route}`), ['app/lib/api.dart 2 -> server/bin/server.dart GET /api/orders/:id']);
});

test('dart: dart_frog file routes with middleware auth', async () => {
  const scan = await scanFiles({
    'api/pubspec.yaml': 'name: api\ndependencies:\n  dart_frog: ^1.0.0\n',
    'api/routes/index.dart': "import 'package:dart_frog/dart_frog.dart';\nResponse onRequest(RequestContext context) => Response(body: 'hi');\n",
    'api/routes/orders/[id].dart': "import 'package:dart_frog/dart_frog.dart';\nFuture<Response> onRequest(RequestContext context, String id) async {\n  return switch (context.request.method) {\n    HttpMethod.get => _get(id),\n    HttpMethod.delete => _del(id),\n    _ => Response(statusCode: 405),\n  };\n}\n",
    'api/routes/orders/_middleware.dart': "import 'package:dart_frog_auth/dart_frog_auth.dart';\nHandler middleware(Handler h) => h.use(bearerAuthentication<User>(authenticator: (c, t) async => null));\n",
  });
  assert.deepEqual(scan.files.find((f) => f.path === 'api/routes/index.dart').routes.map((r) => `${r.method} ${r.path} ${r.auth}`), ['ANY / null']);
  assert.deepEqual(scan.files.find((f) => f.path === 'api/routes/orders/[id].dart').routes.map((r) => `${r.method} ${r.path} ${r.auth}`), ['GET /orders/:id true', 'DELETE /orders/:id true']);
  assert.equal(scan.files.find((f) => f.path === 'api/routes/orders/_middleware.dart').routes.length, 0);
});

test('dart: framework facts for riverpod, bloc and getx', async () => {
  const f = await scanOne('lib/x.dart', "import 'package:flutter_riverpod/flutter_riverpod.dart';\nimport 'package:flutter_bloc/flutter_bloc.dart';\nimport 'package:get/get.dart';\n");
  assert.deepEqual(f.facts.frameworks, ['bloc', 'getx', 'riverpod']);
});

test('dart: raw strings, interpolation and comments do not confuse matching', async () => {
  const f = await scanOne('lib/y.dart', [
    "// http.get(Uri.parse('/commented'));",
    "final s = r'http.get(Uri.parse(\"/raw\"))';",
    "final t = '''",
    "  routes: { '/nope': (c) => Nope() }",
    "''';",
    "final u = 'a ${m['k']} b';",
    '/* /* nested */ GoRoute(path: "/x") */',
  ].join('\n'));
  assert.equal(f.requests.length, 0);
  assert.equal(f.screens.length, 0);
});

test('dart: odd input does not throw', async () => {
  const f = await scanOne('lib/z.dart', "GoRoute(path: '/x', routes: [\nimport '\nclass {{{");
  assert.equal(f.facts.error, undefined);
});
