import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanFiles, scanOne } from './helpers.mjs';

const keys = (f) => f.routes.map((r) => `${r.method} ${r.path}`).sort();

const CONTROLLER = `package com.shop.web;

import org.springframework.web.bind.annotation.*;
import org.springframework.security.access.prepost.PreAuthorize;
import com.shop.service.OrderService;
import java.util.List;

/** Orders API. Handles orders. */
@RestController
@RequestMapping("/api/orders")
public class OrderController {
    private final OrderService service;

    @GetMapping
    public List<Order> list() { return service.all(); }

    @GetMapping("/{id}")
    public Order get(@PathVariable Long id) { return null; }

    @PreAuthorize("hasRole('ADMIN')")
    @PostMapping(value = {"", "/bulk"}, consumes = "application/json")
    public Order create(@RequestBody Order o) { return o; }

    @RequestMapping(value = "/{id}", method = RequestMethod.DELETE)
    public void delete(@PathVariable Long id) {}
}
`;

test('jvm: imports resolve by fully-qualified class name; stdlib is null; libraries are maven:', async () => {
  const scan = await scanFiles({
    'build.gradle': "dependencies {\n  implementation 'org.springframework.boot:spring-boot-starter-web:3.2.0'\n}\n",
    'src/main/java/com/shop/web/OrderController.java': CONTROLLER,
    'src/main/java/com/shop/service/OrderService.java': 'package com.shop.service;\npublic class OrderService {}\n',
    'src/main/java/com/shop/web/Order.java': 'package com.shop.web;\npublic class Order {}\n',
  });
  const f = scan.files.find((x) => x.path.endsWith('OrderController.java'));
  const by = Object.fromEntries(f.imports.map((i) => [i.spec, i]));
  assert.equal(by['com.shop.service.OrderService'].to, 'src/main/java/com/shop/service/OrderService.java');
  assert.equal(by['com.shop.service.OrderService'].line, 5);
  assert.equal(by['java.util.List'].pkg, undefined);
  assert.equal(by['org.springframework.web.bind.annotation.*'].pkg, 'maven:org.springframework');
  // same-package reference without an import
  assert.equal(by['com.shop.web.Order'].to, 'src/main/java/com/shop/web/Order.java');
});

test('jvm: Spring controller routes with class prefix, multiple paths and auth', async () => {
  const f = await scanOne('OrderController.java', CONTROLLER);
  assert.deepEqual(keys(f), ['DELETE /api/orders/:id', 'GET /api/orders', 'GET /api/orders/:id', 'POST /api/orders', 'POST /api/orders/bulk']);
  const by = Object.fromEntries(f.routes.map((r) => [`${r.method} ${r.path}`, r]));
  assert.equal(by['POST /api/orders'].auth, true);
  assert.equal(by['GET /api/orders'].auth, null);
  assert.equal(by['GET /api/orders/:id'].line, 17);
  assert.equal(by['GET /api/orders/:id'].handler, 'OrderController.get');
  assert.equal(by['GET /api/orders'].framework, 'spring');
  assert.deepEqual(f.facts.frameworks, ['spring']);
});

test('jvm: public types are exports with Javadoc first sentence', async () => {
  const f = await scanOne('OrderController.java', CONTROLLER);
  assert.deepEqual(f.exports.map((e) => [e.name, e.kind, e.doc]), [['OrderController', 'class', 'Orders API.']]);
});

test('jvm: class-level @Secured and method @PermitAll in Kotlin', async () => {
  const f = await scanOne('Admin.kt', `package com.shop
import org.springframework.web.bind.annotation.*
import org.springframework.security.access.annotation.Secured
import jakarta.annotation.security.PermitAll

@RestController
@RequestMapping(["/admin"])
@Secured("ROLE_ADMIN")
class AdminController {
    @GetMapping("/stats")
    fun stats(): String = "ok"

    @PermitAll
    @PutMapping(path = ["/ping"])
    fun ping() {}
}
`);
  const by = Object.fromEntries(f.routes.map((r) => [`${r.method} ${r.path}`, r.auth]));
  assert.deepEqual(by, { 'GET /admin/stats': true, 'PUT /admin/ping': false });
});

