This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

## Staff accounts

Staff accounts are provisioned by an administrator, not through public registration. From the project directory, run:

```bash
npm run staff:create
```

The command reads `DATABASE_URL` from the local Next.js environment, prompts for the staff details, and asks for the password twice without echoing it. It stores only a bcrypt hash and creates the active `staff_profiles` row together with the user. Choose `chef` or `owner`; the staff login checks the selected role against the role stored in `users`.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Global Delivery

Before using the owner’s global Delivery control, apply
[`database/migrations/20261205_global_delivery.sql`](./database/migrations/20261205_global_delivery.sql)
to Neon. Delivery is disabled by default after this migration. The migration is
not run automatically by the application.

## Web Push notifications

Generate a VAPID key pair from the project directory:

```bash
npx web-push generate-vapid-keys
```

Add the generated values to the ignored `.env.local` file:

```text
NEXT_PUBLIC_VAPID_PUBLIC_KEY=<generated public key>
VAPID_PRIVATE_KEY=<generated private key>
VAPID_SUBJECT=mailto:<your contact email>
```

Keep `VAPID_PRIVATE_KEY` secret and never commit it. In Vercel, add the same three
variables under **Project Settings → Environment Variables**; only the public key
uses the `NEXT_PUBLIC_` prefix. Use the same key pair in every deployment so
existing device subscriptions remain valid.

Before enabling notifications, apply
[`database/migrations/20261128_push_subscriptions.sql`](./database/migrations/20261128_push_subscriptions.sql)
to the database. The migration is not run automatically by the application.
Apply
[`database/migrations/20261205_client_notifications.sql`](./database/migrations/20261205_client_notifications.sql)
to enable the client notification inbox and saved push preferences. This
migration is also not run automatically.
Apply
[`database/migrations/20261205_client_notifications.sql`](./database/migrations/20261205_client_notifications.sql)
to enable the client notification inbox and saved push preferences. This
migration is also not run automatically.

## Order numbers

Before deploying the order-number changes, apply
[`database/migrations/20261205_order_number.sql`](./database/migrations/20261205_order_number.sql)
to Neon. It assigns numbers to existing orders and configures automatic numbering
for new orders. The migration is not run automatically by the application.

## Client favorites

Before using saved client favorites, apply
[`database/migrations/20261205_client_favorites.sql`](./database/migrations/20261205_client_favorites.sql)
to Neon. The migration is not run automatically by the application.
On iPhone, open the site in Safari, use **Add to Home Screen**, launch the
installed app, and then tap **Aktivizo njoftimet** to request permission.

## API rate limiting

Before deploying the database-backed API rate limiter, apply
[`database/migrations/20261216_api_rate_limits.sql`](./database/migrations/20261216_api_rate_limits.sql)
to Neon. The migration is not run automatically by the application.

Configure these server-only variables in the ignored local environment file and
in **Vercel Project Settings → Environment Variables**. Generate distinct
random values for each variable and environment; do not commit them:

```text
RATE_LIMIT_HMAC_SECRET=<at least 32 random bytes, encoded as text>
CRON_SECRET=<at least 32 random bytes, encoded as text>
```

For example, generate a value with
`node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`.
The cleanup endpoint rejects short, repetitive, sequential, placeholder-like,
or whitespace-containing `CRON_SECRET` values.
The Vercel cron schedule in `vercel.json` calls
`/api/cron/cleanup-rate-limits` daily; expired buckets are deleted in bounded
batches. Requests fail closed with `503` until the migration and required
environment variables are configured. The application trusts
`x-forwarded-for` only when requests reach it through Vercel's controlled
proxy, which must overwrite the header. Do not expose the application through
a direct origin or an untrusted proxy that forwards caller-supplied values;
configure the proxy to overwrite the header or change the trusted-IP handling
before using IP-based limits in another deployment.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
