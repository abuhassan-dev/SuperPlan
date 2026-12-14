import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanFiles, scanOne } from './helpers.mjs';

const keys = (f) => f.routes.map((r) => `${r.method} ${r.path}`).sort();

const CONTROLLER = `using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Authorization;
using Shop.Services;

namespace Shop.Controllers;

/// <summary>
/// Manages orders. Second sentence.
/// </summary>
[ApiController]
[Route("api/[controller]")]
[Authorize]
public class OrdersController : ControllerBase
{
    private readonly OrderService _service;

    [HttpGet]
    [AllowAnonymous]
    public IActionResult List() => Ok();

    [HttpGet("{id:int}")]
    public IActionResult Get(int id) => Ok();

    [HttpPost("", Name = "CreateOrder")]
    public async Task<IActionResult> CreateAsync([FromBody] Order o) => Ok();

    [HttpDelete("/admin/orders/{id}")]
    public IActionResult Remove(int id) => Ok();

    [Route("[action]")]
    [HttpPut]
    public IActionResult ArchiveAsync() => Ok();
}
`;

test('csharp: controller attribute routing with tokens, constraints and auth', async () => {
  const f = await scanOne('Controllers/OrdersController.cs', CONTROLLER);
  assert.deepEqual(keys(f), ['DELETE /admin/orders/:id', 'GET /api/Orders', 'GET /api/Orders/:id', 'POST /api/Orders', 'PUT /api/Orders/Archive']);
  const by = Object.fromEntries(f.routes.map((r) => [`${r.method} ${r.path}`, r]));
  assert.equal(by['GET /api/Orders'].auth, false);
  assert.equal(by['GET /api/Orders/:id'].auth, true);
  assert.equal(by['GET /api/Orders/:id'].line, 21);
  assert.equal(by['POST /api/Orders'].handler, 'OrdersController.CreateAsync');
  assert.deepEqual(f.facts.frameworks, ['aspnet']);
});

test('csharp: public types are exports with the XML doc summary', async () => {
  const f = await scanOne('Controllers/OrdersController.cs', CONTROLLER);
  assert.deepEqual(f.exports.map((e) => [e.name, e.kind, e.doc, e.line]), [['OrdersController', 'class', 'Manages orders.', 13]]);
});

test('csharp: usings resolve to nuget packages, SDK namespaces to nothing, and type references to files', async () => {
  const scan = await scanFiles({
    'Shop.csproj': '<Project><ItemGroup><PackageReference Include="Newtonsoft.Json" Version="13.0.1" /></ItemGroup></Project>',
    'Services/OrderService.cs': 'namespace Shop.Services;\npublic class OrderService {}\n',
    'Models/Order.cs': 'namespace Shop.Models\n{\n    public record Order(int Id);\n}\n',
    'Controllers/OrdersController.cs': CONTROLLER.replace('using Shop.Services;', 'using Shop.Services;\nusing Newtonsoft.Json.Linq;\nusing Serilog;'),
  });
  const f = scan.files.find((x) => x.path === 'Controllers/OrdersController.cs');
  const by = Object.fromEntries(f.imports.map((i) => [i.spec, i]));
  assert.equal(by['Microsoft.AspNetCore.Mvc'].pkg, undefined);
  assert.equal(by['Newtonsoft.Json.Linq'].pkg, 'nuget:Newtonsoft.Json');
  assert.equal(by.Serilog.pkg, 'nuget:Serilog');
  assert.equal(by['type:OrderService'].to, 'Services/OrderService.cs');
  assert.equal(by['type:Order'].to, 'Models/Order.cs');
  assert.equal(scan.files.find((x) => x.path === 'Models/Order.cs').exports[0].name, 'Order');
});

