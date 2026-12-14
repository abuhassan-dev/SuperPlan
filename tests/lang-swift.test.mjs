import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanFiles, scanOne } from './helpers.mjs';

const keys = (f) => f.routes.map((r) => `${r.method} ${r.path}`).sort();

test('swift: Apple modules are sdk, others swiftpm:, local SPM targets resolve to files', async () => {
  const scan = await scanFiles({
    'Sources/Networking/Client.swift': 'public struct Client {}\n',
    'Sources/Networking/Auth.swift': 'struct Auth {}\n',
    'App/Main.swift': 'import SwiftUI\nimport Foundation\n@testable import Networking\nimport Alamofire\nimport struct Kingfisher.KFImage\n',
  });
  const f = scan.files.find((x) => x.path === 'App/Main.swift');
  assert.deepEqual(f.imports.map((i) => [i.spec, i.to ?? i.pkg ?? null, i.line]), [
    ['SwiftUI', null, 1], ['Foundation', null, 2], ['Networking', 'Sources/Networking/Auth.swift', 3], ['Alamofire', 'swiftpm:Alamofire', 4], ['Kingfisher', 'swiftpm:Kingfisher', 5],
  ]);
});

test('swift: references to types declared in exactly one other file are imports', async () => {
  const scan = await scanFiles({
    'App/Models/Order.swift': 'struct Order: Codable { let id: Int }\n',
    'App/Services/OrderStore.swift': 'final class OrderStore: ObservableObject {}\n',
    'App/Dup1.swift': 'struct Helper {}\n',
    'App/Dup2.swift': 'struct Helper {}\n',
    'App/Views/OrderList.swift': 'import SwiftUI\nstruct OrderList: View {\n  @StateObject var store = OrderStore()\n  let orders: [Order]\n  let h: Helper\n  var body: some View { Text("x") }\n}\n',
  });
  const f = scan.files.find((x) => x.path === 'App/Views/OrderList.swift');
  assert.deepEqual(f.imports.filter((i) => i.to).map((i) => `${i.to}:${i.line}`).sort(), ['App/Models/Order.swift:4', 'App/Services/OrderStore.swift:3']);
});

test('swift: exports with doc comments; SwiftUI views are components; private types skipped', async () => {
  const f = await scanOne('App/Home.swift', [
    'import SwiftUI',
    '/// The home screen. Lists things.',
    'struct HomeView: View {',
    '    var body: some View { Text("Hi") }',
    '}',
    'private struct Hidden {}',
    'enum Tab { case home }',
    'protocol Repo {}',
    '@MainActor',
    'final class Store: ObservableObject {}',
    'func makeApp() {}',
  ].join('\n'));
  assert.deepEqual(f.exports.map((e) => [e.name, e.kind]), [['HomeView', 'component'], ['Tab', 'type'], ['Repo', 'type'], ['Store', 'class'], ['makeApp', 'function']]);
  assert.equal(f.exports[0].doc, 'The home screen.');
  assert.equal(f.exports.find((e) => e.name === 'Store').line, 10);
});

test('swift: SwiftUI navigation destinations, sheets, tabs and the WindowGroup root become screens', async () => {
  const scan = await scanFiles({
    'App/ShopApp.swift': 'import SwiftUI\n@main\nstruct ShopApp: App {\n  var body: some Scene {\n    WindowGroup {\n      RootView()\n    }\n  }\n}\n',
    'App/RootView.swift': [
      'import SwiftUI',
      'struct RootView: View {',
      '  @State var show = false',
      '  var body: some View {',
      '    TabView {',
      '      OrdersView().tabItem { Label("Orders", systemImage: "list") }',
      '      SettingsView()',
      '    }',
      '    .sheet(isPresented: $show) { CartView(items: []) }',
      '  }',
      '}',
    ].join('\n'),
    'App/OrdersView.swift': 'import SwiftUI\nstruct OrdersView: View {\n  var body: some View {\n    NavigationStack {\n      NavigationLink(destination: OrderDetailView(id: 1)) { Text("Open") }\n      NavigationLink { ProfileView() } label: { Text("Me") }\n    }\n    .navigationDestination(for: Int.self) { id in OrderDetailView(id: id) }\n  }\n}\n',
    'App/OrderDetailView.swift': 'import SwiftUI\nstruct OrderDetailView: View {\n  let id: Int\n  var body: some View { Text("") }\n}\n',
    'App/SettingsView.swift': 'import SwiftUI\nstruct SettingsView: View { var body: some View { Text("") } }\n',
    'App/CartView.swift': 'import SwiftUI\nstruct CartView: View { let items: [Int]; var body: some View { Text("") } }\n',
    'App/ProfileView.swift': 'import SwiftUI\n\nstruct ProfileView: View { var body: some View { Text("") } }\n',
  });
  const s = (p) => scan.files.find((f) => f.path === p).screens.map((x) => `${x.route} ${x.name} ${x.line} ${x.framework}`);
  assert.deepEqual(s('App/RootView.swift'), ['/ RootView 2 swiftui']);
  assert.deepEqual(s('App/OrdersView.swift'), ['OrdersView OrdersView 2 swiftui']);
  assert.deepEqual(s('App/SettingsView.swift'), ['SettingsView SettingsView 2 swiftui']);
  assert.deepEqual(s('App/CartView.swift'), ['CartView CartView 2 swiftui']);
  assert.deepEqual(s('App/OrderDetailView.swift'), ['OrderDetailView OrderDetailView 2 swiftui']);
  assert.deepEqual(s('App/ProfileView.swift'), ['ProfileView ProfileView 3 swiftui']);
});

