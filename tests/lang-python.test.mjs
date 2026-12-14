import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanFiles, scanOne } from './helpers.mjs';

const route = (f, method, path) => f.routes.find((r) => r.method === method && r.path === path);
const file = (scan, p) => scan.files.find((f) => f.path === p);

// ---------- imports ----------

test('imports: import, from-import, aliases, multi-line parenthesised names; comments and strings skipped', async () => {
  const f = await scanOne('app/main.py', [
    'import os, sys',
    'import numpy as np',
    'from flask import (',
    '    Flask,',
    '    jsonify,',
    ')',
    '# import commented',
    's = "import not_real"',
    '"""',
    'from docstring import nothing',
    '"""',
    'from yaml import safe_load',
  ].join('\n'));
  assert.deepEqual(f.imports.map((i) => [i.spec, i.line, i.pkg || null]), [
    ['os', 1, null], ['sys', 1, null], ['numpy', 2, 'pypi:numpy'], ['flask', 3, 'pypi:flask'], ['yaml', 12, 'pypi:yaml'],
  ]);
});

test('imports: relative imports resolve to modules and packages', async () => {
  const scan = await scanFiles({
    'shop/__init__.py': '',
    'shop/models.py': '',
    'shop/api/__init__.py': '',
    'shop/api/views.py': 'from . import serializers\nfrom ..models import Order\nfrom .. import utils\nfrom . import helpers_missing',
    'shop/api/serializers.py': '',
    'shop/utils/__init__.py': '',
  });
  const f = file(scan, 'shop/api/views.py');
  assert.deepEqual(f.imports.map((i) => [i.spec, i.to || null]), [
    ['.serializers', 'shop/api/serializers.py'], ['..models', 'shop/models.py'], ['..utils', 'shop/utils/__init__.py'], ['.', 'shop/api/__init__.py'],
  ]);
});

test('imports: absolute imports via package roots, src/ layout and the folder of pyproject.toml', async () => {
  const scan = await scanFiles({
    'backend/pyproject.toml': '[project]\nname = "x"\n',
    'backend/src/core/__init__.py': '',
    'backend/src/core/db.py': '',
    'backend/app/__init__.py': '',
    'backend/app/routes.py': 'import app.services\nfrom app.services import billing\nfrom core.db import Session\nfrom core import db',
    'backend/app/services/__init__.py': '',
    'backend/app/services/billing.py': '',
  });
  const f = file(scan, 'backend/app/routes.py');
  assert.deepEqual(f.imports.map((i) => [i.spec, i.to || null]), [
    ['app.services', 'backend/app/services/__init__.py'],
    ['app.services.billing', 'backend/app/services/billing.py'],
    ['core.db', 'backend/src/core/db.py'],
    ['core.db', 'backend/src/core/db.py'],
  ]);
});

test('imports: stdlib returns nothing, third party becomes pypi:<top-level>', async () => {
  const f = await scanOne('x.py', 'import json\nimport os.path\nfrom collections.abc import Mapping\nimport requests.adapters\nfrom google.cloud import storage\nimport typing_extensions');
  assert.deepEqual(f.imports.map((i) => i.pkg || null), [null, null, null, 'pypi:requests', 'pypi:google', null]);
});

// ---------- exports ----------

test('exports: top-level def, async def, class with docstring first sentence; private and nested skipped', async () => {
  const f = await scanOne('svc.py', [
    'def charge(amount):',
    '    """Charge the card. Raises on failure."""',
    '    def inner():',
    '        pass',
    '',
    'async def fetch_all():',
    "    '''Fetch everything",
    "    from the remote API.'''",
    '',
    'class Invoice(Base):',
    '    """An invoice! With lines."""',
    '    def total(self):',
    '        return 1',
    '',
    'def _private():',
    '    pass',
    '@decorator',
    'def decorated():',
    '    pass',
  ].join('\n'));
  assert.deepEqual(f.exports, [
    { name: 'charge', kind: 'function', line: 1, doc: 'Charge the card.' },
    { name: 'fetch_all', kind: 'function', line: 6, doc: 'Fetch everything from the remote API.' },
    { name: 'Invoice', kind: 'class', line: 10, doc: 'An invoice!' },
    { name: 'decorated', kind: 'function', line: 18 },
  ]);
});

// ---------- Flask ----------

