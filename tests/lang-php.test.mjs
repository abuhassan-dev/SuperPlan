import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanFiles, scanOne } from './helpers.mjs';

const keys = (f) => f.routes.map((r) => `${r.method} ${r.path}`).sort();
const COMPOSER = JSON.stringify({ require: { 'laravel/framework': '^11.0', 'spatie/laravel-permission': '^6' }, autoload: { 'psr-4': { 'App\\': 'app/' } }, 'autoload-dev': { 'psr-4': { 'Tests\\': 'tests/' } } });

test('php: use statements resolve through PSR-4; packages to composer:; built-ins to nothing', async () => {
  const scan = await scanFiles({
    'composer.json': COMPOSER,
    'app/Models/User.php': '<?php\nnamespace App\\Models;\nclass User {}\n',
    'app/Models/Post.php': '<?php\nnamespace App\\Models;\nclass Post {}\n',
    'app/Http/Controllers/UserController.php': [
      '<?php',
      'namespace App\\Http\\Controllers;',
      '',
      'use App\\Models\\{User, Post as Article};',
      'use Illuminate\\Http\\Request;',
      'use Spatie\\Permission\\Models\\Role;',
      'use Exception;',
      '',
      'class UserController extends Controller',
      '{',
      '    use HasThings;',
      '}',
    ].join('\n'),
  });
  const f = scan.files.find((x) => x.path === 'app/Http/Controllers/UserController.php');
  const by = Object.fromEntries(f.imports.map((i) => [i.spec, i]));
  assert.equal(by['App\\Models\\User'].to, 'app/Models/User.php');
  assert.equal(by['App\\Models\\Post'].to, 'app/Models/Post.php');
  assert.equal(by['App\\Models\\User'].line, 4);
  assert.equal(by['Illuminate\\Http\\Request'].pkg, 'composer:laravel/framework');
  assert.equal(by['Spatie\\Permission\\Models\\Role'].pkg, 'composer:spatie/laravel-permission');
  assert.equal(by.Exception.pkg, undefined);
  assert.equal(by.HasThings, undefined);   // trait use inside a class is not an import
});

test('php: require / include of relative paths', async () => {
  const scan = await scanFiles({
    'lib/db.php': '<?php function db() {}\n',
    'lib/config.php': '<?php\n',
    'index.php': "<html><body>Don't break\n<?php\nrequire_once __DIR__ . '/lib/db.php';\ninclude 'lib/config.php';\n?>\n</body></html>\n",
  });
  const f = scan.files.find((x) => x.path === 'index.php');
  assert.deepEqual(f.imports.map((i) => [i.spec, i.kind, i.to, i.line]), [['__DIR__/lib/db.php', 'include', 'lib/db.php', 3], ['lib/config.php', 'include', 'lib/config.php', 4]]);
  assert.deepEqual(scan.files.find((x) => x.path === 'lib/db.php').exports.map((e) => e.name), ['db']);
});

test('php: Laravel routes with groups, prefixes, middleware and controller handlers', async () => {
  const f = await scanOne('routes/web.php', [
    '<?php',
    'use Illuminate\\Support\\Facades\\Route;',
    'use App\\Http\\Controllers\\OrderController;',
    '',
    "Route::get('/', fn () => view('welcome'));",
    "Route::view('/about', 'pages.about');",
    "Route::prefix('admin')->middleware(['auth', 'can:admin'])->group(function () {",
    "    Route::get('/orders/{order}', [OrderController::class, 'show']);",
    "    Route::prefix('reports')->group(function () {",
    "        Route::post('/run', [ReportController::class, 'run'])->withoutMiddleware('can:admin');",
    '    });',
    '});',
    "Route::group(['prefix' => 'shop', 'middleware' => 'guest'], function () {",
    "    Route::match(['get', 'post'], '/login', 'AuthController@login');",
    '});',
    "Route::controller(OrderController::class)->group(function () {",
    "    Route::delete('/orders/{id}', 'destroy')->middleware('auth:sanctum');",
    '});',
    "Route::any('/hook', HookController::class);",
  ].join('\n'));
  assert.deepEqual(keys(f), ['ANY /hook', 'DELETE /orders/:id', 'GET /', 'GET /about', 'GET /admin/orders/:order', 'GET /shop/login', 'POST /admin/reports/run', 'POST /shop/login']);
  const by = Object.fromEntries(f.routes.map((r) => [`${r.method} ${r.path}`, r]));
  assert.equal(by['GET /admin/orders/:order'].auth, true);
  assert.equal(by['GET /admin/orders/:order'].handler, 'OrderController@show');
  assert.equal(by['GET /admin/orders/:order'].line, 8);
  assert.equal(by['POST /admin/reports/run'].auth, true);
  assert.equal(by['GET /shop/login'].auth, false);
  assert.equal(by['GET /shop/login'].handler, 'AuthController@login');
  assert.equal(by['DELETE /orders/:id'].handler, 'OrderController@destroy');
  assert.equal(by['DELETE /orders/:id'].auth, true);
  assert.equal(by['GET /'].auth, null);
  assert.equal(by['ANY /hook'].handler, 'HookController@__invoke');
  assert.deepEqual(f.screens, [{ route: '/about', name: 'pages.about', line: 6, framework: 'laravel' }]);
  assert.deepEqual(f.facts.frameworks, ['laravel']);
});

