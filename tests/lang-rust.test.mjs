import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanFiles, scanOne } from './helpers.mjs';

const CARGO = '[package]\nname = "shop"\nversion = "0.1.0"\n\n[dependencies]\nserde = { version = "1", features = ["derive"] }\nactix-web = "4"\ntokio = "1"\n\n[dependencies.reqwest]\nversion = "0.11"\n';
const keys = (f) => f.routes.map((r) => `${r.method} ${r.path}`).sort();

test('rust: use crate:: / super:: / mod resolve to files, crates to cargo:', async () => {
  const scan = await scanFiles({
    'Cargo.toml': CARGO,
    'src/main.rs': 'mod models;\nmod api;\nuse crate::models::user::User;\nuse serde::{Deserialize, Serialize};\nuse actix_web::{web, App};\nuse std::collections::HashMap;\nfn main() {}\n',
    'src/models/mod.rs': 'pub mod user;\n',
    'src/models/user.rs': 'use super::super::api::handlers;\npub struct User;\n',
    'src/api.rs': 'pub mod handlers;\n',
    'src/api/handlers.rs': 'pub fn h() {}\n',
  });
  const main = scan.files.find((f) => f.path === 'src/main.rs');
  const by = Object.fromEntries(main.imports.map((i) => [i.spec, i]));
  assert.equal(by['mod models'].to, 'src/models/mod.rs');
  assert.equal(by['mod api'].to, 'src/api.rs');
  assert.equal(by['crate::models::user::User'].to, 'src/models/user.rs');
  assert.equal(by['crate::models::user::User'].line, 3);
  assert.equal(by['serde::Deserialize'].pkg, 'cargo:serde');
  assert.equal(by['actix_web::web'].pkg, 'cargo:actix-web');
  assert.equal(by['std::collections::HashMap'].pkg, undefined);
  const user = scan.files.find((f) => f.path === 'src/models/user.rs');
  assert.equal(user.imports[0].to, 'src/api/handlers.rs');
  assert.equal(scan.files.find((f) => f.path === 'src/api.rs').imports[0].to, 'src/api/handlers.rs');
});

test('rust: workspace crates resolve to their lib.rs', async () => {
  const scan = await scanFiles({
    'Cargo.toml': '[workspace]\nmembers = ["app", "core-lib"]\n',
    'app/Cargo.toml': '[package]\nname = "app"\n[dependencies]\ncore-lib = { path = "../core-lib" }\n',
    'app/src/main.rs': 'use core_lib::thing;\nfn main() {}\n',
    'core-lib/Cargo.toml': '[package]\nname = "core-lib"\n',
    'core-lib/src/lib.rs': 'pub mod thing;\n',
    'core-lib/src/thing.rs': 'pub fn x() {}\n',
  });
  assert.equal(scan.files.find((f) => f.path === 'app/src/main.rs').imports[0].to, 'core-lib/src/thing.rs');
});

test('rust: pub items are exports with doc comments; impl methods are not', async () => {
  const f = await scanOne('src/lib.rs', [
    '/// A shop order. Has lines.',
    '#[derive(Debug)]',
    'pub struct Order { id: u32 }',
    'impl Order {',
    '    pub fn total(&self) -> u32 { 0 }',
    '}',
    'pub enum Status { Open }',
    'pub trait Repo {}',
    'pub async fn load() {}',
    'pub const MAX: u32 = 3;',
    'fn private() {}',
    "fn life<'a>(x: &'a str) -> &'a str { let c = '{'; x }",
    'pub fn after() {}',
  ].join('\n'));
  const by = Object.fromEntries(f.exports.map((e) => [e.name, e]));
  assert.deepEqual(Object.keys(by).sort(), ['MAX', 'Order', 'Repo', 'Status', 'after', 'load']);
  assert.equal(by.Order.doc, 'A shop order.');
  assert.equal(by.Order.kind, 'class');
  assert.equal(by.Status.kind, 'type');
  assert.equal(by.load.kind, 'function');
  assert.equal(by.after.line, 13);
});

test('rust: actix attribute routes inside a scope (cross-file service)', async () => {
  const scan = await scanFiles({
    'src/main.rs': [
      'use actix_web::{web, App, HttpServer};',
      'mod handlers;',
      'fn main() {',
      '  App::new()',
      '    .service(web::scope("/api").wrap(HttpAuthentication::bearer(validator)).service(handlers::get_user).service(handlers::create_user))',
      '    .service(handlers::health)',
      '    .route("/ping", web::get().to(ping));',
      '}',
    ].join('\n'),
    'src/handlers.rs': [
      'use actix_web::{get, post, web};',
      '#[get("/users/{id}")]',
      'async fn get_user(path: web::Path<u32>) -> String { todo!() }',
      '#[post("/users")]',
      'async fn create_user() -> String { todo!() }',
      '#[get("/health")]',
      'async fn health() -> &\'static str { "ok" }',
    ].join('\n'),
  });
  const h = scan.files.find((f) => f.path === 'src/handlers.rs');
  assert.deepEqual(keys(h), ['GET /api/users/:id', 'GET /health', 'POST /api/users']);
  assert.equal(h.routes.find((r) => r.path === '/api/users/:id').auth, true);
  assert.equal(h.routes.find((r) => r.path === '/api/users/:id').line, 2);
  assert.equal(h.routes.find((r) => r.path === '/health').auth, null);
  const m = scan.files.find((f) => f.path === 'src/main.rs');
  assert.deepEqual(keys(m), ['GET /ping']);
  assert.ok(m.facts.frameworks.includes('actix'));
});

