# Building an E-Commerce Backend System

**Full Stack Development V8 — Module 4 Module-End Assignment**

A secure, scalable e-commerce backend built with **Node.js + Express.js + MongoDB (Mongoose)**,
with JWT authentication, `bcryptjs` password hashing, role-based access control (RBAC),
full CRUD APIs for products / orders / user profiles, product filtering & search, and a
predictive-analytics product recommendation system designed around **RapidMiner**.

---

## 1. Quick start

```bash
git clone <your-repo-url>
cd ecommerce-backend
npm install
cp .env.example .env        # Windows PowerShell: Copy-Item .env.example .env
npm run dev                 # or: npm start
```

The server runs on `http://localhost:5000` (`GET /api/health` → `{ "success": true, "status": "ok" }`).

### Database — two modes

| Mode | How | Notes |
|---|---|---|
| **Zero-setup demo (default)** | Leave `MONGO_URI` empty in `.env` | Server starts an in-memory MongoDB (`mongodb-memory-server`) and auto-seeds demo data. Everything works immediately; data resets when the server stops. |
| **Persistent (production)** | Set `MONGO_URI=mongodb://127.0.0.1:27017/ecommerce-backend` (local MongoDB) or a free **MongoDB Atlas** `mongodb+srv://...` URI | Data persists. Run `npm run seed` once to create demo accounts/products. |

### Demo accounts (created by the seeder)

| Role | Email | Password |
|---|---|---|
| `admin` | admin@ecommerce.com | Admin123! |
| `user` | user@ecommerce.com | User123! |
| `guest` | guest@ecommerce.com | Guest123! |

The seeder also creates 10 sample products and 3 sample orders so filtering and
recommendations have real data to work with.

---

## 2. Folder structure (modular design & scalability)

```
ecommerce-backend/
├── index.js                       # Entry point — Express app, routes, DB boot
├── config/
│   └── dbConnection.js            # MongoDB connection (Atlas/local or in-memory demo)
├── models/
│   ├── user.js                    # User schema — bcryptjs hashing hook, roles
│   ├── product.js                 # Product schema
│   └── order.js                   # Order schema (items, status lifecycle)
├── controllers/
│   ├── authentication.js          # Register / login / JWT issue & verification entry points
│   ├── userProfile.js             # User profile CRUD (+ admin user management)
│   ├── productController.js       # Product CRUD + filter / search / sort / pagination
│   ├── orderController.js         # Order placement, tracking, status, cancel/restock
│   └── analyticsController.js     # Recommendations, insights, RapidMiner dataset export
├── routes/
│   ├── authenticationRoutes.js
│   ├── userProfileRoutes.js
│   ├── productRoutes.js
│   ├── orderRoutes.js
│   └── analyticsRoutes.js
├── middleware/
│   ├── authMiddleware.js          # protect (JWT verify) + restrictTo (RBAC) + optionalAuth
│   └── errorHandler.js            # Centralized error handling (404, validation, duplicates…)
├── services/
│   └── recommendationService.js   # Recommendation feature-building & scoring (RapidMiner-ready)
├── utils/
│   ├── AppError.js                # Operational errors with HTTP status codes
│   ├── generateToken.js           # JWT signing (payload: id + role, configurable expiry)
│   ├── validate.js                # Input validation & sanitization helpers
│   └── seedData.js                # Demo users/products/orders (idempotent)
├── scripts/
│   └── seed.js                    # `npm run seed` for persistent databases
├── .env.example                   # Copy to .env — never commit real secrets
├── .gitignore
├── package.json
└── README.md
```

Controllers contain business logic, routes only map URLs to controllers, models own
validation/hashing, and middleware owns cross-cutting security — each layer can be changed
or tested independently.

---

## 3. Authentication & authorization

- **Passwords** are hashed with **bcryptjs** (salt = 10) in the User model's pre-save hook
  and are never returned by the API (`select: false`).
- **Tokens**: login/register return a **JWT** (`jsonwebtoken`) signed with `JWT_SECRET`,
  payload `{ id, role }`, expiry from `JWT_EXPIRES_IN` (default `7d`). Send it as
  `Authorization: Bearer <token>`. Expired/invalid tokens get a clear `401`.
- **RBAC** is enforced by `protect` + `restrictTo(...)` middleware on every sensitive route:

| Capability | guest | user | admin |
|---|:-:|:-:|:-:|
| Browse / search / filter products | ✅ | ✅ | ✅ |
| View recommendations (personalised if logged in) | ✅ | ✅ | ✅ |
| Register / log in | ✅ | ✅ | ✅ (via admin/seed only) |
| Place & track own orders | ❌ | ✅ | ✅ |
| Edit own profile | ❌* | ✅ | ✅ |
| Create / edit / delete products | ❌ | ❌ | ✅ |
| View all orders, change order status | ❌ | ❌ | ✅ |
| List / create / delete users, change roles | ❌ | ❌ | ✅ |
| Analytics insights & RapidMiner dataset export | ❌ | ❌ | ✅ |