test('php: resource and apiResource expand to REST endpoints; routes/api.php gets /api', async () => {
  const f = await scanOne('routes/api.php', [
    '<?php',
    'use Illuminate\\Support\\Facades\\Route;',
    "Route::apiResource('photos', PhotoController::class)->only(['index', 'show', 'destroy']);",
    "Route::middleware('auth:sanctum')->group(function () {",
    "    Route::resource('photos.comments', CommentController::class, ['except' => ['create', 'edit', 'index', 'show']]);",
    '});',
  ].join('\n'));
  assert.deepEqual(keys(f), ['DELETE /api/photos/:photo', 'DELETE /api/photos/:photo/comments/:comment', 'GET /api/photos', 'GET /api/photos/:photo', 'PATCH /api/photos/:photo/comments/:comment', 'POST /api/photos/:photo/comments', 'PUT /api/photos/:photo/comments/:comment']);
  const by = Object.fromEntries(f.routes.map((r) => [`${r.method} ${r.path}`, r]));
  assert.equal(by['GET /api/photos'].handler, 'PhotoController@index');
  assert.equal(by['GET /api/photos'].auth, null);
  assert.equal(by['POST /api/photos/:photo/comments'].auth, true);
  assert.equal(by['POST /api/photos/:photo/comments'].handler, 'CommentController@store');
});

test('php: controller constructor middleware and views become auth and screens', async () => {
  const scan = await scanFiles({
    'routes/web.php': "<?php\nuse Illuminate\\Support\\Facades\\Route;\nRoute::get('/orders', [OrderController::class, 'index']);\nRoute::get('/orders/{id}', [OrderController::class, 'show']);\nRoute::get('/dash', [DashController::class, 'index']);\n",
    'app/Http/Controllers/OrderController.php': "<?php\nnamespace App\\Http\\Controllers;\nclass OrderController extends Controller {\n  public function __construct() { $this->middleware('auth')->except(['index']); }\n  public function index() { return view('orders.index'); }\n  public function show($id) { return view('orders.show', ['id' => $id]); }\n}\n",
    'app/Http/Controllers/DashController.php': "<?php\nnamespace App\\Http\\Controllers;\nuse Inertia\\Inertia;\nclass DashController extends Controller {\n  public function index() { return Inertia::render('Dashboard/Home'); }\n}\n",
    'resources/views/orders/show.blade.php': "@extends('layouts.app')\n@section('content')\n<x-alert type=\"error\" />\n@endsection\n",
    'resources/views/layouts/app.blade.php': '<html>@yield(\'content\')</html>\n',
    'resources/views/components/alert.blade.php': '<div></div>\n',
  });
  const routes = scan.files.find((f) => f.path === 'routes/web.php');
  const by = Object.fromEntries(routes.routes.map((r) => [r.path, r.auth]));
  assert.deepEqual(by, { '/orders': null, '/orders/:id': true, '/dash': null });
  const show = scan.files.find((f) => f.path === 'resources/views/orders/show.blade.php');
  assert.deepEqual(show.screens, [{ route: '/orders/:id', name: 'orders.show', line: 1, framework: 'laravel' }]);
  assert.deepEqual(show.imports.map((i) => [i.spec, i.to]), [['view:layouts.app', 'resources/views/layouts/app.blade.php'], ['view:components.alert', 'resources/views/components/alert.blade.php']]);
  const ctl = scan.files.find((f) => f.path === 'app/Http/Controllers/OrderController.php');
  assert.deepEqual(ctl.screens.map((s) => `${s.route} ${s.name} ${s.line}`), ['/orders orders.index 5']);
  const dash = scan.files.find((f) => f.path === 'app/Http/Controllers/DashController.php');
  assert.deepEqual(dash.screens.map((s) => `${s.route} ${s.name} ${s.framework}`), ['/dash Dashboard/Home inertia']);
});