test('swift: UIKit view controllers are screens', async () => {
  const f = await scanOne('App/LoginViewController.swift', 'import UIKit\nclass BaseViewController: UIViewController {}\nfinal class LoginViewController: BaseViewController {\n}\nclass Cell: UITableViewCell {}\n');
  assert.deepEqual(f.screens.map((s) => `${s.route} ${s.line} ${s.framework}`), ['BaseViewController 2 uikit', 'LoginViewController 3 uikit']);
  assert.deepEqual(f.facts.frameworks, ['uikit']);
});

test('swift: URLSession requests with httpMethod, and Alamofire', async () => {
  const f = await scanOne('App/API.swift', [
    'import Foundation',
    'import Alamofire',
    'struct API {',
    '  func load(id: Int) async throws {',
    '    let url = URL(string: "\\(baseURL)/api/orders/\\(id)")!',
    '    var req = URLRequest(url: url)',
    '    req.httpMethod = "DELETE"',
    '    _ = try await URLSession.shared.data(for: req)',
    '  }',
    '  func list() {',
    '    let u = URL(string: "https://api.example.com/v1/items")!',
    '    URLSession.shared.dataTask(with: u).resume()',
    '    AF.request("https://api.example.com/v1/charges", method: .post, parameters: p)',
    '    AF.request(base + "/api/cart")',
    '  }',
    '}',
  ].join('\n'));
  assert.deepEqual(f.requests.map((q) => `${q.method} ${q.url} ${q.line}`), [
    'DELETE /api/orders/:param 5',
    'GET https://api.example.com/v1/items 11',
    'POST https://api.example.com/v1/charges 13',
    'GET /api/cart 14',
  ]);
  assert.deepEqual(f.facts.frameworks, ['alamofire']);
});

test('swift: Vapor routes with grouped prefixes and auth middleware', async () => {
  const f = await scanOne('Sources/App/routes.swift', [
    'import Vapor',
    'func routes(_ app: Application) throws {',
    '    app.get { req in "It works!" }',
    '    app.get("hello", ":name") { req -> String in "Hi" }',
    '    let api = app.grouped("api", "v1")',
    '    let protected = api.grouped(User.authenticator(), User.guardMiddleware())',
    '    protected.post("orders", use: createOrder)',
    '    api.group("users") { users in',
    '        users.get(":id", use: show)',
    '        users.on(.DELETE, ":id", use: remove)',
    '    }',
    '    app.webSocket("chat") { req, ws in }',
    '}',
  ].join('\n'));
  assert.deepEqual(keys(f), ['DELETE /api/v1/users/:id', 'GET /', 'GET /api/v1/users/:id', 'GET /hello/:name', 'POST /api/v1/orders', 'WS /chat']);
  const by = Object.fromEntries(f.routes.map((r) => [`${r.method} ${r.path}`, r]));
  assert.equal(by['POST /api/v1/orders'].auth, true);
  assert.equal(by['POST /api/v1/orders'].handler, 'createOrder');
  assert.equal(by['GET /api/v1/users/:id'].auth, null);
  assert.equal(by['GET /api/v1/users/:id'].line, 9);
  assert.deepEqual(f.facts.frameworks, ['vapor']);
});

test('swift: Vapor RouteCollection registered under a group in another file', async () => {
  const scan = await scanFiles({
    'Sources/App/routes.swift': 'import Vapor\nfunc routes(_ app: Application) throws {\n    try app.grouped("api").grouped(UserToken.authenticator()).register(collection: TodoController())\n}\n',
    'Sources/App/TodoController.swift': 'import Vapor\nstruct TodoController: RouteCollection {\n    func boot(routes: RoutesBuilder) throws {\n        let todos = routes.grouped("todos")\n        todos.get(use: index)\n        todos.post(use: create)\n    }\n}\n',
  });
  const t = scan.files.find((f) => f.path === 'Sources/App/TodoController.swift');
  assert.deepEqual(keys(t), ['GET /api/todos', 'POST /api/todos']);
  assert.equal(t.routes[0].auth, true);
});

test('swift: an iOS request links to a Vapor endpoint', async () => {
  const scan = await scanFiles({
    'Server/Sources/App/routes.swift': 'import Vapor\nfunc routes(_ app: Application) throws {\n  app.post("api", "orders", use: create)\n}\n',
    'iOS/API.swift': 'import Foundation\nfunc send() {\n  var r = URLRequest(url: URL(string: "http://localhost:8080/api/orders")!)\n  r.httpMethod = "POST"\n  URLSession.shared.dataTask(with: r).resume()\n}\n',
  });
  assert.deepEqual(scan.links.map((l) => `${l.from} ${l.line} -> ${l.to} ${l.route}`), ['iOS/API.swift 3 -> Server/Sources/App/routes.swift POST /api/orders']);
});

test('swift: raw strings, multi-line strings and nested comments are ignored', async () => {
  const f = await scanOne('App/X.swift', [
    'import Foundation',
    '/* outer /* inner */ URL(string: "https://commented.example") */',
    'let a = #"URL(string: "https://raw.example")"#',
    'let b = """',
    '  URLSession URL(string: "https://multi.example")',
    '"""',
    'struct Real {}',
  ].join('\n'));
  assert.equal(f.requests.length, 0);
  assert.deepEqual(f.exports.map((e) => e.name), ['Real']);
});

test('swift: framework facts for SwiftUI and UIKit imports', async () => {
  const f = await scanOne('App/Y.swift', 'import SwiftUI\nimport UIKit\n');
  assert.deepEqual(f.facts.frameworks, ['swiftui', 'uikit']);
});

test('swift: odd input does not throw', async () => {
  const f = await scanOne('App/Z.swift', 'import Vapor\napp.grouped("x".get( {{{ "\\(\nstruct : View {');
  assert.equal(f.facts.error, undefined);
});