test('flask: @app.route with methods, @bp.get, defaults to GET, converters', async () => {
  const f = await scanOne('app.py', [
    'from flask import Flask',
    'app = Flask(__name__)',
    '',
    "@app.route('/orders', methods=['GET', 'POST'])",
    'def orders():',
    '    return []',
    '',
    "@app.route('/orders/<int:order_id>')",
    'def order(order_id):',
    '    return {}',
    '',
    "@app.delete('/orders/<int:order_id>')",
    'def delete_order(order_id):',
    '    return "", 204',
  ].join('\n'));
  assert.deepEqual(f.routes.map((r) => [r.method, r.path, r.line, r.handler, r.framework]), [
    ['GET', '/orders', 4, 'orders', 'flask'], ['POST', '/orders', 4, 'orders', 'flask'],
    ['GET', '/orders/:order_id', 8, 'order', 'flask'], ['DELETE', '/orders/:order_id', 12, 'delete_order', 'flask'],
  ]);
  assert.ok(f.facts.frameworks.includes('flask'));
});

test('flask: auth from decorators and body checks; false when visibly open', async () => {
  const f = await scanOne('app.py', [
    'from flask import Flask',
    'from flask_login import login_required, current_user',
    'app = Flask(__name__)',
    "@app.route('/open')",
    'def open_():',
    '    return "hi"',
    "@app.route('/mine')",
    '@login_required',
    'def mine():',
    '    return "x"',
    "@app.get('/jwt')",
    '@jwt_required()',
    'def jwt_view():',
    '    return "x"',
    "@app.get('/checked')",
    'def checked():',
    '    if not current_user.is_authenticated:',
    '        abort(401)',
    '    return "x"',
  ].join('\n'));
  assert.equal(route(f, 'GET', '/open').auth, false);
  assert.equal(route(f, 'GET', '/mine').auth, true);
  assert.equal(route(f, 'GET', '/jwt').auth, true);
  assert.equal(route(f, 'GET', '/checked').auth, true);
});

test('flask: Blueprint url_prefix in the same file', async () => {
  const f = await scanOne('shop/views.py', "from flask import Blueprint\nbp = Blueprint('shop', __name__, url_prefix='/shop')\n@bp.get('/cart')\ndef cart():\n    return {}");
  assert.deepEqual(f.routes.map((r) => [r.method, r.path]), [['GET', '/shop/cart']]);
});

test('flask link: register_blueprint(url_prefix=...) across files overrides the blueprint prefix', async () => {
  const scan = await scanFiles({
    'site/__init__.py': [
      'from flask import Flask',
      'from .orders import orders_bp',
      'from . import admin',
      'def create_app():',
      '    app = Flask(__name__)',
      "    app.register_blueprint(orders_bp, url_prefix='/api/orders')",
      '    app.register_blueprint(admin.bp)',
      '    return app',
    ].join('\n'),
    'site/orders.py': "from flask import Blueprint\norders_bp = Blueprint('orders', __name__, url_prefix='/ignored')\n@orders_bp.route('/<int:id>')\ndef show(id):\n    return {}",
    'site/admin.py': [
      'from flask import Blueprint',
      "bp = Blueprint('admin', __name__, url_prefix='/admin')",
      '@bp.before_request',
      'def guard():',
      '    if not current_user.is_authenticated:',
      '        abort(403)',
      "@bp.get('/stats')",
      'def stats():',
      '    return {}',
    ].join('\n'),
  });
  assert.deepEqual(file(scan, 'site/orders.py').routes.map((r) => [r.method, r.path]), [['GET', '/api/orders/:id']]);
  assert.deepEqual(file(scan, 'site/admin.py').routes.map((r) => [r.method, r.path, r.auth]), [['GET', '/admin/stats', true]]);
});

test('flask screens: render_template returns a screen at the route with the template name', async () => {
  const scan = await scanFiles({
    'web/app.py': "from flask import Flask, render_template\nfrom .pages import pages\napp = Flask(__name__)\napp.register_blueprint(pages, url_prefix='/p')\n@app.route('/')\ndef index():\n    return render_template('index.html', items=[])",
    'web/__init__.py': '',
    'web/pages.py': "from flask import Blueprint, render_template\npages = Blueprint('pages', __name__)\n@pages.route('/about')\ndef about():\n    return render_template(\"about.html\")\n@pages.post('/form')\ndef form():\n    return render_template('form.html')",
  });
  assert.deepEqual(file(scan, 'web/app.py').screens, [{ route: '/', name: 'index.html', line: 6, framework: 'flask' }]);
  assert.deepEqual(file(scan, 'web/pages.py').screens.map((s) => [s.route, s.name]), [['/p/about', 'about.html']]);
});

