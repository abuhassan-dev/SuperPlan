create table public.products (id serial primary key, name text not null, price numeric not null, description text);
create table public.orders (id serial primary key, user_id uuid not null, total numeric not null, paid boolean default false);
alter table public.orders enable row level security;
