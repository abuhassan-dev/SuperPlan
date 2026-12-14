import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanFiles, scanOne } from './helpers.mjs';

const keys = (f) => f.routes.map((r) => `${r.method} ${r.path}`).sort();

const ROUTES = `Rails.application.routes.draw do
  root "pages#home"
  get "/about", to: "pages#about"
  resources :orders, only: [:index, :show, :create] do
    member do
      post :cancel
    end
    collection do
      get :search
    end
    resources :items, only: [:index]
  end
  resource :profile, only: [:show, :update]
  namespace :admin do
    resources :users, except: %i[new edit]
  end
  scope "/api" do
    get "status" => "health#show"
    match "ping", to: "health#ping", via: [:get, :post]
  end
  authenticate :user do
    get "dashboard", to: "dashboard#index"
  end
end
`;

test('ruby: Rails routes expand resources, members, collections, namespaces and scopes', async () => {
  const f = await scanOne('config/routes.rb', ROUTES);
  assert.deepEqual(keys(f), [
    'DELETE /admin/users/:id', 'GET /', 'GET /about', 'GET /admin/users', 'GET /admin/users/:id', 'GET /api/ping', 'GET /api/status',
    'GET /dashboard', 'GET /orders', 'GET /orders/:id', 'GET /orders/:order_id/items', 'GET /orders/search', 'GET /profile',
    'PATCH /admin/users/:id', 'PATCH /profile', 'POST /admin/users', 'POST /api/ping', 'POST /orders', 'POST /orders/:id/cancel',
    'PUT /admin/users/:id', 'PUT /profile',
  ]);
  const by = Object.fromEntries(f.routes.map((r) => [`${r.method} ${r.path}`, r]));
  assert.equal(by['GET /orders/search'].handler, 'orders#search');
  assert.equal(by['POST /orders/:id/cancel'].handler, 'orders#cancel');
  assert.equal(by['GET /orders/:order_id/items'].handler, 'items#index');
  assert.equal(by['GET /admin/users'].handler, 'admin/users#index');
  assert.equal(by['GET /profile'].handler, 'profiles#show');
  assert.equal(by['GET /api/status'].handler, 'health#show');
  assert.equal(by['GET /dashboard'].auth, true);
  assert.equal(by['GET /about'].line, 3);
  assert.equal(by['GET /orders'].line, 4);
  assert.deepEqual(f.facts.frameworks, ['rails']);
});

test('ruby: routes move to their controller with before_action auth (only/except, skip, inheritance)', async () => {
  const scan = await scanFiles({
    'config/routes.rb': ROUTES,
    'app/controllers/application_controller.rb': 'class ApplicationController < ActionController::Base\n  before_action :authenticate_user!\nend\n',
    'app/controllers/orders_controller.rb': [
      'class OrdersController < ApplicationController',
      '  skip_before_action :authenticate_user!, only: [:index]',
      '',
      '  def index',
      '  end',
      '',
      '  def show',
      '  end',
      'end',
    ].join('\n'),
    'app/controllers/pages_controller.rb': 'class PagesController < ActionController::Base\n  def home; end\n  def about; end\nend\n',
    'app/views/orders/show.html.erb': '<h1><%= @order.id %></h1>\n',
    'app/views/pages/about.html.erb': '<p>About</p>\n',
  });
  const routesFile = scan.files.find((f) => f.path === 'config/routes.rb');
  assert.ok(!routesFile.routes.some((r) => r.handler?.startsWith('orders#') || r.handler?.startsWith('pages#')));
  const orders = scan.files.find((f) => f.path === 'app/controllers/orders_controller.rb');
  const by = Object.fromEntries(orders.routes.map((r) => [`${r.method} ${r.path}`, r]));
  assert.equal(by['GET /orders'].auth, false);
  assert.equal(by['GET /orders'].line, 4);
  assert.equal(by['GET /orders/:id'].auth, true);
  assert.equal(by['GET /orders/:id'].line, 7);
  assert.equal(by['POST /orders/:id/cancel'].line, 1);     // action not defined: the class line
  const pages = scan.files.find((f) => f.path === 'app/controllers/pages_controller.rb');
  assert.deepEqual(pages.routes.map((r) => `${r.method} ${r.path} ${r.auth}`).sort(), ['GET / false', 'GET /about false']);
  assert.deepEqual(scan.files.find((f) => f.path === 'app/views/orders/show.html.erb').screens, [{ route: '/orders/:id', name: 'orders/show', line: 1, framework: 'rails' }]);
  assert.deepEqual(scan.files.find((f) => f.path === 'app/views/pages/about.html.erb').screens.map((s) => s.route), ['/about']);
});