test('csharp: minimal APIs with groups, RequireAuthorization and SignalR hubs', async () => {
  const f = await scanOne('Program.cs', [
    'var builder = WebApplication.CreateBuilder(args);',
    'var app = builder.Build();',
    'app.MapGet("/", () => "Hello");',
    'var api = app.MapGroup("/api");',
    'var admin = api.MapGroup("/admin").RequireAuthorization("Admin");',
    'api.MapPost("/orders", CreateOrder).RequireAuthorization();',
    'admin.MapDelete("/users/{id}", (int id) => Results.Ok());',
    'api.MapGet("/public", [AllowAnonymous] () => "x");',
    'app.MapMethods("/both", new[] { "GET", "HEAD" }, () => "");',
    'app.MapGet("/items/{id:int?}", (int? id) => id);',
    'app.MapHub<ChatHub>("/hubs/chat");',
    'app.Run();',
  ].join('\n'));
  assert.deepEqual(keys(f), ['DELETE /api/admin/users/:id', 'GET /', 'GET /api/public', 'GET /both', 'GET /items/:id', 'HEAD /both', 'POST /api/orders', 'WS /hubs/chat']);
  const by = Object.fromEntries(f.routes.map((r) => [`${r.method} ${r.path}`, r]));
  assert.equal(by['POST /api/orders'].auth, true);
  assert.equal(by['DELETE /api/admin/users/:id'].auth, true);
  assert.equal(by['GET /api/public'].auth, false);
  assert.equal(by['GET /'].auth, null);
  assert.equal(by['WS /hubs/chat'].handler, 'ChatHub');
  assert.equal(by['DELETE /api/admin/users/:id'].line, 7);
  assert.equal(by['GET /items/:id'].line, 10);
});

test('csharp: minimal API extension methods get the group prefix', async () => {
  const scan = await scanFiles({
    'Program.cs': 'var app = builder.Build();\napp.MapGroup("/todos").RequireAuthorization().MapTodosApi();\n',
    'TodoEndpoints.cs': 'public static class TodoEndpoints {\n  public static RouteGroupBuilder MapTodosApi(this RouteGroupBuilder group) {\n    group.MapGet("/{id}", GetTodo);\n    return group;\n  }\n}\n',
  });
  const t = scan.files.find((f) => f.path === 'TodoEndpoints.cs');
  assert.deepEqual(keys(t), ['GET /todos/:id']);
  assert.equal(t.routes[0].auth, true);
});

test('csharp: HttpClient, HttpRequestMessage, RestSharp requests', async () => {
  const f = await scanOne('Client.cs', [
    'class C {',
    '  async Task Go() {',
    '    await _http.GetFromJsonAsync<List<Order>>("api/orders");',
    '    await _http.PostAsJsonAsync($"{_base}/api/orders/{id}/items", item);',
    '    var req = new HttpRequestMessage(HttpMethod.Delete, "https://api.example.com/v1/x");',
    '    var r = new RestRequest("api/users", Method.Put);',
    '    var s = @"C:\\path\\""quoted""";',
    '  }',
    '}',
  ].join('\n'));
  assert.deepEqual(f.requests.map((q) => `${q.method} ${q.url} ${q.line}`), [
    'GET api/orders 3',
    'POST /api/orders/:param/items 4',
    'DELETE https://api.example.com/v1/x 5',
    'PUT api/users 6',
  ]);
});

test('csharp: a client request links to the controller endpoint', async () => {
  const scan = await scanFiles({
    'Server/Controllers/OrdersController.cs': CONTROLLER,
    'Client/OrderApi.cs': 'class OrderApi { Task Get(int id) => _http.GetAsync($"api/orders/{id}"); }\n',
  });
  assert.deepEqual(scan.links.map((l) => `${l.from} -> ${l.to} ${l.route}`), ['Client/OrderApi.cs -> Server/Controllers/OrdersController.cs GET /api/Orders/:id']);
});

test('csharp: Unity MonoBehaviour facts, messages, serialized fields and scenes', async () => {
  const f = await scanOne('Assets/Scripts/Player.cs', [
    'using UnityEngine;',
    'using UnityEngine.SceneManagement;',
    '',
    '[RequireComponent(typeof(Rigidbody))]',
    'class Player : MonoBehaviour',
    '{',
    '    public float speed = 5f;',
    '    [SerializeField] private int lives = 3;',
    '    [SerializeField] Transform target;',
    '    public static int Count;',
    '    public int Score { get; set; }',
    '    private Rigidbody _rb;',
    '    void Awake() { _rb = GetComponent<Rigidbody>(); }',
    '    void Update() { }',
    '    private void OnTriggerEnter(Collider other) {',
    '        SceneManager.LoadScene("GameOver");',
    '    }',
    '    void Helper() { }',
    '}',
  ].join('\n'));
  assert.deepEqual(f.facts.unity, { role: 'MonoBehaviour', messages: ['Awake', 'Update', 'OnTriggerEnter'], serializedFields: 3, loadsScenes: ['GameOver'] });
  assert.deepEqual(f.exports.map((e) => [e.name, e.kind]), [['Player', 'class']]);
  assert.deepEqual(f.facts.frameworks, ['unity']);
});

