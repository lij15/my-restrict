# SAP CAP — @restrict & Instance-Based Access Control

`@restrict` provides fine-grained, entity-level access control: which operations (READ/WRITE), which roles, and even which specific rows of data a user can access.

---

## Syntax Overview

```cds
@restrict: [
  { grant: 'READ',  to: 'any' },                          // any logged-in user can read
  { grant: 'WRITE', to: 'admin' },                         // only admin can write (CREATE+UPDATE+DELETE)
  { grant: '*',     to: ['admin', 'manager'] },            // multiple roles, OR relationship
  { grant: ['READ','UPDATE'], to: 'editor' },              // specific operations
  { grant: '*', to: 'user', where: 'owner = $user' }       // instance-based access control
]
```

| Clause | Values | Meaning |
|---|---|---|
| `grant` | `'READ'`, `'WRITE'`, `'CREATE'`, `'UPDATE'`, `'DELETE'`, `'*'` | Allowed operations. `WRITE` = CREATE+UPDATE+DELETE combined |
| `to` | role name (string or array), `'any'` = any logged-in user | Allowed roles |
| `where` | CDS condition, supports `$user` variable | Row-level filter — instance-based access |

Rules are evaluated in order; the **first matching rule** applies.

---

## @requires vs @restrict

| | `@requires` | `@restrict` |
|---|---|---|
| Granularity | Whole service / entity | Entity, can target specific operations |
| Distinguish READ vs WRITE | ❌ | ✅ |
| Row-level filtering | ❌ | ✅ via `where` |
| Typical use | "Who can access this service" | "Who can do what to which rows" |

In practice, the two are often combined: `@requires` as the outer gate, `@restrict` for finer control.

---

## Project Structure

```
my-restrict/
├── db/
│   ├── schema.cds
│   └── data/
│       ├── my.restrict-Books.csv
│       └── my.restrict-Orders.csv
├── srv/
│   ├── cat-service.cds
│   └── cat-service.js
├── .cdsrc.json
└── package.json
```

---

## Mock Users

### `.cdsrc.json`

```json
{
  "requires": {
    "auth": {
      "kind": "basic",
      "users": {
        "alice": {
          "password": "alice123",
          "roles": ["customer"]
        },
        "bob": {
          "password": "bob123",
          "roles": ["customer"]
        },
        "manager": {
          "password": "manager123",
          "roles": ["manager", "customer"]
        },
        "admin": {
          "password": "admin123",
          "roles": ["admin", "manager", "customer"]
        }
      }
    }
  }
}
```

---

## Data Model

### `db/schema.cds`

```cds
namespace my.restrict;
using { cuid, managed } from '@sap/cds/common';

entity Books : cuid, managed {
  title : String(200);
  price : Decimal(9, 2);
  stock : Integer default 0;
}

entity Orders : cuid, managed {
  book     : Association to Books;
  amount   : Integer;
  status   : String(20) default 'pending';
  customer : String(100);  // owner of the order, used for instance-based access
}
```

### `db/data/my.restrict-Books.csv`

```
ID,title,price,stock
b0000001-0000-0000-0000-000000000001,Clean Code,38.00,10
b0000001-0000-0000-0000-000000000002,The Pragmatic Programmer,45.00,5
```

### `db/data/my.restrict-Orders.csv`

```
ID,book_ID,amount,status,customer
o0000001-0000-0000-0000-000000000001,b0000001-0000-0000-0000-000000000001,2,pending,alice
o0000001-0000-0000-0000-000000000002,b0000001-0000-0000-0000-000000000002,1,shipped,bob
o0000001-0000-0000-0000-000000000003,b0000001-0000-0000-0000-000000000001,3,pending,alice
```

---

## Service Definition

### `srv/cat-service.cds`

```cds
using my.restrict as db from '../db/schema';

service CatalogService {

  // Books: simple grant + to
  // Any logged-in user can READ
  // Only manager and admin can WRITE (CREATE/UPDATE/DELETE)
  @restrict: [
    { grant: 'READ',  to: 'any' },
    { grant: 'WRITE', to: ['manager', 'admin'] }
  ]
  entity Books as projection on db.Books;


  // Orders: instance-based access control
  // Regular customers can only see/modify their own orders (customer = $user)
  // manager and admin can see all orders
  //
  // Rules are matched in order — first match wins
  @restrict: [
    // Rule 1: manager/admin have full access, not restricted by where
    { grant: '*', to: ['manager', 'admin'] },

    // Rule 2: customer can only operate on rows where customer = their own username
    { grant: '*', to: 'customer', where: 'customer = $user' }
  ]
  entity Orders as projection on db.Orders;


  action submitOrder(bookID: UUID, amount: Integer)
    returns { message: String; };
}
```

---

## Service Implementation

### `srv/cat-service.js`