test('flask: add_url_rule', async () => {
  const f = await scanOne('app.py', "from flask import Flask\napp = Flask(__name__)\ndef ping():\n    return 'pong'\napp.add_url_rule('/ping', view_func=ping, methods=['GET', 'HEAD'])");
  assert.deepEqual(f.routes.map((r) => [r.method, r.path, r.handler, r.auth]), [['GET', '/ping', 'ping', false], ['HEAD', '/ping', 'ping', false]]);
});

// ---------- FastAPI ----------

test('fastapi: decorators, path params, websocket, api_route methods', async () => {
  const f = await scanOne('main.py', [
    'from fastapi import FastAPI',
    'app = FastAPI()',
    '@app.get("/items/{item_id}")',
    'async def read_item(item_id: int):',
    '    return {}',
    '@app.post("/items", status_code=201)',
    'async def create_item(item: Item):',
    '    return item',
    '@app.websocket("/ws")',
    'async def ws(websocket):',
    '    pass',
    '@app.api_route("/multi", methods=["PUT", "PATCH"])',
    'def multi():',
    '    pass',
  ].join('\n'));
  assert.deepEqual(f.routes.map((r) => [r.method, r.path, r.framework]), [
    ['GET', '/items/:item_id', 'fastapi'], ['POST', '/items', 'fastapi'], ['WS', '/ws', 'fastapi'], ['PUT', '/multi', 'fastapi'], ['PATCH', '/multi', 'fastapi'],
  ]);
});

test('fastapi: auth from Depends/Security params, dependencies lists and router dependencies', async () => {
  const f = await scanOne('api.py', [
    'from fastapi import APIRouter, Depends, Security',
    'router = APIRouter()',
    'secure = APIRouter(prefix="/secure", dependencies=[Depends(verify_api_key)])',
    '@router.get("/open")',
    'def open_(db = Depends(get_db)):',
    '    return 1',
    '@router.get("/me")',
    'def me(user: User = Depends(get_current_user)):',
    '    return user',
    '@router.get("/scoped")',
    'def scoped(user = Security(get_user, scopes=["a"])):',
    '    return 1',
    '@router.get("/deps", dependencies=[Depends(require_admin)])',
    'def deps():',
    '    return 1',
    '@router.get("/annotated")',
    'def annotated(current_user: CurrentUser):',
    '    return 1',
    '@secure.get("/x")',
    'def x():',
    '    return 1',
  ].join('\n'));
  assert.equal(route(f, 'GET', '/open').auth, false);
  assert.equal(route(f, 'GET', '/me').auth, true);
  assert.equal(route(f, 'GET', '/scoped').auth, true);
  assert.equal(route(f, 'GET', '/deps').auth, true);
  assert.equal(route(f, 'GET', '/annotated').auth, true);
  assert.equal(route(f, 'GET', '/secure/x').auth, true);
});

test('fastapi link: include_router prefix + router prefix + dependencies across files', async () => {
  const scan = await scanFiles({
    'app/__init__.py': '',
    'app/main.py': [
      'from fastapi import FastAPI, Depends',
      'from app.routers import users, items',
      'from app.deps import get_current_user',
      'app = FastAPI()',
      'app.include_router(users.router, prefix="/api")',
      'app.include_router(items.router, prefix="/api/items", dependencies=[Depends(get_current_user)])',
    ].join('\n'),
    'app/deps.py': 'def get_current_user():\n    pass',
    'app/routers/__init__.py': '',
    'app/routers/users.py': 'from fastapi import APIRouter\nrouter = APIRouter(prefix="/users", tags=["users"])\n@router.get("/{uid}")\ndef get_user_by_id(uid: int):\n    return {}',
    'app/routers/items.py': 'from fastapi import APIRouter\nrouter = APIRouter()\n@router.get("/")\ndef list_items():\n    return []',
  });
  assert.deepEqual(file(scan, 'app/routers/users.py').routes.map((r) => [r.method, r.path, r.auth]), [['GET', '/api/users/:uid', false]]);
  assert.deepEqual(file(scan, 'app/routers/items.py').routes.map((r) => [r.method, r.path, r.auth]), [['GET', '/api/items', true]]);
});