test('jvm: JAX-RS resources', async () => {
  const f = await scanOne('UserResource.java', `package x;
import jakarta.ws.rs.*;
import jakarta.annotation.security.RolesAllowed;
@Path("/users")
public class UserResource {
  @GET
  public List<User> all() { return null; }
  @GET
  @Path("{id}")
  public User one(@PathParam("id") long id) { return null; }
  @POST
  @RolesAllowed("admin")
  public void add(User u) {}
}
`);
  assert.deepEqual(keys(f), ['GET /users', 'GET /users/:id', 'POST /users']);
  assert.equal(f.routes.find((r) => r.method === 'POST').auth, true);
  assert.equal(f.routes[0].framework, 'jaxrs');
});

test('jvm: Ktor routing with nested route and authenticate blocks', async () => {
  const f = await scanOne('Routing.kt', `package app
import io.ktor.server.routing.*
import io.ktor.server.auth.*

fun Application.configureRouting() {
    routing {
        get("/") { call.respondText("hi") }
        route("/api") {
            get("/items") { }
            authenticate("auth-jwt") {
                post("/items") { }
                route("/me") {
                    get { }
                }
            }
        }
        webSocket("/chat") { }
    }
}
`);
  assert.deepEqual(keys(f), ['GET /', 'GET /api/items', 'GET /api/me', 'POST /api/items', 'WS /chat']);
  const by = Object.fromEntries(f.routes.map((r) => [`${r.method} ${r.path}`, r.auth]));
  assert.equal(by['POST /api/items'], true);
  assert.equal(by['GET /api/me'], true);
  assert.equal(by['GET /api/items'], null);
  assert.deepEqual(f.facts.frameworks, ['ktor']);
});

test('jvm: Ktor extension route functions get the caller prefix', async () => {
  const scan = await scanFiles({
    'Routing.kt': 'import io.ktor.server.routing.*\nimport io.ktor.server.auth.*\nfun Application.module() {\n  routing {\n    authenticate {\n      route("/api/users") { userRoutes() }\n    }\n  }\n}\n',
    'UserRoutes.kt': 'import io.ktor.server.routing.*\nfun Route.userRoutes() {\n  get("/{id}") { }\n}\n',
  });
  const u = scan.files.find((f) => f.path === 'UserRoutes.kt');
  assert.deepEqual(keys(u), ['GET /api/users/:id']);
  assert.equal(u.routes[0].auth, true);
});

test('jvm: Retrofit interfaces and Feign clients are requests, not routes', async () => {
  const r = await scanOne('Api.kt', 'import retrofit2.http.*\ninterface Api {\n  @GET("users/{id}")\n  suspend fun user(@Path("id") id: String): User\n  @POST("/orders")\n  suspend fun order(@Body o: Order)\n  @HTTP(method = "DELETE", path = "orders/{id}", hasBody = true)\n  suspend fun del(@Path("id") id: String)\n}\n');
  assert.equal(r.routes.length, 0);
  assert.deepEqual(r.requests.map((q) => `${q.method} ${q.url} ${q.line}`), ['GET /users/{id} 3', 'POST /orders 5', 'DELETE /orders/{id} 7']);
  const f = await scanOne('Client.java', 'import org.springframework.cloud.openfeign.FeignClient;\nimport org.springframework.web.bind.annotation.*;\n@FeignClient(name = "inv", path = "/inventory")\npublic interface InvClient {\n  @GetMapping("/items/{id}")\n  Item get(@PathVariable String id);\n}\n');
  assert.equal(f.routes.length, 0);
  assert.deepEqual(f.requests.map((q) => `${q.method} ${q.url}`), ['GET /inventory/items/:id']);
});