test('rust: actix web::resource with several methods', async () => {
  const f = await scanOne('src/main.rs', 'use actix_web::web;\nfn cfg(c: &mut web::ServiceConfig) {\n  c.service(web::scope("/v1").service(\n    web::resource("/items/{id}")\n      .route(web::get().to(get_item))\n      .route(web::delete().to(del_item))));\n}\n');
  assert.deepEqual(keys(f), ['DELETE /v1/items/:id', 'GET /v1/items/:id']);
  assert.equal(f.routes.find((r) => r.method === 'DELETE').line, 6);
});

test('rust: axum routes with method chains, nest, and route_layer auth', async () => {
  const f = await scanOne('src/main.rs', [
    'use axum::{routing::{get, post}, Router, middleware};',
    'fn app() -> Router {',
    '    let api = Router::new()',
    '        .route("/orders", get(list_orders).post(create_order))',
    '        .route_layer(middleware::from_fn(require_auth))',
    '        .route("/status", get(status));',
    '    Router::new()',
    '        .route("/", get(root))',
    '        .nest("/api", api)',
    '}',
  ].join('\n'));
  assert.deepEqual(keys(f), ['GET /', 'GET /api/orders', 'GET /api/status', 'POST /api/orders']);
  const by = Object.fromEntries(f.routes.map((r) => [`${r.method} ${r.path}`, r]));
  assert.equal(by['GET /api/orders'].auth, true);
  assert.equal(by['POST /api/orders'].handler, 'create_order');
  assert.equal(by['GET /api/status'].auth, null);
  assert.equal(by['GET /'].auth, null);
});

test('rust: axum nest of a router built by a function in another file', async () => {
  const scan = await scanFiles({
    'src/main.rs': 'use axum::Router;\nmod users;\nfn main() {\n  let app = Router::new().nest("/users", users::routes());\n}\n',
    'src/users.rs': 'use axum::{Router, routing::get};\npub fn routes() -> Router {\n    Router::new().route("/:id", get(show))\n}\nasync fn show(claims: Claims) -> String { todo!() }\n',
  });
  const u = scan.files.find((f) => f.path === 'src/users.rs');
  assert.deepEqual(keys(u), ['GET /users/:id']);
  assert.equal(u.routes[0].auth, true);   // the handler takes a Claims extractor
});

test('rust: rocket routes with mount prefix and request guards', async () => {
  const f = await scanOne('src/main.rs', [
    '#[macro_use] extern crate rocket;',
    '#[get("/hello/<name>")]',
    'fn hello(name: &str) -> String { format!("Hi {}", name) }',
    '#[post("/admin/<path..>", data = "<body>")]',
    'fn admin(user: AdminUser, path: PathBuf, body: String) {}',
    '#[launch]',
    'fn rocket() -> _ { rocket::build().mount("/api", routes![hello, admin]) }',
  ].join('\n'));
  assert.deepEqual(keys(f), ['GET /api/hello/:name', 'POST /api/admin/*']);
  assert.equal(f.routes.find((r) => r.method === 'POST').auth, true);
  assert.deepEqual(f.facts.frameworks, ['rocket']);
});

test('rust: warp path! macro', async () => {
  const f = await scanOne('src/main.rs', 'use warp::Filter;\nfn main() {\n  let r = warp::path!("users" / u32).and(warp::get()).map(show);\n}\n');
  assert.deepEqual(keys(f), ['GET /users/:param']);
  assert.equal(f.routes[0].framework, 'warp');
});

test('rust: reqwest requests with literals and format!', async () => {
  const f = await scanOne('src/client.rs', [
    'use reqwest::Client;',
    'async fn go(client: &Client, base: &str, id: u32) {',
    '    let a = reqwest::get("https://api.example.com/v1/items").await;',
    '    let b = client.post(format!("{}/api/orders/{}", base, id)).send().await;',
    '    let c = client.delete(&format!("{base}/api/orders/{id}")).send().await;',
    '    let m = map.get("key");',
    '}',
  ].join('\n'));
  assert.deepEqual(f.requests.map((r) => `${r.method} ${r.url} ${r.line}`), [
    'GET https://api.example.com/v1/items 3',
    'POST /api/orders/:param 4',
    'DELETE /api/orders/:param 5',
  ]);
});

test('rust: request matches an axum endpoint', async () => {
  const scan = await scanFiles({
    'server/src/main.rs': 'use axum::{Router, routing::post};\nfn app() -> Router { Router::new().route("/api/orders", post(create)) }\n',
    'cli/src/main.rs': 'use reqwest;\nasync fn f(client: reqwest::Client) { client.post("http://localhost:3000/api/orders").send().await; }\n',
  });
  assert.deepEqual(scan.links.map((l) => `${l.from} -> ${l.to} ${l.route}`), ['cli/src/main.rs -> server/src/main.rs POST /api/orders']);
});

test('rust: raw strings, lifetimes and comments do not confuse routes', async () => {
  const f = await scanOne('src/x.rs', [
    'use actix_web::get;',
    '// #[get("/commented")]',
    'const S: &str = r#"#[get("/in-string")]"#;',
    "fn f<'a>(x: &'a str) {}",
    '/* nested /* #[get("/nested")] */ still */',
    '#[get("/real")]',
    'async fn real() {}',
  ].join('\n'));
  assert.deepEqual(keys(f), ['GET /real']);
  assert.equal(f.routes[0].line, 6);
});

test('rust: odd input never throws', async () => {
  const f = await scanOne('src/x.rs', 'use {{{;\n#[get(\nfn (\nr#"unterminated');
  assert.equal(f.facts.error, undefined);
});