test('fastapi link: nested routers (router includes router) and from-import of the router name', async () => {
  const scan = await scanFiles({
    'svc/main.py': 'from fastapi import FastAPI\nfrom .api import api_router\napp = FastAPI()\napp.include_router(api_router, prefix="/api/v1")',
    'svc/__init__.py': '',
    'svc/api.py': 'from fastapi import APIRouter\nfrom .endpoints.orders import router as orders_router\napi_router = APIRouter()\napi_router.include_router(orders_router, prefix="/orders")',
    'svc/endpoints/__init__.py': '',
    'svc/endpoints/orders.py': 'from fastapi import APIRouter\nrouter = APIRouter()\n@router.delete("/{oid}")\nasync def cancel(oid: int):\n    return None',
  });
  assert.deepEqual(file(scan, 'svc/endpoints/orders.py').routes.map((r) => [r.method, r.path]), [['DELETE', '/api/v1/orders/:oid']]);
});

test('fastapi screens: TemplateResponse', async () => {
  const f = await scanOne('web.py', 'from fastapi import FastAPI\napp = FastAPI()\n@app.get("/dash")\ndef dash(request: Request):\n    return templates.TemplateResponse("dash.html", {"request": request})');
  assert.deepEqual(f.screens.map((s) => [s.route, s.name, s.framework]), [['/dash', 'dash.html', 'fastapi']]);
});

// ---------- Django / DRF ----------

test('django: path(), re_path() and converters', async () => {
  const f = await scanOne('shop/urls.py', [
    'from django.urls import path, re_path',
    'from . import views',
    'urlpatterns = [',
    "    path('', views.home, name='home'),",
    "    path('orders/<int:pk>/', views.order_detail),",
    "    re_path(r'^archive/(?P<year>[0-9]{4})/$', views.archive),",
    ']',
  ].join('\n'));
  assert.deepEqual(f.routes.map((r) => [r.method, r.path, r.line, r.handler, r.framework]), [
    ['ANY', '/', 4, 'views.home', 'django'], ['ANY', '/orders/:pk', 5, 'views.order_detail', 'django'], ['ANY', '/archive/:year', 6, 'views.archive', 'django'],
  ]);
});

test('django link: include() prefixes across files, view auth and render() screens', async () => {
  const scan = await scanFiles({
    'manage.py': 'import os',
    'mysite/__init__.py': '',
    'mysite/urls.py': "from django.urls import path, include\nurlpatterns = [\n    path('blog/', include('blog.urls')),\n]",
    'blog/__init__.py': '',
    'blog/urls.py': [
      'from django.urls import path',
      'from . import views',
      'from .views import PostList',
      'urlpatterns = [',
      "    path('posts/<int:pk>/', views.detail),",
      "    path('', PostList.as_view()),",
      "    path('feed/', views.feed),",
      ']',
    ].join('\n'),
    'blog/views.py': [
      'from django.contrib.auth.decorators import login_required',
      'from django.contrib.auth.mixins import LoginRequiredMixin',
      '@login_required',
      'def detail(request, pk):',
      "    return render(request, 'blog/detail.html', {'pk': pk})",
      'def feed(request):',
      '    return JsonResponse({})',
      'class PostList(LoginRequiredMixin, ListView):',
      "    template_name = 'blog/list.html'",
    ].join('\n'),
  });
  const urls = file(scan, 'blog/urls.py');
  assert.deepEqual(urls.routes.map((r) => [r.path, r.auth]), [['/blog/posts/:pk', true], ['/blog', true], ['/blog/feed', false]]);
  assert.deepEqual(urls.screens.map((s) => [s.route, s.name]).sort(), [['/blog', 'blog/list.html'], ['/blog/posts/:pk', 'blog/detail.html']]);
});