\* a `guest` account must log in first; guests without a token can browse anonymously.

Security details worth noting in evaluation:

- Public registration **cannot** create an `admin` (returns `403`) — admins are created by an
  existing admin (`POST /api/users`) or the seed script, so RBAC cannot be bypassed.
- A user can **never change their own role** (`403`); only admins can.
- Order prices are computed **server-side** from the database — a client-sent `totalPrice` is ignored.
- Inputs are validated and sanitized (strings trimmed, `$`/dotted keys stripped to block NoSQL
  injection, search text regex-escaped), stock is checked and decremented on order placement,
  and cancelling an order restores stock exactly once.

---

## 4. API reference

Base URL: `http://localhost:5000` — all responses are JSON: `{ success, message?, data?/user?, token? }`.
Errors: `{ success: false, message }` with the correct HTTP status (400 validation, 401 unauthenticated,
403 forbidden, 404 not found, 409 duplicate).

### Auth — `/api/auth`

| Method | Endpoint | Access | Body / notes |
|---|---|---|---|
| POST | `/register` | public | `{ name, email, password, role? }` — role only `user`/`guest`; password ≥ 6 chars |
| POST | `/login` | public | `{ email, password }` → `{ token, user }` |
| POST | `/logout` | public | Stateless JWT: client discards the token |
| GET | `/me` | 🔒 any role | Current user from token |

### Products — `/api/products`

| Method | Endpoint | Access | Notes |
|---|---|---|---|
| GET | `/` | public (guest) | Filter/search/sort/paginate (see below) |
| GET | `/:id` | public | Single product |
| POST | `/` | 🔒 admin | `{ name, description, price, category, stock, image?, rating?, tags? }` |
| PUT | `/:id` | 🔒 admin | Partial update |
| DELETE | `/:id` | 🔒 admin | |

**Filtering, searching, sorting & pagination** (`GET /api/products`):

```
?search=wireless                     → name / description / category text search (case-insensitive)
?category=Electronics                → exact category (case-insensitive)
?minPrice=50&maxPrice=150            → price range (validated)
?minRating=4.5                       → minimum rating
?sort=price_asc|price_desc|rating|name|newest
?page=2&limit=5                      → pagination (limit ≤ 100)
→ { success, count, total, page, pages, data: [...] }
```

### Users & profiles — `/api/users`

| Method | Endpoint | Access | Notes |
|---|---|---|---|
| GET | `/profile/me` | 🔒 logged in | Own profile |
| PUT | `/profile/me` | 🔒 logged in | Update name/phone/address/email/password (role changes rejected) |
| GET | `/` | 🔒 admin | List users; `?role=&search=&page=&limit=` |
| POST | `/` | 🔒 admin | Create any user incl. `admin` |
| GET | `/:id` | 🔒 admin or self | |
| PUT | `/:id` | 🔒 admin or self | Role change is admin-only |
| DELETE | `/:id` | 🔒 admin | Cannot delete yourself / the last admin |

### Orders — `/api/orders`

| Method | Endpoint | Access | Notes |
|---|---|---|---|
| POST | `/` | 🔒 user, admin | `{ items: [{product, quantity}], shippingAddress?, paymentMethod?, notes? }` — price/stock computed server-side |
| GET | `/my` | 🔒 user, admin | Own orders (`?status=`) |
| GET | `/` | 🔒 admin | All orders (`?status=&user=`) |
| GET | `/:id` | 🔒 owner or admin | Order tracking |
| PUT | `/:id` | 🔒 owner or admin | Edit address/notes/payment (status: admin only) |
| PATCH | `/:id/status` | 🔒 admin | `{ status }` ∈ Pending, Processing, Shipped, Delivered, Cancelled |
| PATCH | `/:id/cancel` | 🔒 owner* / admin | Restores stock once (*owner while Pending/Processing) |
| DELETE | `/:id` | 🔒 admin | Restocks unless already cancelled/delivered |

### Analytics & recommendations — `/api/analytics`

| Method | Endpoint | Access | Notes |
|---|---|---|---|
| GET | `/recommendations` | optional auth | Personalised for logged-in users, popular picks for guests (`?limit=`) |
| GET | `/recommendations?productId=<id>` | optional auth | Similar products to a viewed product |
| GET | `/recommendations/:productId` | optional auth | "Customers also viewed" |
| GET | `/popular` | public | Best sellers by units sold |
| GET | `/insights` | 🔒 admin | Revenue, orders/users/products, sales by category, top products |
| GET | `/dataset.csv` | 🔒 admin | Interaction dataset for training in RapidMiner Studio |

Example recommendation response:

