# Rakesh Kumar Nishad General Store

Online general-store catalogue for Village Post Panduwa, Bara, Prayagraj, Uttar Pradesh.

## Run
- Requires Node.js 22.5+
- Run `npm start`
- Open `http://localhost:3000`

## Features
- Responsive Hindi storefront, product categories, search and sorting
- Cart saved in the visitor's browser
- Backend product and order APIs
- Order requests stored in `data/orders.json`

## Important before public launch
- Product names and prices currently are sample/demo data; verify and replace with the shop's real stock and prices.
- Add the shop's confirmed phone/WhatsApp number and opening hours before advertising.
- Online payment, delivery tracking and a protected admin dashboard are not configured.
- Render's local filesystem may be temporary; use a persistent disk or managed database for durable order records before relying on this for real orders.
- Order submission is a request only; the shop must confirm price, stock, delivery and payment.