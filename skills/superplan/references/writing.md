# Writing names and descriptions

Every card on the map shows a **name** (2–4 words) and a **description** (one sentence). They are most of what a reader sees, so they decide whether the map is useful.

Contents: [the two audiences](#the-two-audiences) · [names](#names) · [descriptions](#descriptions) · [endpoints](#endpoints) · [say what is true today](#say-what-is-true-today) · [Arabic](#arabic) · [other languages](#other-languages) · [checklist](#checklist)

## The two audiences

**Everyone (the default).** The reader owns the app and does not read code; often they built it with an AI assistant. Write what each thing does *for the people using the app*, in everyday words.

| instead of | write |
|---|---|
| Stripe API wrapper | Takes card payments |
| Auth middleware | Checks who is signed in |
| Zustand cart store | Remembers what is in the cart |
| CRUD endpoints for users | Create, change and remove user accounts |
| Cron job that purges stale sessions | Signs out people who have been away for a long time |

No framework or library names, no file names, no "handles", "manages", "utility", "helper", "wrapper", "module", "component". If a technical word is unavoidable (database, server, password), use the one a shop owner would know.

**Developers** (`"audience": "developers"`). Be precise and technical: name the pattern, the library, the data shape. "Zustand store for cart state; persists to localStorage."

## Names

- 2–4 words, a noun phrase, no trailing punctuation. "Checkout page", "Order emails", "Price calculator".
- Name the job, not the file: `utils/format.ts` is "Text and price formatting", not "Format utils".
- Two files must not share a name within one part. If they would, the difference between them is the name.
- Tests: "Checks for …" and what they protect.

## Descriptions

- One sentence, at most about 20 words. Start with the verb or with what it is: "Shows the customer's past orders." "Where staff approve refunds."
- Say what happens and for whom. Leave out *how* unless the how is the point.
- Do not repeat the name. "Checkout page: the checkout page" tells nobody anything.
- No "This file…", no "Responsible for…", no "A component that…".

## Endpoints

Key: `"METHOD /path"`. Name the action from the user's side; describe what it does and who may do it.

- `POST /api/orders` → "Place an order": "Records the order and starts the payment. Only for signed-in customers."
- `DELETE /api/admin/products/:id` → "Remove a product": "Takes a product off the shop."

When the worksheet says an endpoint has no sign-in check and it changes data, do not soften it; the description states what it does, and the health check raises the alarm.

## Say what is true today

Describe what the code does now, not what its name promises. The worksheet quotes short files and endpoint bodies for this reason.

- A handler that returns `{ ok: true }` and nothing else: "Placeholder: replies OK but does not do anything yet."
- A function full of TODOs: say which part works.
- If you cannot tell what a file does from the worksheet, open the file. If you still cannot tell, say what you can see ("Settings for the build tool") rather than guessing.

## Arabic

Write clear Modern Standard Arabic the way a good Arabic technical writer would: natural, direct, never a word-for-word rendering of English.

**Wording**

- Short verbal sentences, starting with a present-tense verb: «يعرض طلبات الزبون السابقة»، «يتحقق من هوية المستخدم»، «يرسل رسالة التأكيد».
- Names are noun phrases without «ال» padding or trailing punctuation: «صفحة الدفع»، «سلة المشتريات»، «رسائل تأكيد الطلب».
- Avoid stiff calques: not «يقوم بمعالجة» but «يعالج»; not «مسؤول عن إدارة» but «يدير»; not «تم إرسال» when «يُرسَل» or «يرسل» says it.
- Address no one; describe. No «هذا الملف…»، no «عبارة عن…».

**Terms.** Use these consistently across the whole map:

| English | Arabic |
|---|---|
| app / website | التطبيق / الموقع |
| page / screen | صفحة / شاشة |
| server | الخادم |
| database | قاعدة البيانات |
| endpoint | نقطة وصول |
| request | طلب |
| sign in / sign-in | تسجيل الدخول |
| account / user | حساب / مستخدم |
| customer | زبون (متجر) / عميل (خدمة) |
| cart / checkout / payment | السلة / إتمام الشراء / الدفع |
| order | طلب شراء، أو «طلبية» إذا التبس مع طلب الويب |
| settings | الإعدادات |
| notification / email | إشعار / بريد إلكتروني |
| background job | مهمة خلفية |
| secret key | مفتاح سرّي |
| tests | اختبارات |
| game: player, level, scene, inventory, enemy | اللاعب، مرحلة، مشهد، الحقيبة، عدوّ |

For developer maps, keep established English terms where Arabic developers do (API, cache, token, middleware) rather than forcing rare translations.

**Mixing scripts**

- Product names, file names, paths, identifiers and HTTP methods stay in Latin letters: «يحصّل المبلغ عبر Stripe».
- Do not start a description with a Latin word when you can avoid it; a sentence that starts in Arabic keeps its direction. «يتصل بـ Supabase لجلب المنتجات», not «Supabase يجلب…».
- One Latin term per sentence where possible. Never put a path in a description; the card already shows it.
- Use Arabic punctuation: «،» «؛» «؟» and «…» guillemets for quoted button names. Western digits (0–9) are fine and match the code.
- No tatweel (ـ), no decorative diacritics; add a diacritic only where a word would be misread (يُرسَل).

**Example**

```json
{
  "web/src/pages/Checkout.tsx": { "name": "صفحة الدفع", "desc": "يُدخل فيها الزبون بيانات بطاقته ويؤكّد طلبه." },
  "api/src/auth.ts": { "name": "التحقق من الهوية", "desc": "يتأكد من أن صاحب الطلب مسجّل الدخول قبل تنفيذ أي إجراء." },
  "POST /api/orders": { "name": "إنشاء طلب شراء", "desc": "يسجّل الطلب ويبدأ عملية الدفع، وهو متاح للزبائن المسجّلين فقط." },
  "api/src/jobs/cleanup.ts": { "name": "تنظيف الجلسات القديمة", "desc": "يسجّل خروج من غابوا عن التطبيق مدة طويلة." }
}
```

## Other languages

The same rules apply: natural phrasing a native technical writer would use, consistent terms, code and product names left as they are. Right-to-left languages (Hebrew, Persian, Urdu) follow the mixing rules above.

## Checklist

- [ ] Everything is in the map's language, and only identifiers and product names are not.
- [ ] No name repeats inside a part; no description repeats its name.
- [ ] For "everyone": no jargon, no framework names, no file names.
- [ ] Placeholders and half-built things are described as what they are.
- [ ] Endpoint descriptions say who may use them when the worksheet shows it.
