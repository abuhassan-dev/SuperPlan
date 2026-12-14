import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanFiles, scanOne } from './helpers.mjs';

const GOMOD = 'module example.com/shop\n\ngo 1.22\n\nrequire (\n\tgithub.com/gin-gonic/gin v1.9.1\n\tgithub.com/go-chi/chi/v5 v5.0.10\n)\n';
const routeKeys = (f) => f.routes.map((r) => `${r.method} ${r.path}`).sort();

test('go: imports resolve to the module, to go.mod requires, and stdlib to nothing', async () => {
  const scan = await scanFiles({
    'go.mod': GOMOD,
    'internal/store/b.go': 'package store\n',
    'internal/store/a.go': 'package store\n',
    'internal/store/a_test.go': 'package store\n',
    'cmd/main.go': 'package main\n\nimport (\n\t"fmt"\n\t"example.com/shop/internal/store"\n\tgin "github.com/gin-gonic/gin"\n\t"github.com/go-chi/chi/v5/middleware"\n)\n',
  });
  const f = scan.files.find((x) => x.path === 'cmd/main.go');
  const by = Object.fromEntries(f.imports.map((i) => [i.spec, i]));
  assert.equal(by.fmt.to, undefined);
  assert.equal(by.fmt.pkg, undefined);
  assert.equal(by['example.com/shop/internal/store'].to, 'internal/store/a.go');
  assert.equal(by['example.com/shop/internal/store'].line, 5);
  assert.equal(by['github.com/gin-gonic/gin'].pkg, 'go:github.com/gin-gonic/gin');
  assert.equal(by['github.com/go-chi/chi/v5/middleware'].pkg, 'go:github.com/go-chi/chi/v5');
});

test('go: single-line import and unknown module fallback', async () => {
  const f = await scanOne('main.go', 'package main\nimport "github.com/acme/tool/pkg/x"\n');
  assert.equal(f.imports[0].pkg, 'go:github.com/acme/tool');
});

test('go: exported functions, types and doc comments', async () => {
  const f = await scanOne('a.go', [
    'package a',
    '',
    '// NewStore builds a store. It is cheap.',
    'func NewStore() *Store { return nil }',
    'func helper() {}',
    '// Store keeps orders.',
    'type Store struct{}',
    'type Reader interface{ Read() }',
    'func (s *Store) Save() {}',
    'const (',
    '\tMaxItems = 3',
    '\tminItems = 1',
    ')',
  ].join('\n'));
  const by = Object.fromEntries(f.exports.map((e) => [e.name, e]));
  assert.deepEqual(Object.keys(by).sort(), ['MaxItems', 'NewStore', 'Reader', 'Store']);
  assert.equal(by.NewStore.doc, 'NewStore builds a store.');
  assert.equal(by.NewStore.line, 4);
  assert.equal(by.Store.kind, 'class');
  assert.equal(by.Reader.kind, 'type');
  assert.equal(by.MaxItems.kind, 'const');
});

test('go: net/http with Go 1.22 method patterns', async () => {
  const f = await scanOne('main.go', [
    'package main',
    'import "net/http"',
    'func main() {',
    '\tmux := http.NewServeMux()',
    '\tmux.HandleFunc("POST /orders/{id}", createOrder)',
    '\tmux.HandleFunc("/health", health)',
    '\thttp.HandleFunc("/files/{path...}", files)',
    '}',
  ].join('\n'));
  assert.deepEqual(routeKeys(f), ['ANY /files/*', 'ANY /health', 'POST /orders/:id']);
  const r = f.routes.find((x) => x.method === 'POST');
  assert.equal(r.line, 5);
  assert.equal(r.framework, 'nethttp');
  assert.equal(r.handler, 'createOrder');
});

test('go: gorilla mux Methods and subrouters', async () => {
  const f = await scanOne('main.go', [
    'package main',
    'import "github.com/gorilla/mux"',
    'func main() {',
    '\tr := mux.NewRouter()',
    '\tapi := r.PathPrefix("/api").Subrouter()',
    '\tapi.HandleFunc("/users/{id}", getUser).Methods("GET", "PUT")',
    '\tr.HandleFunc("/", home)',
    '}',
  ].join('\n'));
  assert.deepEqual(routeKeys(f), ['ANY /', 'GET /api/users/:id', 'PUT /api/users/:id']);
  assert.deepEqual(f.facts.frameworks, ['gorilla']);
});

test('go: chi Route closures, Group with auth middleware and With', async () => {
  const f = await scanOne('main.go', [
    'package main',
    'import (',
    '\t"github.com/go-chi/chi/v5"',
    '\t"github.com/go-chi/chi/v5/middleware"',
    ')',
    'func main() {',
    '\tr := chi.NewRouter()',
    '\tr.Use(middleware.Logger)',
    '\tr.Get("/", index)',
    '\tr.Route("/articles", func(r chi.Router) {',
    '\t\tr.Get("/", list)',
    '\t\tr.With(RequireAuth).Post("/", create)',
    '\t\tr.Group(func(r chi.Router) {',
    '\t\t\tr.Use(jwtauth.Verifier(tokenAuth))',
    '\t\t\tr.Delete("/{id}", remove)',
    '\t\t})',
    '\t})',
    '}',
  ].join('\n'));
  assert.deepEqual(routeKeys(f), ['DELETE /articles/:id', 'GET /', 'GET /articles', 'POST /articles']);
  const by = Object.fromEntries(f.routes.map((r) => [`${r.method} ${r.path}`, r]));
  assert.equal(by['GET /'].auth, false);
  assert.equal(by['GET /articles'].auth, false);
  assert.equal(by['POST /articles'].auth, true);
  assert.equal(by['DELETE /articles/:id'].auth, true);
});

