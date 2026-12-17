# MAM Project — AI Context & Token-Saving Rules

## 1. Ignore & Do Not Scan
Unless explicitly requested by the user, **do NOT search, list, or read**:
- `archive/`, `backups/`, `scratch/`, `node_modules/`
- `public/uploads/`, `public/assets/images/`
- Large binary/lock files (`package-lock.json`, `*.db`, `*.pdf`, `*.png`, `*.jpg`)

## 2. Targeted Reading Only
Several files in this repo are large (>1,000 lines). **Never read them in full**:
- `public/assets/js/document-editor.js` (~1,850 lines)
- `server/routes/documents.routes.js` (~1,250 lines)
- `server/services/omnichannel-stock.service.js`
- `public/inventory/inventory.html`, `public/email/campaign.html`

Always locate the target symbol/function first using grep/search, then `read_file` with a tight `StartLine`–`EndLine` range.

## 3. Code Organization
- **No large inline `<style>` or `<script>` in HTML**: place page styles in `public/assets/css/<page>.css` and scripts in `public/assets/js/<page>.js`.
- Keep new route handlers, services, and frontend modules focused and under ~400 lines per file where practical.

## 4. Project Map
- `server/server.js`: Express entrypoint
- `server/routes/`: REST API endpoints (`documents`, `gift-sets`, `inventory`, `banking`, `channel-orders`, `email`, `expenses`, `withholding-taxes`, `shopee`, `line`, `auth`, `users`, `customers`, `vendors`, `products`, `dashboard`, `upload`, `company`)
- `server/services/`: Business logic (`omnichannel-stock`, `shopee`, `email`, `line`, `storage`, `stock-broadcaster`, `audit`)
- `public/assets/js/` & `public/assets/css/`: Frontend scripts, modules (`modules/`), and stylesheets
- `public/inventory/`, `public/documents/`, `public/email/`, `public/banking/`, `public/dashboard/`, `public/contacts/`, `public/settings/`: HTML pages
- `tests/`: Verification scripts (`test-phase5.js`, `test-quotation.js`)