test('php: Laravel Http, Guzzle and curl requests', async () => {
  const f = await scanOne('app/Services/Api.php', [
    '<?php',
    'class Api {',
    '  public function go($id) {',
    "    Http::withToken($t)->post('https://api.stripe.com/v1/charges', $data);",
    "    Http::get(config('x') . '/api/orders/' . $id);",
    "    $this->client->request('PUT', \"/api/orders/{$id}\");",
    "    $client->get('/api/items');",
    "    $request->get('name');",
    "    $ch = curl_init('http://localhost:8000/api/ping');",
    '    curl_setopt($ch, CURLOPT_POST, 1);',
    '  }',
    '}',
  ].join('\n'));
  assert.deepEqual(f.requests.map((q) => `${q.method} ${q.url} ${q.line}`), [
    'POST https://api.stripe.com/v1/charges 4',
    'GET /api/orders/:param 5',
    'PUT /api/orders/:param 6',
    'GET /api/items 7',
    'POST http://localhost:8000/api/ping 9',
  ]);
});

test('php: a Guzzle request links to a Laravel route', async () => {
  const scan = await scanFiles({
    'api/routes/api.php': "<?php\nuse Illuminate\\Support\\Facades\\Route;\nRoute::post('/orders', [OrderController::class, 'store']);\n",
    'web/src/Client.php': "<?php\nclass Client { function f() { return $this->http->post('/api/orders', []); } }\n",
  });
  assert.deepEqual(scan.links.map((l) => `${l.from} -> ${l.to} ${l.route}`), ['web/src/Client.php -> api/routes/api.php POST /api/orders']);
});

test('php: Symfony attribute and annotation routes with class prefix and IsGranted', async () => {
  const f = await scanOne('src/Controller/BlogController.php', [
    '<?php',
    'namespace App\\Controller;',
    'use Symfony\\Component\\Routing\\Attribute\\Route;',
    "#[Route('/blog')]",
    'class BlogController extends AbstractController',
    '{',
    "    #[Route('/{slug}', name: 'blog_show', methods: ['GET'])]",
    '    public function show(string $slug) {}',
    '',
    "    #[IsGranted('ROLE_ADMIN')]",
    "    #[Route(path: '/new', methods: ['GET', 'POST'])]",
    '    public function create() {}',
    '',
    '    /**',
    '     * @Route("/legacy", methods={"DELETE"})',
    '     */',
    '    public function legacy() {}',
    '}',
  ].join('\n'));
  assert.deepEqual(keys(f), ['DELETE /blog/legacy', 'GET /blog/:slug', 'GET /blog/new', 'POST /blog/new']);
  const by = Object.fromEntries(f.routes.map((r) => [`${r.method} ${r.path}`, r]));
  assert.equal(by['GET /blog/new'].auth, true);
  assert.equal(by['GET /blog/:slug'].auth, null);
  assert.equal(by['GET /blog/:slug'].line, 7);
  assert.equal(by['DELETE /blog/legacy'].line, 15);
  assert.ok(f.facts.frameworks.includes('symfony'));
});

test('php: Slim groups with auth middleware', async () => {
  const f = await scanOne('app/routes.php', [
    '<?php',
    'use Slim\\Routing\\RouteCollectorProxy;',
    "$app->get('/health', HealthAction::class);",
    "$app->group('/api', function (RouteCollectorProxy $group) {",
    "    $group->get('/users/{id}', ViewUserAction::class);",
    "    $group->map(['PUT', 'PATCH'], '/users/{id}', UpdateUserAction::class);",
    '})->add(new JwtAuthMiddleware());',
  ].join('\n'));
  assert.deepEqual(keys(f), ['GET /api/users/:id', 'GET /health', 'PATCH /api/users/:id', 'PUT /api/users/:id']);
  assert.equal(f.routes.find((r) => r.path === '/api/users/:id').auth, true);
  assert.equal(f.routes[0].framework, 'slim');
});

test('php: WordPress REST routes and hooks', async () => {
  const f = await scanOne('wp-content/plugins/shop/shop.php', [
    '<?php',
    "add_action('rest_api_init', function () {",
    "    register_rest_route('shop/v1', '/orders/(?P<id>\\d+)', array(",
    "        'methods' => 'GET',",
    "        'callback' => 'shop_get_order',",
    "        'permission_callback' => '__return_true',",
    '    ));',
    "    register_rest_route('shop/v1', '/orders', ['methods' => WP_REST_Server::CREATABLE, 'permission_callback' => fn () => current_user_can('edit_posts')]);",
    '});',
    "wp_remote_post('https://hooks.example.com/x');",
  ].join('\n'));
  assert.deepEqual(keys(f), ['GET /wp-json/shop/v1/orders/:id', 'POST /wp-json/shop/v1/orders']);
  assert.equal(f.routes.find((r) => r.method === 'GET').auth, false);
  assert.equal(f.routes.find((r) => r.method === 'POST').auth, true);
  assert.deepEqual(f.facts.frameworks, ['wordpress']);
  assert.deepEqual(f.requests.map((q) => `${q.method} ${q.url}`), ['POST https://hooks.example.com/x']);
});