test('go: gin nested groups with auth middleware', async () => {
  const f = await scanOne('main.go', [
    'package main',
    'import "github.com/gin-gonic/gin"',
    'func main() {',
    '\tr := gin.Default()',
    '\tapi := r.Group("/api")',
    '\tv1 := api.Group("/v1")',
    '\tv1.GET("/products", listProducts)',
    '\tadmin := v1.Group("/admin", AuthRequired())',
    '\t{',
    '\t\tadmin.DELETE("/products/:id", deleteProduct)',
    '\t}',
    '\tr.POST("/login", login)',
    '\tr.Any("/proxy/*path", proxy)',
    '}',
  ].join('\n'));
  assert.deepEqual(routeKeys(f), ['ANY /proxy/*', 'DELETE /api/v1/admin/products/:id', 'GET /api/v1/products', 'POST /login']);
  const del = f.routes.find((r) => r.method === 'DELETE');
  assert.equal(del.auth, true);
  assert.equal(del.line, 10);
  assert.equal(f.routes.find((r) => r.path === '/login').auth, false);  // gin.Default adds Logger + Recovery only
});

test('go: gin Use applies to later routes only', async () => {
  const f = await scanOne('main.go', [
    'package main',
    'import "github.com/gin-gonic/gin"',
    'func main() {',
    '\tr := gin.New()',
    '\tr.GET("/public", pub)',
    '\tr.Use(SessionMiddleware())',
    '\tr.GET("/me", me)',
    '}',
  ].join('\n'));
  const by = Object.fromEntries(f.routes.map((r) => [r.path, r.auth]));
  assert.equal(by['/public'], false);
  assert.equal(by['/me'], true);
});

test('go: echo and fiber', async () => {
  const e = await scanOne('e.go', 'package main\nimport "github.com/labstack/echo/v4"\nfunc main() {\n\te := echo.New()\n\tg := e.Group("/admin", middleware.BasicAuth(check))\n\tg.GET("/stats", stats)\n\te.POST("/users", create)\n}\n');
  assert.deepEqual(routeKeys(e), ['GET /admin/stats', 'POST /users']);
  assert.equal(e.routes.find((r) => r.path === '/admin/stats').auth, true);
  const f = await scanOne('f.go', 'package main\nimport "github.com/gofiber/fiber/v2"\nfunc main() {\n\tapp := fiber.New()\n\tapi := app.Group("/api")\n\tapi.Get("/items/:id", getItem)\n\tapp.All("/*", fallback)\n}\n');
  assert.deepEqual(routeKeys(f), ['ANY /*', 'GET /api/items/:id']);
  assert.deepEqual(f.facts.frameworks, ['fiber']);
});

test('go: routes registered in another file get the caller group prefix', async () => {
  const scan = await scanFiles({
    'go.mod': GOMOD,
    'main.go': 'package main\nimport (\n\t"github.com/gin-gonic/gin"\n\t"example.com/shop/handlers"\n)\nfunc main() {\n\tr := gin.Default()\n\tv1 := r.Group("/api/v1", JWTMiddleware())\n\thandlers.RegisterOrders(v1)\n}\n',
    'handlers/orders.go': 'package handlers\nimport "github.com/gin-gonic/gin"\nfunc RegisterOrders(g *gin.RouterGroup) {\n\tg.GET("/orders", list)\n}\n',
  });
  const f = scan.files.find((x) => x.path === 'handlers/orders.go');
  assert.equal(f.routes[0].path, '/api/v1/orders');
  assert.equal(f.routes[0].auth, true);
  assert.equal(scan.files.find((x) => x.path === 'main.go').imports.find((i) => i.spec.endsWith('handlers')).to, 'handlers/orders.go');
});

test('go: requests via net/http, NewRequest and resty', async () => {
  const f = await scanOne('c.go', [
    'package main',
    'import ("net/http"; "fmt"; "github.com/go-resty/resty/v2")',
    'func f() {',
    '\thttp.Get("https://api.github.com/users")',
    '\treq, _ := http.NewRequest(http.MethodPost, baseURL+"/api/orders", body)',
    '\thttp.NewRequestWithContext(ctx, "DELETE", fmt.Sprintf("/api/orders/%d", id), nil)',
    '\tclient := resty.New()',
    '\tclient.R().SetBody(x).Put("/api/items/1")',
    '}',
  ].join('\n'));
  const q = f.requests.map((r) => `${r.method} ${r.url} ${r.line}`);
  assert.deepEqual(q, ['GET https://api.github.com/users 4', 'POST /api/orders 5', 'DELETE /api/orders/:param 6', 'PUT /api/items/1 8']);
});

test('go: a request links to the endpoint that answers it', async () => {
  const scan = await scanFiles({
    'server/main.go': 'package main\nimport "net/http"\nfunc main() {\n\tmux := http.NewServeMux()\n\tmux.HandleFunc("GET /api/orders/{id}", get)\n}\n',
    'client/main.go': 'package main\nimport "net/http"\nfunc main() {\n\thttp.Get(base + "/api/orders/" + id)\n}\n',
  });
  assert.deepEqual(scan.links, [{ from: 'client/main.go', line: 4, to: 'server/main.go', route: 'GET /api/orders/:id' }]);
});

test('go: strings and comments do not create routes', async () => {
  const f = await scanOne('x.go', 'package main\nimport "net/http"\n// mux.HandleFunc("/fake", h)\nvar s = `http.HandleFunc("/nope", h)`\nfunc main() {}\n');
  assert.equal(f.routes.length, 0);
});

test('go: odd input does not throw', async () => {
  const f = await scanOne('x.go', 'package main\nfunc ( {{{ "unterminated\nr.GET(\nhttp.Get(');
  assert.equal(f.facts.error, undefined);
});