test('jvm: RestTemplate, WebClient, OkHttp and java.net.http requests', async () => {
  const f = await scanOne('Calls.java', [
    'class Calls {',
    '  void a() {',
    '    restTemplate.getForObject(baseUrl + "/api/orders/" + id, Order.class);',
    '    restTemplate.exchange("/api/orders", HttpMethod.POST, entity, Order.class);',
    '    webClient.put().uri("/api/orders/{id}", id).retrieve();',
    '    Request req = new Request.Builder().url("https://api.example.com/v1/x").post(body).build();',
    '    HttpRequest r = HttpRequest.newBuilder().uri(URI.create("http://localhost:8080/api/ping")).DELETE().build();',
    '    map.get("key"); list.put("a", 1);',
    '  }',
    '}',
  ].join('\n'));
  assert.deepEqual(f.requests.map((q) => `${q.method} ${q.url} ${q.line}`), [
    'GET /api/orders/:param 3',
    'POST /api/orders 4',
    'PUT /api/orders/{id} 5',
    'POST https://api.example.com/v1/x 6',
    'DELETE http://localhost:8080/api/ping 7',
  ]);
});

test('jvm: a Retrofit request links to a Spring endpoint', async () => {
  const scan = await scanFiles({
    'server/OrderController.java': CONTROLLER,
    'app/Api.kt': 'import retrofit2.http.*\ninterface Api {\n  @GET("api/orders/{id}")\n  suspend fun order(@Path("id") id: Long): Order\n}\n',
  });
  assert.deepEqual(scan.links.map((l) => `${l.from} ${l.line} -> ${l.to} ${l.route}`), ['app/Api.kt 3 -> server/OrderController.java GET /api/orders/:id']);
});

test('jvm: Android activities, fragments and Compose destinations are screens', async () => {
  const a = await scanOne('MainActivity.kt', 'package app\nimport androidx.appcompat.app.AppCompatActivity\nclass MainActivity : AppCompatActivity() {\n}\nclass SettingsFragment : Fragment(R.layout.settings)\n');
  assert.deepEqual(a.screens.map((s) => [s.route, s.name, s.line, s.framework]), [['MainActivity', 'MainActivity', 3, 'android'], ['SettingsFragment', 'SettingsFragment', 5, 'android']]);
  const c = await scanOne('Nav.kt', `import androidx.compose.runtime.Composable
import androidx.navigation.compose.*
@Composable
fun AppNav(nav: NavHostController) {
    NavHost(nav, startDestination = "home") {
        composable("home") { HomeScreen(nav) }
        composable(route = "orders/{id}") { back -> OrderScreen(back.arguments?.getString("id")) }
    }
}
`);
  assert.deepEqual(c.screens.map((s) => [s.route, s.name, s.line]), [['/home', 'HomeScreen', 6], ['/orders/:id', 'OrderScreen', 7]]);
  assert.deepEqual(c.exports.map((e) => [e.name, e.kind]), [['AppNav', 'component']]);
  assert.ok(c.facts.frameworks.includes('compose'));
});

test('jvm: Kotlin same-package references and top-level functions', async () => {
  const scan = await scanFiles({
    'src/app/Util.kt': 'package app\nfun formatPrice(x: Int) = "$x"\nprivate fun hidden() {}\n',
    'src/app/Cart.kt': 'package app\nimport app.formatPrice\nclass Cart { fun show() = formatPrice(1) }\n',
  });
  const cart = scan.files.find((f) => f.path === 'src/app/Cart.kt');
  assert.equal(cart.imports[0].to, 'src/app/Util.kt');
  const util = scan.files.find((f) => f.path === 'src/app/Util.kt');
  assert.deepEqual(util.exports.map((e) => e.name), ['formatPrice']);
});

test('jvm: Micronaut controllers', async () => {
  const f = await scanOne('Hello.java', 'import io.micronaut.http.annotation.*;\nimport io.micronaut.security.annotation.Secured;\n@Controller("/hello")\npublic class Hello {\n  @Get("/{name}")\n  @Secured("isAuthenticated()")\n  public String hi(String name) { return name; }\n}\n');
  assert.deepEqual(keys(f), ['GET /hello/:name']);
  assert.equal(f.routes[0].auth, true);
  assert.equal(f.routes[0].framework, 'micronaut');
});

test('jvm: strings, comments and text blocks do not create routes; odd input is safe', async () => {
  const f = await scanOne('X.java', 'public class X {\n  // @GetMapping("/no")\n  String s = """\n    @GetMapping("/nope")\n  """;\n  char c = \'{\';\n}\n');
  assert.equal(f.routes.length, 0);
  const g = await scanOne('Y.kt', '@GetMapping(\nclass {{{ "x');
  assert.equal(g.facts.error, undefined);
});