test('drf: router.register gives list and detail routes, permission_classes decide auth', async () => {
  const scan = await scanFiles({
    'api/__init__.py': '',
    'api/urls.py': [
      'from django.urls import path, include',
      'from rest_framework import routers',
      'from .views import OrderViewSet, PublicViewSet',
      'router = routers.DefaultRouter()',
      "router.register(r'orders', OrderViewSet)",
      "router.register('public', PublicViewSet, basename='pub')",
      'urlpatterns = [',
      "    path('api/', include(router.urls)),",
      ']',
    ].join('\n'),
    'api/views.py': [
      'from rest_framework import viewsets, permissions',
      'class OrderViewSet(viewsets.ModelViewSet):',
      '    permission_classes = [permissions.IsAuthenticated]',
      'class PublicViewSet(viewsets.ReadOnlyModelViewSet):',
      '    permission_classes = (permissions.AllowAny,)',
    ].join('\n'),
  });
  const f = file(scan, 'api/urls.py');
  assert.deepEqual(f.routes.map((r) => [r.method, r.path, r.auth, r.framework]), [
    ['ANY', '/api/orders', true, 'drf'], ['ANY', '/api/orders/:pk', true, 'drf'], ['ANY', '/api/public', false, 'drf'], ['ANY', '/api/public/:pk', false, 'drf'],
  ]);
  assert.ok(f.facts.frameworks.includes('drf'));
});

test('drf: DEFAULT_PERMISSION_CLASSES in settings applies to views without their own', async () => {
  const scan = await scanFiles({
    'proj/settings.py': "REST_FRAMEWORK = {\n    'DEFAULT_PERMISSION_CLASSES': ['rest_framework.permissions.IsAuthenticated'],\n}",
    'proj/urls.py': "from django.urls import path\nfrom .views import Things\nurlpatterns = [path('things/', Things.as_view())]",
    'proj/views.py': 'from rest_framework.views import APIView\nclass Things(APIView):\n    def get(self, request):\n        return Response([])',
  });
  assert.equal(file(scan, 'proj/urls.py').routes[0].auth, true);
});

test('django: login_required wrapped in urls and TemplateView screens', async () => {
  const f = await scanOne('core/urls.py', [
    'from django.urls import path',
    'from django.views.generic import TemplateView',
    'from django.contrib.auth.decorators import login_required',
    'from . import views',
    'urlpatterns = [',
    "    path('about/', TemplateView.as_view(template_name='about.html')),",
    "    path('account/', login_required(views.account)),",
    ']',
  ].join('\n'));
  assert.equal(route(f, 'ANY', '/account').auth, true);
  assert.deepEqual(f.screens.map((s) => [s.route, s.name]), [['/about', 'about.html']]);
});

// ---------- other frameworks ----------

test('aiohttp, Starlette and Sanic basics', async () => {
  const a = await scanOne('a.py', "from aiohttp import web\nroutes = web.RouteTableDef()\n@routes.get('/health')\nasync def health(request):\n    return web.Response()\napp = web.Application()\napp.router.add_post('/items', create)");
  assert.deepEqual(a.routes.map((r) => [r.method, r.path, r.framework]), [['GET', '/health', 'aiohttp'], ['POST', '/items', 'aiohttp']]);
  const s = await scanOne('s.py', "from starlette.applications import Starlette\nfrom starlette.routing import Route\nasync def home(request):\n    return 1\nroutes = [Route('/', home), Route('/users', endpoint=users, methods=['POST'])]");
  assert.deepEqual(s.routes.map((r) => [r.method, r.path, r.framework]), [['GET', '/', 'starlette'], ['POST', '/users', 'starlette']]);
  const n = await scanOne('n.py', "from sanic import Sanic\napp = Sanic('x')\n@app.route('/s', methods=['PUT'])\nasync def s(request):\n    return 1");
  assert.deepEqual(n.routes.map((r) => [r.method, r.path, r.framework]), [['PUT', '/s', 'sanic']]);
});

// ---------- requests ----------

test('requests: requests/httpx module calls, f-strings, format() and % formatting', async () => {
  const f = await scanOne('client.py', [
    'import requests, httpx',
    'def go(order_id, base):',
    '    requests.get("https://api.example.com/v1/users")',
    "    requests.post(f'{base}/api/orders/{order_id}/pay', json={})",
    "    httpx.delete('/api/orders/{}'.format(order_id))",
    "    requests.put('/api/items/%s' % order_id)",
    '    requests.request("PATCH", f"/api/things/{order_id}")',
    '    requests.get(some_url)',
  ].join('\n'));
  assert.deepEqual(f.requests.map((q) => [q.method, q.url, q.line]), [
    ['GET', 'https://api.example.com/v1/users', 3], ['POST', '/api/orders/:param/pay', 4], ['DELETE', '/api/orders/:param', 5],
    ['PUT', '/api/items/:param', 6], ['PATCH', '/api/things/:param', 7],
  ]);
});