test('ruby: require_relative, lib requires, stdlib and Gemfile gems', async () => {
  const scan = await scanFiles({
    'Gemfile': "source 'https://rubygems.org'\ngem 'rails', '~> 7.1'\ngem \"sidekiq\"\ngem 'faraday-retry'\n",
    'lib/tasks/helper.rb': 'module Helper; end\n',
    'lib/shop.rb': "require 'json'\nrequire 'net/http'\nrequire 'sidekiq/web'\nrequire 'faraday/retry'\nrequire 'tasks/helper'\nrequire_relative 'shop/cart'\nrequire 'nokogiri'\n",
    'lib/shop/cart.rb': 'class Cart; end\n',
  });
  const f = scan.files.find((x) => x.path === 'lib/shop.rb');
  const by = Object.fromEntries(f.imports.map((i) => [i.spec, i]));
  assert.equal(by.json.pkg, undefined);
  assert.equal(by['net/http'].pkg, undefined);
  assert.equal(by['sidekiq/web'].pkg, 'gem:sidekiq');
  assert.equal(by['faraday/retry'].pkg, 'gem:faraday-retry');
  assert.equal(by['tasks/helper'].to, 'lib/tasks/helper.rb');
  assert.equal(by['./shop/cart'].to, 'lib/shop/cart.rb');
  assert.equal(by['./shop/cart'].line, 6);
  assert.equal(by.nokogiri.pkg, 'gem:nokogiri');
  const gemfile = scan.files.find((x) => x.path === 'Gemfile');
  assert.deepEqual(gemfile.imports.map((i) => i.pkg), ['gem:rails', 'gem:sidekiq', 'gem:faraday-retry']);
  assert.ok(scan.packages.includes('gem:rails'));
});

test('ruby: constant references resolve to the declaring file (autoloading)', async () => {
  const scan = await scanFiles({
    'app/services/order_service.rb': 'class OrderService\n  def call; end\nend\n',
    'app/models/order.rb': 'class Order < ApplicationRecord\nend\n',
    'app/controllers/orders_controller.rb': 'class OrdersController < ApplicationController\n  def create\n    OrderService.new.call(Order.find(1))\n  end\nend\n',
  });
  const f = scan.files.find((x) => x.path === 'app/controllers/orders_controller.rb');
  assert.deepEqual(f.imports.filter((i) => i.to).map((i) => `${i.to}:${i.line}`).sort(), ['app/models/order.rb:3', 'app/services/order_service.rb:3']);
});

test('ruby: exports with comments as docs', async () => {
  const f = await scanOne('lib/money.rb', [
    '# Formats money. Handles cents.',
    'module Money',
    '  # A price.',
    '  class Price',
    '    def to_s; end',
    '  end',
    'end',
    '',
    '# Parses input.',
    'def parse(x)',
    '  x if x',
    'end',
  ].join('\n'));
  assert.deepEqual(f.exports.map((e) => [e.name, e.kind, e.line, e.doc]), [['Money', 'type', 2, 'Formats money.'], ['Price', 'class', 4, 'A price.'], ['parse', 'function', 10, 'Parses input.']]);
});

test('ruby: Sinatra routes', async () => {
  const f = await scanOne('app.rb', "require 'sinatra'\n\nget '/' do\n  'hi'\nend\n\npost '/orders/:id' do |id|\n  halt 201\nend\n\ndelete('/x') { 1 }\n");
  assert.deepEqual(keys(f), ['DELETE /x', 'GET /', 'POST /orders/:id']);
  assert.equal(f.routes.find((r) => r.method === 'POST').line, 7);
  assert.deepEqual(f.facts.frameworks, ['sinatra']);
});