test('php: exports with doc comments; HTML, heredocs and # comments are ignored', async () => {
  const f = await scanOne('src/Util.php', [
    '<p>It\'s HTML Route::get(\'/html\')</p>',
    '<?php',
    '# Route::get(\'/hash\', x);',
    '/** Formats money. Really. */',
    'function money($x) { return <<<EOT',
    "Route::get('/heredoc', x);",
    'EOT;',
    '}',
    'final class Cart {}',
    'interface Shippable {}',
  ].join('\n'));
  assert.equal(f.routes.length, 0);
  assert.deepEqual(f.exports.map((e) => [e.name, e.kind, e.doc ?? null]), [['Cart', 'class', null], ['Shippable', 'type', null], ['money', 'function', 'Formats money.']]);
});

test('php: odd input does not throw', async () => {
  const f = await scanOne('x.php', "<?php Route::group([, function ( { Route::get('/x' <<<A\n");
  assert.equal(f.facts.error, undefined);
});

test('php: a controller action that lives in a trait still gives its screen', async () => {
  const scan = await scanFiles({
    'composer.json': COMPOSER,
    'routes/web.php': "<?php\nuse App\\Http\\Controllers\\ThingController;\nRoute::get('/things', [ThingController::class, 'index']);\nRoute::get('/things/{id}', [ThingController::class, 'show']);\nRoute::get('/things/{id}/edit', [ThingController::class, 'edit']);\nRoute::get('/things/own', [ThingController::class, 'own']);\n",
    'app/Http/Controllers/ThingController.php': "<?php\nnamespace App\\Http\\Controllers;\nuse App\\Http\\Controllers\\Things\\ShowsThings;\nuse Illuminate\\Http\\Request;\nclass ThingController extends Controller {\n  use ShowsThings, Things\\EditsThings;\n  public function own() { $f = function () use ($x) { return 1; }; return view('things.own'); }\n}\n",
    'app/Http/Controllers/Things/ShowsThings.php': "<?php\nnamespace App\\Http\\Controllers\\Things;\ntrait ShowsThings {\n  use Deep\\ShowsOne;\n  public function index() {\n    return view('things.index');\n  }\n}\n",
    'app/Http/Controllers/Things/Deep/ShowsOne.php': "<?php\nnamespace App\\Http\\Controllers\\Things\\Deep;\nuse App\\Http\\Controllers\\Things\\ShowsThings;\ntrait ShowsOne {\n  use ShowsThings;\n  public function show() { return view('things.show'); }\n}\n",
    'app/Http/Controllers/Things/EditsThings.php': "<?php\nnamespace App\\Http\\Controllers\\Things;\ntrait EditsThings {\n  public function edit() { return view('things.edit'); }\n}\n",
    // Same short name elsewhere: must not be picked for ThingController.
    'app/Other/ShowsThings.php': "<?php\nnamespace App\\Other;\ntrait ShowsThings {\n  public function index() { return view('wrong.index'); }\n}\n",
    'resources/views/things/edit.blade.php': '<div></div>\n',
  });
  const screens = scan.files.flatMap((f) => f.screens.map((s) => `${s.route} ${s.name} ${f.path}:${s.line}`)).sort();
  assert.deepEqual(screens, [
    '/things things.index app/Http/Controllers/Things/ShowsThings.php:6',
    '/things/:id things.show app/Http/Controllers/Things/Deep/ShowsOne.php:6',
    '/things/:id/edit things.edit resources/views/things/edit.blade.php:1',
    '/things/own things.own app/Http/Controllers/ThingController.php:7',
  ]);
  const ctl = scan.files.find((f) => f.path === 'app/Http/Controllers/ThingController.php');
  assert.ok(ctl.imports.some((i) => i.to === 'app/Http/Controllers/Things/EditsThings.php'), 'a trait used without a top-level import is still a dependency');
  assert.equal(ctl.imports.filter((i) => i.to === 'app/Http/Controllers/Things/ShowsThings.php').length, 1);
});