test('requests: client instances, aiohttp sessions, urlopen and a URL variable above the call', async () => {
  const f = await scanOne('c.py', [
    'import httpx, aiohttp',
    'from urllib.request import urlopen',
    'client = httpx.Client(base_url="http://localhost:8000")',
    'client.get("/api/health")',
    'async def main(uid):',
    '    async with aiohttp.ClientSession() as session:',
    '        async with session.post("/api/events") as r:',
    '            pass',
    '    url = f"/api/users/{uid}"',
    '    resp = await client.patch(url)',
    '    urlopen("https://example.org/data.json")',
    "    session.get('user_id')",
  ].join('\n'));
  assert.deepEqual(f.requests.map((q) => [q.method, q.url, q.line]), [
    ['GET', '/api/health', 4], ['POST', '/api/events', 7], ['PATCH', '/api/users/:param', 10], ['GET', 'https://example.org/data.json', 11],
  ]);
});

// ---------- linking across languages ----------

test('links: a React fetch is matched to a FastAPI route mounted with include_router prefix', async () => {
  const scan = await scanFiles({
    'web/src/Order.tsx': "export function Order({ id }) {\n  useEffect(() => { fetch('/api/orders/' + id); }, []);\n  return null;\n}",
    'api/__init__.py': '',
    'api/main.py': 'from fastapi import FastAPI\nfrom api.routes import orders\napp = FastAPI()\napp.include_router(orders.router, prefix="/api/orders")',
    'api/routes/__init__.py': '',
    'api/routes/orders.py': 'from fastapi import APIRouter\nrouter = APIRouter()\n@router.get("/{order_id}")\ndef get_order(order_id: int):\n    return {}',
  });
  assert.deepEqual(scan.links, [{ from: 'web/src/Order.tsx', line: 2, to: 'api/routes/orders.py', route: 'GET /api/orders/:order_id' }]);
});

test('links: a Python client call is matched to a Flask blueprint route', async () => {
  const scan = await scanFiles({
    'svc/app.py': "from flask import Flask\nfrom svc.billing import billing\napp = Flask(__name__)\napp.register_blueprint(billing, url_prefix='/billing')",
    'svc/__init__.py': '',
    'svc/billing.py': "from flask import Blueprint\nbilling = Blueprint('billing', __name__)\n@billing.post('/invoices/<int:iid>/pay')\ndef pay(iid):\n    return {}",
    'worker/job.py': "import requests\ndef run(iid):\n    requests.post(f'{API}/billing/invoices/{iid}/pay')",
  });
  assert.deepEqual(scan.links, [{ from: 'worker/job.py', line: 3, to: 'svc/billing.py', route: 'POST /billing/invoices/:iid' + '/pay' }]);
});

// ---------- frameworks and robustness ----------

test('facts.frameworks from imports', async () => {
  const f = await scanOne('x.py', 'import streamlit as st\nfrom pydantic import BaseModel\nfrom sqlalchemy.orm import Session\nfrom celery import Celery\nfrom rest_framework import serializers\nfrom django.db import models');
  assert.deepEqual(f.facts.frameworks.sort(), ['celery', 'django', 'drf', 'pydantic', 'sqlalchemy', 'streamlit']);
});

test('robustness: odd input never throws, lines stay right after multi-line strings, large file is fast', async () => {
  const odd = await scanOne('odd.py', 'x = """never closed\n@app.route(\ndef (\nfrom . import\nf"{unclosed');
  assert.equal(odd.facts.error, undefined);
  const f = await scanOne('lines.py', 'from flask import Flask\napp = Flask(__name__)\nDOC = """\n@app.route("/fake")\n"""\n\n@app.route("/real")\ndef real():\n    return 1');
  assert.deepEqual(f.routes.map((r) => [r.path, r.line]), [['/real', 7]]);
  let big = 'from flask import Flask\napp = Flask(__name__)\n';
  let i = 0;
  while (big.length < 1000000) big += `@app.route('/r${i}')\ndef r${i++}():\n    """Doc."""\n    # comment 'quote\n    return f"{i}"\n`;
  const t = Date.now();
  const g = await scanOne('big.py', big);
  assert.ok(Date.now() - t < 8000, 'took ' + (Date.now() - t) + 'ms');
  assert.equal(g.routes.length, i);
  assert.equal(g.routes[1].line, 8);
});