```js
const cds = require('@sap/cds')

module.exports = class CatalogService extends cds.ApplicationService {
  async init() {
    const { Books, Orders } = this.entities

    this.on('submitOrder', async req => {
      const { bookID, amount } = req.data

      const book = await SELECT.one.from(Books).where({ ID: bookID })
      if (!book)               return req.error(404, 'Book not found')
      if (book.stock == null)  return req.error(500, 'Stock data is invalid')
      if (book.stock < amount) return req.error(409, `Insufficient stock, available: ${book.stock}`)

      await UPDATE(Books).set({ stock: book.stock - amount }).where({ ID: bookID })

      const orderID = cds.utils.uuid()
      await INSERT.into(Orders).entries({
        ID: orderID,
        book_ID: bookID,
        amount,
        status: 'pending',
        customer: req.user.id   // record current user as order owner
      })

      return { message: `[${req.user.id}] Order placed for "${book.title}" x${amount}` }
    })

    return super.init()
  }
}
```

---

## Running the Project

```bash
cds watch
```

---

## HTTP Request Examples

### Regular user reads Books — allowed
```http
GET /odata/v4/catalog/Books
Authorization: Basic alice:alice123
# → 200 OK
```

### Regular user writes Books — denied
```http
POST /odata/v4/catalog/Books
Authorization: Basic alice:alice123
Content-Type: application/json

{ "title": "New Book", "price": 20, "stock": 5 }
# → 403 Forbidden (alice has neither manager nor admin role)
```

### Manager writes Books — allowed
```http
POST /odata/v4/catalog/Books
Authorization: Basic manager:manager123
Content-Type: application/json

{ "title": "New Book", "price": 20, "stock": 5 }
# → 201 Created
```

### Alice sees only her own orders (instance-based)
```http
GET /odata/v4/catalog/Orders
Authorization: Basic alice:alice123
```
Returns only orders where `customer = 'alice'` (IDs 1 and 3). Bob's order (ID 2) is not included.

### Bob sees only his own orders
```http
GET /odata/v4/catalog/Orders
Authorization: Basic bob:bob123
```
Returns only the order where `customer = 'bob'` (ID 2).

### Alice tries to access Bob's order — 404, not 403
```http
GET /odata/v4/catalog/Orders(ID=o0000001-0000-0000-0000-000000000002)
Authorization: Basic alice:alice123
# → 404 Not Found
```
Because `where` is a row-level filter, this record simply doesn't "exist" in alice's query — hence 404, not 403.

### Manager sees all orders
```http
GET /odata/v4/catalog/Orders
Authorization: Basic manager:manager123
```
Returns all 3 orders — Rule 1 (`grant: '*', to: 'manager'`) matches first and is not restricted by `where`.

### Place an order — customer is recorded automatically
```http
POST /odata/v4/catalog/submitOrder
Authorization: Basic bob:bob123
Content-Type: application/json

{ "bookID": "b0000001-0000-0000-0000-000000000001", "amount": 1 }
```
After this, alice cannot see this new order; bob can.

---

## $user Variable

```cds
where: 'customer = $user'
```

`$user` is replaced at runtime with `req.user.id`. Equivalent to:

```sql
-- when alice is logged in
SELECT * FROM Orders WHERE customer = 'alice'

-- when bob is logged in
SELECT * FROM Orders WHERE customer = 'bob'
```

`$user` can also access custom user attributes configured in `.cdsrc.json` under `attr`, e.g. `$user.department`, for filtering by department or other custom dimensions.

---

## String Field vs Association for Ownership

There are two common ways to model "who owns this record":

### Plain string field (used in this example)
```cds
entity Orders : cuid, managed {
  customer : String(100);
}

@restrict: [
  { grant: '*', to: 'customer', where: 'customer = $user' }
]
```

### Association to a Users entity
```cds
entity Orders : cuid, managed {
  customer : Association to Users;  // generates FK column customer_ID
}

entity Users {
  key ID : String;  // ID is the username
  name   : String;
}

@restrict: [
  { grant: '*', to: 'user', where: 'customer_ID = $user' }
]
```

| | `String` field | `Association to Users` |
|---|---|---|
| `where` condition | `customer = $user` | `customer_ID = $user` |
| Foreign key constraint | ❌ | ✅ |
| Can `$expand` user details | ❌ | ✅ |
| Best for | Simple cases — username is just a string | Need related user details (email, department, etc.) |

The underlying principle is identical — only the field name differs. `customer_ID` is CAP's auto-generated foreign key column name (pattern: `associationName` + `_` + `targetKeyName`).

---

## Gotchas

**Rules are matched in order — the first match wins**
```cds
@restrict: [
  { grant: '*', to: ['manager', 'admin'] },              // checked first
  { grant: '*', to: 'customer', where: 'customer = $user' } // checked second
]
// A manager matches rule 1 and is NOT subject to the where clause in rule 2
```

**`where` filtering returns 404, not 403**
```
// A record that doesn't match the where clause appears as "non-existent"
// to the requesting user — not as "forbidden"
GET /Orders(ID=someone-elses-order)
# → 404 Not Found (not 403 Forbidden)
```

**`WRITE` is shorthand for CREATE + UPDATE + DELETE**
```cds
// These are equivalent:
{ grant: 'WRITE', to: 'admin' }
{ grant: ['CREATE','UPDATE','DELETE'], to: 'admin' }
```

**`@restrict` and `@requires` can be combined**
```cds
@requires: 'authenticated-user'   // outer gate: must be logged in
@restrict: [
  { grant: 'READ', to: 'any' },
  { grant: 'WRITE', to: 'admin' }
]
entity Books as projection on db.Books;
```