test('csharp: Unity GetComponent / FindObjectOfType / RequireComponent / field types import the declaring file', async () => {
  const scan = await scanFiles({
    'Assets/Scripts/Health.cs': 'using UnityEngine;\npublic class Health : MonoBehaviour { }\n',
    'Assets/Scripts/GameManager.cs': 'using UnityEngine;\npublic class GameManager : MonoBehaviour { }\n',
    'Assets/Scripts/Weapon.cs': 'using UnityEngine;\npublic class Weapon : ScriptableObject { }\n',
    'Assets/Scripts/Inventory.cs': 'using UnityEngine;\npublic class Inventory : MonoBehaviour { }\n',
    'Assets/Scripts/Enemy.cs': [
      'using UnityEngine;',
      '[RequireComponent(typeof(Health))]',
      'public class Enemy : MonoBehaviour {',
      '  [SerializeField] Weapon weapon;',
      '  void Start() {',
      '    var gm = FindObjectOfType<GameManager>();',
      '    GetComponent<Inventory>();',
      '    UnityWebRequest.Get("https://example.com/scores");',
      '  }',
      '}',
    ].join('\n'),
  });
  const e = scan.files.find((f) => f.path === 'Assets/Scripts/Enemy.cs');
  const to = e.imports.filter((i) => i.to).map((i) => `${i.to}:${i.line}`).sort();
  assert.deepEqual(to, ['Assets/Scripts/GameManager.cs:6', 'Assets/Scripts/Health.cs:2', 'Assets/Scripts/Inventory.cs:7', 'Assets/Scripts/Weapon.cs:4']);
  assert.equal(e.facts.unity.role, 'MonoBehaviour');
  assert.deepEqual(e.requests.map((q) => `${q.method} ${q.url}`), ['GET https://example.com/scores']);
  assert.equal(scan.files.find((f) => f.path === 'Assets/Scripts/Weapon.cs').facts.unity.role, 'ScriptableObject');
});

test('csharp: Razor Pages and Blazor @page directives are screens', async () => {
  const scan = await scanFiles({
    'Pages/Orders/Index.cshtml': '@page\n@model IndexModel\n<h1>Orders</h1>\n<p>Don\'t panic</p>\n',
    'Pages/Orders/Details.cshtml': '@page "{id:int}"\n<h1>Detail</h1>\n',
    'Components/Pages/Counter.razor': '@page "/counter"\n@page "/count/{start:int}"\n@inject HttpClient Http\n<p>it\'s @count</p>\n@code {\n    int count;\n    async Task Load() => await Http.GetFromJsonAsync<int>("api/count");\n}\n',
  });
  const s = (p) => scan.files.find((f) => f.path === p).screens.map((x) => `${x.route} ${x.name} ${x.line} ${x.framework}`);
  assert.deepEqual(s('Pages/Orders/Index.cshtml'), ['/Orders Index 1 razor']);
  assert.deepEqual(s('Pages/Orders/Details.cshtml'), ['/Orders/Details/:id Details 1 razor']);
  assert.deepEqual(s('Components/Pages/Counter.razor'), ['/counter Counter 1 blazor', '/count/:start Counter 2 blazor']);
  const c = scan.files.find((f) => f.path === 'Components/Pages/Counter.razor');
  assert.deepEqual(c.requests.map((q) => `${q.method} ${q.url} ${q.line}`), ['GET api/count 7']);
});

test('csharp: block namespaces still count as top level; nested and internal types are not exported', async () => {
  const f = await scanOne('A.cs', 'namespace A.B\n{\n    public class Outer\n    {\n        public class Inner { }\n    }\n    internal class Hidden { }\n    public interface IThing { }\n    public enum Kind { A }\n}\n');
  assert.deepEqual(f.exports.map((e) => [e.name, e.kind]), [['Outer', 'class'], ['IThing', 'type'], ['Kind', 'type']]);
});

test('csharp: comments, strings and preprocessor lines do not confuse matching', async () => {
  const f = await scanOne('X.cs', '#region Don\'t touch\n// [HttpGet("/nope")]\nclass X {\n  string s = "[HttpGet(\\"/no\\")]";\n  char c = \'"\';\n}\n#endregion\n');
  assert.equal(f.routes.length, 0);
  const g = await scanOne('Y.cs', '[HttpGet(\nclass {{{ $"unterminated {');
  assert.equal(g.facts.error, undefined);
});