```json
{
  "success": true,
  "engine": "local-rapidminer-style",
  "personalized": true,
  "count": 3,
  "data": [
    { "product": { "_id": "...", "name": "Smart Watch Series 5", "category": "Electronics", "price": 199.99 },
      "score": 12.5, "reasons": ["Matches your interest in Electronics", "Frequently bought together with your products", "Highly rated (4.6/5)"] }
  ]
}
```

---

## 5. Predictive analytics — RapidMiner recommendation system

**Dataset.** Every order line is a training row. An admin exports it as CSV:

```bash
curl -H "Authorization: Bearer <admin-token>" http://localhost:5000/api/analytics/dataset.csv -o interactions.csv
# columns: userId, productId, productName, category, price, rating, quantity, orderStatus, createdAt
```

**Model in RapidMiner Studio** (the process this backend is wired for):

1. Import `interactions.csv` (Retrieve CSV → set roles: `userId` = id, `productId` = id).
2. Build a recommendation process — e.g. *Collaborative Filtering* (or kNN on
   category/price/rating attributes for content-based scoring) and *Apply Model* to score
   candidate products per user.
3. Deploy the process as a **scoring service** (RapidMiner AI Hub) and copy its URL + key into `.env`:
   `RAPIDMINER_API_URL=...`, `RAPIDMINER_API_KEY=...`.

**Runtime behaviour** (`services/recommendationService.js`):

- If `RAPIDMINER_API_URL` is set, the backend POSTs the live feature payload
  (products + user–product interactions) to that scoring service and serves its ranked
  recommendations (`engine: "rapidminer"`).
- If it is unset or unreachable, the backend falls back to a local scoring engine using the
  same signals — category affinity and shared tags (content-based), co-purchase patterns in
  other users' orders (collaborative), units-sold popularity, rating, and price-range fit —
  and labels results `engine: "local-rapidminer-style"`. This keeps recommendations working
  in coursework/demo environments without a RapidMiner account, while the integration point
  is a genuine HTTP call, not a stub.

---

## 6. Try it (curl)

```bash
# 1. Log in as the demo user and copy the token
TOKEN=$(curl -s -X POST localhost:5000/api/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"user@ecommerce.com","password":"User123!"}' | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>console.log(JSON.parse(d).token))")

# 2. Search & filter products (public — works as guest too)
curl "localhost:5000/api/products?category=Electronics&sort=price_asc"
curl "localhost:5000/api/products?search=programming&minPrice=10&maxPrice=50"

# 3. Personalised recommendations for the logged-in user
curl -H "Authorization: Bearer $TOKEN" localhost:5000/api/analytics/recommendations

# 4. Place an order (replace PRODUCT_ID with any id from step 2; total is computed server-side)
curl -X POST localhost:5000/api/orders -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"items":[{"product":"PRODUCT_ID","quantity":1}]}'

# 5. RBAC check — a normal user cannot create products (expect HTTP 403)
curl -X POST localhost:5000/api/products -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"name":"X","description":"Y","price":1,"category":"Books"}'
```

Admin flow: log in as `admin@ecommerce.com`, then `POST /api/products`, `PATCH /api/orders/:id/status`,
and `GET /api/analytics/insights` / `dataset.csv` are available.

---

## 7. Deployment

- **Backend (Render / Railway / Fly.io):** set `MONGO_URI` (Atlas), `JWT_SECRET`, `PORT`,
  `CLIENT_URL`, `SEED_SAMPLE_DATA=false` after first seed. Start command: `npm start`.
- **Database:** MongoDB Atlas free tier (`mongodb+srv://...`) or a managed MongoDB on the same host.
- `.env` is git-ignored; commit only `.env.example`. Never commit `node_modules/` or real secrets.

## 8. Tech stack & assignment skill mapping

| Assignment skill | Where it is implemented |
|---|---|
| Folder structure / modular architecture | `config/ models/ controllers/ routes/ middleware/ services/ utils/` (see §2) |
| Efficient use of libraries | `bcryptjs` hashing in `models/user.js`; `jsonwebtoken` in `utils/generateToken.js` + `middleware/authMiddleware.js`; `mongoose`, `express`, `cors`, `dotenv` |
| REST APIs (CRUD, validation, error handling) | Product / order / user controllers + centralized `errorHandler` |
| Role-based access middleware | `protect` + `restrictTo('admin' \| 'user' \| 'guest')` in `authMiddleware.js` |
| Password hashing & token generation | bcryptjs pre-save hook + `matchPassword`; JWT issue/verify with expiry handling |
| Predictive analytics (RapidMiner) | `services/recommendationService.js`, `controllers/analyticsController.js`, CSV dataset export (§5) |
| Git & GitHub | Git repo with `.gitignore`; push to GitHub and deploy per §7 |

Dependencies: `express`, `mongoose`, `dotenv`, `cors`, `bcryptjs`, `jsonwebtoken`
(dev: `nodemon`, `mongodb-memory-server` for zero-setup local demos).