test('ruby: Grape API with prefix, version, resources and route_param', async () => {
  const f = await scanOne('app/api/v1/orders.rb', [
    'module V1',
    '  class Orders < Grape::API',
    '    prefix :api',
    "    version 'v1', using: :path",
    '    before { authenticate! }',
    '    resource :orders do',
    '      get do',
    '      end',
    '      route_param :id do',
    '        get do',
    '        end',
    '      end',
    '    end',
    '  end',
    'end',
  ].join('\n'));
  assert.deepEqual(keys(f), ['GET /api/v1/orders', 'GET /api/v1/orders/:id']);
  assert.equal(f.routes[0].auth, true);
  assert.equal(f.routes[0].framework, 'grape');
});

test('ruby: Net::HTTP, HTTParty, Faraday and RestClient requests', async () => {
  const f = await scanOne('app/clients/shop.rb', [
    "require 'net/http'",
    'class ShopClient',
    '  include HTTParty',
    "  base_uri 'http://localhost:3000'",
    '  def go(id)',
    "    Net::HTTP.get(URI('https://api.github.com/repos'))",
    '    uri = URI("#{BASE}/api/orders")',
    '    req = Net::HTTP::Post.new(uri)',
    '    self.class.get("/api/orders/#{id}")',
    "    conn = Faraday.new(url: 'https://pay.example.com')",
    "    conn.post('/v1/charges')",
    "    RestClient.delete(\"#{host}/api/orders/#{id}\")",
    "    RestClient::Request.execute(method: :put, url: '/api/items')",
    '  end',
    'end',
  ].join('\n'));
  assert.deepEqual(f.requests.slice().sort((x, y) => x.line - y.line).map((q) => `${q.method} ${q.url} ${q.line}`), [
    'GET https://api.github.com/repos 6',
    'POST /api/orders 8',
    'GET http://localhost:3000/api/orders/:param 9',
    'POST https://pay.example.com/v1/charges 11',
    'DELETE /api/orders/:param 12',
    'PUT /api/items 13',
  ]);
});

test('ruby: a client request links to the Rails controller that answers it', async () => {
  const scan = await scanFiles({
    'api/config/routes.rb': 'Rails.application.routes.draw do\n  resources :orders, only: [:create]\nend\n',
    'api/app/controllers/orders_controller.rb': 'class OrdersController < ApplicationController\n  def create; end\nend\n',
    'worker/sync.rb': "require 'httparty'\nHTTParty.post('http://localhost:3000/orders', body: {})\n",
  });
  assert.deepEqual(scan.links.map((l) => `${l.from} -> ${l.to} ${l.route}`), ['worker/sync.rb -> api/app/controllers/orders_controller.rb POST /orders']);
});

test('ruby: Sidekiq facts and ERB partials', async () => {
  const w = await scanOne('app/workers/sync_worker.rb', 'class SyncWorker\n  include Sidekiq::Job\n  def perform; end\nend\n');
  assert.deepEqual(w.facts.frameworks, ['sidekiq']);
  const scan = await scanFiles({
    'app/views/orders/index.html.erb': "<%= render 'shared/header' %>\n<%= render partial: 'row' %>\n",
    'app/views/shared/_header.html.erb': '<h1></h1>\n',
    'app/views/orders/_row.html.erb': '<tr></tr>\n',
  });
  const v = scan.files.find((f) => f.path === 'app/views/orders/index.html.erb');
  assert.deepEqual(v.imports.map((i) => i.to), ['app/views/shared/_header.html.erb', 'app/views/orders/_row.html.erb']);
});

test('ruby: heredocs, %w arrays, =begin blocks and comments do not confuse routes', async () => {
  const f = await scanOne('config/routes.rb', [
    'Rails.application.routes.draw do',
    '  # get "/commented", to: "x#y"',
    '  SQL = <<~SQL',
    '    get "/heredoc", to: "x#y"',
    '  SQL',
    '=begin',
    'get "/begin", to: "x#y"',
    '=end',
    '  get "/real", to: "real#show" if Rails.env.development?',
    '  resources :tags, only: %w[index]',
    'end',
  ].join('\n'));
  assert.deepEqual(keys(f), ['GET /real', 'GET /tags']);
  assert.equal(f.routes.find((r) => r.path === '/real').line, 9);
});

test('ruby: odd input does not throw', async () => {
  const f = await scanOne('config/routes.rb', 'Rails.application.routes.draw do\n resources :x do\n get "#{\n end end end\n<<~EOS\n');
  assert.equal(f.facts.error, undefined);
});
